process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-move-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { db, createDonor, listInvitesForDonor } = require('../db');
const settingsStore = require('../state/settings');
const silo = require('./silo');
const plex = require('./plex');
const emailService = require('./email');
const mediaMigration = require('./media-migration');

function resetDatabase() {
  db.exec(`
    DELETE FROM invites;
    DELETE FROM events;
    DELETE FROM settings;
    DELETE FROM donors;
  `);
}

function stub(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

/** A fake server whose members are the given emails (pending ones flagged). */
function fakeServer(t, provider, { members = [], pending = [], fail = false } = {}) {
  stub(t, provider, 'isConfigured', () => true);
  stub(t, provider, 'listUsers', async () => {
    if (fail) throw new Error('connect ECONNREFUSED');
    return members.map((email) => ({ email }));
  });
  stub(t, provider, 'getCurrentPlexShares', async () => ({
    success: true,
    shares: [
      ...members.map((email) => ({ emails: [email], userIds: [], pending: false })),
      ...pending.map((email) => ({ emails: [email], userIds: [], pending: true })),
    ],
  }));
}

function seedMembers() {
  return {
    newMember: createDonor({ email: 'new@example.com', name: 'New', status: 'active' }),
    onSilo: createDonor({ email: 'there@example.com', name: 'There', status: 'active' }),
    invited: createDonor({ email: 'invited@example.com', name: 'Invited', status: 'active' }),
    cancelled: createDonor({ email: 'gone@example.com', name: 'Gone', status: 'cancelled' }),
  };
}

test('preview sorts members by their state on the target and changes nothing', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  seedMembers();
  fakeServer(t, silo, { members: ['there@example.com'], pending: ['invited@example.com'] });

  const preview = await mediaMigration.previewMove('silo');
  assert.equal(preview.target, 'silo');
  assert.equal(preview.activeProvider, 'plex');
  assert.deepEqual(preview.counts, { toInvite: 1, alreadyThere: 1, pending: 1, missingEmail: 0 });
  assert.equal(settingsStore.getMediaServerSettings().provider, 'plex');
});

test('moving to Silo switches the active server, invites, and emails the claim link', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const { newMember } = seedMembers();
  fakeServer(t, silo, { members: ['there@example.com'], pending: ['invited@example.com'] });
  const invited = [];
  stub(t, silo, 'createInvite', async ({ email }) => {
    invited.push(email);
    return {
      inviteId: 'silo-invite:9',
      inviteUrl: 'https://silo.example.com/claim#abc',
      status: 'pending',
      invitedAt: new Date().toISOString(),
      sharedLibraries: [],
    };
  });
  const emails = [];
  stub(t, emailService, 'sendInviteEmail', async (args) => {
    emails.push(args);
  });

  const summary = await mediaMigration.runMove('silo');
  assert.equal(summary.switched, true);
  assert.equal(settingsStore.getMediaServerSettings().provider, 'silo');
  assert.deepEqual(invited, ['new@example.com']);
  assert.equal(summary.invited, 1);
  assert.equal(summary.alreadyThere, 1);
  assert.equal(summary.pending, 1);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].inviteUrl, 'https://silo.example.com/claim#abc');
  const records = listInvitesForDonor(newMember.id);
  assert.equal(records.length, 1);
  assert.equal(records[0].plexInviteId, 'silo-invite:9');
  assert.ok(records[0].emailSentAt, 'the invite email is recorded as sent');
});

test('an unreachable target aborts the move without switching servers', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  seedMembers();
  fakeServer(t, silo, { fail: true });
  let called = false;
  stub(t, silo, 'createInvite', async () => {
    called = true;
  });

  await assert.rejects(() => mediaMigration.runMove('silo'), (err) => {
    assert.equal(err.statusCode, 502);
    assert.match(err.message, /Nothing was changed/);
    return true;
  });
  assert.equal(called, false);
  assert.equal(settingsStore.getMediaServerSettings().provider, 'plex');
});

test('moving to Plex lets Plex email its own invites and reports failures per member', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  seedMembers();
  fakeServer(t, plex, { members: ['there@example.com'] });
  stub(t, plex, 'createInvite', async ({ email }) => {
    if (email === 'invited@example.com') {
      const err = new Error('already invited');
      err.plexAlreadyInvited = true;
      throw err;
    }
    throw new Error('Plex is having a moment');
  });
  let emailed = false;
  stub(t, emailService, 'sendInviteEmail', async () => {
    emailed = true;
  });

  const summary = await mediaMigration.runMove('plex');
  assert.equal(settingsStore.getMediaServerSettings().provider, 'plex');
  assert.equal(summary.invited, 0);
  assert.equal(summary.pending, 1, 'an existing Plex invite counts as pending');
  assert.equal(summary.failures.length, 1);
  assert.equal(summary.failures[0].email, 'new@example.com');
  assert.equal(emailed, false);
});

test('an unknown target is rejected', async () => {
  await assert.rejects(() => mediaMigration.previewMove('jellyfin'), (err) => err.statusCode === 400);
});
