'use strict';

/**
 * Which media libraries each member gets.
 *
 * The admin keeps a catalog per media server (settings `plex.libraryCatalog`,
 * `silo.libraryCatalog`): every library on the server, marked `available`
 * (members may choose it) or `hidden` (members never see it). Members pick
 * from the available ones; the picks are stored on the donor row:
 *
 *   {
 *     plex: ['1', '3'], silo: ['lib_a'],          // picks per server
 *     grants: { silo: ['lib_x'] },                // hidden libraries the admin gave them
 *     chosenAt: { plex: ISO, silo: ISO },         // set once a pick was saved
 *   }
 *
 * `resolveMemberLibraries` turns that into the ids every invite path sends.
 * It never returns an empty list: `undefined` means "let the server use its
 * own default", which is what invites did before this feature.
 */

const mediaServer = require('./media-server');
const settingsStore = require('../state/settings');
const logger = require('../utils/logger');
const {
  listInvitesForDonor,
  setDonorLibrarySelection,
  listDonorLibrarySelections,
} = require('../db');

const AVAILABLE = 'available';
const HIDDEN = 'hidden';

// The old "libraries shared with new subscribers" setting, read only to build
// the first catalog.
const LEGACY_DEFAULT_KEYS = { plex: 'librarySectionIds', silo: 'libraryIds' };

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

function getCatalog(providerId) {
  if (!LEGACY_DEFAULT_KEYS[providerId]) return [];
  return parseCatalog(settingsStore.getGroup(providerId).libraryCatalog);
}

function saveCatalog(providerId, catalog) {
  settingsStore.updateGroup(providerId, { libraryCatalog: JSON.stringify(catalog) });
  return catalog;
}

function legacyDefaultIds(providerId) {
  const raw = settingsStore.getGroup(providerId)[LEGACY_DEFAULT_KEYS[providerId]];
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
async function refreshCatalog(providerId) {
  const provider = mediaServer.getProviderById(providerId);
  if (!provider || typeof provider.listLibraries !== 'function') {
    throw new Error(`Unknown media server: ${providerId}`);
  }
  const live = await provider.listLibraries();
  const existing = getCatalog(providerId);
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
      : legacyDefaultIds(providerId);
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
  return saveCatalog(providerId, catalog);
}

// When the server cannot be reached, member pages would otherwise wait on it
// for every request; a failed build is retried after a minute.
const FAILURE_RETRY_MS = 60 * 1000;
const lastFailureAt = {};

/** The saved catalog, built from the server if there is none yet. Never throws. */
async function ensureCatalog(providerId) {
  const saved = getCatalog(providerId);
  if (saved.length) return saved;
  if (lastFailureAt[providerId] && Date.now() - lastFailureAt[providerId] < FAILURE_RETRY_MS) {
    return [];
  }
  try {
    const catalog = await refreshCatalog(providerId);
    delete lastFailureAt[providerId];
    return catalog;
  } catch (err) {
    lastFailureAt[providerId] = Date.now();
    logger.warn('Could not load media server libraries; invites use the server default', {
      provider: providerId,
      error: err && err.message,
    });
    return [];
  }
}

function setVisibility(providerId, visibility = {}) {
  const catalog = getCatalog(providerId).map((lib) => {
    const next = visibility[lib.id];
    return next === AVAILABLE || next === HIDDEN ? { ...lib, visibility: next } : lib;
  });
  return saveCatalog(providerId, catalog);
}

function selectionOf(donor) {
  const selection = donor && donor.librarySelection;
  return selection && typeof selection === 'object' ? selection : {};
}

function hasChosen(donor, providerId) {
  const selection = selectionOf(donor);
  return Boolean(
    selection.chosenAt && selection.chosenAt[providerId] && Array.isArray(selection[providerId])
  );
}

function picksOf(donor, providerId) {
  return hasChosen(donor, providerId) ? selectionOf(donor)[providerId].map(String) : null;
}

function grantsOf(donor, providerId) {
  const grants = selectionOf(donor).grants;
  return new Set(grants && Array.isArray(grants[providerId]) ? grants[providerId].map(String) : []);
}

/**
 * True for a member who still has to choose before their first invite:
 * nothing chosen for this server, no access from before Member Hub, and no
 * invite on record.
 */
function needsLibraryChoice(donor, providerId) {
  if (!donor || hasChosen(donor, providerId) || donor.hadPreexistingAccess) {
    return false;
  }
  return listInvitesForDonor(donor.id).length === 0;
}

/**
 * needsLibraryChoice, but only when the member actually has libraries to
 * choose from: with no catalog (server unreachable, nothing available) the
 * invite proceeds with the server default instead of waiting forever.
 */
async function waitsForLibraryChoice(donor, providerId) {
  if (!needsLibraryChoice(donor, providerId)) return false;
  const catalog = await ensureCatalog(providerId);
  return catalog.some((lib) => lib.visibility === AVAILABLE);
}

/**
 * The library fields for a createInvite call. Plex reads librarySectionIds
 * and Silo reads libraryIds; both get the same ids. Empty when the server
 * default applies.
 */
async function inviteLibraryFields(donor, providerId) {
  const libs = await resolveMemberLibraries(donor, providerId);
  if (!libs) return {};
  const fields = { librarySectionIds: libs, libraryIds: libs };
  // Defaults are for new invites only: an existing account of a member who
  // never chose keeps the libraries it has.
  if (!hasChosen(donor, providerId)) fields.keepAccountLibraries = true;
  return fields;
}

async function resolveMemberLibraries(donor, providerId) {
  const catalog = await ensureCatalog(providerId);
  if (!catalog.length) return undefined;
  const inCatalog = new Set(catalog.map((lib) => lib.id));
  const defaults = catalog.filter((lib) => lib.visibility === AVAILABLE).map((lib) => lib.id);

  // Saved picks are always allowed (a library hidden after it was picked
  // stays the member's); only deleted libraries are dropped.
  const picks = (picksOf(donor, providerId) || []).filter((id) => inCatalog.has(id));
  if (picks.length) return picks;
  return defaults.length ? defaults : undefined;
}

/** The libraries a member (or, with includeHidden, the admin) can choose from. */
async function getMemberLibraryOptions(donor, providerId, { includeHidden = false } = {}) {
  const catalog = await ensureCatalog(providerId);
  const picks = picksOf(donor, providerId);
  const picked = new Set(picks || []);
  const grants = grantsOf(donor, providerId);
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
 * Saves a member's picks for one server. Members may pick available
 * libraries, admin grants and anything they already had; the admin may pick
 * hidden libraries too, which records them as grants. `adopt` stores
 * libraries the member already has on the server as-is (no grant changes).
 * Throws a 400 error for an empty or disallowed selection.
 */
function saveMemberPicks(donor, providerId, ids, { byAdmin = false, adopt = false, chosenAt } = {}) {
  const catalog = getCatalog(providerId);
  if (!catalog.length) {
    throw badRequest('Libraries are not available yet. Try again in a moment.');
  }
  const byId = new Map(catalog.map((lib) => [lib.id, lib]));
  const clean = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id).trim()).filter(Boolean))];
  if (!clean.length) {
    throw badRequest('Choose at least one library.');
  }

  const selection = selectionOf(donor);
  const previous = new Set(picksOf(donor, providerId) || []);
  const grants = grantsOf(donor, providerId);
  clean.forEach((id) => {
    const lib = byId.get(id);
    if (!lib) {
      throw badRequest('One of those libraries is no longer on the server. Refresh and try again.');
    }
    if (!byAdmin && !adopt && lib.visibility === HIDDEN && !grants.has(id) && !previous.has(id)) {
      throw badRequest('One of those libraries is not available.');
    }
  });

  const nextGrants = byAdmin
    ? clean.filter((id) => byId.get(id).visibility === HIDDEN)
    : [...grants];
  return setDonorLibrarySelection(donor.id, {
    ...selection,
    [providerId]: clean,
    grants: { ...(selection.grants || {}), [providerId]: nextGrants },
    chosenAt: { ...(selection.chosenAt || {}), [providerId]: chosenAt || new Date().toISOString() },
  });
}

function countMembersByLibrary(providerId) {
  const counts = {};
  listDonorLibrarySelections().forEach((row) => {
    (picksOf(row, providerId) || []).forEach((id) => {
      counts[id] = (counts[id] || 0) + 1;
    });
  });
  return counts;
}

/** Maps a member's picks on one server to the other's ids by library title. */
function mapPicks(donor, fromId, toId) {
  const picks = picksOf(donor, fromId);
  if (!picks) return [];
  const fromTitles = new Map(getCatalog(fromId).map((lib) => [lib.id, lib.title.toLowerCase()]));
  const toByTitle = new Map(getCatalog(toId).map((lib) => [lib.title.toLowerCase(), lib.id]));
  const mapped = picks
    .map((id) => toByTitle.get(fromTitles.get(id)))
    .filter(Boolean);
  return [...new Set(mapped)];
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
  mapPicks,
  _resetCatalogFailures: () => {
    Object.keys(lastFailureAt).forEach((key) => delete lastFailureAt[key]);
  },
};
