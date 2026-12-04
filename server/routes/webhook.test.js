process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const testDbDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'member-hub-webhook-db-')
  );
  process.env.DATABASE_FILE = path.join(testDbDir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const webhookRouter = require('./webhook');
const {
  db,
  createDonor,
  createInvite,
  listDonorsWithDetails,
  getRecentEvents,
  setDonorLibrarySelection,
} = require('../db');
const paypalService = require('../services/paypal');
const settingsStore = require('../state/settings');
const emailService = require('../services/email');
const plexService = require('../services/plex');
const adminNotifications = require('../services/admin-notifications');
const nodemailer = require('nodemailer');

function startServer(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((closeResolve) => server.close(closeResolve)),
      });
    });
  });
}

function resetDatabase() {
  db.exec(`
    DELETE FROM sessions;
    DELETE FROM invite_links;
    DELETE FROM invites;
    DELETE FROM payments;
    DELETE FROM events;
    DELETE FROM settings;
    DELETE FROM donors;
    DELETE FROM prospects;
    DELETE FROM sqlite_sequence WHERE name IN ('donors','prospects','invite_links','invites','payments','events');
  `);
}

test('cancelling a subscription sends a cancellation email', { concurrency: false }, async (t) => {
  resetDatabase();

  const smtpConfig = {
    host: 'smtp.test',
    port: 2525,
    secure: false,
    user: '',
    pass: '',
    from: 'Member Hub <support@example.com>',
  };
  settingsStore.updateGroup('smtp', smtpConfig);

  const sentMessages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => {
      sentMessages.push(message);
      return { accepted: [message.to] };
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalSendCancellationEmail = emailService.sendCancellationEmail;
  emailService.sendCancellationEmail = (details) =>
    originalSendCancellationEmail(details, smtpConfig);
  t.after(() => {
    emailService.sendCancellationEmail = originalSendCancellationEmail;
  });

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalGetSubscription = paypalService.getSubscription;
  paypalService.getSubscription = async () => {
    throw new Error('getSubscription should not be called');
  };
  t.after(() => {
    paypalService.getSubscription = originalGetSubscription;
  });

  const donor = createDonor({
    email: 'donor@example.com',
    name: 'Test Donor',
    subscriptionId: 'I-TESTSUB',
    status: 'active',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const event = {
      id: 'EVT-123',
      event_type: 'BILLING.SUBSCRIPTION.CANCELLED',
      resource: {
        id: 'I-TESTSUB',
        status: 'CANCELLED',
        billing_info: {
          next_billing_time: '2030-01-01T00:00:00Z',
        },
        subscriber: {
          email_address: 'donor@example.com',
          name: { given_name: 'Test', surname: 'Donor' },
        },
      },
    };

    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, { received: true });

    assert.equal(sentMessages.length, 1);
    const message = sentMessages[0];
    assert.equal(message.to, donor.email);
    assert.equal(message.from, 'Member Hub <support@example.com>');
    assert.equal(message.subject, 'Your Plex access is scheduled to end');
    assert.match(message.text, /Thank you for supporting our Plex server\./);
    assert.match(
      message.text,
      /will remain active until Tue, 01 Jan 2030 00:00:00 GMT/
    );
    assert.match(
      message.text,
      /restart your support anytime by visiting the donation portal/
    );
    assert.match(message.text, /Subscription ID: I-TESTSUB/);
    assert.match(
      message.html,
      /<strong>Tue, 01 Jan 2030 00:00:00 GMT<\/strong>/
    );
  } finally {
    await server.close();
  }
});

test('a courtesy member who cancels PayPal keeps access and gets a thank-you instead', { concurrency: false }, async (t) => {
  resetDatabase();

  const cancellationEmails = [];
  const thankYouEmails = [];
  const originalCancellation = emailService.sendCancellationEmail;
  const originalThankYou = emailService.sendCourtesySupportEndedEmail;
  emailService.sendCancellationEmail = async (details) => cancellationEmails.push(details);
  emailService.sendCourtesySupportEndedEmail = async (details) => thankYouEmails.push(details);
  t.after(() => {
    emailService.sendCancellationEmail = originalCancellation;
    emailService.sendCourtesySupportEndedEmail = originalThankYou;
  });

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  const originalRevoke = plexService.revokeUser;
  let revokeCalls = 0;
  plexService.revokeUser = async () => {
    revokeCalls += 1;
    return { success: true };
  };
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
    plexService.revokeUser = originalRevoke;
  });

  const donor = createDonor({
    email: 'courtesy-cancel@example.com',
    name: 'Courtesy Cancel',
    subscriptionId: 'I-COURTESYCANCEL',
    status: 'active',
    plexAccountId: 'plex-courtesy',
    courtesyAccess: true,
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  const send = (eventType, status) =>
    fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: `EVT-${status}`,
        event_type: eventType,
        // A paid-through date in the past would revoke a normal member at once.
        resource: {
          id: 'I-COURTESYCANCEL',
          status,
          billing_info: { next_billing_time: '2020-01-01T00:00:00Z' },
        },
      }),
    });

  try {
    assert.equal((await send('BILLING.SUBSCRIPTION.CANCELLED', 'CANCELLED')).status, 200);
    // PayPal may follow up with an expiry for the same subscription.
    assert.equal((await send('BILLING.SUBSCRIPTION.EXPIRED', 'EXPIRED')).status, 200);
  } finally {
    await server.close();
  }

  const updated = listDonorsWithDetails().find((entry) => entry.id === donor.id);
  assert.equal(updated.courtesyAccess, true);
  assert.equal(updated.accessExpiresAt, null);
  assert.equal(revokeCalls, 0);
  assert.equal(cancellationEmails.length, 0);
  assert.equal(thankYouEmails.length, 1);
  assert.equal(thankYouEmails[0].to, 'courtesy-cancel@example.com');
  assert.equal(thankYouEmails[0].subscriptionId, 'I-COURTESYCANCEL');
});

test('capture payments are recorded for admin view', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalGetSubscription = paypalService.getSubscription;
  paypalService.getSubscription = async () => {
    throw new Error('getSubscription should not be called for capture payments');
  };
  t.after(() => {
    paypalService.getSubscription = originalGetSubscription;
  });

  const donor = createDonor({
    email: 'capture@example.com',
    name: 'Capture Event',
    subscriptionId: 'I-CAPTURE',
    status: 'active',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const captureEvent = {
      id: 'WH-123',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: {
        id: 'CAPTURE-1',
        status: 'COMPLETED',
        amount: {
          value: '15.25',
          currency_code: 'USD',
        },
        create_time: '2024-01-01T00:00:00Z',
        supplementary_data: {
          related_ids: {
            subscription_id: 'I-CAPTURE',
          },
        },
      },
    };

    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(captureEvent),
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, { received: true });

    const donors = listDonorsWithDetails();
    const updatedDonor = donors.find((candidate) => candidate.id === donor.id);
    assert(updatedDonor, 'expected donor to be present after capture');
    assert(Array.isArray(updatedDonor.payments), 'expected payments array');
    assert.equal(updatedDonor.payments.length, 1);
    const [payment] = updatedDonor.payments;
    assert.equal(payment.paypalPaymentId, 'CAPTURE-1');
    assert.equal(payment.amount, 15.25);
    assert.equal(payment.currency, 'USD');

    const formattedPayment = payment && payment.amount
      ? `${payment.amount} ${payment.currency || ''}`.trim()
      : 'No payment recorded';
    assert.equal(
      formattedPayment,
      '15.25 USD',
      'admin view should display captured payment amount'
    );

    const duplicateResponse = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(captureEvent),
    });

    assert.equal(duplicateResponse.status, 200);
    const donorsAfterDuplicate = listDonorsWithDetails();
    const duplicateDonor = donorsAfterDuplicate.find(
      (candidate) => candidate.id === donor.id
    );
    assert.equal(duplicateDonor.payments.length, 1);
    assert.equal(duplicateDonor.payments[0].paypalPaymentId, 'CAPTURE-1');
  } finally {
    await server.close();
  }
});

test('activation payment triggers subscription thank-you email', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalNotifySubscriptionStarted = adminNotifications.notifySubscriptionStarted;
  adminNotifications.notifySubscriptionStarted = async () => {};
  t.after(() => {
    adminNotifications.notifySubscriptionStarted = originalNotifySubscriptionStarted;
  });

  const thankYouCalls = [];
  const originalSendThankYou = emailService.sendSubscriptionThankYouEmail;
  emailService.sendSubscriptionThankYouEmail = async (details) => {
    thankYouCalls.push(details);
  };
  t.after(() => {
    emailService.sendSubscriptionThankYouEmail = originalSendThankYou;
  });

  createDonor({
    email: 'new-supporter@example.com',
    name: 'New Supporter',
    subscriptionId: 'I-THANKS',
    status: 'pending',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const paymentEvent = {
      id: 'WH-THANKYOU',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: {
        id: 'PAYMENT-THANKYOU',
        status: 'COMPLETED',
        amount: {
          value: '9.99',
          currency_code: 'USD',
        },
        create_time: '2024-03-01T12:00:00Z',
        supplementary_data: {
          related_ids: {
            subscription_id: 'I-THANKS',
          },
        },
      },
    };

    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(paymentEvent),
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, { received: true });

    assert.equal(thankYouCalls.length, 1);
    assert.equal(thankYouCalls[0].to, 'new-supporter@example.com');
    assert.equal(thankYouCalls[0].subscriptionId, 'I-THANKS');
  } finally {
    await server.close();
  }
});

test('trial donor converts to active on payment without disrupting Plex access', { concurrency: false }, async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const plexService = require('../services/plex');
  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalCreateInvite = plexService.createInvite;

  // Mock Plex to show trial user already has access
  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [
    {
      id: '12345',
      email: 'trial-user@example.com',
      username: 'TrialUser',
    },
  ];
  plexService.createInvite = async () => {
    throw new Error('createInvite should not be called for existing Plex users');
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.createInvite = originalCreateInvite;
  });

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const trialExpiration = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const donor = createDonor({
    email: 'trial-user@example.com',
    name: 'Trial User',
    subscriptionId: 'I-TRIAL-TO-ACTIVE',
    status: 'trial',
    accessExpiresAt: trialExpiration,
    plexAccountId: '12345',
    plexEmail: 'trial-user@example.com',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const paymentEvent = {
      id: 'WH-TRIAL-PAYMENT',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: {
        id: 'PAYMENT-123',
        status: 'COMPLETED',
        amount: {
          value: '10.00',
          currency_code: 'USD',
        },
        create_time: '2024-01-15T00:00:00Z',
        supplementary_data: {
          related_ids: {
            subscription_id: 'I-TRIAL-TO-ACTIVE',
          },
        },
      },
    };

    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(paymentEvent),
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, { received: true });

    const donors = listDonorsWithDetails();
    const updatedDonor = donors.find((d) => d.id === donor.id);

    // Verify status changed from trial to active
    assert.equal(updatedDonor.status, 'active', 'donor should be active after payment');

    // Verify access expiration was cleared (no longer expiring)
    assert.equal(updatedDonor.accessExpiresAt, null, 'active donors should not have expiration');

    // Verify payment was recorded
    assert.equal(updatedDonor.payments.length, 1);
    assert.equal(updatedDonor.payments[0].amount, 10.00);

    // Verify lastPaymentAt was updated
    assert.equal(updatedDonor.lastPaymentAt, '2024-01-15T00:00:00Z');
  } finally {
    await server.close();
  }
});


test('automatic webhook invite logs relay diagnostics for generated invites', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalGetCurrentPlexShares = plexService.getCurrentPlexShares;
  const originalCreateInvite = plexService.createInvite;
  const originalSendInvite = emailService.sendInviteEmail;
  const createInviteCalls = [];
  const sentInviteEmails = [];

  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [];
  plexService.getCurrentPlexShares = async () => ({ success: true, shares: [] });
  plexService.createInvite = async (payload) => {
    createInviteCalls.push(payload);
    return {
      inviteId: 'relay-generated-1',
      inviteUrl: 'https://plex.local/invites/relay-generated-1',
      status: 'pending',
      invitedAt: new Date().toISOString(),
    };
  };
  emailService.sendInviteEmail = async (payload) => {
    sentInviteEmails.push(payload);
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.getCurrentPlexShares = originalGetCurrentPlexShares;
    plexService.createInvite = originalCreateInvite;
    emailService.sendInviteEmail = originalSendInvite;
  });

  createDonor({
    email: 'relay-user@privaterelay.appleid.com',
    name: 'Relay User',
    subscriptionId: 'I-RELAY-GENERATED',
    status: 'active',
    plexAccountId: 'relay-account',
    plexEmail: 'plex-user@example.com',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-RELAY-GENERATED',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-RELAY-GENERATED',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: {
            related_ids: {
              subscription_id: 'I-RELAY-GENERATED',
            },
          },
        },
      }),
    });
    assert.equal(response.status, 200);

    const generated = getRecentEvents(20).find((event) => event.eventType === 'invite.auto.generated');
    assert.ok(generated);
    const payload = JSON.parse(generated.payload);
    assert.equal(payload.donorEmailIsRelay, true);
    assert.equal(payload.plexEmailIsRelay, false);
    assert.equal(payload.emailsDiffer, true);
    assert.equal(createInviteCalls.length, 1);
    assert.equal(createInviteCalls[0].email, 'plex-user@example.com');
    assert.equal(sentInviteEmails.length, 1);
    assert.equal(sentInviteEmails[0].to, 'relay-user@privaterelay.appleid.com');
    assert.equal(sentInviteEmails[0].comingFromPlex, true, 'a linked Plex account gets the migrating welcome');
  } finally {
    await server.close();
  }
});

test('automatic webhook invite logs relay diagnostics for skip and failure outcomes', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalGetCurrentPlexShares = plexService.getCurrentPlexShares;
  const originalCreateInvite = plexService.createInvite;

  plexService.isConfigured = () => true;
  plexService.getCurrentPlexShares = async () => ({ success: true, shares: [] });

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.getCurrentPlexShares = originalGetCurrentPlexShares;
    plexService.createInvite = originalCreateInvite;
  });

  createDonor({
    email: 'skip-relay@privaterelay.appleid.com',
    name: 'Skip Relay',
    subscriptionId: 'I-RELAY-SKIP',
    status: 'active',
    plexAccountId: 'relay-skip',
    plexEmail: 'skip-plex@example.com',
  });

  createDonor({
    email: 'fail-relay@privaterelay.appleid.com',
    name: 'Fail Relay',
    subscriptionId: 'I-RELAY-FAIL',
    status: 'active',
    plexAccountId: 'relay-fail',
    plexEmail: 'fail-plex@example.com',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    plexService.listUsers = async () => [{ email: 'skip-relay@privaterelay.appleid.com', id: 'relay-skip' }];
    plexService.createInvite = async () => {
      throw new Error('createInvite should not run for skipped donor');
    };

    let response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-RELAY-SKIP',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-RELAY-SKIP',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: { related_ids: { subscription_id: 'I-RELAY-SKIP' } },
        },
      }),
    });
    assert.equal(response.status, 200);

    plexService.listUsers = async () => [];
    plexService.createInvite = async () => {
      throw new Error('simulated invite creation failure');
    };

    response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-RELAY-FAIL',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-RELAY-FAIL',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: { related_ids: { subscription_id: 'I-RELAY-FAIL' } },
        },
      }),
    });
    assert.equal(response.status, 200);

    const events = getRecentEvents(50);
    const skipped = events.find((event) => event.eventType === 'invite.auto.skipped' && JSON.parse(event.payload).reason === 'already_on_server');
    assert.ok(skipped);
    const skippedPayload = JSON.parse(skipped.payload);
    assert.equal(skippedPayload.donorEmailIsRelay, true);
    assert.equal(skippedPayload.plexEmailIsRelay, false);
    assert.equal(skippedPayload.emailsDiffer, true);
    assert.equal(Object.hasOwn(skippedPayload, 'email'), false);

    const failed = events.find((event) => event.eventType === 'invite.auto.failed');
    assert.ok(failed);
    const failedPayload = JSON.parse(failed.payload);
    assert.equal(failedPayload.donorEmailIsRelay, true);
    assert.equal(failedPayload.plexEmailIsRelay, false);
    assert.equal(failedPayload.emailsDiffer, true);
  } finally {
    await server.close();
  }
});

test('automatic webhook invite matching ignores donor contact email and uses Plex identity for invite target', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalGetCurrentPlexShares = plexService.getCurrentPlexShares;
  const originalCreateInvite = plexService.createInvite;

  plexService.isConfigured = () => true;
  const createInviteCalls = [];
  plexService.listUsers = async () => [
    {
      email: 'contact-address@example.com',
      username: 'another-user@example.com',
      id: 'different-account-id',
    },
  ];
  plexService.getCurrentPlexShares = async () => ({ success: true, shares: [] });
  plexService.createInvite = async (payload) => {
    createInviteCalls.push(payload);
    return {
      inviteId: 'invite-ignore-contact-email',
      inviteUrl: 'https://plex.local/invites/invite-ignore-contact-email',
      status: 'pending',
      invitedAt: new Date().toISOString(),
    };
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.getCurrentPlexShares = originalGetCurrentPlexShares;
    plexService.createInvite = originalCreateInvite;
  });

  createDonor({
    email: 'contact-address@example.com',
    name: 'Candidate Match Donor',
    subscriptionId: 'I-CANDIDATE-EMAIL-MATCH',
    status: 'active',
    plexAccountId: 'acct-candidate-123',
    plexEmail: 'hidden-relay@privaterelay.appleid.com',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-CANDIDATE-EMAIL-MATCH',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-CANDIDATE-EMAIL-MATCH',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: {
            related_ids: {
              subscription_id: 'I-CANDIDATE-EMAIL-MATCH',
            },
          },
        },
      }),
    });

    assert.equal(response.status, 200);

    assert.equal(createInviteCalls.length, 1);
    assert.equal(createInviteCalls[0].email, 'hidden-relay@privaterelay.appleid.com');

    const generated = getRecentEvents(20).find(
      (event) =>
        event.eventType === 'invite.auto.generated'
    );
    assert.ok(generated);
    const payload = JSON.parse(generated.payload);
    assert.equal(payload.donorEmailIsRelay, false);
    assert.equal(payload.plexEmailIsRelay, true);
    assert.equal(payload.emailsDiffer, true);
  } finally {
    await server.close();
  }
});

test('automatic webhook invite matching skips when Plex share matches only by plexEmail or plexAccountId', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalGetCurrentPlexShares = plexService.getCurrentPlexShares;
  const originalCreateInvite = plexService.createInvite;

  const createInviteCalls = [];
  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [];
  plexService.getCurrentPlexShares = async () => ({
    success: true,
    shares: [
      {
        emails: ['relay-or-plex@example.com'],
        userIds: ['acct-plex-123'],
        pending: false,
        status: 'accepted',
      },
    ],
  });
  plexService.createInvite = async (payload) => {
    createInviteCalls.push(payload);
    return {
      inviteId: 'should-not-be-used',
      inviteUrl: 'https://plex.local/invites/should-not-be-used',
      status: 'pending',
      invitedAt: new Date().toISOString(),
    };
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.getCurrentPlexShares = originalGetCurrentPlexShares;
    plexService.createInvite = originalCreateInvite;
  });

  const donor = createDonor({
    email: 'non-plex@example.com',
    name: 'Plex Identity Match Donor',
    subscriptionId: 'I-PLEX-IDENTITY-SHARE-MATCH',
    status: 'active',
    plexAccountId: 'acct-plex-123',
    plexEmail: 'relay-or-plex@example.com',
  });

  createInvite({
    donorId: donor.id,
    recipientEmail: 'relay-or-plex@example.com',
    inviteUrl: 'https://invite.example.com/relay-or-plex',
    note: 'Auto-generated after successful payment',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-PLEX-IDENTITY-SHARE-MATCH',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-PLEX-IDENTITY-SHARE-MATCH',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: {
            related_ids: {
              subscription_id: 'I-PLEX-IDENTITY-SHARE-MATCH',
            },
          },
        },
      }),
    });

    assert.equal(response.status, 200);
    assert.equal(createInviteCalls.length, 0);

    const skipped = getRecentEvents(30).find(
      (event) =>
        event.eventType === 'invite.auto.skipped' &&
        JSON.parse(event.payload).reason === 'share_already_present'
    );
    assert.ok(skipped);
    const payload = JSON.parse(skipped.payload);
    assert.equal(payload.donorEmailIsRelay, false);
    assert.equal(payload.plexEmailIsRelay, false);
    assert.equal(payload.emailsDiffer, true);
  } finally {
    await server.close();
  }
});

test('automatic webhook invite matching checks latest active invite recipient against Plex shares', { concurrency: false }, async (t) => {
  resetDatabase();

  const originalVerifySignature = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerifySignature;
  });

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalGetCurrentPlexShares = plexService.getCurrentPlexShares;
  const originalCreateInvite = plexService.createInvite;

  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [];
  plexService.getCurrentPlexShares = async () => ({
    success: true,
    shares: [
      {
        emails: ['trial-recipient@example.com'],
        userIds: ['other-id'],
        pending: false,
        status: 'accepted',
      },
    ],
  });
  plexService.createInvite = async () => {
    throw new Error('createInvite should not be called when active invite recipient matches share');
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.getCurrentPlexShares = originalGetCurrentPlexShares;
    plexService.createInvite = originalCreateInvite;
  });

  const donor = createDonor({
    email: 'billing-contact@example.com',
    name: 'Recipient Match Donor',
    subscriptionId: 'I-CANDIDATE-INVITE-RECIPIENT',
    status: 'active',
    plexAccountId: 'acct-invite-456',
    plexEmail: 'relay-only@privaterelay.appleid.com',
  });

  createInvite({
    donorId: donor.id,
    recipientEmail: 'trial-recipient@example.com',
    inviteUrl: 'https://invite.example.com/trial-recipient',
    note: 'auto-generated for trial',
  });

  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);

  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'WH-CANDIDATE-INVITE-RECIPIENT',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: 'PAYMENT-CANDIDATE-INVITE-RECIPIENT',
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: {
            related_ids: {
              subscription_id: 'I-CANDIDATE-INVITE-RECIPIENT',
            },
          },
        },
      }),
    });

    assert.equal(response.status, 200);

    const skipped = getRecentEvents(30).find(
      (event) =>
        event.eventType === 'invite.auto.skipped' &&
        JSON.parse(event.payload).reason === 'share_already_present'
    );
    assert.ok(skipped);

    const generated = getRecentEvents(30).find(
      (event) => event.eventType === 'invite.auto.generated'
    );
    assert.equal(generated, undefined);
  } finally {
    await server.close();
  }
});

function seedPlexCatalog() {
  settingsStore.updateGroup('plex', {
    libraryCatalog: JSON.stringify([
      { id: '1', title: 'Movies', type: 'movie', visibility: 'available' },
      { id: '2', title: 'TV Shows', type: 'show', visibility: 'available' },
    ]),
  });
}

async function postPayment(subscriptionId) {
  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);
  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: `WH-${subscriptionId}`,
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: `PAY-${subscriptionId}`,
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: { related_ids: { subscription_id: subscriptionId } },
        },
      }),
    });
    assert.equal(response.status, 200);
  } finally {
    await server.close();
  }
}

function stubPlexForInvites(t) {
  const calls = [];
  const stubs = {
    isConfigured: () => true,
    listUsers: async () => [],
    getCurrentPlexShares: async () => ({ success: true, shares: [] }),
    createInvite: async (payload) => {
      calls.push(payload);
      return { inviteId: 'lib-1', inviteUrl: 'https://plex.local/i/1', status: 'pending', invitedAt: new Date().toISOString() };
    },
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = plexService[key];
    plexService[key] = value;
    t.after(() => {
      plexService[key] = original;
    });
  });
  const originalVerify = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  const originalSend = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async () => {};
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerify;
    emailService.sendInviteEmail = originalSend;
  });
  return calls;
}

test('a paying member who has not chosen libraries gets no automatic invite yet', { concurrency: false }, async (t) => {
  resetDatabase();
  seedPlexCatalog();
  const calls = stubPlexForInvites(t);
  createDonor({
    email: 'chooser@example.com',
    name: 'Chooser',
    subscriptionId: 'I-LIB-WAIT',
    status: 'active',
    plexAccountId: 'acct-wait',
    plexEmail: 'chooser@example.com',
  });

  await postPayment('I-LIB-WAIT');

  assert.equal(calls.length, 0);
  const skipped = getRecentEvents(20).find((event) => event.eventType === 'invite.auto.skipped');
  assert.ok(skipped);
  assert.equal(JSON.parse(skipped.payload).reason, 'libraries_not_chosen');
});

test('the automatic invite carries the libraries the member picked', { concurrency: false }, async (t) => {
  resetDatabase();
  seedPlexCatalog();
  const calls = stubPlexForInvites(t);
  const donor = createDonor({
    email: 'picker@example.com',
    name: 'Picker',
    subscriptionId: 'I-LIB-PICKED',
    status: 'active',
    plexAccountId: 'acct-picked',
    plexEmail: 'picker@example.com',
  });
  setDonorLibrarySelection(donor.id, { plex: ['2'], chosenAt: { plex: new Date().toISOString() } });

  await postPayment('I-LIB-PICKED');

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].librarySectionIds, ['2']);
  assert.deepEqual(calls[0].libraryIds, ['2']);
});

test('a paying member already on the server is not held back for libraries', { concurrency: false }, async (t) => {
  resetDatabase();
  seedPlexCatalog();
  const calls = stubPlexForInvites(t);
  plexService.listUsers = async () => [{ email: 'already@example.com', id: 'u1' }];
  createDonor({
    email: 'already@example.com',
    name: 'Already',
    subscriptionId: 'I-LIB-ALREADY',
    status: 'active',
    plexAccountId: 'acct-already',
    plexEmail: 'already@example.com',
  });

  await postPayment('I-LIB-ALREADY');

  assert.equal(calls.length, 0);
  const reasons = getRecentEvents(20)
    .filter((event) => event.eventType === 'invite.auto.skipped')
    .map((event) => JSON.parse(event.payload).reason);
  assert.ok(reasons.includes('already_on_server'), reasons.join(','));
  assert.ok(!reasons.includes('libraries_not_chosen'));
});

async function postPaymentEvent(subscriptionId, paymentId) {
  const app = express();
  app.use('/', webhookRouter);
  const server = await startServer(app);
  try {
    const response = await fetch(`${server.origin}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: `WH-${paymentId}`,
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: {
          id: paymentId,
          status: 'COMPLETED',
          amount: { value: '10.00', currency_code: 'USD' },
          supplementary_data: { related_ids: { subscription_id: subscriptionId } },
        },
      }),
    });
    assert.equal(response.status, 200);
  } finally {
    await server.close();
  }
}

test('payment creates a Silo invite Silo already emailed: no email, no cancel, and a later webhook does not email it', { concurrency: false }, async (t) => {
  resetDatabase();
  const siloService = require('../services/silo');
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));

  // Silo lists the invitation as pending once it exists.
  let pendingEmail = null;
  let createCalls = 0;
  let cancelCalls = 0;
  const stubs = {
    isConfigured: () => true,
    listUsers: async () => [],
    listLibraries: async () => [],
    getCurrentPlexShares: async () => ({
      success: true,
      shares: pendingEmail
        ? [{ id: 'invitation:9', emails: [pendingEmail], userIds: [], status: 'pending', pending: true }]
        : [],
    }),
    createInvite: async ({ email }) => {
      createCalls += 1;
      pendingEmail = email;
      return {
        inviteId: 'silo-invite:9',
        inviteUrl: 'https://silo.example.com/invite#t',
        status: 'pending',
        deliveryStatus: 'sent',
        expiresAt: '2026-12-10T00:00:00.000Z',
      };
    },
    cancelInvite: async () => {
      cancelCalls += 1;
      return { success: true };
    },
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = siloService[key];
    siloService[key] = value;
    t.after(() => {
      siloService[key] = original;
    });
  });
  const originalVerify = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  const emails = [];
  const originalSend = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async (payload) => {
    emails.push(payload);
  };
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerify;
    emailService.sendInviteEmail = originalSend;
  });

  const donor = createDonor({
    email: 'silo-payer@example.com',
    name: 'Silo Payer',
    subscriptionId: 'I-SILO-SENT',
    status: 'active',
  });

  await postPaymentEvent('I-SILO-SENT', 'PAY-SILO-1');

  assert.equal(createCalls, 1);
  assert.equal(emails.length, 0);
  assert.equal(cancelCalls, 0);
  const [stored] = db.prepare('SELECT * FROM invites WHERE donor_id = ?').all(donor.id);
  assert.equal(stored.email_delivered_by, 'server');
  assert.equal(stored.expires_at, '2026-12-10T00:00:00.000Z');
  assert.ok(stored.email_sent_at, 'marked sent so a later webhook does not email it');
  assert.equal(stored.revoked_at, null);

  await postPaymentEvent('I-SILO-SENT', 'PAY-SILO-2');

  assert.equal(createCalls, 1);
  assert.equal(emails.length, 0);
  assert.equal(cancelCalls, 0);
});

function stubSiloForWebhook(t, overrides) {
  const siloService = require('../services/silo');
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const stubs = {
    isConfigured: () => true,
    listUsers: async () => [],
    listLibraries: async () => [],
    getCurrentPlexShares: async () => ({ success: true, shares: [] }),
    cancelInvite: async () => ({ success: true }),
    ...overrides,
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = siloService[key];
    siloService[key] = value;
    t.after(() => {
      siloService[key] = original;
    });
  });
  const originalVerify = paypalService.verifyWebhookSignature;
  paypalService.verifyWebhookSignature = async () => ({ verified: true });
  const emails = [];
  const originalSend = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async (payload) => {
    emails.push(payload);
  };
  t.after(() => {
    paypalService.verifyWebhookSignature = originalVerify;
    emailService.sendInviteEmail = originalSend;
  });
  return emails;
}

function seedSentSiloInvite(subscriptionId, extra = {}) {
  const { recordInviteDelivery } = require('../db');
  const donor = createDonor({
    email: `${subscriptionId.toLowerCase()}@example.com`,
    name: 'Silo Member',
    subscriptionId,
    status: 'active',
  });
  const invite = createInvite({
    donorId: donor.id,
    inviteId: 'silo-invite:41',
    inviteUrl: 'https://silo.example.com/invite#OLD',
    recipientEmail: donor.email,
    ...extra,
  });
  recordInviteDelivery(invite.id, { deliveredBy: 'member_hub', markSent: true });
  return { donor, invite };
}

test('payment for a member whose Silo invite expired re-issues it and never emails the stored link', { concurrency: false }, async (t) => {
  resetDatabase();
  let createCalls = 0;
  const emails = stubSiloForWebhook(t, {
    getInvitation: async () => ({ status: 'expired', expiresAt: null, email: '' }),
    createInvite: async () => {
      createCalls += 1;
      return {
        inviteId: 'silo-invite:42',
        inviteUrl: 'https://silo.example.com/invite#NEW',
        status: 'pending',
        hasClaimLink: true,
        deliveryStatus: 'not_configured',
        expiresAt: '2026-12-20T00:00:00.000Z',
      };
    },
  });
  const { donor } = seedSentSiloInvite('I-SILO-EXPIRED');

  await postPaymentEvent('I-SILO-EXPIRED', 'PAY-SILO-EXP-1');

  assert.equal(createCalls, 1);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].inviteUrl, 'https://silo.example.com/invite#NEW');
  assert.ok(emails.every((email) => !String(email.inviteUrl).includes('#OLD')));
  const invites = db.prepare('SELECT * FROM invites WHERE donor_id = ? ORDER BY id').all(donor.id);
  assert.ok(invites[0].revoked_at, 'the dead invite is revoked');
  assert.equal(invites[1].plex_invite_id, 'silo-invite:42');
  const event = getRecentEvents(30).find((entry) => entry.eventType === 'invite.auto.resent');
  assert.ok(event, 'logs the resend outcome');
  assert.equal(JSON.parse(event.payload).outcome, 'reissued');
});

test('payment for a stale Silo invite never emails the stored link when Silo cannot be reached', { concurrency: false }, async (t) => {
  resetDatabase();
  const previousStale = process.env.PLEX_INVITE_STALE_DAYS;
  process.env.PLEX_INVITE_STALE_DAYS = '1';
  t.after(() => {
    if (previousStale === undefined) delete process.env.PLEX_INVITE_STALE_DAYS;
    else process.env.PLEX_INVITE_STALE_DAYS = previousStale;
  });
  let createCalls = 0;
  const emails = stubSiloForWebhook(t, {
    getInvitation: async () => {
      throw new Error('Silo is down');
    },
    createInvite: async () => {
      createCalls += 1;
      throw new Error('Silo is down');
    },
  });
  seedSentSiloInvite('I-SILO-STALE', { invitedAt: '2020-01-01T00:00:00.000Z' });

  await postPaymentEvent('I-SILO-STALE', 'PAY-SILO-STALE-1');

  assert.equal(createCalls, 0);
  assert.equal(emails.length, 0);
  const event = getRecentEvents(30).find((entry) => entry.eventType === 'invite.auto.resent');
  assert.ok(event, 'logs the resend outcome');
  assert.equal(JSON.parse(event.payload).outcome, 'unreachable');
});
