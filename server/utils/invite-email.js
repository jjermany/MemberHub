'use strict';

const emailService = require('../services/email');
const { markInviteEmailSent, listInvitesForDonor } = require('../db');
const { comingFromPlex } = require('./silo-welcome');

/**
 * True when the member had Plex access with us before, so their Silo welcome
 * says we're migrating rather than explaining Silo from scratch.
 */
function isComingFromPlex(donor) {
  if (!donor) return false;
  return comingFromPlex(donor, donor.id ? listInvitesForDonor(donor.id) : []);
}

/**
 * Emails a member their invite link and records the send. Returns null on
 * success or the error message, so bulk callers can report failures per
 * member instead of aborting. Pass `comingFromPlex: true` when the caller
 * knows the member is moving over from Plex.
 */
async function emailInviteLink(donor, invite, options = {}) {
  try {
    await emailService.sendInviteEmail({
      to: invite.recipientEmail || donor.email,
      username: invite.recipientEmail || donor.email,
      inviteUrl: invite.inviteUrl,
      name: donor.name,
      subscriptionId: donor.subscriptionId,
      comingFromPlex: Boolean(options.comingFromPlex) || isComingFromPlex(donor),
    });
    markInviteEmailSent(invite.id);
    return null;
  } catch (err) {
    return (err && err.message) || 'Failed to send invite email';
  }
}

module.exports = { emailInviteLink, isComingFromPlex };
