process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-silo-ready-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { db, createDonor, createInvite, getInviteById, revokeInvite } = require('../db');
const settingsStore = require('../state/settings');
const silo = require('./silo');
const emailService = require('./email');
const siloReady = require('./silo-ready');

function resetDatabase() {
  db.exec('DELETE FROM invites; DELETE FROM events; DELETE FROM settings; DELETE FROM donors;');
}

function stub(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setup(t, { accounts = [], pending = [] } = {}) {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  stub(t, silo, 'getCurrentPlexShares', async () => ({
    success: true,
    shares: [
      ...accounts.map((email) => ({ emails: [email], pending: false })),
      ...pending.map((email) => ({ emails: [email], pending: true })),
    ],
  }));
  const sent = [];
  stub(t, emailService, 'sendSiloReadyEmail', async (args) => {
    sent.push(args);
  });
  return sent;
}

function siloInvite(donor, recipientEmail = donor.email) {
  return createInvite({ donorId: donor.id, inviteId: `silo-invite:${donor.id}`, inviteUrl: 'https://silo.example.com/invite#t', recipientEmail });
}

test('a member who created their Silo account gets the ready email once', async (t) => {
  const sent = setup(t, { accounts: ['jo@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', name: 'Jo', status: 'active' });
  const invite = siloInvite(donor);

  const first = await siloReady.processSiloReadyEmails();
  assert.equal(first.sent, 1);
  assert.deepEqual(sent, [{ to: 'jo@example.com', name: 'Jo', username: 'jo@example.com', comingFromPlex: false }]);
  assert.ok(getInviteById(invite.id).readyEmailSentAt);

  const second = await siloReady.processSiloReadyEmails();
  assert.equal(second.sent, 0);
  assert.equal(sent.length, 1);
});

test('the username is the invited address and the email goes to the contact address', async (t) => {
  const sent = setup(t, { accounts: ['jo.plex@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', name: 'Jo', status: 'active' });
  siloInvite(donor, 'jo.plex@example.com');

  await siloReady.processSiloReadyEmails();
  assert.deepEqual(sent, [{ to: 'jo@example.com', name: 'Jo', username: 'jo.plex@example.com', comingFromPlex: false }]);
});

test('a member with two waiting invites gets one email and both are marked', async (t) => {
  const sent = setup(t, { accounts: ['jo@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', name: 'Jo', status: 'active' });
  const first = siloInvite(donor);
  const second = createInvite({ donorId: donor.id, inviteId: 'silo-invite:99', inviteUrl: 'https://silo.example.com/invite#u', recipientEmail: donor.email });

  assert.equal((await siloReady.processSiloReadyEmails()).sent, 1);
  assert.equal(sent.length, 1);
  assert.ok(getInviteById(first.id).readyEmailSentAt);
  assert.ok(getInviteById(second.id).readyEmailSentAt);
});

test('members who have not accepted yet, revoked invites, and lapsed members are not emailed', async (t) => {
  const sent = setup(t, { accounts: ['revoked@example.com', 'gone@example.com'], pending: ['waiting@example.com'] });
  siloInvite(createDonor({ email: 'waiting@example.com', status: 'active' }));
  revokeInvite(siloInvite(createDonor({ email: 'revoked@example.com', status: 'active' })).id);
  siloInvite(createDonor({ email: 'gone@example.com', status: 'cancelled' }));

  const result = await siloReady.processSiloReadyEmails();
  assert.equal(result.sent, 0);
  assert.equal(sent.length, 0);
});

test('Plex invites are ignored and nothing runs while Plex is active', async (t) => {
  const sent = setup(t, { accounts: ['jo@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', status: 'active' });
  createInvite({ donorId: donor.id, inviteId: 'plex-123', recipientEmail: donor.email });
  assert.equal((await siloReady.processSiloReadyEmails()).sent, 0);

  siloInvite(donor);
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  assert.equal((await siloReady.processSiloReadyEmails()).sent, 0);
  assert.equal(sent.length, 0);
});

test('a failed send is retried on the next check', async (t) => {
  setup(t, { accounts: ['jo@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', status: 'active' });
  const invite = siloInvite(donor);
  let calls = 0;
  stub(t, emailService, 'sendSiloReadyEmail', async () => {
    calls += 1;
    if (calls === 1) throw new Error('SMTP down');
  });

  assert.equal((await siloReady.processSiloReadyEmails()).sent, 0);
  assert.equal(getInviteById(invite.id).readyEmailSentAt, null);
  assert.equal((await siloReady.processSiloReadyEmails()).sent, 1);
});

test('when Silo cannot be read nothing is marked', async (t) => {
  setup(t);
  stub(t, silo, 'getCurrentPlexShares', async () => {
    throw new Error('ECONNREFUSED');
  });
  const invite = siloInvite(createDonor({ email: 'jo@example.com', status: 'active' }));
  assert.equal((await siloReady.processSiloReadyEmails()).sent, 0);
  assert.equal(getInviteById(invite.id).readyEmailSentAt, null);
});

test('ready email knows the member came from Plex', async (t) => {
  const sent = setup(t, { accounts: ['jo@example.com'] });
  const donor = createDonor({ email: 'jo@example.com', name: 'Jo', status: 'active' });
  createInvite({ donorId: donor.id, inviteId: 'plex-123', recipientEmail: donor.email });
  siloInvite(donor);

  assert.equal((await siloReady.processSiloReadyEmails()).sent, 1);
  assert.equal(sent[0].comingFromPlex, true);
});
