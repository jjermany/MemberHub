process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');

function createLegacyDatabase(filePath) {
  const db = new Database(filePath);
  db.exec(`
    CREATE TABLE donors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      name TEXT,
      paypal_subscription_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      last_payment_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE invite_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donor_id INTEGER NOT NULL UNIQUE,
      token TEXT NOT NULL UNIQUE,
      session_token TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_used_at TEXT,
      FOREIGN KEY (donor_id) REFERENCES donors(id) ON DELETE CASCADE
    );
  `);

  db.prepare(
    `INSERT INTO donors (email, name, paypal_subscription_id, status)
     VALUES ('legacy@example.com', 'Legacy Donor', 'I-LEGACY123', 'active')`
  ).run();

  db.prepare(
    `INSERT INTO invite_links (donor_id, token, session_token)
     VALUES (1, 'legacy-token', 'legacy-session')`
  ).run();

  db.close();
}

test('legacy databases migrate invite links and donors', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-'));
  const legacyDbFile = path.join(tempDir, 'legacy.db');
  createLegacyDatabase(legacyDbFile);
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const script = `
    const { db } = require('./server/db');
    const payload = {
      inviteColumns: db.prepare("PRAGMA table_info('invite_links')").all(),
      donorColumns: db.prepare("PRAGMA table_info('donors')").all(),
      inviteForeignKeys: db.prepare("PRAGMA foreign_key_list('invite_links')").all(),
      indexes: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'invite_links'").all(),
      inviteRow: db.prepare('SELECT donor_id, prospect_id, token, session_token FROM invite_links WHERE id = 1').get(),
    };
    console.log(JSON.stringify(payload));
    db.close();
  `;

  const child = spawnSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', DATABASE_FILE: legacyDbFile },
    encoding: 'utf8',
  });

  assert.equal(child.status, 0, child.stderr);
  const payload = JSON.parse(child.stdout);

  const inviteColumns = new Map(payload.inviteColumns.map((column) => [column.name, column]));
  assert.ok(inviteColumns.has('prospect_id'), 'prospect_id column should be added to invite_links');
  assert.equal(inviteColumns.get('donor_id').notnull, 0, 'donor_id column should allow null values');

  const donorColumns = new Map(payload.donorColumns.map((column) => [column.name, column]));
  assert.equal(donorColumns.get('paypal_subscription_id').notnull, 0);
  assert.ok(donorColumns.has('password_hash'));

  const indexNames = new Set(payload.indexes.map((row) => row.name));
  assert.ok(indexNames.has('invite_links_donor_unique'));
  assert.ok(indexNames.has('invite_links_prospect_unique'));

  assert.equal(payload.inviteForeignKeys.length, 2);
  const donorForeignKey = payload.inviteForeignKeys.find((fk) => fk.from === 'donor_id');
  assert.ok(donorForeignKey);
  assert.equal(donorForeignKey.table, 'donors');

  assert.deepEqual(payload.inviteRow, {
    donor_id: 1,
    prospect_id: null,
    token: 'legacy-token',
    session_token: 'legacy-session',
  });
});

test('legacy donor rebuild keeps columns added by other migrations', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-'));
  const legacyDbFile = path.join(tempDir, 'legacy.db');
  createLegacyDatabase(legacyDbFile);
  // A legacy table that already carries a newer column with data in it.
  const seed = new Database(legacyDbFile);
  seed.exec('ALTER TABLE donors ADD COLUMN courtesy_access INTEGER NOT NULL DEFAULT 0');
  seed.exec('UPDATE donors SET courtesy_access = 1 WHERE id = 1');
  seed.close();
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const script = `
    const { db } = require('./server/db');
    console.log(JSON.stringify({
      columns: db.prepare("PRAGMA table_info('donors')").all(),
      donor: db.prepare('SELECT email, courtesy_access FROM donors WHERE id = 1').get(),
    }));
    db.close();
  `;
  const child = spawnSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', DATABASE_FILE: legacyDbFile },
    encoding: 'utf8',
  });

  assert.equal(child.status, 0, child.stderr);
  const payload = JSON.parse(child.stdout);
  const columns = new Map(payload.columns.map((column) => [column.name, column]));
  assert.equal(columns.get('paypal_subscription_id').notnull, 0);
  // Added earlier in the same startup; the rebuild must not drop them.
  assert.ok(columns.has('pending_email'), 'pending_email survives the rebuild');
  assert.ok(columns.has('library_selection'), 'library_selection survives the rebuild');
  assert.equal(columns.get('courtesy_access').notnull, 1);
  assert.deepEqual(payload.donor, { email: 'legacy@example.com', courtesy_access: 1 });
});

test('existing invites are marked as already sent the ready email', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-ready-'));
  const dbFile = path.join(tempDir, 'existing.db');
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  // A database from before the column existed, holding an accepted invite.
  const seed = `
    const { db } = require('./server/db');
    db.prepare("INSERT INTO donors (email, status) VALUES ('old@example.com', 'active')").run();
    db.prepare("INSERT INTO invites (donor_id, plex_invite_id, recipient_email) VALUES (1, '1001', 'old@example.com')").run();
    db.exec('ALTER TABLE invites DROP COLUMN ready_email_sent_at');
    db.close();
  `;
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_FILE: dbFile };
  const cwd = path.resolve(__dirname, '..');
  const seeded = spawnSync(process.execPath, ['-e', seed], { cwd, env, encoding: 'utf8' });
  assert.equal(seeded.status, 0, seeded.stderr);

  const check = `
    const { db } = require('./server/db');
    const row = db.prepare('SELECT ready_email_sent_at FROM invites WHERE id = 1').get();
    console.log(JSON.stringify({ marked: Boolean(row.ready_email_sent_at) }));
    db.close();
  `;
  const child = spawnSync(process.execPath, ['-e', check], { cwd, env, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout.trim().split('\n').pop()), { marked: true });
});

// Seeds a database the way an install that used Silo left it, then returns a
// function that starts the app on it again (running the upgrade cleanup) and
// returns every donor, invite and setting row.
function seedSiloInstall(t) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-silo-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_FILE: path.join(tempDir, 'silo.db') };
  const cwd = path.resolve(__dirname, '..');
  const run = (script) => {
    const child = spawnSync(process.execPath, ['-e', script], { cwd, env, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  };

  run(`
    const { db } = require('./server/db');
    const donor = db.prepare(
      "INSERT INTO donors (email, status, plex_account_id, plex_email, library_selection) VALUES (?, 'active', ?, ?, ?)"
    );
    donor.run('a@example.com', 'silo:42', 'a@example.com', null);
    donor.run('b@example.com', '12345', 'b@example.com', null);
    donor.run('c@example.com', null, null,
      '{"plex":["1"],"silo":["lib_a"],"grants":{"silo":["lib_x"]},"chosenAt":{"plex":"2026-12-05T00:00:00.000Z","silo":"2026-12-05T00:00:00.000Z"}}');
    donor.run('d@example.com', null, null, '{"silo":["lib_a"],"chosenAt":{"silo":"2026-12-05T00:00:00.000Z"}}');
    donor.run('e@example.com', null, null, 'not json');
    donor.run('f@example.com', null, null, '{"plex":["2"],"chosenAt":{"plex":"2026-12-06T00:00:00.000Z"}}');

    const invite = db.prepare(
      'INSERT INTO invites (donor_id, plex_invite_id, plex_invite_url, plex_invite_status, plex_account_id, recipient_email, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    invite.run(1, 'silo-invite:7', 'https://silo/x', 'pending', 'silo:42', 'a@example.com', null);
    invite.run(2, '998', 'https://plex/y', 'accepted', '12345', 'b@example.com', null);
    invite.run(1, 'silo-invite:3', 'https://silo/old', 'accepted', 'silo:42', 'a@example.com', '2026-12-01 00:00:00');

    const setting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    setting.run('mediaServer', JSON.stringify({ provider: 'silo' }));
    setting.run('silo', JSON.stringify({ baseUrl: 'https://silo', apiKey: 'silo-key' }));
    setting.run('plex', JSON.stringify({ baseUrl: 'https://plex', token: 'plex-token' }));
    setting.run('health', JSON.stringify({
      plexStatus: 'ok', plexMessage: 'fine',
      siloStatus: 'ok', siloTestedAt: '2026-12-05T00:00:00.000Z', siloMessage: 'fine',
    }));
    db.close();
  `);

  return () => JSON.parse(run(`
    const { db } = require('./server/db');
    console.log(JSON.stringify({
      donors: db.prepare('SELECT * FROM donors ORDER BY id').all(),
      invites: db.prepare('SELECT * FROM invites ORDER BY id').all(),
      settings: db.prepare('SELECT * FROM settings ORDER BY key').all(),
    }));
    db.close();
  `).trim().split('\n').pop());
}

function assertSiloDataCleared(state) {
  const [donorA, donorB, donorC, donorD, donorE, donorF] = state.donors;
  assert.equal(donorA.plex_account_id, null);
  assert.equal(donorA.status, 'active');
  assert.equal(donorA.email, 'a@example.com');
  assert.equal(donorA.plex_email, 'a@example.com');
  assert.equal(donorB.plex_account_id, '12345');

  const [invite1, invite2, invite3] = state.invites;
  assert.equal(invite1.plex_invite_id, null);
  assert.equal(invite1.plex_invite_url, null);
  assert.equal(invite1.plex_invite_status, null);
  assert.equal(invite1.plex_account_id, null);
  assert.notEqual(invite1.revoked_at, null);
  assert.equal(invite1.recipient_email, 'a@example.com');
  assert.equal(invite2.plex_invite_id, '998');
  assert.equal(invite2.plex_invite_url, 'https://plex/y');
  assert.equal(invite2.plex_invite_status, 'accepted');
  assert.equal(invite2.plex_account_id, '12345');
  assert.equal(invite2.revoked_at, null);
  assert.equal(invite3.plex_invite_id, null);
  assert.equal(invite3.revoked_at, '2026-12-01 00:00:00');

  const settings = new Map(state.settings.map((row) => [row.key, JSON.parse(row.value)]));
  assert.equal(settings.has('silo'), false);
  assert.equal(settings.has('mediaServer'), false);
  assert.deepEqual(settings.get('plex'), { baseUrl: 'https://plex', token: 'plex-token' });
  assert.deepEqual(settings.get('health'), { plexStatus: 'ok', plexMessage: 'fine' });

  assert.deepEqual(JSON.parse(donorC.library_selection), {
    plex: ['1'],
    grants: {},
    chosenAt: { plex: '2026-12-05T00:00:00.000Z' },
  });
  assert.deepEqual(JSON.parse(donorD.library_selection), { chosenAt: {} });
  assert.equal(donorE.library_selection, 'not json');
  assert.equal(
    donorF.library_selection,
    '{"plex":["2"],"chosenAt":{"plex":"2026-12-06T00:00:00.000Z"}}'
  );
}

test('upgrade clears Silo markers and keeps the member', (t) => {
  const { donors, invites } = seedSiloInstall(t)();
  const [donorA, donorB] = donors;
  assert.equal(donorA.plex_account_id, null);
  assert.equal(donorA.status, 'active');
  assert.equal(donorA.email, 'a@example.com');
  assert.equal(donorB.plex_account_id, '12345');

  const [invite1, invite2] = invites;
  assert.equal(invite1.plex_invite_id, null);
  assert.equal(invite1.plex_invite_url, null);
  assert.notEqual(invite1.revoked_at, null);
  assert.equal(invite2.plex_invite_id, '998');
  assert.equal(invite2.plex_invite_url, 'https://plex/y');
  assert.equal(invite2.revoked_at, null);
});

test('upgrade removes stored Silo and provider settings', (t) => {
  const { settings } = seedSiloInstall(t)();
  const stored = new Map(settings.map((row) => [row.key, JSON.parse(row.value)]));
  assert.equal(stored.has('silo'), false);
  assert.equal(stored.has('mediaServer'), false);
  assert.equal(stored.get('plex').token, 'plex-token');
  assert.deepEqual(stored.get('health'), { plexStatus: 'ok', plexMessage: 'fine' });
});

test('upgrade strips Silo picks from library selections', (t) => {
  const { donors } = seedSiloInstall(t)();
  assert.deepEqual(JSON.parse(donors[2].library_selection), {
    plex: ['1'],
    grants: {},
    chosenAt: { plex: '2026-12-05T00:00:00.000Z' },
  });
  assert.deepEqual(JSON.parse(donors[3].library_selection), { chosenAt: {} });
  assert.equal(donors[4].library_selection, 'not json');
});

test('upgrade cleanup is safe to run twice', (t) => {
  const restart = seedSiloInstall(t);
  const first = restart();
  assertSiloDataCleared(first);
  const second = restart();
  assertSiloDataCleared(second);
  assert.deepEqual(second, first);
});

function runInFreshDb(t, prefix, body) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_FILE: path.join(tempDir, 'test.db') };
  const script = `
    const store = require('./server/db');
    const mkDonor = (n) => store.db
      .prepare("INSERT INTO donors (email, status) VALUES (?, 'active')")
      .run(n + '@example.com').lastInsertRowid;
    ${body}
    store.db.close();
  `;
  const child = spawnSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '..'),
    env,
    encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout.trim().split('\n').pop());
}

test('invites gain delivery and expiry columns', (t) => {
  const out = runInFreshDb(t, 'member-hub-expiry-', `
    const donorId = mkDonor('a');
    const invite = store.createInvite({ donorId, inviteId: '1001', inviteUrl: 'https://x/1', expiresAt: '2026-12-10T00:00:00.000Z' });
    console.log(JSON.stringify(invite));
  `);
  assert.equal(out.expiresAt, '2026-12-10T00:00:00.000Z');
  assert.equal(out.emailDeliveredBy, null);
  assert.equal(out.emailDeliveryError, null);
});

test('recordInviteDelivery records who sent the invite', (t) => {
  const out = runInFreshDb(t, 'member-hub-delivery-', `
    const donorId = mkDonor('a');
    const one = store.createInvite({ donorId, inviteId: '1001', inviteUrl: 'https://x/1' });
    const two = store.createInvite({ donorId, inviteId: '1002', inviteUrl: 'https://x/2' });
    const sent = store.recordInviteDelivery(one.id, { deliveredBy: 'server', markSent: true });
    const failed = store.recordInviteDelivery(two.id, { deliveredBy: 'none', error: 'SMTP down' });
    console.log(JSON.stringify({ sent, failed }));
  `);
  assert.equal(out.sent.emailDeliveredBy, 'server');
  assert.ok(out.sent.emailSentAt);
  assert.equal(out.sent.emailDeliveryError, null);
  assert.equal(out.failed.emailDeliveredBy, 'none');
  assert.equal(out.failed.emailDeliveryError, 'SMTP down');
  assert.equal(out.failed.emailSentAt, null);
});
