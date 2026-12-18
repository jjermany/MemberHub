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

/** The member's library view: { provider, canChangeLater, needsChoice, locked, options }. */
async function getLibraryView(donorInput) {
  const providerId = mediaServer.getProviderId();
  const donor = getDonorById(donorInput.id) || donorInput;
  const options = await memberLibraries.getMemberLibraryOptions(donor, providerId);
  return {
    provider: providerId,
    canChangeLater: false,
    needsChoice: await memberLibraries.waitsForLibraryChoice(donor, providerId),
    locked: hasServerAccessOrInvite(donor),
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
      canChangeLater: false,
    };
  } catch (err) {
    return { needsChoice: false, canChangeLater: false };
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
  return { needsChoice, canChangeLater: false };
}

/**
 * Saves a member's picks and acts on them. Returns { status, body } for the
 * route to send: 400 invalid picks, 409 libraries already fixed because the
 * member has an invite or access.
 */
async function updateMemberLibraries(donorInput, libraryIds) {
  const providerId = mediaServer.getProviderId();
  const donor = getDonorById(donorInput.id) || donorInput;

  if (hasServerAccessOrInvite(donor)) {
    return { status: 409, body: { error: PLEX_LOCKED_MESSAGE } };
  }

  let saved;
  try {
    saved = memberLibraries.saveMemberPicks(donor, providerId, libraryIds);
  } catch (err) {
    if (err.statusCode === 400) return { status: 400, body: { error: err.message } };
    throw err;
  }

  const result = await inviteMemberIfReady(saved);
  const invited = result.invited;
  let message = 'Saved.';
  if (invited) {
    message = 'Saved. Your invite is on its way.';
  } else if (result.reason === 'invite_failed') {
    message = 'Saved, but your invite could not be created just now. Contact us if it does not arrive.';
  }

  const options = await memberLibraries.getMemberLibraryOptions(saved, providerId);
  return { status: 200, body: { options, applied: false, invited, message } };
}

module.exports = {
  inviteMemberIfReady,
  isOnServer,
  getLibraryView,
  getLibrarySummary,
  getLibrarySummarySync,
  updateMemberLibraries,
  hasServerAccessOrInvite,
  PLEX_LOCKED_MESSAGE,
};
