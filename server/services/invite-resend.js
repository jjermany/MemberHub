'use strict';

/**
 * Resends a member's Silo invite. Silo is asked what state the invitation is
 * in first, so a pending invite gets a fresh link, an accepted one sends
 * nothing, and an expired or missing one is re-issued. Every email goes
 * through deliverInviteEmail, so a member gets exactly one: Silo's or ours.
 */

const silo = require('./silo');
const mediaServer = require('./media-server');
const memberLibraries = require('./member-libraries');
const {
  updateInviteLink,
  createInvite: createInviteRecord,
  revokeInvite,
  getLatestActiveInviteForDonor,
  recordInviteDelivery,
  logEvent,
} = require('../db');
const { deliverInviteEmail } = require('../utils/invite-delivery');
const { emailInviteLinkOrThrow } = require('../utils/invite-email');
const { hasAccessEntitlement } = require('../utils/donor-entitlements');
const logger = require('../utils/logger');

function result(outcome, { deliveredBy = null, error = null, email = null } = {}) {
  return { outcome, deliveredBy, error, email };
}

function unreachable(donor, err) {
  logger.warn('Could not resend Silo invite', {
    donorId: donor.id,
    error: err && err.message,
  });
  return result('unreachable');
}

function recipientOf(donor, invite) {
  return invite.recipientEmail || donor.email;
}

async function resendPending(donor, invite) {
  let resent;
  try {
    resent = await silo.resendInvite(invite.plexInviteId);
  } catch (err) {
    return unreachable(donor, err);
  }
  if (!resent || !resent.hasClaimLink) {
    return unreachable(donor, new Error('Silo returned no claim link'));
  }

  // The email must carry Silo's new link, never the stored one.
  const updated = updateInviteLink(invite.id, {
    inviteUrl: resent.inviteUrl,
    expiresAt: resent.expiresAt,
  });
  const delivery = await deliverInviteEmail({
    inviteId: updated.id,
    providerId: 'silo',
    created: resent,
    sendOwnEmail: () =>
      emailInviteLinkOrThrow(donor, updated, { serverLabel: 'Silo' }),
  });
  return result('resent', { ...delivery, email: recipientOf(donor, updated) });
}

async function reissue(donor, invite, actor) {
  if (actor === 'member' && !hasAccessEntitlement(donor)) {
    return result('not_eligible');
  }

  const providerId = mediaServer.getProviderId();
  const email = recipientOf(donor, invite);
  let created;
  try {
    const libraryFields = await memberLibraries.inviteLibraryFields(donor, providerId);
    created = await mediaServer.createInvite({
      email,
      friendlyName: donor.name || email,
      ...libraryFields,
    });
  } catch (err) {
    return unreachable(donor, err);
  }

  // Revoked only once the new invitation exists, so a failure changes nothing.
  revokeInvite(invite.id);
  const record = createInviteRecord({
    donorId: donor.id,
    inviteId: created && created.inviteId,
    inviteUrl: created && created.inviteUrl,
    inviteStatus: created && created.status,
    invitedAt: created && created.invitedAt,
    sharedLibraries: created && created.sharedLibraries,
    note: 'Re-issued invite',
    recipientEmail: email,
    plexEmail: email,
    createdBy: actor === 'admin' ? 'admin' : 'subscriber',
    expiresAt: (created && created.expiresAt) || null,
  });
  // Without a claim link the email would only point at the server root. If
  // Silo emailed the member its own link that is fine; otherwise send nothing.
  if (
    providerId === 'silo' &&
    created &&
    created.hasClaimLink === false &&
    created.deliveryStatus !== 'sent'
  ) {
    const error = 'Silo returned no invite link to email';
    recordInviteDelivery(record.id, { deliveredBy: 'none', error });
    return { ...result('reissued', { deliveredBy: 'none', error, email }), inviteId: record.id };
  }

  const delivery = await deliverInviteEmail({
    inviteId: record.id,
    providerId,
    created,
    sendOwnEmail: mediaServer.sendsOwnInviteEmail(providerId)
      ? null
      : () =>
          emailInviteLinkOrThrow(donor, record, {
            serverLabel: mediaServer.getProviderInfo().label,
          }),
  });
  return { ...result('reissued', { ...delivery, email }), inviteId: record.id };
}

/**
 * `actor` is 'admin' or 'member'. Members cannot revive an invitation an
 * admin revoked, and cannot get a new one once their access has ended.
 */
async function resendSiloInvite(donor, { actor } = {}) {
  if (actor !== 'admin' && actor !== 'member') {
    throw new Error(`Unknown invite resend actor: ${actor}`);
  }
  const invite = getLatestActiveInviteForDonor(donor.id);
  if (!invite || !silo.isSiloInviteId(invite.plexInviteId)) {
    return result('no_invite');
  }

  let state;
  try {
    state = await silo.getInvitation(invite.plexInviteId);
  } catch (err) {
    return unreachable(donor, err);
  }

  let outcome;
  // A null state means Silo no longer has the invitation; a state without a
  // recognised status is treated as unreachable below.
  const gone = state === null || state === undefined;
  const status = gone ? null : state.status;
  if (status === 'pending') {
    outcome = await resendPending(donor, invite);
  } else if (status === 'accepted') {
    return result('already_has_access');
  } else if (status === 'revoked' && actor !== 'admin') {
    return result('revoked');
  } else if (gone || status === 'expired' || status === 'revoked') {
    outcome = await reissue(donor, invite, actor);
  } else {
    return unreachable(donor, new Error(`Unexpected Silo invitation status: ${status}`));
  }

  if (outcome.outcome === 'resent' || outcome.outcome === 'reissued') {
    logEvent('invite.resent', {
      donorId: donor.id,
      inviteId: outcome.inviteId || invite.id,
      actor,
      outcome: outcome.outcome,
      deliveredBy: outcome.deliveredBy,
    });
  }
  const { inviteId, ...publicResult } = outcome;
  return publicResult;
}

module.exports = { resendSiloInvite };
