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

const { db, createDonor, listInvitesForDonor, getDonorById, setDonorLibrarySelection } = require('../db');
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
  assert.equal(emails[0].comingFromPlex, true, 'members moved from Plex get the migrating welcome');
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

test('a move carries each member’s picks to the target by library title', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  settingsStore.updateGroup('plex', {
    libraryCatalog: JSON.stringify([
      { id: '1', title: 'Movies', visibility: 'available' },
      { id: '2', title: 'Anime', visibility: 'available' },
    ]),
  });
  settingsStore.updateGroup('silo', {
    libraryCatalog: JSON.stringify([
      { id: 'lib_m', title: 'movies', visibility: 'available' },
      { id: 'lib_s', title: 'Shows', visibility: 'available' },
    ]),
  });
  const chosenAt = '2026-11-01T00:00:00.000Z';
  const { newMember, onSilo } = seedMembers();
  setDonorLibrarySelection(newMember.id, { plex: ['1', '2'], chosenAt: { plex: chosenAt } });
  setDonorLibrarySelection(onSilo.id, { plex: ['2'], chosenAt: { plex: chosenAt } });
  fakeServer(t, silo, { members: ['there@example.com'], pending: ['invited@example.com'] });
  const payloads = [];
  stub(t, silo, 'createInvite', async (payload) => {
    payloads.push(payload);
    return { inviteId: 'silo-invite:1', inviteUrl: 'https://silo.example.com/c', status: 'pending', invitedAt: new Date().toISOString() };
  });
  stub(t, emailService, 'sendInviteEmail', async () => {});

  await mediaMigration.runMove('silo');

  assert.equal(payloads.length, 1);
  assert.deepEqual(payloads[0].libraryIds, ['lib_m']);
  const moved = getDonorById(newMember.id).librarySelection;
  assert.deepEqual(moved.silo, ['lib_m']);
  assert.equal(moved.chosenAt.silo, chosenAt);
  assert.equal(getDonorById(onSilo.id).librarySelection.silo, undefined, 'members already there keep their access');
});

test('a member whose picks do not exist on the target gets its defaults', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  settingsStore.updateGroup('plex', { libraryCatalog: JSON.stringify([{ id: '2', title: 'Anime', visibility: 'available' }]) });
  settingsStore.updateGroup('silo', {
    libraryCatalog: JSON.stringify([
      { id: 'lib_m', title: 'Movies', visibility: 'available' },
      { id: 'lib_x', title: 'Hidden', visibility: 'hidden' },
    ]),
  });
  const member = createDonor({ email: 'solo@example.com', name: 'Solo', status: 'active' });
  setDonorLibrarySelection(member.id, { plex: ['2'], chosenAt: { plex: '2026-11-01T00:00:00.000Z' } });
  fakeServer(t, silo, {});
  const payloads = [];
  stub(t, silo, 'createInvite', async (payload) => {
    payloads.push(payload);
    return { inviteId: 'silo-invite:2', inviteUrl: 'https://silo.example.com/c', status: 'pending', invitedAt: new Date().toISOString() };
  });
  stub(t, emailService, 'sendInviteEmail', async () => {});

  await mediaMigration.runMove('silo');

  assert.deepEqual(payloads[0].libraryIds, ['lib_m']);
  assert.equal(getDonorById(member.id).librarySelection.silo, undefined);
});

test('preview lists who would be invited, marking who has access on the current server', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  const onPlex = createDonor({ email: 'onplex@example.com', name: 'On Plex', status: 'active' });
  const notOnPlex = createDonor({ email: 'paid@example.com', name: 'Paid Only', status: 'active' });
  createDonor({ email: 'there@example.com', name: 'There', status: 'active' });
  fakeServer(t, silo, { members: ['there@example.com'] });
  fakeServer(t, plex, { members: ['onplex@example.com', 'there@example.com'] });

  const preview = await mediaMigration.previewMove('silo');
  assert.equal(preview.sourceLabel, 'Plex');
  assert.equal(preview.sourceChecked, true);
  const byId = Object.fromEntries(preview.candidates.map((c) => [c.donorId, c]));
  assert.deepEqual(Object.keys(byId).map(Number).sort(), [onPlex.id, notOnPlex.id].sort());
  assert.equal(byId[onPlex.id].hasCurrentAccess, true);
  assert.equal(byId[onPlex.id].email, 'onplex@example.com');
  assert.equal(byId[onPlex.id].name, 'On Plex');
  assert.equal(byId[notOnPlex.id].hasCurrentAccess, false);
});

test('preview marks current access as unknown when the current server cannot be read', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  createDonor({ email: 'new@example.com', name: 'New', status: 'active' });
  fakeServer(t, silo, {});
  fakeServer(t, plex, { fail: true });

  const preview = await mediaMigration.previewMove('silo');
  assert.equal(preview.sourceChecked, false);
  assert.equal(preview.candidates.length, 1);
  assert.equal(preview.candidates[0].hasCurrentAccess, null);
});

test('a move with chosen members invites only them and counts the rest as skipped', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const chosen = createDonor({ email: 'chosen@example.com', name: 'Chosen', status: 'active' });
  const left = createDonor({ email: 'left@example.com', name: 'Left', status: 'active' });
  fakeServer(t, silo, {});
  const invited = [];
  stub(t, silo, 'createInvite', async ({ email }) => {
    invited.push(email);
    return { inviteId: 'silo-invite:3', inviteUrl: 'https://silo.example.com/c', status: 'pending', invitedAt: new Date().toISOString() };
  });
  stub(t, emailService, 'sendInviteEmail', async () => {});

  const summary = await mediaMigration.runMove('silo', { donorIds: [chosen.id] });
  assert.deepEqual(invited, ['chosen@example.com']);
  assert.equal(summary.invited, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(listInvitesForDonor(left.id).length, 0);
});

test('a move with no members chosen only switches the active server', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  createDonor({ email: 'new@example.com', name: 'New', status: 'active' });
  fakeServer(t, silo, {});
  let called = false;
  stub(t, silo, 'createInvite', async () => {
    called = true;
  });

  const summary = await mediaMigration.runMove('silo', { donorIds: [] });
  assert.equal(called, false);
  assert.equal(summary.switched, true);
  assert.equal(summary.skipped, 1);
  assert.equal(settingsStore.getMediaServerSettings().provider, 'silo');
});

test('a move rejects a member list that is not a list', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  fakeServer(t, silo, {});
  await assert.rejects(
    () => mediaMigration.runMove('silo', { donorIds: 'everyone' }),
    (err) => err.statusCode === 400 && /members to move/.test(err.message)
  );
  assert.equal(settingsStore.getMediaServerSettings().provider, 'plex');
});

test('move to Silo skips our email when Silo sent it', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const member = createDonor({ email: 'moving@example.com', name: 'Moving', status: 'active' });
  fakeServer(t, silo, {});
  stub(t, silo, 'createInvite', async () => ({
    inviteId: 'silo-invite:9',
    inviteUrl: 'https://silo.example.com/invite#t',
    status: 'pending',
    deliveryStatus: 'sent',
    expiresAt: '2026-12-10T00:00:00.000Z',
  }));
  const emails = [];
  stub(t, emailService, 'sendInviteEmail', async (args) => {
    emails.push(args);
  });

  const summary = await mediaMigration.runMove('silo');
  assert.equal(summary.invited, 1);
  assert.equal(summary.serverEmailed, 1);
  assert.equal(summary.emailFailed, 0);
  assert.equal(emails.length, 0);
  const [record] = listInvitesForDonor(member.id);
  assert.equal(record.emailDeliveredBy, 'server');
  assert.equal(record.expiresAt, '2026-12-10T00:00:00.000Z');
  assert.ok(record.emailSentAt);
});
