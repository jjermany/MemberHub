'use strict';

const { recordInviteDelivery } = require('../db');

/**
 * Decides, once per invite, whether Member Hub sends its own invite email and
 * records the outcome. `sendOwnEmail` is null when the provider emails its own
 * invites (Plex). Callers keep their own logging and error handling.
 */
async function deliverInviteEmail({ inviteId, providerId, created, sendOwnEmail }) {
  if (created && created.existingAccount) {
    recordInviteDelivery(inviteId, { deliveredBy: 'none' });
    return { deliveredBy: 'none', error: null };
  }

  if (providerId === 'silo' && created && created.deliveryStatus === 'sent') {
    recordInviteDelivery(inviteId, { deliveredBy: 'server', markSent: true });
    return { deliveredBy: 'server', error: null };
  }

  if (!sendOwnEmail) {
    recordInviteDelivery(inviteId, { deliveredBy: 'server' });
    return { deliveredBy: 'server', error: null };
  }

  try {
    await sendOwnEmail();
  } catch (err) {
    const error = (err && err.message) || String(err);
    recordInviteDelivery(inviteId, { deliveredBy: 'none', error });
    return { deliveredBy: 'none', error };
  }
  recordInviteDelivery(inviteId, { deliveredBy: 'member_hub', markSent: true });
  return { deliveredBy: 'member_hub', error: null };
}

module.exports = { deliverInviteEmail };
