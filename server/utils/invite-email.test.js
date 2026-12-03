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

const { db, createDonor, createInvite: createInviteRecord } = require('../db');
const emailService = require('../services/email');
const { emailInviteLink, isComingFromPlex } = require('./invite-email');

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

test('a brand-new member is not treated as coming from Plex', async (t) => {
  reset();
  const sent = captureEmails(t);
  const donor = createDonor({ email: 'fresh@example.com', name: 'Fresh', status: 'active' });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: 'silo-invite:1',
    inviteUrl: 'https://silo.example.com/claim#1',
    recipientEmail: donor.email,
  });
  assert.equal(isComingFromPlex(donor), false);
  assert.equal(await emailInviteLink(donor, invite), null);
  assert.equal(sent[0].comingFromPlex, false);
});

test('a member with a Plex invite on record is coming from Plex', async (t) => {
  reset();
  const sent = captureEmails(t);
  const donor = createDonor({ email: 'old@example.com', name: 'Old', status: 'active' });
  createInviteRecord({ donorId: donor.id, inviteId: 'plex-123', inviteUrl: 'https://plex.local/i', recipientEmail: donor.email });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: 'silo-invite:2',
    inviteUrl: 'https://silo.example.com/claim#2',
    recipientEmail: donor.email,
  });
  assert.equal(isComingFromPlex(donor), true);
  await emailInviteLink(donor, invite);
  assert.equal(sent[0].comingFromPlex, true);
});

test('a caller can mark a member as coming from Plex', async (t) => {
  reset();
  const sent = captureEmails(t);
  const donor = createDonor({ email: 'moved@example.com', name: 'Moved', status: 'active' });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: 'silo-invite:3',
    inviteUrl: 'https://silo.example.com/claim#3',
    recipientEmail: donor.email,
  });
  await emailInviteLink(donor, invite, { comingFromPlex: true });
  assert.equal(sent[0].comingFromPlex, true);
});
