const assert = require('node:assert/strict');
const { test } = require('node:test');
const nodemailer = require('nodemailer');

const settingsState = require('../state/settings');
const emailService = require('./email');

const SMTP_SETTINGS = {
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  from: 'Member Hub <support@example.com>',
};

test('verifyConnection delegates to the underlying SMTP transport', async (t) => {
  let verifyCalls = 0;
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    verify: async () => {
      verifyCalls += 1;
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const result = await emailService.verifyConnection(SMTP_SETTINGS);

  assert.equal(verifyCalls, 1);
  assert.equal(result.message, 'SMTP connection verified successfully.');
});

test('resolveDashboardUrl falls back to the origin of a reference URL when no login is provided', async (t) => {
  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: '' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  const fallbackUrl = 'https://demo.example.com/invite?token=abc123';
  const resolved = emailService.resolveDashboardUrl({ fallbackUrls: [fallbackUrl] });

  assert.equal(resolved, 'https://demo.example.com/dashboard');
});

test('resolveDashboardUrl builds a dashboard link from publicBaseUrl', async (t) => {
  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://dash.example.com/app' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  const resolved = emailService.resolveDashboardUrl();

  assert.equal(resolved, 'https://dash.example.com/dashboard');
});

test('resolveAdminDashboardUrl returns the root URL from publicBaseUrl', async (t) => {
  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://dash.example.com/app' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  const resolved = emailService.resolveAdminDashboardUrl();

  assert.equal(resolved, 'https://dash.example.com');
});

test('sendInviteEmail includes the dashboard button and text link', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://plex.example.com' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendInviteEmail(
    {
      to: 'user@example.com',
      inviteUrl: 'https://plex.example.com/invite/abc',
      name: 'Demo User',
      subscriptionId: 'sub_123',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.ok(message);
  assert.match(message.html, /Open Dashboard/);
  assert.match(message.html, /https:\/\/plex\.example\.com\/dashboard/);
  assert.match(message.text, /Open Dashboard: https:\/\/plex\.example\.com\/dashboard/);
});

test('sendImportedPlexUserSetupEmail clearly explains free courtesy access and dashboard benefits', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendImportedPlexUserSetupEmail(
    {
      to: 'existing@example.com',
      setupUrl: 'https://plex.example.com/share/setup-token',
      name: 'Existing User',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(
    message.subject,
    'You’re in! Your complimentary Member Hub is ready 🎉'
  );
  assert.match(message.html, /Complimentary Member/);
  assert.match(message.html, /Open My Member Hub/);
  assert.match(message.text, /No subscription, payment, or donation is required/);
  assert.match(message.text, /server resources, guides, useful links, and announcements/);
  assert.match(message.text, /Send support requests.*follow every reply/);
  assert.match(message.text, /Invite friends when you want to share the experience/);
  assert.match(message.text, /server outage, recovery, and shutdown alerts/);
  assert.match(message.text, /https:\/\/plex\.example\.com\/share\/setup-token/);
  assert.match(message.text, /Setup only takes a moment/);
  assert.doesNotMatch(message.html, /Open Dashboard/);
});

test('sendSetupLinkEmail sends a personal setup invitation without subscription framing', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => messages.push(payload),
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendSetupLinkEmail(
    {
      to: 'invitee@example.com',
      setupUrl: 'https://plex.example.com/share/personal-token',
      name: 'Invited User',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, 'invitee@example.com');
  assert.match(messages[0].subject, /invited/i);
  assert.match(messages[0].text, /Set up your account: https:\/\/plex\.example\.com\/share\/personal-token/);
  assert.doesNotMatch(messages[0].text, /subscription ID/i);
});

test('sendSetupLinkEmail presents courtesy accounts as complimentary and payment-free', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => messages.push(payload),
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendSetupLinkEmail(
    {
      to: 'complimentary@example.com',
      setupUrl: 'https://plex.example.com/share/courtesy-token',
      courtesyAccess: true,
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].subject, /complimentary/i);
  assert.match(messages[0].subject, /🎉/);
  assert.match(messages[0].text, /No subscription, payment, or donation is required/);
  assert.match(messages[0].text, /server resources, guides, useful links, and announcements/);
  assert.match(messages[0].text, /Send support requests and follow replies/);
  assert.match(messages[0].text, /Invite friends when you want to share the experience/);
  assert.match(messages[0].html, /Complimentary Member/);
  assert.match(messages[0].html, /Your Member Hub superpowers/);
  assert.match(messages[0].html, /Open My Member Hub/);
});

function captureMail(t) {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => messages.push(payload),
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });
  return messages;
}

test('sendCourtesyAccessGrantedEmail tells paying members PayPal keeps billing', async (t) => {
  const messages = captureMail(t);
  await emailService.sendCourtesyAccessGrantedEmail(
    {
      to: 'paying@example.com',
      name: 'Pat',
      hasActiveSubscription: true,
      subscriptionId: 'I-PAYING',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].subject, /complimentary/);
  assert.match(messages[0].text, /PayPal will keep billing you until you cancel/);
  assert.match(messages[0].text, /Cancelling will not affect your access/);
  assert.match(messages[0].text, /Subscription ID: I-PAYING/);
  assert.match(messages[0].html, /About your PayPal subscription/);
});

test('sendCourtesyAccessGrantedEmail leaves out billing for members without a subscription', async (t) => {
  const messages = captureMail(t);
  await emailService.sendCourtesyAccessGrantedEmail(
    { to: 'free@example.com', hasActiveSubscription: false },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /No subscription or payment is required/);
  assert.doesNotMatch(messages[0].text, /PayPal/);
});

test('courtesy emails name Silo when it is the active media server', async (t) => {
  const messages = captureMail(t);
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo' });
  t.after(() => {
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendCourtesyAccessGrantedEmail(
    { to: 'silo@example.com', hasActiveSubscription: false },
    SMTP_SETTINGS
  );
  await emailService.sendCourtesySupportEndedEmail(
    { to: 'silo@example.com', subscriptionId: 'I-SILO' },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 2);
  for (const message of messages) {
    assert.match(message.text, /Silo access/);
    assert.doesNotMatch(message.text, /\bPlex\b/);
  }
});

test('sendCourtesySupportEndedEmail says access continues', async (t) => {
  const messages = captureMail(t);
  await emailService.sendCourtesySupportEndedEmail(
    { to: 'ended@example.com', name: 'Sam', subscriptionId: 'I-ENDED' },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].subject, /your access continues/);
  assert.match(messages[0].text, /complimentary Plex access continues/);
  assert.match(messages[0].text, /Subscription ID: I-ENDED/);
  assert.doesNotMatch(messages[0].text, /scheduled to end/);
});

test('sendSubscriptionThankYouEmail includes payment and subscription details', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://plex.example.com' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendSubscriptionThankYouEmail(
    {
      to: 'supporter@example.com',
      name: 'Plex Supporter',
      subscriptionId: 'SUB-THANKS',
      amount: '12.00',
      currency: 'USD',
      paidAt: '2024-02-02T10:00:00Z',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.ok(message);
  assert.equal(message.subject, 'Thank you for supporting Member Hub');
  assert.match(message.text, /Thank you for your subscription!/);
  assert.match(message.text, /Payment received: 12\.00 USD/);
  assert.match(message.text, /Paid at: Fri, 02 Feb 2024 10:00:00 GMT/);
  assert.match(message.text, /Subscription ID: SUB-THANKS/);
  assert.match(message.text, /Open Dashboard: https:\/\/plex\.example\.com\/dashboard/);
  assert.match(message.html, /Thank you for your subscription!/);
  assert.match(message.html, /Payment received:/);
});

test('email delivery applies configured branding to sender, subject, header, and sign-off', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({
    brandName: 'Jalon Media Club',
    emailSenderName: 'Jalon Media Team',
    emailSignoff: 'The Jalon Media Team',
    publicBaseUrl: 'https://media.example.com',
  });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendSubscriptionThankYouEmail(
    {
      to: 'supporter@example.com',
      name: 'Community Member',
      subscriptionId: 'SUB-BRANDING',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.from, 'Jalon Media Team <support@example.com>');
  assert.equal(message.subject, 'Thank you for supporting Jalon Media Club');
  assert.match(message.html, />Jalon Media Club<\/p>/);
  assert.match(message.html, /&mdash; The Jalon Media Team/);
  assert.match(message.text, /-- The Jalon Media Team/);
  assert.doesNotMatch(message.html, /\{\{BRAND_NAME\}\}|\{\{EMAIL_SIGNOFF\}\}/);
  assert.doesNotMatch(message.text, /\{\{BRAND_NAME\}\}|\{\{EMAIL_SIGNOFF\}\}/);
});

test('sendTrialEndedEmail tells the donor how to restore access', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://plex.example.com' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendTrialEndedEmail(
    {
      to: 'trial-user@example.com',
      name: 'Trial User',
      accessEndedAt: '2026-05-29T18:00:00Z',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.subject, 'Your Plex trial has ended');
  assert.match(message.text, /Your Plex trial access ended around Fri, 29 May 2026 18:00:00 GMT/);
  assert.match(message.text, /Start a subscription from your dashboard to restore access/);
  assert.match(message.text, /Open Dashboard: https:\/\/plex\.example\.com\/dashboard/);
  assert.match(message.html, /Trial Ended/);
});

test('sendTrialExtendedEmail includes new expiration and invite link', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://plex.example.com' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendTrialExtendedEmail(
    {
      to: 'trial-user@example.com',
      name: 'Trial User',
      accessExpiresAt: '2026-06-12T18:00:00Z',
      extensionDays: 7,
      inviteUrl: 'https://plex.example.com/invite/extended',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.subject, 'Your Plex trial was extended');
  assert.match(message.text, /Your Plex trial has been extended by 7 days/);
  assert.match(message.text, /Fri, 12 Jun 2026 18:00:00 GMT/);
  assert.match(message.text, /Use this Plex invite link to restore access: https:\/\/plex\.example\.com\/invite\/extended/);
  assert.match(message.text, /Open Dashboard: https:\/\/plex\.example\.com\/dashboard/);
  assert.match(message.html, /Trial Extended/);
  assert.match(message.html, /Accept Plex Invite/);
});

test('sendSupportRequestNotification renders dashboard access details', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://dash.example.com/app' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendSupportRequestNotification(
    {
      request: {
        id: 42,
        subject: 'Access issue',
        donorDisplayName: 'Sam Supporter',
      },
      message: {
        body: 'I cannot reach the dashboard right now.',
      },
      donor: { name: 'Sam Supporter' },
      adminEmail: 'admin@example.com',
      type: 'new',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.ok(message);
  assert.match(message.html, /Open Dashboard/);
  assert.match(message.html, /https:\/\/dash\.example\.com\/dashboard/);
  assert.match(message.text, /Open Dashboard: https:\/\/dash\.example\.com\/dashboard/);
});

test('sendUpsStatusEmail renders outage details with battery metadata', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendUpsStatusEmail(
    {
      to: 'user@example.com',
      name: 'Outage User',
      event: 'power_outage',
      upsName: 'apc-ups',
      batteryChargePercent: 82,
      runtimeSeconds: 2400,
      occurredAt: '2026-03-17T15:30:00Z',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.subject, 'Plex server power outage detected');
  assert.match(message.text, /running on UPS battery power/i);
  assert.match(message.text, /Battery charge: 82%/);
  assert.match(message.text, /Estimated runtime remaining: 40 minutes/);
  assert.match(message.text, /Reported at: Tue, 17 Mar 2026 15:30:00 GMT/);
  assert.match(message.html, /apc-ups/);
  assert.match(message.html, /82%/);
});

test('sendUpsStatusEmail renders restore copy', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendUpsStatusEmail(
    {
      to: 'user@example.com',
      name: 'Restore User',
      event: 'power_restored',
      upsName: 'apc-ups',
      batteryChargePercent: 82,
      runtimeSeconds: 1326,
      occurredAt: '2026-03-17T16:00:00Z',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.subject, 'Plex server power has been restored');
  assert.match(message.text, /power has been restored/i);
  assert.match(message.text, /service should be available again/i);
  assert.match(message.text, /Battery charge: 82%/);
  assert.doesNotMatch(message.text, /Estimated runtime remaining/i);
  assert.doesNotMatch(message.html, /22 minutes/i);
  assert.match(message.html, /Thank you for your patience\./);
});

test('sendUpsStatusEmail renders shutdown imminent copy', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendUpsStatusEmail(
    {
      to: 'user@example.com',
      name: 'Shutdown User',
      event: 'shutdown_imminent',
      upsName: 'apc-ups',
      batteryChargePercent: 12,
      runtimeSeconds: 180,
      occurredAt: '2026-03-17T16:05:00Z',
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.subject, 'Plex server shutdown is imminent');
  assert.match(message.text, /expected to shut down soon/i);
  assert.match(message.text, /Battery charge: 12%/);
  assert.match(message.text, /Estimated runtime remaining: 3 minutes/);
  assert.match(message.text, /go offline shortly/i);
});

test('sendInviteEmail sends the Silo welcome with app links when Silo is active', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });
  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://hub.example.com' });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  t.after(() => {
    settingsState.getAppSettings = originalGetAppSettings;
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendInviteEmail(
    {
      to: 'user@example.com',
      inviteUrl: 'https://silo.example.com/claim#abc',
      comingFromPlex: true,
      name: 'Demo User',
      subscriptionId: 'sub_123',
    },
    SMTP_SETTINGS
  );

  const message = messages[0];
  assert.equal(message.subject, 'Welcome to Silo');
  for (const body of [message.html, message.text]) {
    assert.match(body, /requests and Watch Party built right in/);
    assert.match(body, /https:\/\/silo\.example\.com\/claim#abc/);
    assert.match(body, /apps\.apple\.com\/us\/app\/silo-media-player\/id6784878771/);
    assert.match(body, /play\.google\.com\/store\/apps\/details\?id=org\.siloserver\.silo/);
    assert.match(body, /Apple TV/);
    assert.match(body, /Android TV and Google TV/);
    const plain = body.replace(/<[^>]+>/g, '');
    assert.match(plain, /Roku: search “Silo Media Player” in the Roku Channel Store/);
    assert.match(body, /channelstore\.roku\.com\/details\/3870f32c3519de21064dfb40bd9c5e4d/);
    assert.match(plain, /Fire TV: search “Silo Media Player” in the Amazon Appstore/);
    assert.match(body, /amazon\.com\/Silo-Media-Player\/dp\/B0HSQRZ55N/);
    const signIn = body.replace(/<[^>]+>/g, '');
    assert.match(signIn, /Server:\s*https:\/\/silo\.example\.com/);
    assert.match(signIn, /Username:\s*user@example\.com \(your email\)/);
    assert.match(signIn, /Password:\s*the one you choose when you create your account/);
    assert.match(signIn, /Forgot password/);
    assert.match(body, /hub\.example\.com\/dashboard/);
  }
  // Written for Silo: the Plex-to-Silo rename must not touch it.
  assert.match(message.text, /We’re migrating from Plex to Silo/);
  assert.match(message.html, /Plex keeps working while you switch over/);
  assert.doesNotMatch(message.text, /from Silo to Silo/);
  assert.doesNotMatch(message.html, /\[object Object\]/);
});

test('sendSiloReadyEmail tells the member their account is ready and how to sign in', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  const originalGetAppSettings = settingsState.getAppSettings;
  settingsState.getAppSettings = () => ({ publicBaseUrl: 'https://hub.example.com' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
    settingsState.getAppSettings = originalGetAppSettings;
  });

  await emailService.sendSiloReadyEmail({ to: 'jo@example.com', name: 'Jo', username: 'jo@example.com' }, SMTP_SETTINGS);

  const message = messages[0];
  assert.equal(message.to, 'jo@example.com');
  assert.equal(message.subject, 'You’re all set on Silo');
  for (const body of [message.html, message.text]) {
    const plain = body.replace(/<[^>]+>/g, '');
    assert.match(plain, /Your Silo account is ready/);
    assert.match(plain, /Server:\s*https:\/\/silo\.example\.com/);
    assert.match(plain, /Username:\s*jo@example\.com \(your email\)/);
    assert.match(plain, /Password:\s*the one you chose when you created your account/);
    assert.match(body, /apps\.apple\.com\/us\/app\/silo-media-player/);
    assert.match(plain, /Roku: search “Silo Media Player”/);
  }
  assert.doesNotMatch(message.html, /\[object Object\]/);
});

test('ready email carries the welcome and highlights', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendSiloReadyEmail({ to: 'jo@example.com', name: 'Jo', username: 'jo@example.com' }, SMTP_SETTINGS);
  await emailService.sendSiloReadyEmail(
    { to: 'jo@example.com', name: 'Jo', username: 'jo@example.com', comingFromPlex: true },
    SMTP_SETTINGS
  );

  const [fresh, fromPlex] = messages;
  for (const message of messages) {
    for (const body of [message.text, message.html]) {
      assert.match(body, /Request what’s missing/);
      assert.match(body, /Watch Party/);
    }
  }
  assert.match(fresh.text, /Silo is where you’ll watch/);
  assert.doesNotMatch(fresh.text, /migrating from Plex/);
  assert.match(fromPlex.text, /We’re migrating from Plex to Silo/);
  assert.match(fromPlex.html, /Plex keeps working while you switch over/);
});

test('the Silo welcome shows the address the invite was bound to, not the contact address', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({ sendMail: async (payload) => messages.push(payload) });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendInviteEmail(
    { to: 'jo@work.example', username: 'jo.plex@example.com', inviteUrl: 'https://silo.example.com/invite#t', name: 'Jo', subscriptionId: 'I-1' },
    SMTP_SETTINGS
  );

  assert.equal(messages[0].to, 'jo@work.example');
  assert.match(messages[0].text, /Username: jo\.plex@example\.com \(your email\)/);
  assert.doesNotMatch(messages[0].text, /Username: jo@work/);
});

test('a new member’s Silo welcome explains Silo instead of a migration', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({ sendMail: async (payload) => messages.push(payload) });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendInviteEmail(
    { to: 'new@example.com', inviteUrl: 'https://silo.example.com/invite#t', name: 'New', subscriptionId: 'I-2' },
    SMTP_SETTINGS
  );

  assert.match(messages[0].text, /Silo is where you’ll watch/);
  assert.doesNotMatch(messages[0].text, /migrating|Plex/);
});

test('sendSetupLinkEmail says members watch through Silo when Silo is active', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({ sendMail: async (payload) => messages.push(payload) });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'silo', label: 'Silo', appUrl: 'https://silo.example.com/' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
  });

  const line = 'You’ll watch through Silo, our streaming server, with apps for your phone, tablet and TV.';
  await emailService.sendSetupLinkEmail(
    { to: 'invitee@example.com', setupUrl: 'https://hub.example.com/share/t', name: 'Invited' },
    SMTP_SETTINGS
  );
  await emailService.sendSetupLinkEmail(
    { to: 'free@example.com', setupUrl: 'https://hub.example.com/share/c', courtesyAccess: true },
    SMTP_SETTINGS
  );

  messages.forEach((message) => {
    assert.ok(message.text.includes(line), 'text explains Silo');
    assert.ok(message.html.includes('watch through Silo, our streaming server'), 'html explains Silo');
    assert.doesNotMatch(message.text, /connect Silo|connect Plex/, 'no account linking on Silo');
  });
});

test('sendSetupLinkEmail leaves Silo out while Plex is active', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({ sendMail: async (payload) => messages.push(payload) });
  const originalInfo = settingsState.getMediaServerInfo;
  settingsState.getMediaServerInfo = () => ({ id: 'plex', label: 'Plex', appUrl: 'https://app.plex.tv/' });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
    settingsState.getMediaServerInfo = originalInfo;
  });

  await emailService.sendSetupLinkEmail(
    { to: 'invitee@example.com', setupUrl: 'https://hub.example.com/share/t', courtesyAccess: true },
    SMTP_SETTINGS
  );
  assert.doesNotMatch(messages[0].text, /Silo/);
  assert.match(messages[0].text, /connect Plex/);
});

test('sendTrialExtendedEmail without an invite link shows no invite link or button', async (t) => {
  const messages = [];
  const originalCreateTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (payload) => {
      messages.push(payload);
    },
  });
  t.after(() => {
    nodemailer.createTransport = originalCreateTransport;
  });

  await emailService.sendTrialExtendedEmail(
    {
      to: 'trial-user@example.com',
      name: 'Trial User',
      accessExpiresAt: '2026-06-12T18:00:00Z',
      extensionDays: 7,
      inviteUrl: null,
    },
    SMTP_SETTINGS
  );

  assert.equal(messages.length, 1);
  assert.doesNotMatch(messages[0].text, /invite link/i);
  assert.doesNotMatch(messages[0].html, /Accept Plex Invite/);
});
