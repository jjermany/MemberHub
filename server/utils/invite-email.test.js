process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-invite-email-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { db, createDonor, createInvite: createInviteRecord, getInviteById } = require('../db');
const emailService = require('../services/email');
const { emailInviteLink } = require('./invite-email');

function reset() {
  db.exec('DELETE FROM invites; DELETE FROM events; DELETE FROM donors;');
}

function captureEmails(t) {
  const sent = [];
  const original = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async (args) => sent.push(args);
  t.after(() => {
    emailService.sendInviteEmail = original;
  });
  return sent;
}

test('emails the member their invite link and marks it sent', async (t) => {
  reset();
  const sent = captureEmails(t);
  const donor = createDonor({ email: 'fresh@example.com', name: 'Fresh', status: 'active' });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: 'plex-invite:1',
    inviteUrl: 'https://plex.example.com/claim#1',
    recipientEmail: donor.email,
  });
  assert.equal(await emailInviteLink(donor, invite), null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, donor.email);
  assert.equal(sent[0].inviteUrl, 'https://plex.example.com/claim#1');
  assert.equal('comingFromPlex' in sent[0], false);
  assert.ok(getInviteById(invite.id).emailSentAt);
});
