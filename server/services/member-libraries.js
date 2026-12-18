'use strict';

/**
 * Which media libraries each member gets.
 *
 * The admin keeps a catalog of the Plex server's libraries (setting
 * `plex.libraryCatalog`): every library on the server, marked `available`
 * (members may choose it) or `hidden` (members never see it). Members pick
 * from the available ones; the picks are stored on the donor row:
 *
 *   {
 *     plex: ['1', '3'],                           // picks
 *     grants: { plex: ['5'] },                    // hidden libraries the admin gave them
 *     chosenAt: { plex: ISO },                    // set once a pick was saved
 *   }
 *
 * `resolveMemberLibraries` turns that into the ids every invite path sends.
 * It never returns an empty list: `undefined` means "let the server use its
 * own default", which is what invites did before this feature.
 */

const plex = require('./plex');
const settingsStore = require('../state/settings');
const logger = require('../utils/logger');
const {
  listInvitesForDonor,
  setDonorLibrarySelection,
  listDonorLibrarySelections,
} = require('../db');

const AVAILABLE = 'available';
const HIDDEN = 'hidden';

// The settings group holding the catalog, and the key the donor row's
// selection JSON stores picks, grants and choice times under.
const SERVER = 'plex';

// The old "libraries shared with new subscribers" setting, read only to build
// the first catalog.
const LEGACY_DEFAULT_KEY = 'librarySectionIds';

function badRequest(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function parseCatalog(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((lib) => lib && lib.id !== undefined && lib.id !== null)
      .map((lib) => ({
        id: String(lib.id),
        title: String(lib.title || lib.id),
        type: lib.type ? String(lib.type) : undefined,
        visibility: lib.visibility === AVAILABLE ? AVAILABLE : HIDDEN,
      }));
  } catch (err) {
    return [];
  }
}

function getCatalog() {
  return parseCatalog(settingsStore.getGroup(SERVER).libraryCatalog);
}

function saveCatalog(catalog) {
  settingsStore.updateGroup(SERVER, { libraryCatalog: JSON.stringify(catalog) });
  return catalog;
}

function legacyDefaultIds() {
  const raw = settingsStore.getGroup(SERVER)[LEGACY_DEFAULT_KEY];
  return String(raw || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Loads the server's live library list and merges it into the saved catalog:
 * known libraries keep their visibility, new ones start hidden, vanished ones
 * are dropped. The very first build marks the old default selection (or
 * everything, if that was empty) available.
 */
async function refreshCatalog() {
  const live = await plex.listLibraries();
  const existing = getCatalog();
  if (!Array.isArray(live) || live.length === 0) {
    // An empty answer is more likely a hiccup than a server with no
    // libraries; keep the admin's visibility choices.
    return existing;
  }

  const known = new Map(existing.map((lib) => [lib.id, lib]));
  let legacy = null;
  if (existing.length === 0) {
    legacy = Array.isArray(live.legacyDefaultIds)
      ? live.legacyDefaultIds.map(String)
      : legacyDefaultIds();
  }
  const catalog = live
    .filter((lib) => lib && lib.id !== undefined && lib.id !== null)
    .map((lib) => {
      const id = String(lib.id);
      let visibility;
      if (known.has(id)) {
        visibility = known.get(id).visibility;
      } else if (legacy) {
        visibility = legacy.length === 0 || legacy.includes(id) ? AVAILABLE : HIDDEN;
      } else {
        visibility = HIDDEN;
      }
      return {
        id,
        title: String(lib.title || id),
        type: lib.type ? String(lib.type) : undefined,
        visibility,
      };
    });
  return saveCatalog(catalog);
}

// When the server cannot be reached, member pages would otherwise wait on it
// for every request; a failed build is retried after a minute.
const FAILURE_RETRY_MS = 60 * 1000;
let lastFailureAt = 0;

/** The saved catalog, built from the server if there is none yet. Never throws. */
async function ensureCatalog() {
  const saved = getCatalog();
  if (saved.length) return saved;
  if (lastFailureAt && Date.now() - lastFailureAt < FAILURE_RETRY_MS) {
    return [];
  }
  try {
    const catalog = await refreshCatalog();
    lastFailureAt = 0;
    return catalog;
  } catch (err) {
    lastFailureAt = Date.now();
    logger.warn('Could not load media server libraries; invites use the server default', {
      provider: SERVER,
      error: err && err.message,
    });
    return [];
  }
}

function setVisibility(visibility = {}) {
  const catalog = getCatalog().map((lib) => {
    const next = visibility[lib.id];
    return next === AVAILABLE || next === HIDDEN ? { ...lib, visibility: next } : lib;
  });
  return saveCatalog(catalog);
}

function selectionOf(donor) {
  const selection = donor && donor.librarySelection;
  return selection && typeof selection === 'object' ? selection : {};
}

function hasChosen(donor) {
  const selection = selectionOf(donor);
  return Boolean(
    selection.chosenAt && selection.chosenAt[SERVER] && Array.isArray(selection[SERVER])
  );
}

function picksOf(donor) {
  return hasChosen(donor) ? selectionOf(donor)[SERVER].map(String) : null;
}

function grantsOf(donor) {
  const grants = selectionOf(donor).grants;
  return new Set(grants && Array.isArray(grants[SERVER]) ? grants[SERVER].map(String) : []);
}

/**
 * True for a member who still has to choose before their first invite:
 * nothing chosen for this server, no access from before Member Hub, and no
 * invite on record.
 */
function needsLibraryChoice(donor) {
  if (!donor || hasChosen(donor) || donor.hadPreexistingAccess) {
    return false;
  }
  return listInvitesForDonor(donor.id).length === 0;
}

/**
 * needsLibraryChoice, but only when the member actually has libraries to
 * choose from: with no catalog (server unreachable, nothing available) the
 * invite proceeds with the server default instead of waiting forever.
 */
async function waitsForLibraryChoice(donor) {
  if (!needsLibraryChoice(donor)) return false;
  const catalog = await ensureCatalog();
  return catalog.some((lib) => lib.visibility === AVAILABLE);
}

/**
 * The library fields for a createInvite call. Empty when the server default
 * applies.
 */
async function inviteLibraryFields(donor) {
  const libs = await resolveMemberLibraries(donor);
  if (!libs) return {};
  return { librarySectionIds: libs };
}

async function resolveMemberLibraries(donor) {
  const catalog = await ensureCatalog();
  if (!catalog.length) return undefined;
  const inCatalog = new Set(catalog.map((lib) => lib.id));
  const defaults = catalog.filter((lib) => lib.visibility === AVAILABLE).map((lib) => lib.id);

  // Saved picks are always allowed (a library hidden after it was picked
  // stays the member's); only deleted libraries are dropped.
  const picks = (picksOf(donor) || []).filter((id) => inCatalog.has(id));
  if (picks.length) return picks;
  return defaults.length ? defaults : undefined;
}

/** The libraries a member (or, with includeHidden, the admin) can choose from. */
async function getMemberLibraryOptions(donor, { includeHidden = false } = {}) {
  const catalog = await ensureCatalog();
  const picks = picksOf(donor);
  const picked = new Set(picks || []);
  const grants = grantsOf(donor);
  return catalog
    .filter(
      (lib) =>
        includeHidden || lib.visibility === AVAILABLE || grants.has(lib.id) || picked.has(lib.id)
    )
    .map((lib) => ({
      id: lib.id,
      title: lib.title,
      type: lib.type,
      selected: picks ? picked.has(lib.id) : lib.visibility === AVAILABLE,
      grantedByAdmin: grants.has(lib.id),
      hidden: lib.visibility === HIDDEN,
    }));
}

/**
 * Saves a member's picks. Members may pick available libraries, admin grants
 * and anything they already had; the admin may pick hidden libraries too,
 * which records them as grants. Throws a 400 error for an empty or disallowed
 * selection.
 */
function saveMemberPicks(donor, ids, { byAdmin = false, chosenAt } = {}) {
  const catalog = getCatalog();
  if (!catalog.length) {
    throw badRequest('Libraries are not available yet. Try again in a moment.');
  }
  const byId = new Map(catalog.map((lib) => [lib.id, lib]));
  const clean = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id).trim()).filter(Boolean))];
  if (!clean.length) {
    throw badRequest('Choose at least one library.');
  }

  const selection = selectionOf(donor);
  const previous = new Set(picksOf(donor) || []);
  const grants = grantsOf(donor);
  clean.forEach((id) => {
    const lib = byId.get(id);
    if (!lib) {
      throw badRequest('One of those libraries is no longer on the server. Refresh and try again.');
    }
    if (!byAdmin && lib.visibility === HIDDEN && !grants.has(id) && !previous.has(id)) {
      throw badRequest('One of those libraries is not available.');
    }
  });

  const nextGrants = byAdmin
    ? clean.filter((id) => byId.get(id).visibility === HIDDEN)
    : [...grants];
  return setDonorLibrarySelection(donor.id, {
    ...selection,
    [SERVER]: clean,
    grants: { ...(selection.grants || {}), [SERVER]: nextGrants },
    chosenAt: { ...(selection.chosenAt || {}), [SERVER]: chosenAt || new Date().toISOString() },
  });
}

function countMembersByLibrary() {
  const counts = {};
  listDonorLibrarySelections().forEach((row) => {
    (picksOf(row) || []).forEach((id) => {
      counts[id] = (counts[id] || 0) + 1;
    });
  });
  return counts;
}

module.exports = {
  AVAILABLE,
  HIDDEN,
  getCatalog,
  refreshCatalog,
  ensureCatalog,
  setVisibility,
  countMembersByLibrary,
  hasChosen,
  needsLibraryChoice,
  waitsForLibraryChoice,
  inviteLibraryFields,
  resolveMemberLibraries,
  getMemberLibraryOptions,
  saveMemberPicks,
  _resetCatalogFailures: () => {
    lastFailureAt = 0;
  },
};
