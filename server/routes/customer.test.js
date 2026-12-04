process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET =
  process.env.SESSION_SECRET || 'customer-router-test-session';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const testDbDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'member-hub-customer-db-')
  );
  process.env.DATABASE_FILE = path.join(testDbDir, 'database.sqlite');
}

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const session = require('express-session');
const fetch = require('node-fetch');
const { test } = require('node:test');
const nodemailer = require('nodemailer');

const config = require('../config');
const customerRouter = require('./customer');
const {
  db,
  createDonor,
  updateDonorPassword,
  getDonorById,
  markDonorEmailVerified,
  createDonorEmailVerificationToken,
  createDonorPasswordResetToken,
  getRecentEvents,
  createInvite,
  recordInviteDelivery,
} = require('../db');
const { hashPasswordSync, verifyPasswordSync } = require('../utils/passwords');
const { totp } = require('../utils/totp');
const paypalService = require('../services/paypal');
const emailService = require('../services/email');
const plexService = require('../services/plex');
const { ensureSessionToken } = require('../utils/session-tokens');
const settingsStore = require('../state/settings');

const testDataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'member-hub-customer-router-')
);
config.dataDir = testDataDir;

const SESSION_COOKIE_NAME = 'plex-donate.sid';

function resetDatabase() {
  db.exec(`
    DELETE FROM donors;
    DELETE FROM invites;
    DELETE FROM events;
    DELETE FROM payments;
    DELETE FROM sessions;
    DELETE FROM settings;
    DELETE FROM support_messages;
    DELETE FROM support_requests;
    DELETE FROM email_verification_tokens;
    DELETE FROM password_reset_tokens;
    DELETE FROM donor_two_factor_recovery_codes;
    DELETE FROM invite_resends;
  `);
}

function assertDefaultAnnouncement(announcement) {
  assert.ok(announcement);
  assert.equal(announcement.enabled, false);
  assert.equal(announcement.title, '');
  assert.equal(announcement.body, '');
  assert.equal(announcement.tone, 'info');
  assert.equal(announcement.dismissible, true);
  assert.equal(announcement.cta, null);
}

class TestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.sessionToken = null;
  }

  getCookieHeader() {
    if (this.cookies.size === 0) {
      return '';
    }
    return Array.from(this.cookies.values()).join('; ');
  }

  storeCookies(setCookieHeaders) {
    setCookieHeaders.forEach((header) => {
      if (!header) {
        return;
      }
      const [cookiePart] = header.split(';');
      if (!cookiePart) {
        return;
      }
      const separatorIndex = cookiePart.indexOf('=');
      if (separatorIndex === -1) {
        return;
      }
      const name = cookiePart.slice(0, separatorIndex);
      const value = cookiePart.slice(separatorIndex + 1);
      if (!value) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, `${name}=${value}`);
      }
    });
  }

  async request(pathname, { method = 'GET', headers = {}, body } = {}) {
    const url = new URL(pathname, this.baseUrl);
    const requestHeaders = { ...headers };

    if (this.sessionToken) {
      url.searchParams.set('session', this.sessionToken);
      requestHeaders['x-session-token'] = this.sessionToken;
    }

    const cookieHeader = this.getCookieHeader();
    if (cookieHeader) {
      requestHeaders.cookie = cookieHeader;
    }

    let requestBody = body;
    if (
      requestBody &&
      typeof requestBody === 'object' &&
      !Buffer.isBuffer(requestBody) &&
      !(requestBody instanceof URLSearchParams) &&
      typeof requestBody !== 'string'
    ) {
      requestBody = JSON.stringify(requestBody);
      if (!requestHeaders['content-type']) {
        requestHeaders['content-type'] = 'application/json';
      }
    }

    const response = await fetch(url.toString(), {
      method,
      headers: requestHeaders,
      body: requestBody,
    });

    const rawHeaders =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : response.headers.raw
        ? response.headers.raw()['set-cookie'] || []
        : (() => {
            const single = response.headers.get('set-cookie');
            return single ? [single] : [];
          })();

    if (Array.isArray(rawHeaders)) {
      this.storeCookies(rawHeaders);
    }

    try {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const clone = response.clone();
        const data = await clone.json();
        if (data && Object.prototype.hasOwnProperty.call(data, 'sessionToken')) {
          const token = data.sessionToken;
          this.sessionToken = typeof token === 'string' && token ? token : null;
        }
      }
    } catch (err) {
      // ignore JSON parse errors when updating session token
    }

    return response;
  }

  get(pathname, options = {}) {
    return this.request(pathname, { ...options, method: 'GET' });
  }

  post(pathname, options = {}) {
    return this.request(pathname, { ...options, method: 'POST' });
  }
}

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      name: SESSION_COOKIE_NAME,
      secret: process.env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
    })
  );

  app.post('/test/setup-session', (req, res) => {
    const { customerId = null } = req.body || {};
    if (customerId) {
      req.session.customerId = customerId;
    } else {
      delete req.session.customerId;
    }
    const sessionToken = ensureSessionToken(req);
    res.json({
      customerId: req.session.customerId || null,
      sessionToken,
    });
  });

  app.use('/customer', customerRouter);

  return app;
}

async function withTestServer(callback) {
  const app = createTestServer();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const client = new TestClient(baseUrl);

  try {
    await callback(client);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test(
  'customer login refreshes pending PayPal subscription',
  async (t) => {
    resetDatabase();
    t.after(resetDatabase);

    const password = 'pending-login-password';
    const donor = createDonor({
      email: 'login-refresh@example.com',
      name: 'Login Refresh',
      subscriptionId: 'I-LOGINREFRESH',
      status: 'pending',
    });
    updateDonorPassword(donor.id, hashPasswordSync(password));
    markDonorEmailVerified(donor.id);

    const paypalMock = t.mock.method(
      paypalService,
      'getSubscription',
      async (subscriptionId) => {
        assert.equal(subscriptionId, 'I-LOGINREFRESH');
        return {
          status: 'ACTIVE',
          billing_info: {
            last_payment: { time: '2024-01-15T12:34:56Z' },
          },
        };
      }
    );

    await withTestServer(async (client) => {
      const response = await client.post('/customer/login', {
        body: { email: donor.email, password },
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.authenticated, true);
      assertDefaultAnnouncement(payload.announcement);
      assert.ok(payload.donor);
      assert.equal(payload.donor.status, 'active');
      assert.equal(payload.donor.lastPaymentAt, '2024-01-15T12:34:56Z');
    });

    assert.equal(paypalMock.mock.callCount(), 1);
    const refreshed = getDonorById(donor.id);
    assert.equal(refreshed.status, 'active');
    assert.equal(refreshed.lastPaymentAt, '2024-01-15T12:34:56Z');
  }
);

test('password reset request sends email for verified donor', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  settingsStore.updateGroup('smtp', {
    host: 'smtp.test',
    port: 2525,
    secure: false,
    from: 'Member Hub <notify@example.com>',
  });

  const sentMessages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      sentMessages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const donor = createDonor({
    email: 'reset-request@example.com',
    name: 'Reset Request',
    status: 'active',
  });
  updateDonorPassword(donor.id, hashPasswordSync('ExistingPass123!'));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    const response = await client.post('/customer/password/reset/request', {
      body: { email: donor.email },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.success, true);
    assert.match(payload.message, /reset link/i);
  });

  const tokenRow = db
    .prepare('SELECT COUNT(*) AS count FROM password_reset_tokens WHERE donor_id = ?')
    .get(donor.id);
  assert.equal(tokenRow.count, 1);
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].subject || '', /reset/i);
  assert.match(sentMessages[0].html || '', /reset=/i);
});

test('password reset updates password and signs donor in', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const donor = createDonor({
    email: 'reset-complete@example.com',
    name: 'Reset Complete',
    status: 'active',
  });
  const originalHash = hashPasswordSync('OldPass123!');
  updateDonorPassword(donor.id, originalHash);
  markDonorEmailVerified(donor.id);
  const tokenRecord = createDonorPasswordResetToken(donor.id, {
    expiresInHours: 4,
  });

  await withTestServer(async (client) => {
    const response = await client.post('/customer/password/reset', {
      body: {
        token: tokenRecord.token,
        password: 'BrandNew123!',
        confirmPassword: 'BrandNew123!',
      },
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.authenticated, true);
    assert.ok(payload.donor);
    assert.equal(payload.donor.id, donor.id);
  });

  const updatedRow = db
    .prepare('SELECT password_hash FROM donors WHERE id = ?')
    .get(donor.id);
  assert.ok(updatedRow.password_hash && updatedRow.password_hash.startsWith('pbkdf2$'));
  assert.notEqual(updatedRow.password_hash, originalHash);
  assert.ok(verifyPasswordSync('BrandNew123!', updatedRow.password_hash));
  const remainingTokens = db
    .prepare('SELECT COUNT(*) AS count FROM password_reset_tokens WHERE donor_id = ?')
    .get(donor.id);
  assert.equal(remainingTokens.count, 0);
});

test('email verification is required before login', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'VerifyMe123!';
  const donor = createDonor({
    email: 'verify-flow@example.com',
    name: 'Verify Flow',
    status: 'pending',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  const tokenRecord = createDonorEmailVerificationToken(donor.id);

  await withTestServer(async (client) => {
    let response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 403);
    let payload = await response.json();
    assert.equal(payload.verificationRequired, true);
    assert.match(payload.error, /verify your email/i);

    response = await client.post('/customer/verify', {
      body: { token: tokenRecord.token },
    });
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.authenticated, true);
    assertDefaultAnnouncement(payload.announcement);
    assert.ok(payload.donor);
    assert.equal(payload.donor.emailVerified, true);

    const logoutResponse = await client.post('/customer/logout');
    assert.equal(logoutResponse.status, 200);
    await logoutResponse.json();

    response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.authenticated, true);
    assertDefaultAnnouncement(payload.announcement);
    assert.equal(payload.donor.emailVerified, true);
  });

  const verificationState = db
    .prepare('SELECT email_verified_at FROM donors WHERE id = ?')
    .get(donor.id);
  assert.ok(verificationState.email_verified_at);

  const remainingTokens = db
    .prepare('SELECT COUNT(*) AS count FROM email_verification_tokens WHERE donor_id = ?')
    .get(donor.id);
  assert.equal(remainingTokens.count, 0);
});

test('customer can enable 2FA and finish login with an authenticator code', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'Enable2fa123!';
  const donor = createDonor({
    email: 'totp-customer@example.com',
    name: 'Two Factor Donor',
    status: 'active',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  let manualEntryKey = '';

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const setupResponse = await client.post('/customer/2fa/setup');
    assert.equal(setupResponse.status, 200);
    const setupPayload = await setupResponse.json();
    assert.ok(setupPayload.setup);
    assert.match(setupPayload.setup.otpauthUrl, /^otpauth:\/\/totp\//);
    manualEntryKey = setupPayload.setup.manualEntryKey;

    const verifyResponse = await client.post('/customer/2fa/setup/verify', {
      body: { code: totp(manualEntryKey) },
    });
    assert.equal(verifyResponse.status, 200);
    const verifyPayload = await verifyResponse.json();
    assert.equal(verifyPayload.twoFactor.enabled, true);
    assert.equal(Array.isArray(verifyPayload.recoveryCodes), true);
    assert.equal(verifyPayload.recoveryCodes.length, 8);

    const logoutResponse = await client.post('/customer/logout');
    assert.equal(logoutResponse.status, 200);
    await logoutResponse.json();

    const challengeResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(challengeResponse.status, 200);
    const challengePayload = await challengeResponse.json();
    assert.equal(challengePayload.authenticated, false);
    assert.equal(challengePayload.requiresTwoFactor, true);

    const totpResponse = await client.post('/customer/login/totp', {
      body: { code: totp(manualEntryKey) },
    });
    assert.equal(totpResponse.status, 200);
    const finalPayload = await totpResponse.json();
    assert.equal(finalPayload.authenticated, true);
    assert.ok(finalPayload.donor);
    assert.equal(finalPayload.donor.twoFactor.enabled, true);
  });

  const refreshed = getDonorById(donor.id);
  assert.equal(refreshed.twoFactor.enabled, true);
  const recoveryCodeCount = db
    .prepare(
      'SELECT COUNT(*) AS count FROM donor_two_factor_recovery_codes WHERE donor_id = ? AND used_at IS NULL'
    )
    .get(donor.id);
  assert.equal(recoveryCodeCount.count, 8);
});

test('customer can recover 2FA login with a recovery code and it is single use', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'Recover2fa123!';
  const donor = createDonor({
    email: 'recovery-customer@example.com',
    name: 'Recovery Donor',
    status: 'active',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  let recoveryCode = '';

  await withTestServer(async (client) => {
    let response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/2fa/setup');
    assert.equal(response.status, 200);
    const setupPayload = await response.json();

    response = await client.post('/customer/2fa/setup/verify', {
      body: { code: totp(setupPayload.setup.manualEntryKey) },
    });
    assert.equal(response.status, 200);
    const verifyPayload = await response.json();
    recoveryCode = verifyPayload.recoveryCodes[0];

    response = await client.post('/customer/logout');
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/login/recovery', {
      body: { recoveryCode },
    });
    assert.equal(response.status, 200);
    const recoveredPayload = await response.json();
    assert.equal(recoveredPayload.authenticated, true);

    response = await client.post('/customer/logout');
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/login/recovery', {
      body: { recoveryCode },
    });
    assert.equal(response.status, 401);
    const rejectedPayload = await response.json();
    assert.match(rejectedPayload.error, /invalid recovery code/i);
  });
});

test('customer can regenerate recovery codes and disable 2FA from account settings', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'Settings2fa123!';
  const donor = createDonor({
    email: 'settings-customer@example.com',
    name: 'Settings Donor',
    status: 'active',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    let response = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(response.status, 200);
    await response.json();

    response = await client.post('/customer/2fa/setup');
    assert.equal(response.status, 200);
    const setupPayload = await response.json();

    response = await client.post('/customer/2fa/setup/verify', {
      body: { code: totp(setupPayload.setup.manualEntryKey) },
    });
    assert.equal(response.status, 200);
    const enablePayload = await response.json();
    const originalCodes = enablePayload.recoveryCodes.slice();

    response = await client.post('/customer/2fa/recovery-codes/regenerate', {
      body: { currentPassword: password },
    });
    assert.equal(response.status, 200);
    const regenPayload = await response.json();
    assert.equal(regenPayload.twoFactor.enabled, true);
    assert.equal(regenPayload.recoveryCodes.length, 8);
    assert.notDeepEqual(regenPayload.recoveryCodes, originalCodes);

    response = await client.request('/customer/2fa', {
      method: 'DELETE',
      body: { currentPassword: password },
    });
    assert.equal(response.status, 200);
    const disablePayload = await response.json();
    assert.equal(disablePayload.twoFactor.enabled, false);
  });

  const refreshed = getDonorById(donor.id);
  assert.equal(refreshed.twoFactor.enabled, false);
  const recoveryCodeCount = db
    .prepare(
      'SELECT COUNT(*) AS count FROM donor_two_factor_recovery_codes WHERE donor_id = ?'
    )
    .get(donor.id);
  assert.equal(recoveryCodeCount.count, 0);
});

test(
  'customer session refreshes pending PayPal subscription',
  async (t) => {
    resetDatabase();
    t.after(resetDatabase);

    const donor = createDonor({
      email: 'session-refresh@example.com',
      name: 'Session Refresh',
      subscriptionId: 'I-SESSIONREFRESH',
      status: 'pending',
    });

    const paypalMock = t.mock.method(
      paypalService,
      'getSubscription',
      async (subscriptionId) => {
        assert.equal(subscriptionId, 'I-SESSIONREFRESH');
        return {
          status: 'ACTIVE',
          billing_info: {
            last_payment: { time: '2024-02-20T00:00:00Z' },
          },
        };
      }
    );

    await withTestServer(async (client) => {
      const setupResponse = await client.post('/test/setup-session', {
        body: { customerId: donor.id },
      });
      assert.equal(setupResponse.status, 200);
      await setupResponse.json();

      const response = await client.get('/customer/session');
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.authenticated, true);
      assertDefaultAnnouncement(payload.announcement);
      assert.ok(payload.donor);
      assert.equal(payload.donor.status, 'active');
      assert.equal(payload.donor.subscriptionId, 'I-SESSIONREFRESH');
      assert.equal(payload.donor.lastPaymentAt, '2024-02-20T00:00:00Z');
    });

    assert.equal(paypalMock.mock.callCount(), 1);
    const refreshed = getDonorById(donor.id);
    assert.equal(refreshed.status, 'active');
  assert.equal(refreshed.lastPaymentAt, '2024-02-20T00:00:00Z');
  }
);

test('customer profile rejects PayPal subscription email mismatches', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const donor = createDonor({
    email: 'profile-owner@example.com',
    name: 'Profile Owner',
    status: 'pending',
  });

  const paypalMock = t.mock.method(
    paypalService,
    'getSubscription',
    async (subscriptionId) => {
      assert.equal(subscriptionId, 'I-MISMATCH-PROFILE');
      return {
        status: 'ACTIVE',
        subscriber: {
          email_address: 'different@example.com',
        },
      };
    }
  );

  await withTestServer(async (client) => {
    const setupResponse = await client.post('/test/setup-session', {
      body: { customerId: donor.id },
    });
    assert.equal(setupResponse.status, 200);
    await setupResponse.json();

    const response = await client.post('/customer/profile', {
      body: {
        email: donor.email,
        name: donor.name,
        subscriptionId: 'I-MISMATCH-PROFILE',
      },
    });

    assert.equal(response.status, 403);
    const payload = await response.json();
    assert.match(payload.error, /does not match/i);
  });

  assert.equal(paypalMock.mock.callCount(), 1);
  const unchanged = getDonorById(donor.id);
  assert.equal(unchanged.subscriptionId, null);
  assert.equal(unchanged.status, 'pending');
});


test('customer can start a trial from the dashboard', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'TrialTime123!';
  const donor = createDonor({
    email: 'trial-dashboard@example.com',
    name: 'Trial Dashboard',
    status: 'cancelled',
    plexAccountId: 'plex-trial-dashboard',
    plexEmail: 'trial-dashboard@example.com',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  let trialPayload = null;

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 200);
    trialPayload = await trialResponse.json();
    assertDefaultAnnouncement(trialPayload.announcement);
    assert.ok(trialPayload.donor);
    assert.equal(trialPayload.donor.id, donor.id);
    assert.equal(trialPayload.donor.status, 'trial');
    assert.equal(typeof trialPayload.donor.accessExpiresAt, 'string');
    assert.ok(Date.parse(trialPayload.donor.accessExpiresAt) > Date.now());
  });

  assert.ok(trialPayload);
  const updated = getDonorById(donor.id);
  assert.equal(updated.status, 'trial');
  assert.equal(updated.accessExpiresAt, trialPayload.donor.accessExpiresAt);
  assert.ok(Date.parse(updated.accessExpiresAt) > Date.now());
});

test('customer trial start requires a linked Plex account', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'LinkPlex987!';
  const donor = createDonor({
    email: 'noplex@example.com',
    name: 'No Plex Link',
    status: 'pending',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 409);
    const payload = await trialResponse.json();
    assert.match(payload.error, /link your plex account/i);
  });

  const unchanged = getDonorById(donor.id);
  assert.equal(unchanged.status, 'pending');
  assert.equal(unchanged.accessExpiresAt, null);
});

test('customer trial start is blocked when a trial is already active', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'TrialActive456!';
  const existingExpiration = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const donor = createDonor({
    email: 'trialing@example.com',
    name: 'Already Trialing',
    status: 'trial',
    accessExpiresAt: existingExpiration,
    plexAccountId: 'plex-trialing',
    plexEmail: 'trialing@example.com',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 409);
    const payload = await trialResponse.json();
    assert.match(payload.error, /trial is already in progress/i);
  });

  const unchanged = getDonorById(donor.id);
  assert.equal(unchanged.status, 'trial');
  assert.equal(unchanged.accessExpiresAt, existingExpiration);
});

test('customer trial start is blocked when trial has already been used', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'TrialExpired789!';
  const donor = createDonor({
    email: 'trial-expired@example.com',
    name: 'Trial Expired',
    status: 'trial_expired',
    plexAccountId: 'plex-trial-expired',
    plexEmail: 'trial-expired@example.com',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 409);
    const payload = await trialResponse.json();
    assert.match(payload.error, /trial has already been used/i);
  });

  const unchanged = getDonorById(donor.id);
  assert.equal(unchanged.status, 'trial_expired');
  assert.equal(unchanged.accessExpiresAt, null);
});


test('customer support workflow creates thread and notifies admin', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  settingsStore.updateGroup('smtp', {
    host: 'smtp.test',
    port: 2525,
    secure: false,
    from: 'Member Hub <notify@example.com>',
    supportNotificationEmail: 'Support Team <support@example.com>',
  });

  const sentMessages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      sentMessages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const donor = createDonor({
    email: 'supporter@example.com',
    name: 'Supportive Donor',
    status: 'active',
  });

  await withTestServer(async (client) => {
    const setupResponse = await client.post('/test/setup-session', {
      body: { customerId: donor.id },
    });
    assert.equal(setupResponse.status, 200);
    await setupResponse.json();

    const createResponse = await client.post('/customer/support', {
      body: {
        subject: 'Library access issue',
        message: 'I cannot see the new movies library.',
        displayName: 'Supportive Donor',
      },
    });
    assert.equal(createResponse.status, 201);
    const createdPayload = await createResponse.json();
    assert.ok(createdPayload.thread);
    assert.equal(createdPayload.thread.request.donorId, donor.id);
    assert.equal(createdPayload.thread.messages.length, 1);
    const threadId = createdPayload.thread.request.id;

    const listResponse = await client.get('/customer/support');
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json();
    assert.ok(Array.isArray(listPayload.threads));
    assert.equal(listPayload.threads.length, 1);

    const replyResponse = await client.post(
      `/customer/support/${threadId}/replies`,
      {
        body: {
          message: 'Thanks for checking into this!',
          displayName: 'Supportive Donor',
        },
      }
    );
    assert.equal(replyResponse.status, 201);
    const replyPayload = await replyResponse.json();
    assert.equal(replyPayload.thread.messages.length, 2);
  });

  assert.equal(sentMessages.length, 2);
  const recipientAddresses = sentMessages.map((mail) => mail.to);
  assert.ok(
    recipientAddresses.every(
      (address) => address === 'Support Team <support@example.com>'
    )
  );
});

test('dashboard page includes relay advisory and FAQ guidance', () => {
  const dashboardHtmlPath = path.join(__dirname, '..', '..', 'public', 'dashboard.html');
  const html = fs.readFileSync(dashboardHtmlPath, 'utf8');
  assert.match(
    html,
    /If you use Apple ‘Hide My Email’, Plex invites may not map to your expected address\./
  );
  assert.match(html, /Why did my Plex invite go to a different email\?/);
});

test('dashboard continues the six-step supporter onboarding journey', () => {
  const dashboardHtmlPath = path.join(
    __dirname,
    '..',
    '..',
    'public',
    'dashboard.html'
  );
  const html = fs.readFileSync(dashboardHtmlPath, 'utf8');

  assert.match(html, /id="step-account"/);
  assert.match(html, /id="step-email"/);
  assert.match(html, /id="step-plex"/);
  assert.match(html, /id="step-libraries"/);
  assert.match(html, /id="step-subscription"/);
  assert.match(html, /id="step-complete"/);
  // Libraries are chosen after Plex and before access is activated.
  assert.match(
    html,
    /id="step-plex"[\s\S]*id="step-libraries"[\s\S]*id="step-subscription"/
  );
  assert.match(html, /id="step-libraries-grid" class="member-library-grid" role="group"/);
  assert.match(html, /id="step-libraries-status" class="status-text small" role="status"/);
  assert.match(html, /Choose at least one library\./);
  // The portal card lives in the Account & security tab.
  assert.match(
    html,
    /id="dashboard-tabpanel-settings"[\s\S]*id="libraries-card"[\s\S]*id="password-panel"/
  );
  assert.match(html, /id="libraries-card-status" class="status-text" role="status"/);
  assert.match(html, /\/library-picker\.js\?v=libraries-20261203[\s\S]*\/dashboard\.js\?v=silo-resend-20261204/);
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboard.js'), 'utf8');
  // Picks save through the customer API; a trial refused for missing picks
  // sends the member to the library step instead of showing an error.
  assert.match(js, /sessionFetch\('\/api\/customer\/libraries', \{\s*method: 'PUT'/);
  assert.match(js, /payload\.needsLibraries/);
  assert.match(js, /dataset\.nextTarget === 'libraries'/);
  assert.doesNotMatch(
    html,
    /id="onboarding-panel"[\s\S]*?<h3 class="step-title">Share a referral invite<\/h3>/
  );
});

test('complimentary member setup keeps billing prompts out of the onboarding foreground', () => {
  const dashboardHtmlPath = path.join(
    __dirname,
    '..',
    '..',
    'public',
    'dashboard.html'
  );
  const dashboardJsPath = path.join(
    __dirname,
    '..',
    '..',
    'public',
    'dashboard.js'
  );
  const html = fs.readFileSync(dashboardHtmlPath, 'utf8');
  const js = fs.readFileSync(dashboardJsPath, 'utf8');

  assert.match(html, /id="profile-subscription-field"/);
  assert.match(html, /id="access-options-panel"/);
  assert.match(js, /!courtesyAccess \|\| courtesySetupComplete/);
  assert.match(js, /setElementVisibility\(profileSubscriptionField, !courtesyAccess\)/);
  assert.match(js, /Complimentary access is active\. No subscription or payment is required\./);
  assert.match(js, /\? 'Access & support'\s*:\s*'Access setup'/);
});

test('customer session payload includes non-blocking relay warning', async () => {
  resetDatabase();
  const donor = createDonor({
    email: 'relay-session@privaterelay.appleid.com',
    name: 'Relay Session',
    status: 'active',
  });

  await withTestServer(async (client) => {
    const setupResponse = await client.post('/test/setup-session', {
      body: { customerId: donor.id },
    });
    assert.equal(setupResponse.status, 200);
    await setupResponse.json();

    const sessionResponse = await client.get('/customer/session');
    assert.equal(sessionResponse.status, 200);
    const payload = await sessionResponse.json();
    assert.match(payload.warning, /Heads up:/i);
    assert.equal(payload.authenticated, true);
  });
});



test('customer session warning prefers Plex email and adds mismatch guidance', async () => {
  resetDatabase();
  const donor = createDonor({
    email: 'relay-contact@privaterelay.appleid.com',
    name: 'Relay Contact',
    status: 'active',
    plexAccountId: 'plex-customer-warning',
    plexEmail: 'plex-real@example.com',
  });

  await withTestServer(async (client) => {
    const setupResponse = await client.post('/test/setup-session', {
      body: { customerId: donor.id },
    });
    assert.equal(setupResponse.status, 200);

    const initialSessionResponse = await client.get('/customer/session');
    assert.equal(initialSessionResponse.status, 200);
    const initialPayload = await initialSessionResponse.json();
    assert.equal(initialPayload.warning, '');

    db.prepare('UPDATE donors SET plex_email = ? WHERE id = ?')
      .run('plex-relay@privaterelay.appleid.com', donor.id);

    const relaySessionResponse = await client.get('/customer/session');
    assert.equal(relaySessionResponse.status, 200);
    const relayPayload = await relaySessionResponse.json();
    assert.match(relayPayload.warning, /Heads up:/i);
    assert.match(relayPayload.warning, /different/i);
  });
});

test('customer trial invite event logs relay diagnostics without raw emails', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'TrialRelay123!';
  const donor = createDonor({
    email: 'trial-relay@privaterelay.appleid.com',
    name: 'Trial Relay',
    status: 'cancelled',
    plexAccountId: 'plex-trial-relay',
    plexEmail: 'trial-plex@example.com',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalCreateInvite = plexService.createInvite;
  const originalSendInvite = emailService.sendInviteEmail;
  const createInviteCalls = [];
  const sentInviteEmails = [];

  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [];
  plexService.createInvite = async (payload) => {
    createInviteCalls.push(payload);
    return {
      inviteId: 'trial-relay-invite',
      inviteUrl: 'https://plex.local/invite/trial-relay-invite',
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
    plexService.createInvite = originalCreateInvite;
    emailService.sendInviteEmail = originalSendInvite;
  });

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 200);
  });

  const event = getRecentEvents(20).find((item) => item.eventType === 'invite.trial.generated');
  assert.ok(event);
  const payload = JSON.parse(event.payload);
  assert.equal(payload.donorEmailIsRelay, true);
  assert.equal(payload.plexEmailIsRelay, false);
  assert.equal(payload.emailsDiffer, true);
  assert.equal(Object.hasOwn(payload, 'email'), false);
  assert.equal(createInviteCalls.length, 1);
  assert.equal(createInviteCalls[0].email, 'trial-plex@example.com');
  assert.equal(sentInviteEmails.length, 1);
  assert.equal(sentInviteEmails[0].to, 'trial-relay@privaterelay.appleid.com');
  assert.equal(sentInviteEmails[0].comingFromPlex, true, 'a linked Plex account gets the migrating welcome');
});

test('customer trial invite uses plexEmail target and does not match existing users by donor email alone', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const password = 'TrialPlexIdentity123!';
  const donor = createDonor({
    email: 'non-plex@example.com',
    name: 'Trial Plex Identity',
    status: 'cancelled',
    plexAccountId: 'acct-trial-plex-123',
    plexEmail: 'relay-or-plex@example.com',
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);

  const originalIsConfigured = plexService.isConfigured;
  const originalListUsers = plexService.listUsers;
  const originalCreateInvite = plexService.createInvite;

  const createInviteCalls = [];
  plexService.isConfigured = () => true;
  plexService.listUsers = async () => [
    {
      email: 'non-plex@example.com',
      id: 'someone-else',
    },
  ];
  plexService.createInvite = async (payload) => {
    createInviteCalls.push(payload);
    return {
      inviteId: 'trial-plex-identity-invite',
      inviteUrl: 'https://plex.local/invite/trial-plex-identity-invite',
      status: 'pending',
      invitedAt: new Date().toISOString(),
    };
  };

  t.after(() => {
    plexService.isConfigured = originalIsConfigured;
    plexService.listUsers = originalListUsers;
    plexService.createInvite = originalCreateInvite;
  });

  await withTestServer(async (client) => {
    const loginResponse = await client.post('/customer/login', {
      body: { email: donor.email, password },
    });
    assert.equal(loginResponse.status, 200);
    await loginResponse.json();

    const trialResponse = await client.post('/customer/trial');
    assert.equal(trialResponse.status, 200);
  });

  assert.equal(createInviteCalls.length, 1);
  assert.equal(createInviteCalls[0].email, 'relay-or-plex@example.com');

  const generated = getRecentEvents(30).find(
    (item) => item.eventType === 'invite.trial.generated'
  );
  assert.ok(generated);
  const payload = JSON.parse(generated.payload);
  assert.equal(payload.donorEmailIsRelay, false);
  assert.equal(payload.plexEmailIsRelay, false);
  assert.equal(payload.emailsDiffer, true);
});

test('changing the profile email waits for confirmation from the new address', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  const sent = [];
  t.mock.method(emailService, 'sendEmailChangeVerificationEmail', async (args) => {
    sent.push(args);
  });

  const donor = createDonor({ email: 'old-address@example.com', name: 'Mover', status: 'active' });
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    const setup = await client.post('/test/setup-session', { body: { customerId: donor.id } });
    await setup.json();

    const response = await client.post('/customer/profile', {
      body: { email: 'new-address@example.com', name: 'Mover' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.pendingEmail, 'new-address@example.com');
    assert.match(payload.message, /confirmation link/i);
  });

  let current = getDonorById(donor.id);
  assert.equal(current.email, 'old-address@example.com', 'email must not change before confirmation');
  assert.equal(current.pendingEmail, 'new-address@example.com');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'new-address@example.com');

  const token = new URL(sent[0].verificationUrl).searchParams.get('token');
  await withTestServer(async (client) => {
    const response = await client.post('/customer/verify', { body: { token } });
    assert.equal(response.status, 200);
    await response.json();
  });

  current = getDonorById(donor.id);
  assert.equal(current.email, 'new-address@example.com');
  assert.ok(!current.pendingEmail);
});

test('repeated failed logins lock the account even across addresses', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  const lockout = require('../utils/login-lockout');
  lockout.resetAll();
  t.after(() => lockout.resetAll());

  const donor = createDonor({ email: 'locked@example.com', name: 'Locked', status: 'active' });
  updateDonorPassword(donor.id, hashPasswordSync('RightPass123!'));
  markDonorEmailVerified(donor.id);

  await withTestServer(async (client) => {
    for (let attempt = 0; attempt < lockout.MAX_FAILURES; attempt += 1) {
      const response = await client.post('/customer/login', {
        body: { email: donor.email, password: 'WrongPass123!' },
      });
      assert.equal(response.status, 401);
      await response.json();
    }
    const blocked = await client.post('/customer/login', {
      body: { email: donor.email, password: 'RightPass123!' },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    await blocked.json();
  });
});

test('password reset signs the member out of other sessions', async (t) => {
  resetDatabase();
  t.after(resetDatabase);

  const donor = createDonor({ email: 'everywhere@example.com', name: 'Everywhere', status: 'active' });
  updateDonorPassword(donor.id, hashPasswordSync('OldPass123!'));
  markDonorEmailVerified(donor.id);
  const future = Date.now() + 60 * 60 * 1000;
  const insert = db.prepare('INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)');
  insert.run('stolen-session', JSON.stringify({ customerId: donor.id }), future);
  insert.run('someone-else', JSON.stringify({ customerId: donor.id + 1000 }), future);
  const tokenRecord = createDonorPasswordResetToken(donor.id, { expiresInHours: 1 });

  await withTestServer(async (client) => {
    const response = await client.post('/customer/password/reset', {
      body: { token: tokenRecord.token, password: 'BrandNew123!', confirmPassword: 'BrandNew123!' },
    });
    assert.equal(response.status, 200);
    await response.json();
  });

  const sids = db.prepare('SELECT sid FROM sessions').all().map((row) => row.sid);
  assert.ok(!sids.includes('stolen-session'));
  assert.ok(sids.includes('someone-else'));
});

function seedPlexCatalog() {
  settingsStore.updateGroup('plex', {
    libraryCatalog: JSON.stringify([
      { id: '1', title: 'Movies', type: 'movie', visibility: 'available' },
      { id: '2', title: 'TV Shows', type: 'show', visibility: 'available' },
      { id: '3', title: 'Late Night', type: 'movie', visibility: 'hidden' },
    ]),
  });
}

function stubPlexInvites(t, { shares = [] } = {}) {
  const calls = [];
  const stubs = {
    isConfigured: () => true,
    listUsers: async () => [],
    getCurrentPlexShares: async () => ({ success: true, shares }),
    createInvite: async (payload) => {
      calls.push(payload);
      return { inviteId: `inv-${calls.length}`, inviteUrl: 'https://plex.local/i', status: 'pending', invitedAt: new Date().toISOString() };
    },
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = plexService[key];
    plexService[key] = value;
    t.after(() => {
      plexService[key] = original;
    });
  });
  const originalSend = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async () => {};
  t.after(() => {
    emailService.sendInviteEmail = originalSend;
  });
  return calls;
}

async function signedInMember(client, overrides = {}) {
  const password = 'Libraries123!';
  const donor = createDonor({
    email: `lib-${Math.random().toString(36).slice(2)}@example.com`,
    name: 'Library Member',
    status: 'cancelled',
    plexAccountId: 'plex-lib',
    plexEmail: 'lib-plex@example.com',
    ...overrides,
  });
  updateDonorPassword(donor.id, hashPasswordSync(password));
  markDonorEmailVerified(donor.id);
  const login = await client.post('/customer/login', { body: { email: donor.email, password } });
  assert.equal(login.status, 200);
  await login.json();
  return donor;
}

test('starting a trial waits until the member has chosen libraries', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  seedPlexCatalog();
  const calls = stubPlexInvites(t);

  await withTestServer(async (client) => {
    const donor = await signedInMember(client);
    const blocked = await client.post('/customer/trial');
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).needsLibraries, true);
    assert.equal(getDonorById(donor.id).status, 'cancelled');

    const saved = await client.request('/customer/libraries', { method: 'PUT', body: { libraryIds: ['2'] } });
    assert.equal(saved.status, 200);

    const started = await client.post('/customer/trial');
    assert.equal(started.status, 200);
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].librarySectionIds, ['2']);
});

test('member library options hide ids the member may not pick and validate saves', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  seedPlexCatalog();
  stubPlexInvites(t);

  await withTestServer(async (client) => {
    await signedInMember(client);
    const session = await (await client.get('/customer/session')).json();
    assert.deepEqual(session.libraries, { needsChoice: true, canChangeLater: false });
    const listed = await client.get('/customer/libraries');
    assert.equal(listed.status, 200);
    const body = await listed.json();
    assert.equal(body.provider, 'plex');
    assert.equal(body.canChangeLater, false);
    assert.equal(body.needsChoice, true);
    assert.deepEqual(body.options.map((o) => [o.title, o.selected]), [['Movies', true], ['TV Shows', true]]);

    for (const libraryIds of [[], ['3']]) {
      const rejected = await client.request('/customer/libraries', { method: 'PUT', body: { libraryIds } });
      assert.equal(rejected.status, 400);
    }
  });
});

test('saving picks invites an active member who was waiting for them', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  seedPlexCatalog();
  const calls = stubPlexInvites(t);

  await withTestServer(async (client) => {
    const donor = await signedInMember(client, { status: 'active', subscriptionId: 'I-LIB-ACTIVE' });
    const saved = await client.request('/customer/libraries', { method: 'PUT', body: { libraryIds: ['1'] } });
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(body.invited, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].librarySectionIds, ['1']);

    // Plex libraries are fixed once the invite exists.
    const again = await client.request('/customer/libraries', { method: 'PUT', body: { libraryIds: ['2'] } });
    assert.equal(again.status, 409);
    assert.equal(getDonorById(donor.id).librarySelection.plex[0], '1');
  });
});

test('courtesy access waits for library picks', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  seedPlexCatalog();
  const calls = stubPlexInvites(t);
  const donor = createDonor({ email: 'courtesy-lib@example.com', name: 'C', status: 'active', plexAccountId: 'p', plexEmail: 'c@example.com' });
  db.prepare('UPDATE donors SET courtesy_access = 1 WHERE id = ?').run(donor.id);

  assert.equal(await customerRouter.ensureCourtesyPlexAccess(getDonorById(donor.id)), null);
  assert.equal(calls.length, 0);
});

test('a member already on the server can start a trial without choosing libraries', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  seedPlexCatalog();
  stubPlexInvites(t);
  plexService.listUsers = async () => [{ email: 'lib-plex@example.com', id: 'plex-lib' }];
  plexService.getCurrentPlexShares = async () => ({
    success: true,
    shares: [{ emails: ['lib-plex@example.com'], userIds: ['plex-lib'], pending: false }],
  });

  await withTestServer(async (client) => {
    const donor = await signedInMember(client);
    const started = await client.post('/customer/trial');
    assert.equal(started.status, 200);
    assert.equal(getDonorById(donor.id).hadPreexistingAccess, true);
  });
});

test('a Silo member whose invite is not accepted yet is told to save again after accepting', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  settingsStore.updateGroup('silo', {
    libraryCatalog: JSON.stringify([{ id: 'a', title: 'Movies', visibility: 'available' }]),
  });
  const silo = require('../services/silo');
  const original = silo.setUserLibraries;
  silo.setUserLibraries = async () => ({ success: false, notFound: true, reason: 'none' });
  t.after(() => {
    silo.setUserLibraries = original;
  });

  await withTestServer(async (client) => {
    const donor = await signedInMember(client, { status: 'active' });
    createInvite({ donorId: donor.id, inviteId: 'silo-invite:1', inviteUrl: 'https://silo/c', recipientEmail: donor.email });
    const saved = await client.request('/customer/libraries', { method: 'PUT', body: { libraryIds: ['a'] } });
    assert.equal(saved.status, 200);
    assert.match((await saved.json()).message, /save again after you accept/i);
  });
});

test('with Silo active the dashboard sends the Silo welcome and hides Overseerr', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  settingsStore.updateGroup('silo', { baseUrl: 'https://silo.example.com' });
  settingsStore.updateGroup('app', { overseerrBaseUrl: 'https://requests.example.com' });

  await withTestServer(async (client) => {
    const donor = await signedInMember(client, { status: 'active', plexAccountId: null, plexEmail: null });
    const body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloWelcome.title, 'Welcome to Silo');
    assert.deepEqual(body.siloWelcome.signIn.details.slice(0, 2), [
      { label: 'Server', value: 'https://silo.example.com' },
      { label: 'Username', value: `${donor.email} (your email)` },
    ]);
    assert.equal(body.siloWelcome.apps.length, 2);
    assert.match(body.siloWelcome.intro, /Silo is where you’ll watch/, 'a new member is told what Silo is');
    assert.equal(body.integrations.overseerr.enabled, false);
  });
});

test('with Plex active the dashboard has no Silo welcome', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });

  await withTestServer(async (client) => {
    await signedInMember(client, { status: 'active' });
    const body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloWelcome, null);
  });
});

test('the Silo portal card ignores the address on an old Plex invite', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  settingsStore.updateGroup('silo', { baseUrl: 'https://silo.example.com' });

  await withTestServer(async (client) => {
    const donor = await signedInMember(client, { status: 'active', plexAccountId: null, plexEmail: null });
    const fresh = await (await client.request('/customer/session')).json();
    assert.match(fresh.siloWelcome.intro, /Silo is where you’ll watch/);
    createInvite({ donorId: donor.id, inviteId: 'plex-777', inviteUrl: 'https://app.plex.tv/x', recipientEmail: 'old.plex@example.com' });
    let body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloWelcome.signIn.details[1].value, `${donor.email} (your email)`);
    assert.match(body.siloWelcome.intro, /migrating from Plex/, 'a member with a Plex invite gets the migrating welcome');

    createInvite({ donorId: donor.id, inviteId: 'silo-invite:5', inviteUrl: 'https://silo.example.com/invite#t', recipientEmail: 'bound@example.com' });
    body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloWelcome.signIn.details[1].value, 'bound@example.com (your email)');
  });
});

test('courtesy Silo invite skips our email when Silo sent it', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  const siloService = require('../services/silo');
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const stubs = {
    isConfigured: () => true,
    listLibraries: async () => [],
    getCurrentPlexShares: async () => ({ success: true, shares: [] }),
    createInvite: async () => ({
      inviteId: 'silo-invite:9',
      inviteUrl: 'https://silo.example.com/invite#t',
      status: 'pending',
      deliveryStatus: 'sent',
      expiresAt: '2026-12-10T00:00:00.000Z',
    }),
    cancelInvite: async () => {
      throw new Error('should not cancel');
    },
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = siloService[key];
    siloService[key] = value;
    t.after(() => {
      siloService[key] = original;
    });
  });
  const emails = [];
  const originalSend = emailService.sendInviteEmail;
  emailService.sendInviteEmail = async (payload) => {
    emails.push(payload);
  };
  t.after(() => {
    emailService.sendInviteEmail = originalSend;
  });
  const donor = createDonor({ email: 'courtesy-silo@example.com', name: 'C', status: 'active' });
  db.prepare('UPDATE donors SET courtesy_access = 1 WHERE id = ?').run(donor.id);

  const invite = await customerRouter.ensureCourtesyPlexAccess(getDonorById(donor.id));
  assert.ok(invite);
  assert.equal(emails.length, 0);
  const stored = db.prepare('SELECT * FROM invites WHERE id = ?').get(invite.id);
  assert.equal(stored.email_delivered_by, 'server');
  assert.equal(stored.expires_at, '2026-12-10T00:00:00.000Z');
  assert.ok(stored.email_sent_at);
});

/**
 * A signed-in Silo member with a pending Silo invite. `invitation` is what
 * Silo reports for it (an Error makes the lookup fail).
 */
async function siloMemberWithPendingInvite(t, client, { invitation = { status: 'pending' }, lookupDelayMs = 0 } = {}) {
  const siloService = require('../services/silo');
  settingsStore.updateGroup('mediaServer', { provider: 'silo' });
  t.after(() => settingsStore.updateGroup('mediaServer', { provider: 'plex' }));
  const calls = { resend: 0, invitation };
  const stubs = {
    getInvitation: async () => {
      if (lookupDelayMs) await new Promise((resolve) => setTimeout(resolve, lookupDelayMs));
      if (calls.invitation instanceof Error) throw calls.invitation;
      return calls.invitation;
    },
    resendInvite: async (inviteId) => {
      calls.resend += 1;
      return {
        inviteId,
        inviteUrl: 'https://silo.example.com/invite#fresh',
        hasClaimLink: true,
        status: 'pending',
        invitedAt: new Date().toISOString(),
        sharedLibraries: [],
        deliveryStatus: 'sent',
        expiresAt: '2026-12-17T00:00:00.000Z',
      };
    },
  };
  Object.entries(stubs).forEach(([key, value]) => {
    const original = siloService[key];
    siloService[key] = value;
    t.after(() => {
      siloService[key] = original;
    });
  });
  const donor = await signedInMember(client, { email: 'm@example.com', status: 'active', plexAccountId: null, plexEmail: null });
  const invite = createInvite({
    donorId: donor.id,
    inviteId: 'silo-invite:77',
    inviteUrl: 'https://silo.example.com/invite#old',
    recipientEmail: donor.email,
  });
  return { donor, invite, calls };
}

function seedInviteResends(donorId, isoTimes) {
  const insert = db.prepare('INSERT INTO invite_resends (donor_id, created_at) VALUES (?, ?)');
  isoTimes.forEach((iso) => insert.run(donorId, iso));
}

test('session shows the pending Silo invite', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { invite } = await siloMemberWithPendingInvite(t, client);
    recordInviteDelivery(invite.id, { deliveredBy: 'server', markSent: true });
    const body = await (await client.request('/customer/session')).json();
    assert.deepEqual(body.siloInvite, { sentTo: 'm@example.com', sentBy: 'silo', resendAvailableAt: null });
  });
});

test('session has no pending Silo invite once the ready email went out or on Plex', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { invite } = await siloMemberWithPendingInvite(t, client);
    db.prepare('UPDATE invites SET ready_email_sent_at = CURRENT_TIMESTAMP WHERE id = ?').run(invite.id);
    let body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloInvite, null);

    db.prepare('UPDATE invites SET ready_email_sent_at = NULL WHERE id = ?').run(invite.id);
    settingsStore.updateGroup('mediaServer', { provider: 'plex' });
    body = await (await client.request('/customer/session')).json();
    assert.equal(body.siloInvite, null);
  });
});

test('member resend sends a fresh invitation', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { donor, calls } = await siloMemberWithPendingInvite(t, client);
    const response = await client.post('/customer/invite/resend');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(
      body.message,
      'We asked Silo to send a new invitation to m@example.com. It should arrive within a few minutes.'
    );
    assert.equal(calls.resend, 1);
    assert.equal(body.siloInvite.sentBy, 'silo');
    assert.ok(Date.parse(body.siloInvite.resendAvailableAt) > Date.now(), 'the button waits 2 minutes');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invite_resends WHERE donor_id = ?').get(donor.id).n, 1);
  });
});

test('member resend twice within 2 minutes is refused', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { calls } = await siloMemberWithPendingInvite(t, client);
    assert.equal((await client.post('/customer/invite/resend')).status, 200);
    const second = await client.post('/customer/invite/resend');
    assert.equal(second.status, 429);
    const body = await second.json();
    assert.ok(body.error);
    const waitMs = Date.parse(body.resendAvailableAt) - Date.now();
    assert.ok(waitMs > 60 * 1000 && waitMs <= 2 * 60 * 1000, `waits about 2 minutes, got ${waitMs}ms`);
    assert.equal(calls.resend, 1);
  });
});

test('member resend requests sent at the same time reach Silo once', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { calls } = await siloMemberWithPendingInvite(t, client, { lookupDelayMs: 50 });
    const responses = await Promise.all([
      client.post('/customer/invite/resend'),
      client.post('/customer/invite/resend'),
    ]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429]);
    assert.equal(calls.resend, 1);
  });
});

test('fourth resend within 24 hours is refused', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { donor, calls } = await siloMemberWithPendingInvite(t, client);
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    seedInviteResends(donor.id, [hourAgo, hourAgo, hourAgo]);
    const response = await client.post('/customer/invite/resend');
    assert.equal(response.status, 429);
    const body = await response.json();
    const expected = Date.parse(hourAgo) + 24 * 60 * 60 * 1000;
    assert.equal(Date.parse(body.resendAvailableAt), expected);
    assert.equal(calls.resend, 0);
    const session = await (await client.request('/customer/session')).json();
    assert.equal(session.siloInvite.resendAvailableAt, body.resendAvailableAt);
  });
});

test('failed resend does not use up the limit', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { calls } = await siloMemberWithPendingInvite(t, client, { invitation: new Error('down') });
    const failed = await client.post('/customer/invite/resend');
    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).error, "We couldn't reach the server. Try again in a few minutes.");
    calls.invitation = { status: 'pending' };
    const retried = await client.post('/customer/invite/resend');
    assert.equal(retried.status, 200);
    assert.equal(calls.resend, 1);
  });
});

test('member resend of a revoked invitation is refused', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { calls } = await siloMemberWithPendingInvite(t, client, { invitation: { status: 'revoked' } });
    const response = await client.post('/customer/invite/resend');
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "This invitation can't be resent. Contact Support and we'll help.");
    assert.equal(calls.resend, 0);
  });
});

test('member resend is not available when Silo is not the active server', async (t) => {
  resetDatabase();
  t.after(resetDatabase);
  await withTestServer(async (client) => {
    const { donor, calls } = await siloMemberWithPendingInvite(t, client, {
      invitation: { status: 'pending' },
    });
    settingsStore.updateGroup('mediaServer', { provider: 'plex' });
    const response = await client.post('/customer/invite/resend');
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error, "There's no pending invitation to resend.");
    assert.equal(calls.resend, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invite_resends WHERE donor_id = ?').get(donor.id).n, 0);
  });
});

test('the Setup tab has a hidden pending Silo invite panel with a resend button', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboard.html'), 'utf8');
  assert.match(
    html,
    /id="dashboard-tabpanel-plex"[\s\S]*?class="section-intro"[\s\S]*?<article id="silo-invite-panel" class="surface"[^>]*\bhidden>/
  );
  assert.match(html, /<button id="silo-invite-resend" type="button" class="button-secondary">Didn't get it\? Resend<\/button>/);
  assert.match(html, /id="silo-invite-status" class="status-text" role="status"/);
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboard.js'), 'utf8');
  assert.match(js, /sessionFetch\('\/api\/customer\/invite\/resend', \{ method: 'POST' \}\)/);
  assert.match(js, /renderSiloInvite\(data && data\.authenticated \? data\.siloInvite : null\)/);
  assert.match(js, /support\.href = '#dashboard-tab-support'/);
});
