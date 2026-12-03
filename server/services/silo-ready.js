'use strict';

/**
 * Sends the "You're all set on Silo" email once a member has created their
 * Silo account from their invite.
 *
 * Silo makes the invited address the account's username and the member
 * chooses only the password, so Member Hub never holds credentials to send.
 * This email repeats what to type: the server address, their username, and
 * where to get the apps.
 *
 * Runs on a timer (index.js). Only Silo invites from the last 30 days that
 * have not had the email are checked; invites recorded before this email
 * existed are marked sent when the column is added (db.js). A failed send is
 * retried on the next run.
 */

const mediaServer = require('./media-server');
const silo = require('./silo');
const emailService = require('./email');
const logger = require('../utils/logger');
const { hasAccessEntitlement } = require('../utils/donor-entitlements');
const {
  getDonorById,
  listInvitesAwaitingReadyEmail,
  markInviteReadyEmailSent,
  logEvent,
} = require('../db');

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

let running = false;

async function processSiloReadyEmails() {
  if (running || mediaServer.getProviderId() !== 'silo') {
    return { sent: 0 };
  }
  running = true;
  try {
    const invites = listInvitesAwaitingReadyEmail();
    if (!invites.length) {
      return { sent: 0 };
    }

    let shares;
    try {
      const result = await silo.getCurrentPlexShares();
      if (!result || !result.success) return { sent: 0 };
      shares = result.shares || [];
    } catch (err) {
      logger.warn('Could not check Silo accounts for ready emails', { error: err && err.message });
      return { sent: 0 };
    }
    const accounts = new Set(
      shares
        .filter((share) => share && !share.pending)
        .flatMap((share) => (Array.isArray(share.emails) ? share.emails : []))
        .map(normalizeEmail)
    );

    let sent = 0;
    for (const invite of invites) {
      const donor = getDonorById(invite.donorId);
      if (!donor || !hasAccessEntitlement(donor)) continue;
      const username = invite.recipientEmail || donor.email;
      if (!username || !accounts.has(normalizeEmail(username))) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        await emailService.sendSiloReadyEmail({ to: username, name: donor.name, username });
        markInviteReadyEmailSent(invite.id);
        logEvent('silo.ready_email.sent', { donorId: donor.id, inviteId: invite.id });
        sent += 1;
      } catch (err) {
        logger.warn('Could not send the Silo ready email; will retry', {
          donorId: donor.id,
          error: err && err.message,
        });
      }
    }
    return { sent };
  } finally {
    running = false;
  }
}

module.exports = { processSiloReadyEmails };
