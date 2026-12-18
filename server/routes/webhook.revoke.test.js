process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const testDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-revoke-db-'));
  process.env.DATABASE_FILE = path.join(testDbDir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const webhookRouter = require('./webhook');
const { db, createDonor, getDonorById, getRecentEvents, updateDonorStatus } = require('../db');
const paypalService = require('../services/paypal');
const plexService = require('../services/plex');
const emailService = require('../services/email');
const settingsStore = require('../state/settings');
const nodemailer = require('nodemailer');

function resetDatabase() {
  db.exec(`
    DELETE FROM invites;
    DELETE FROM payments;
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

function startServer() {
  const app = express();
  app.use('/', webhookRouter);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function postEvent(origin, event) {
  const response = await fetch(`${origin}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  });
  assert.equal(response.status, 200);
}

test('revokeDonorAccess reports failure so the expiry is kept for retry', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async () => {
    throw new Error('Plex is down');
  });
  stub(t, emailService, 'sendCancellationEmail', async () => {});
  stub(t, paypalService, 'verifyWebhookSignature', async () => ({ verified: true }));
  stub(t, paypalService, 'getSubscription', async () => {
    throw new Error('not needed');
  });

  const donor = createDonor({
    email: 'gone@example.com',
    subscriptionId: 'I-GONE',
    status: 'active',
  });

  const outcome = await webhookRouter.revokeDonorAccess(donor, { context: 'test' });
  assert.deepEqual(outcome, { completed: false, error: 'Plex is down' });

  const server = await startServer();
  try {
    await postEvent(server.origin, {
      id: 'EVT-1',
      event_type: 'BILLING.SUBSCRIPTION.CANCELLED',
      resource: {
        id: 'I-GONE',
        status: 'CANCELLED',
        billing_info: { next_billing_time: '2020-01-01T00:00:00Z' },
        subscriber: { email_address: 'gone@example.com' },
      },
    });
  } finally {
    await server.close();
  }

  const after = getDonorById(donor.id);
  assert.equal(after.status, 'cancelled');
  assert.ok(after.accessExpiresAt, 'expiry must remain so the scheduled job retries');
});

test('revokeDonorAccess completes when the server revoke succeeds', { concurrency: false }, async (t) => {
  resetDatabase();
  const calls = [];
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async (args) => {
    calls.push(args);
    return { success: true };
  });
  const donor = createDonor({
    email: 'billing@example.com',
    subscriptionId: 'I-OK',
    status: 'cancelled',
  });
  db.prepare('UPDATE donors SET plex_email = ? WHERE id = ?').run('stream@example.com', donor.id);

  const outcome = await webhookRouter.revokeDonorAccess(getDonorById(donor.id), { context: 'test' });
  assert.equal(outcome.completed, true);
  // The streaming identity is tried first; the billing email is a fallback.
  assert.equal(calls[0].email, 'stream@example.com');
  assert.deepEqual(calls[0].emails, ['stream@example.com', 'billing@example.com']);
});

test('revokeDonorAccess still completes when only the unfriend fails', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async () => ({
    success: true,
    shareId: '1',
    unfriended: false,
    unfriendError: 'Plex returned 500',
  }));
  const donor = createDonor({
    email: 'friend@example.com',
    subscriptionId: 'I-FRIEND',
    status: 'cancelled',
  });

  const outcome = await webhookRouter.revokeDonorAccess(getDonorById(donor.id), { context: 'test' });
  assert.deepEqual(outcome, { completed: true });

  const events = getRecentEvents(20);
  const failed = events.find((entry) => entry.eventType === 'plex.access.unfriend_failed');
  assert.ok(failed, 'an unfriend_failed event is logged');
  const payload = JSON.parse(failed.payload);
  assert.equal(payload.donorId, donor.id);
  assert.equal(payload.error, 'Plex returned 500');
  assert.equal(payload.context, 'test');

  const revoked = events.find((entry) => entry.eventType === 'plex.access.revoked');
  assert.ok(revoked);
  assert.equal(JSON.parse(revoked.payload).unfriended, false);
});

test('revokeDonorAccess logs the unfriend error when no share was found', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async () => ({
    success: false,
    reason: 'User not found on Plex server',
    unfriendError: 'Plex returned 503',
  }));
  const donor = createDonor({
    email: 'nofriend@example.com',
    subscriptionId: 'I-NOFRIEND',
    status: 'cancelled',
  });

  const outcome = await webhookRouter.revokeDonorAccess(getDonorById(donor.id), { context: 'test' });
  assert.deepEqual(outcome, { completed: true });
  const failed = getRecentEvents(20).find((entry) => entry.eventType === 'plex.access.unfriend_failed');
  assert.ok(failed);
  assert.equal(JSON.parse(failed.payload).error, 'Plex returned 503');
});

test('revokeDonorAccess does not call Plex for courtesy or pre-existing access', { concurrency: false }, async (t) => {
  resetDatabase();
  let calls = 0;
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async () => {
    calls += 1;
    return { success: true, shareId: '1', unfriended: true };
  });
  const courtesy = createDonor({
    email: 'courtesy@example.com',
    subscriptionId: 'I-COURTESY',
    status: 'cancelled',
    courtesyAccess: true,
  });
  const preexisting = createDonor({
    email: 'preexisting@example.com',
    subscriptionId: 'I-PREEXISTING',
    status: 'cancelled',
    hadPreexistingAccess: true,
  });

  for (const donor of [courtesy, preexisting]) {
    const outcome = await webhookRouter.revokeDonorAccess(getDonorById(donor.id), { context: 'test' });
    assert.equal(outcome.preserved, true);
  }
  assert.equal(calls, 0);
});

test('UPDATED event reporting a cancelled subscription schedules expiry', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, emailService, 'sendCancellationEmail', async () => {});
  stub(t, paypalService, 'verifyWebhookSignature', async () => ({ verified: true }));
  stub(t, paypalService, 'getSubscription', async () => ({
    status: 'CANCELLED',
    billing_info: { next_billing_time: '2031-05-01T00:00:00Z' },
  }));
  const donor = createDonor({
    email: 'upd@example.com',
    subscriptionId: 'I-UPD',
    status: 'active',
  });

  const server = await startServer();
  try {
    await postEvent(server.origin, {
      id: 'EVT-2',
      event_type: 'BILLING.SUBSCRIPTION.UPDATED',
      resource: {
        id: 'I-UPD',
        status: 'CANCELLED',
        billing_info: { next_billing_time: '2031-05-01T00:00:00Z' },
        subscriber: { email_address: 'upd@example.com' },
      },
    });
  } finally {
    await server.close();
  }

  const after = getDonorById(donor.id);
  assert.equal(after.status, 'cancelled');
  assert.ok(after.accessExpiresAt);
});

test('a late payment does not reactivate a cancelled subscription', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, paypalService, 'verifyWebhookSignature', async () => ({ verified: true }));
  stub(t, paypalService, 'getSubscription', async () => ({ status: 'CANCELLED' }));
  const donor = createDonor({
    email: 'late@example.com',
    subscriptionId: 'I-LATE',
    status: 'active',
  });
  updateDonorStatus('I-LATE', 'cancelled');

  const server = await startServer();
  try {
    await postEvent(server.origin, {
      id: 'EVT-3',
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: {
        id: 'PAY-1',
        billing_agreement_id: 'I-LATE',
        amount: { total: '5.00', currency: 'USD' },
      },
    });
  } finally {
    await server.close();
  }

  assert.equal(getDonorById(donor.id).status, 'cancelled');
});

test('emails use the selected media server name', { concurrency: false }, async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const smtp = { host: 'smtp.test', port: 2525, secure: false, user: '', pass: '', from: 'a@example.com' };
  const sent = [];
  stub(t, nodemailer, 'createTransport', () => ({
    sendMail: async (message) => {
      sent.push(message);
      return {};
    },
  }));

  await emailService.sendInviteEmail(
    { to: 'm@example.com', inviteUrl: 'https://silo.example.com/invite#t', name: 'M', subscriptionId: 'I-1' },
    smtp
  );
  assert.equal(sent[0].subject, 'Welcome to Silo');
  // The only Plex mentions are the welcome's own migration lines.
  assert.doesNotMatch(
    sent[0].text.replace(/migrating from Plex|Plex keeps working/g, ''),
    /\bPlex\b/
  );
  assert.match(sent[0].text, /invite#t/);
});

test('a late payment for a removed subscriber does not recreate active access', { concurrency: false }, async (t) => {
  resetDatabase();
  stub(t, paypalService, 'verifyWebhookSignature', async () => ({ verified: true }));
  stub(t, paypalService, 'getSubscription', async () => ({
    status: 'CANCELLED',
    subscriber: { email_address: 'removed@example.com' },
  }));
  const server = await startServer();
  try {
    await postEvent(server.origin, {
      id: 'EVT-4',
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: { id: 'PAY-2', billing_agreement_id: 'I-REMOVED', amount: { total: '5.00', currency: 'USD' } },
    });
  } finally {
    await server.close();
  }
  const row = db.prepare("SELECT status FROM donors WHERE paypal_subscription_id = 'I-REMOVED'").get();
  assert.ok(row);
  assert.equal(row.status, 'cancelled');
});

test('switching to Silo still revokes access members hold on Plex', { concurrency: false }, async (t) => {
  resetDatabase();
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const silo = require('../services/silo');
  const plexCalls = [];
  stub(t, silo, 'isConfigured', () => true);
  stub(t, silo, 'revokeUser', async () => ({ success: false, reason: 'No Silo account matches' }));
  stub(t, plexService, 'isConfigured', () => true);
  stub(t, plexService, 'revokeUser', async (args) => {
    plexCalls.push(args);
    return { success: true };
  });
  const donor = createDonor({ email: 'old@example.com', subscriptionId: 'I-OLD', status: 'cancelled' });
  db.prepare('UPDATE donors SET plex_account_id = ? WHERE id = ?').run('123456', donor.id);

  const outcome = await webhookRouter.revokeDonorAccess(getDonorById(donor.id), { context: 'test' });
  assert.equal(outcome.completed, true);
  assert.equal(plexCalls.length, 1);
  assert.equal(plexCalls[0].plexAccountId, '123456');
});
