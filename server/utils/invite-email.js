'use strict';

const emailService = require('../services/email');
const { markInviteEmailSent } = require('../db');

/**
 * Emails a member their invite link and records the send. Returns null on
 * success or the error message, so bulk callers can report failures per
 * member instead of aborting.
 */
async function emailInviteLink(donor, invite) {
  try {
    await emailService.sendInviteEmail({
      to: invite.recipientEmail || donor.email,
      username: invite.recipientEmail || donor.email,
      inviteUrl: invite.inviteUrl,
      name: donor.name,
      subscriptionId: donor.subscriptionId,
    });
    markInviteEmailSent(invite.id);
    return null;
  } catch (err) {
    return (err && err.message) || 'Failed to send invite email';
  }
}

module.exports = { emailInviteLink };
