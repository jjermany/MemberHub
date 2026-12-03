'use strict';

/**
 * What happens when a member views or saves their library picks, shared by
 * the member dashboard (routes/customer.js) and share-link setup
 * (routes/share.js).
 *
 * Saving picks is also what creates a waiting member's first invite: the
 * member-triggered invite paths hold off until the member has chosen (see
 * member-libraries.waitsForLibraryChoice), and `inviteMemberIfReady` runs the
 * same code those paths use once they have.
 */

const mediaServer = require('./media-server');
const memberLibraries = require('./member-libraries');
const logger = require('../utils/logger');
const { getDonorById, listInvitesForDonor } = require('../db');

const PLEX_LOCKED_MESSAGE =
  'Libraries are set when your invite is created. Ask us if you need changes later.';

/** True once the member has an invite on record or had access before Member Hub. */
function hasServerAccessOrInvite(donor) {
  return Boolean(donor.hadPreexistingAccess) || listInvitesForDonor(donor.id).length > 0;
}

function serverIdentity(donor) {
  return {
    email: donor.email,
    emails: [donor.plexEmail].filter(Boolean),
    plexAccountId: donor.plexAccountId,
  };
}

/** True when the active server already has a share or account for the member. */
async function isOnServer(donor) {
  try {
    const result = await mediaServer.getCurrentPlexShares();
    return Boolean(result && result.success && mediaServer.checkDonorHasPlexShare(donor, result.shares));
  } catch (err) {
    return false;
  }
}

/**
 * Creates the member's invite if they are entitled to one and do not have
 * one. Never throws: failures are logged and reported in the result.
 */
async function inviteMemberIfReady(donor) {
  if (!donor) return { invited: false, reason: 'not_found' };
  const before = listInvitesForDonor(donor.id).length;
  try {
    // Required lazily: the route modules require this one.
    if (donor.courtesyAccess) {
      const { ensureCourtesyPlexAccess } = require('../routes/customer');
      const invite = await ensureCourtesyPlexAccess(donor);
      return { invited: Boolean(invite) };
    }
    if (String(donor.status || '').toLowerCase() === 'active') {
      const { ensureInviteForActiveDonor } = require('../routes/webhook');
      await ensureInviteForActiveDonor(donor);
      return { invited: listInvitesForDonor(donor.id).length > before };
    }
    return { invited: false, reason: 'not_entitled' };
  } catch (err) {
    logger.warn('Could not create the invite after the member chose libraries', {
      donorId: donor.id,
      error: err && err.message,
    });
    return { invited: false, reason: 'invite_failed' };
  }
}

/**
 * Members who were on Silo before this feature have no stored picks. Their
 * current Silo libraries become their picks the first time they look, so the
 * portal shows what they really have.
 */
async function adoptCurrentSiloLibraries(donor, providerId) {
  if (
    providerId !== 'silo' ||
    memberLibraries.hasChosen(donor, providerId) ||
    !hasServerAccessOrInvite(donor)
  ) {
    return donor;
  }
  try {
    const provider = mediaServer.getProviderById('silo');
    const current = await provider.getUserLibraries(serverIdentity(donor));
    if (current === undefined) return donor; // no account yet
    const catalog = await memberLibraries.ensureCatalog(providerId);
    const known = new Set(catalog.map((lib) => lib.id));
    const ids = current === null ? catalog.map((lib) => lib.id) : current.filter((id) => known.has(id));
    if (!ids.length) return donor;
    return memberLibraries.saveMemberPicks(donor, providerId, ids, { adopt: true });
  } catch (err) {
    logger.warn('Could not read the member’s current Silo libraries', {
      donorId: donor.id,
      error: err && err.message,
    });
    return donor;
  }
}

/** The member's library view: { provider, canChangeLater, needsChoice, locked, options }. */
async function getLibraryView(donorInput) {
  const providerId = mediaServer.getProviderId();
  let donor = getDonorById(donorInput.id) || donorInput;
  donor = await adoptCurrentSiloLibraries(donor, providerId);
  const canChangeLater = mediaServer.canChangeLibrariesLater(providerId);
  const options = await memberLibraries.getMemberLibraryOptions(donor, providerId);
  return {
    provider: providerId,
    canChangeLater,
    needsChoice: await memberLibraries.waitsForLibraryChoice(donor, providerId),
    locked: !canChangeLater && hasServerAccessOrInvite(donor),
    chosen: memberLibraries.hasChosen(donor, providerId),
    options,
  };
}

/** The small summary embedded in dashboard and share responses. */
async function getLibrarySummary(donor) {
  const providerId = mediaServer.getProviderId();
  try {
    return {
      needsChoice: await memberLibraries.waitsForLibraryChoice(donor, providerId),
      canChangeLater: mediaServer.canChangeLibrariesLater(providerId),
    };
  } catch (err) {
    return { needsChoice: false, canChangeLater: mediaServer.canChangeLibrariesLater(providerId) };
  }
}

/**
 * getLibrarySummary from the saved catalog only, for synchronous response
 * builders. The invite gate builds a missing catalog itself, so a member who
 * is being held back always has one to choose from by the time this runs.
 */
function getLibrarySummarySync(donor) {
  const providerId = mediaServer.getProviderId();
  const needsChoice =
    memberLibraries.needsLibraryChoice(donor, providerId) &&
    memberLibraries.getCatalog(providerId).some((lib) => lib.visibility === memberLibraries.AVAILABLE);
  return { needsChoice, canChangeLater: mediaServer.canChangeLibrariesLater(providerId) };
}

/**
 * Saves a member's picks and acts on them. Returns { status, body } for the
 * route to send: 400 invalid picks, 409 Plex libraries already fixed or a
 * Silo administrator account, 502 Silo unreachable (picks still saved).
 */
async function updateMemberLibraries(donorInput, libraryIds) {
  const providerId = mediaServer.getProviderId();
  const donor = getDonorById(donorInput.id) || donorInput;
  const canChangeLater = mediaServer.canChangeLibrariesLater(providerId);
  const existingAccess = hasServerAccessOrInvite(donor);

  if (existingAccess && !canChangeLater) {
    return { status: 409, body: { error: PLEX_LOCKED_MESSAGE } };
  }

  let saved;
  try {
    saved = memberLibraries.saveMemberPicks(donor, providerId, libraryIds);
  } catch (err) {
    if (err.statusCode === 400) return { status: 400, body: { error: err.message } };
    throw err;
  }

  let applied = false;
  let invited = false;
  let message = 'Saved.';
  if (existingAccess) {
    try {
      const result = await mediaServer
        .getProviderById(providerId)
        .setUserLibraries(serverIdentity(saved), saved.librarySelection[providerId]);
      if (result.success) {
        applied = true;
        message = 'Updated. Changes show up in Silo within a minute.';
      } else if (result.notManaged) {
        return { status: 409, body: { error: 'This account is managed in Silo directly; ask us to change its libraries.' } };
      } else {
        message =
          'Saved. If you have not accepted your invite yet, save again after you accept it so these apply.';
      }
    } catch (err) {
      logger.warn('Could not update the member’s Silo libraries', {
        donorId: saved.id,
        error: err && err.message,
      });
      return {
        status: 502,
        body: { error: 'Saved, but Silo could not be reached. Save again in a moment to apply it.' },
      };
    }
  } else {
    const result = await inviteMemberIfReady(saved);
    invited = result.invited;
    if (invited) {
      message = 'Saved. Your invite is on its way.';
    } else if (result.reason === 'invite_failed') {
      message = 'Saved, but your invite could not be created just now. Contact us if it does not arrive.';
    }
  }

  const options = await memberLibraries.getMemberLibraryOptions(saved, providerId);
  return { status: 200, body: { options, applied, invited, message } };
}

module.exports = {
  inviteMemberIfReady,
  isOnServer,
  getLibraryView,
  getLibrarySummary,
  getLibrarySummarySync,
  updateMemberLibraries,
  hasServerAccessOrInvite,
  serverIdentity,
  PLEX_LOCKED_MESSAGE,
};
