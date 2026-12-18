process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-libs-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  db,
  createDonor,
  getDonorById,
  setDonorLibrarySelection,
  createInvite: createInviteRecord,
} = require('../db');
const settingsStore = require('../state/settings');
const plex = require('./plex');
const memberLibraries = require('./member-libraries');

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

const PLEX_LIBS = [
  { id: '1', title: 'Movies', type: 'movie' },
  { id: '2', title: 'TV Shows', type: 'show' },
  { id: '3', title: 'Music', type: 'artist' },
];

function serveLibraries(t, provider, libs) {
  let calls = 0;
  stub(t, provider, 'listLibraries', async () => {
    calls += 1;
    if (libs instanceof Error) throw libs;
    return libs;
  });
  return () => calls;
}

function saveCatalog(providerId, catalog) {
  settingsStore.updateGroup(providerId, { libraryCatalog: JSON.stringify(catalog) });
}

function visibilityOf(catalog) {
  return Object.fromEntries(catalog.map((lib) => [lib.id, lib.visibility]));
}

test('donor library selection is stored, parsed and cleared', () => {
  resetDatabase();
  const donor = createDonor({ email: 'a@example.com', name: 'A', status: 'active' });
  assert.equal(donor.librarySelection, null);
  const saved = setDonorLibrarySelection(donor.id, { plex: ['1'] });
  assert.deepEqual(saved.librarySelection, { plex: ['1'] });
  assert.deepEqual(getDonorById(donor.id).librarySelection, { plex: ['1'] });
  db.prepare('UPDATE donors SET library_selection = ? WHERE id = ?').run('{nope', donor.id);
  assert.equal(getDonorById(donor.id).librarySelection, null, 'invalid JSON reads as null');
  assert.equal(setDonorLibrarySelection(donor.id, null).librarySelection, null);
});

test('the first catalog build marks the old default selection available', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('plex', { librarySectionIds: '1,3' });
  serveLibraries(t, plex, PLEX_LIBS);
  const catalog = await memberLibraries.refreshCatalog('plex');
  assert.deepEqual(visibilityOf(catalog), { 1: 'available', 2: 'hidden', 3: 'available' });
  assert.deepEqual(memberLibraries.getCatalog('plex'), catalog, 'the catalog is saved');
  assert.equal(catalog[0].title, 'Movies');
  assert.equal(catalog[0].type, 'movie');
});

test('the first catalog build makes everything available when no default was set', async (t) => {
  resetDatabase();
  serveLibraries(t, plex, PLEX_LIBS);
  const catalog = await memberLibraries.refreshCatalog('plex');
  assert.deepEqual(visibilityOf(catalog), { 1: 'available', 2: 'available', 3: 'available' });
});

test('a later refresh adds new libraries as hidden, drops vanished ones and updates titles', async (t) => {
  resetDatabase();
  saveCatalog('plex', [
    { id: '1', title: 'Films', type: 'movie', visibility: 'available' },
    { id: '2', title: 'TV Shows', type: 'show', visibility: 'hidden' },
  ]);
  serveLibraries(t, plex, [
    { id: '1', title: 'Movies', type: 'movie' },
    { id: '4', title: 'Anime', type: 'show' },
  ]);
  const catalog = await memberLibraries.refreshCatalog('plex');
  assert.deepEqual(visibilityOf(catalog), { 1: 'available', 4: 'hidden' });
  assert.equal(catalog.find((lib) => lib.id === '1').title, 'Movies');
});

test('a refresh that returns no libraries keeps the saved catalog', async (t) => {
  resetDatabase();
  const saved = [{ id: '1', title: 'Movies', type: 'movie', visibility: 'available' }];
  saveCatalog('plex', saved);
  serveLibraries(t, plex, []);
  assert.deepEqual(await memberLibraries.refreshCatalog('plex'), saved);
});

test('setVisibility updates only known libraries', () => {
  resetDatabase();
  saveCatalog('plex', [
    { id: 'a', title: 'Movies', visibility: 'available' },
    { id: 'b', title: 'Shows', visibility: 'available' },
  ]);
  const catalog = memberLibraries.setVisibility('plex', { b: 'hidden', zzz: 'hidden', a: 'bogus' });
  assert.deepEqual(visibilityOf(catalog), { a: 'available', b: 'hidden' });
});

function seedCatalog() {
  saveCatalog('plex', [
    { id: '1', title: 'Movies', type: 'movie', visibility: 'available' },
    { id: '2', title: 'TV Shows', type: 'show', visibility: 'available' },
    { id: '3', title: 'Late Night', type: 'movie', visibility: 'hidden' },
  ]);
}

function donorWithPicks(picks, extra = {}) {
  const donor = createDonor({ email: `m${Math.random()}@example.com`, name: 'M', status: 'active' });
  if (!picks) return donor;
  return setDonorLibrarySelection(donor.id, {
    plex: picks,
    chosenAt: { plex: new Date().toISOString() },
    ...extra,
  });
}

test('a member who never chose gets every available library', async () => {
  resetDatabase();
  seedCatalog();
  assert.deepEqual(await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex'), ['1', '2']);
});

test('picks drop deleted libraries and keep ones hidden after they were picked', async () => {
  resetDatabase();
  seedCatalog();
  const donor = donorWithPicks(['2', '3', '99']);
  assert.deepEqual(await memberLibraries.resolveMemberLibraries(donor, 'plex'), ['2', '3']);
});

test('picks that are all gone fall back to the available defaults', async () => {
  resetDatabase();
  seedCatalog();
  assert.deepEqual(await memberLibraries.resolveMemberLibraries(donorWithPicks(['98', '99']), 'plex'), ['1', '2']);
});

test('an all-hidden catalog resolves to undefined so the provider default applies', async () => {
  resetDatabase();
  saveCatalog('plex', [{ id: '1', title: 'Movies', visibility: 'hidden' }]);
  assert.equal(await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex'), undefined);
});

test('a missing catalog is built lazily for the resolver', async (t) => {
  resetDatabase();
  const calls = serveLibraries(t, plex, PLEX_LIBS);
  assert.deepEqual(await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex'), ['1', '2', '3']);
  assert.equal(calls(), 1);
  await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex');
  assert.equal(calls(), 1, 'the saved catalog is reused');
});

test('a failed lazy catalog build resolves to undefined instead of blocking the invite', async (t) => {
  resetDatabase();
  serveLibraries(t, plex, new Error('connect ECONNREFUSED'));
  assert.equal(await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex'), undefined);
});

test('needsLibraryChoice is true only for new members with no picks and no invite', () => {
  resetDatabase();
  seedCatalog();
  const fresh = donorWithPicks(null);
  assert.equal(memberLibraries.needsLibraryChoice(fresh, 'plex'), true);
  assert.equal(memberLibraries.needsLibraryChoice(donorWithPicks(['1']), 'plex'), false);

  const invited = donorWithPicks(null);
  createInviteRecord({ donorId: invited.id, inviteId: 'x', inviteUrl: 'https://example.com', recipientEmail: invited.email });
  assert.equal(memberLibraries.needsLibraryChoice(invited, 'plex'), false);

  const preexisting = createDonor({ email: 'old@example.com', name: 'Old', status: 'active' });
  db.prepare('UPDATE donors SET had_preexisting_access = 1 WHERE id = ?').run(preexisting.id);
  assert.equal(memberLibraries.needsLibraryChoice(getDonorById(preexisting.id), 'plex'), false);
});

test('a member whose stored selection has no picks left is asked to choose again', async () => {
  resetDatabase();
  seedCatalog();
  // What the upgrade cleanup leaves for a member whose only picks were removed.
  const leftover = createDonor({ email: 'leftover@example.com', name: 'Leftover', status: 'active' });
  db.prepare('UPDATE donors SET library_selection = ? WHERE id = ?').run('{"chosenAt":{}}', leftover.id);
  const donor = getDonorById(leftover.id);
  assert.deepEqual(donor.librarySelection, { chosenAt: {} });

  assert.equal(memberLibraries.hasChosen(donor, 'plex'), false);
  assert.equal(memberLibraries.needsLibraryChoice(donor, 'plex'), true);
  assert.equal(await memberLibraries.waitsForLibraryChoice(donor, 'plex'), true);

  const resolved = await memberLibraries.resolveMemberLibraries(donor, 'plex');
  assert.deepEqual(resolved, await memberLibraries.resolveMemberLibraries(donorWithPicks(null), 'plex'));
  assert.deepEqual(resolved, ['1', '2'], 'never an empty list');
  assert.deepEqual(
    await memberLibraries.getMemberLibraryOptions(donor, 'plex'),
    await memberLibraries.getMemberLibraryOptions(donorWithPicks(null), 'plex')
  );
});

test('member options list available libraries plus their own hidden picks and grants', async () => {
  resetDatabase();
  seedCatalog();
  const fresh = await memberLibraries.getMemberLibraryOptions(donorWithPicks(null), 'plex');
  assert.deepEqual(fresh.map((o) => [o.id, o.selected]), [['1', true], ['2', true]]);

  const granted = donorWithPicks(['1'], { grants: { plex: ['3'] } });
  const options = await memberLibraries.getMemberLibraryOptions(granted, 'plex');
  assert.deepEqual(options.map((o) => [o.id, o.selected, o.grantedByAdmin]), [
    ['1', true, false],
    ['2', false, false],
    ['3', false, true],
  ]);

  const admin = await memberLibraries.getMemberLibraryOptions(donorWithPicks(null), 'plex', { includeHidden: true });
  assert.deepEqual(admin.map((o) => [o.id, o.selected, o.hidden]), [
    ['1', true, false],
    ['2', true, false],
    ['3', false, true],
  ]);
});

test('members must pick at least one library they are allowed', () => {
  resetDatabase();
  seedCatalog();
  const donor = donorWithPicks(null);
  for (const ids of [[], ['3'], ['99']]) {
    assert.throws(() => memberLibraries.saveMemberPicks(donor, 'plex', ids), (err) => err.statusCode === 400);
  }
  const saved = memberLibraries.saveMemberPicks(donor, 'plex', ['2', '2']);
  assert.deepEqual(saved.librarySelection.plex, ['2']);
  assert.ok(saved.librarySelection.chosenAt.plex);
});

test('a member keeps a hidden library they already had when saving', () => {
  resetDatabase();
  seedCatalog();
  const donor = donorWithPicks(['1', '3']);
  assert.deepEqual(memberLibraries.saveMemberPicks(donor, 'plex', ['3']).librarySelection.plex, ['3']);
});

test('admins may grant hidden libraries and the grant is recorded', () => {
  resetDatabase();
  seedCatalog();
  const donor = donorWithPicks(null);
  const saved = memberLibraries.saveMemberPicks(donor, 'plex', ['1', '3'], { byAdmin: true });
  assert.deepEqual(saved.librarySelection.plex, ['1', '3']);
  assert.deepEqual(saved.librarySelection.grants.plex, ['3']);
  // The member may later drop and re-add the granted library.
  const dropped = memberLibraries.saveMemberPicks(saved, 'plex', ['1']);
  assert.deepEqual(memberLibraries.saveMemberPicks(dropped, 'plex', ['1', '3']).librarySelection.plex, ['1', '3']);
});

test('member counts reflect saved picks', () => {
  resetDatabase();
  seedCatalog();
  donorWithPicks(['1', '2']);
  donorWithPicks(['1']);
  donorWithPicks(null);
  assert.deepEqual(memberLibraries.countMembersByLibrary('plex'), { 1: 2, 2: 1 });
});

test('a member only waits to choose when there is something to choose from', async (t) => {
  resetDatabase();
  serveLibraries(t, plex, new Error('offline'));
  const fresh = donorWithPicks(null);
  assert.equal(await memberLibraries.waitsForLibraryChoice(fresh, 'plex'), false, 'no catalog: never block the invite');
  seedCatalog();
  assert.equal(await memberLibraries.waitsForLibraryChoice(fresh, 'plex'), true);
  assert.equal(await memberLibraries.waitsForLibraryChoice(donorWithPicks(['1']), 'plex'), false);
});

test('invite library fields carry the resolved ids, or nothing', async (t) => {
  resetDatabase();
  seedCatalog();
  assert.deepEqual(await memberLibraries.inviteLibraryFields(donorWithPicks(['2']), 'plex'), {
    librarySectionIds: ['2'],
  });
  // A member who never chose gets the available defaults.
  assert.deepEqual(await memberLibraries.inviteLibraryFields(donorWithPicks(null), 'plex'), {
    librarySectionIds: ['1', '2'],
  });
  saveCatalog('plex', [{ id: '1', title: 'Movies', visibility: 'hidden' }]);
  assert.deepEqual(await memberLibraries.inviteLibraryFields(donorWithPicks(null), 'plex'), {});
});

test('a failed catalog build is not retried for a minute', async (t) => {
  resetDatabase();
  memberLibraries._resetCatalogFailures();
  const calls = serveLibraries(t, plex, new Error('offline'));
  assert.deepEqual(await memberLibraries.ensureCatalog('plex'), []);
  assert.deepEqual(await memberLibraries.ensureCatalog('plex'), []);
  assert.equal(calls(), 1);
  memberLibraries._resetCatalogFailures();
});

test('the first Plex catalog build uses the legacy selection as the server remaps it', async (t) => {
  resetDatabase();
  settingsStore.updateGroup('plex', { librarySectionIds: '1' });
  const live = [
    { id: '10', title: 'Movies' },
    { id: '20', title: 'Shows' },
  ];
  live.legacyDefaultIds = ['10'];
  serveLibraries(t, plex, live);
  const catalog = await memberLibraries.refreshCatalog('plex');
  assert.deepEqual(visibilityOf(catalog), { 10: 'available', 20: 'hidden' });
});
