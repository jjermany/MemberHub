process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-invite-resend-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  db,
  createDonor,
  createInvite: createInviteRecord,
  getInviteById,
  getLatestActiveInviteForDonor,
} = require('../db');
const settingsStore = require('../state/settings');
const silo = require('./silo');
const emailService = require('./email');
const memberLibraries = require('./member-libraries');
const logger = require('../utils/logger');
const { resendSiloInvite } = require('./invite-resend');

const OLD_URL = 'https://silo.example.com/invite#old';
const NEW_URL = 'https://silo.example.com/invite#new';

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

/** A Silo member with one stored invite, and spies on the outside world. */
function setup(t, { status = 'active', invitation, resend, create } = {}) {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));

  const donor = createDonor({ email: 'member@example.com', name: 'Member', status });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: 'silo-invite:42',
    inviteUrl: OLD_URL,
    recipientEmail: donor.email,
    createdBy: 'admin',
  });

  const calls = { resend: 0, create: [], emails: [], warnings: [] };
  stub(t, logger, 'warn', (message) => calls.warnings.push(message));
  stub(t, silo, 'getInvitation', async () => {
    if (invitation instanceof Error) throw invitation;
    return invitation === undefined ? null : invitation;
  });
  stub(t, silo, 'resendInvite', async (inviteId) => {
    calls.resend += 1;
    assert.equal(inviteId, 'silo-invite:42');
    if (resend instanceof Error) throw resend;
    return {
      inviteId,
      inviteUrl: NEW_URL,
      hasClaimLink: true,
      status: 'pending',
      invitedAt: new Date().toISOString(),
      sharedLibraries: [],
      deliveryStatus: 'not_configured',
      expiresAt: '2026-12-17T00:00:00.000Z',
      ...resend,
    };
  });
  stub(t, silo, 'createInvite', async (args) => {
    calls.create.push(args);
    if (create instanceof Error) throw create;
    return {
      inviteId: 'silo-invite:43',
      inviteUrl: 'https://silo.example.com/invite#reissued',
      hasClaimLink: true,
      status: 'pending',
      invitedAt: new Date().toISOString(),
      sharedLibraries: [],
      deliveryStatus: 'not_configured',
      expiresAt: '2026-12-24T00:00:00.000Z',
      ...create,
    };
  });
  stub(t, memberLibraries, 'inviteLibraryFields', async () => ({ libraryIds: ['1'] }));
  stub(t, emailService, 'sendInviteEmail', async (args) => {
    calls.emails.push(args);
  });

  return { donor, invite, calls };
}

test('pending invitation gets a fresh link', async (t) => {
  const { donor, invite, calls } = setup(t, { invitation: { status: 'pending' } });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'resent');
  assert.equal(result.deliveredBy, 'member_hub');
  assert.equal(result.error, null);
  assert.equal(result.email, 'member@example.com');
  assert.equal(calls.resend, 1);
  assert.equal(calls.emails.length, 1);
  assert.equal(calls.emails[0].inviteUrl, NEW_URL);
  const stored = getInviteById(invite.id);
  assert.equal(stored.inviteUrl, NEW_URL);
  assert.equal(stored.expiresAt, '2026-12-17T00:00:00.000Z');
  assert.ok(stored.emailSentAt);
  const logged = db
    .prepare("SELECT payload FROM events WHERE event_type = 'invite.resent'")
    .all()
    .map((row) => JSON.parse(row.payload));
  assert.deepEqual(logged, [
    { donorId: donor.id, inviteId: invite.id, actor: 'member', outcome: 'resent', deliveredBy: 'member_hub' },
  ]);
});

test('pending invitation Silo emailed: Member Hub sends nothing', async (t) => {
  const { donor, invite, calls } = setup(t, {
    invitation: { status: 'pending' },
    resend: { deliveryStatus: 'sent' },
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'resent');
  assert.equal(result.deliveredBy, 'server');
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).inviteUrl, NEW_URL);
});

test('pending invitation without a claim link: nothing sent', async (t) => {
  const { donor, invite, calls } = setup(t, {
    invitation: { status: 'pending' },
    resend: { inviteUrl: 'https://silo.example.com/', hasClaimLink: false },
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'unreachable');
  assert.equal(result.deliveredBy, null);
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).inviteUrl, OLD_URL);
});

test('a failed resend call is unreachable and sends nothing', async (t) => {
  const { donor, invite, calls } = setup(t, {
    invitation: { status: 'pending' },
    resend: new Error('Silo invitation resend failed (503)'),
  });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'unreachable');
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).inviteUrl, OLD_URL);
});

test('a failed email is reported, not thrown', async (t) => {
  const { donor, invite, calls } = setup(t, { invitation: { status: 'pending' } });
  stub(t, emailService, 'sendInviteEmail', async () => {
    throw new Error('SMTP down');
  });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'resent');
  assert.equal(result.deliveredBy, 'none');
  assert.equal(result.error, 'SMTP down');
  assert.equal(calls.resend, 1);
  assert.equal(getInviteById(invite.id).emailSentAt, null);
});

test('accepted invitation: nothing sent', async (t) => {
  const { donor, calls } = setup(t, { invitation: { status: 'accepted' } });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'already_has_access');
  assert.equal(result.deliveredBy, null);
  assert.equal(calls.resend, 0);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.emails.length, 0);
});

test('revoked invitation: member is refused, admin re-issues', async (t) => {
  const { donor, invite, calls } = setup(t, { invitation: { status: 'revoked' } });

  const refused = await resendSiloInvite(donor, { actor: 'member' });
  assert.equal(refused.outcome, 'revoked');
  assert.equal(calls.create.length, 0);
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).revokedAt, null);

  const reissued = await resendSiloInvite(donor, { actor: 'admin' });
  assert.equal(reissued.outcome, 'reissued');
  assert.ok(getInviteById(invite.id).revokedAt, 'the revoked invite is revoked locally');
  assert.equal(reissued.deliveredBy, 'member_hub');
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].email, 'member@example.com');
  assert.deepEqual(calls.create[0].libraryIds, ['1']);
  const latest = getLatestActiveInviteForDonor(donor.id);
  assert.equal(latest.createdBy, 'admin');
  assert.equal(latest.note, 'Re-issued invite');
  assert.equal(calls.emails.length, 1);
  assert.equal(calls.emails[0].inviteUrl, 'https://silo.example.com/invite#reissued');
});

test('expired invitation, member without access: not re-issued', async (t) => {
  const { donor, invite, calls } = setup(t, {
    status: 'cancelled',
    invitation: { status: 'expired' },
  });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'not_eligible');
  assert.equal(calls.create.length, 0);
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).revokedAt, null);
});

test('expired invitation, member with access: re-issued and old invite revoked locally', async (t) => {
  const { donor, invite, calls } = setup(t, { invitation: { status: 'expired' } });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'reissued');
  assert.equal(result.deliveredBy, 'member_hub');
  assert.equal(result.email, 'member@example.com');
  assert.ok(getInviteById(invite.id).revokedAt);
  const latest = getLatestActiveInviteForDonor(donor.id);
  assert.notEqual(latest.id, invite.id);
  assert.equal(latest.plexInviteId, 'silo-invite:43');
  assert.equal(latest.createdBy, 'subscriber');
  assert.equal(latest.expiresAt, '2026-12-24T00:00:00.000Z');
  assert.ok(latest.emailSentAt);
  assert.equal(calls.emails.length, 1);
});

test('an invitation Silo no longer has is re-issued', async (t) => {
  const { donor, calls } = setup(t, { invitation: null });

  const result = await resendSiloInvite(donor, { actor: 'member' });

  assert.equal(result.outcome, 'reissued');
  assert.equal(calls.create.length, 1);
});

test('a re-issue Silo emailed: Member Hub sends nothing', async (t) => {
  const { donor, calls } = setup(t, {
    invitation: { status: 'expired' },
    create: { deliveryStatus: 'sent' },
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'reissued');
  assert.equal(result.deliveredBy, 'server');
  assert.equal(calls.emails.length, 0);
});

test('a re-issue without a claim link sends nothing and records why', async (t) => {
  const { donor, calls } = setup(t, {
    invitation: { status: 'expired' },
    create: { inviteUrl: 'https://silo.example.com/', hasClaimLink: false },
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'reissued');
  assert.equal(result.deliveredBy, 'none');
  assert.equal(result.error, 'Silo returned no invite link to email');
  assert.equal(calls.emails.length, 0);
  const latest = getLatestActiveInviteForDonor(donor.id);
  assert.equal(latest.emailDeliveredBy, 'none');
  assert.equal(latest.emailDeliveryError, 'Silo returned no invite link to email');
  assert.equal(latest.emailSentAt, null);
});

test('a re-issue without a claim link that Silo emailed is left to Silo', async (t) => {
  const { donor, calls } = setup(t, {
    invitation: { status: 'expired' },
    create: { inviteUrl: 'https://silo.example.com/', hasClaimLink: false, deliveryStatus: 'sent' },
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'reissued');
  assert.equal(result.deliveredBy, 'server');
  assert.equal(result.error, null);
  assert.equal(calls.emails.length, 0);
  assert.equal(getLatestActiveInviteForDonor(donor.id).emailDeliveredBy, 'server');
});

test('a missing or unknown actor is rejected before anything happens', async (t) => {
  const { donor, invite, calls } = setup(t, { status: 'cancelled', invitation: { status: 'expired' } });

  await assert.rejects(() => resendSiloInvite(donor), /actor/);
  await assert.rejects(() => resendSiloInvite(donor, { actor: 'subscriber' }), /actor/);
  assert.equal(calls.create.length, 0);
  assert.equal(getInviteById(invite.id).revokedAt, null);
});

test('a failed re-issue is unreachable and keeps the old invite', async (t) => {
  const { donor, invite, calls } = setup(t, {
    invitation: { status: 'expired' },
    create: new Error('connect ECONNREFUSED'),
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'unreachable');
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).revokedAt, null);
  assert.equal(getLatestActiveInviteForDonor(donor.id).id, invite.id);
});

test('Silo unreachable: nothing sent', async (t) => {
  const { donor, invite, calls } = setup(t, {
    invitation: new Error('connect ECONNREFUSED'),
  });

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'unreachable');
  assert.equal(result.deliveredBy, null);
  assert.deepEqual(calls.warnings, ['Could not resend Silo invite']);
  assert.equal(calls.resend, 0);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.emails.length, 0);
  assert.equal(getInviteById(invite.id).inviteUrl, OLD_URL);
});

for (const status of [null, 'paused']) {
  test(`an invitation with an unrecognised status (${status}) is unreachable and sends nothing`, async (t) => {
    const { donor, invite, calls } = setup(t, { invitation: { status } });

    const result = await resendSiloInvite(donor, { actor: 'admin' });

    assert.equal(result.outcome, 'unreachable');
    assert.equal(calls.resend, 0);
    assert.equal(calls.create.length, 0);
    assert.equal(calls.emails.length, 0);
    assert.equal(getInviteById(invite.id).revokedAt, null);
  });
}

test('no Silo invite on record: no_invite', async (t) => {
  const { donor, invite, calls } = setup(t, { invitation: { status: 'pending' } });
  db.prepare('UPDATE invites SET plex_invite_id = ? WHERE id = ?').run('plex-123', invite.id);

  const result = await resendSiloInvite(donor, { actor: 'admin' });

  assert.equal(result.outcome, 'no_invite');
  assert.equal(calls.resend, 0);
  assert.equal(calls.emails.length, 0);
});
