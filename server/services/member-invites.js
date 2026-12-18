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

const plexService = require('./plex');
const memberLibraries = require('./member-libraries');
const logger = require('../utils/logger');
const { getDonorById, listInvitesForDonor } = require('../db');

const PLEX_LOCKED_MESSAGE =
  'Libraries are set when your invite is created. Ask us if you need changes later.';

/** True once the member has an invite on record or had access before Member Hub. */
function hasServerAccessOrInvite(donor) {
  return Boolean(donor.hadPreexistingAccess) || listInvitesForDonor(donor.id).length > 0;
}

/** True when the Plex server already shares libraries with the member. */
async function isOnServer(donor) {
  try {
    const result = await plexService.getCurrentPlexShares();
    return Boolean(result && result.success && plexService.checkDonorHasPlexShare(donor, result.shares));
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

/** The member's library view: { provider, needsChoice, locked, chosen, options }. */
async function getLibraryView(donorInput) {
  const donor = getDonorById(donorInput.id) || donorInput;
  const options = await memberLibraries.getMemberLibraryOptions(donor);
  return {
    provider: 'plex',
    needsChoice: await memberLibraries.waitsForLibraryChoice(donor),
    locked: hasServerAccessOrInvite(donor),
    chosen: memberLibraries.hasChosen(donor),
    options,
  };
}

/** The small summary embedded in dashboard and share responses. */
async function getLibrarySummary(donor) {
  try {
    return { needsChoice: await memberLibraries.waitsForLibraryChoice(donor) };
  } catch (err) {
    return { needsChoice: false };
  }
}

/**
 * getLibrarySummary from the saved catalog only, for synchronous response
 * builders. The invite gate builds a missing catalog itself, so a member who
 * is being held back always has one to choose from by the time this runs.
 */
function getLibrarySummarySync(donor) {
  const needsChoice =
    memberLibraries.needsLibraryChoice(donor) &&
    memberLibraries.getCatalog().some((lib) => lib.visibility === memberLibraries.AVAILABLE);
  return { needsChoice };
}

/**
 * Saves a member's picks and acts on them. Returns { status, body } for the
 * route to send: 400 invalid picks, 409 libraries already fixed because the
 * member has an invite or access.
 */
async function updateMemberLibraries(donorInput, libraryIds) {
  const donor = getDonorById(donorInput.id) || donorInput;

  if (hasServerAccessOrInvite(donor)) {
    return { status: 409, body: { error: PLEX_LOCKED_MESSAGE } };
  }

  let saved;
  try {
    saved = memberLibraries.saveMemberPicks(donor, libraryIds);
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

  const options = await memberLibraries.getMemberLibraryOptions(saved);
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
