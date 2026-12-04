process.env.NODE_ENV = 'test';

const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.DATABASE_FILE || process.env.DATABASE_FILE === ':memory:') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-hub-invite-delivery-db-'));
  process.env.DATABASE_FILE = path.join(dir, 'database.sqlite');
}

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { db, createDonor, createInvite, getInviteById } = require('../db');
const { deliverInviteEmail } = require('./invite-delivery');

function setup() {
  db.exec('DELETE FROM invites; DELETE FROM events; DELETE FROM settings; DELETE FROM donors;');
  const donor = createDonor({ email: 'jo@example.com', name: 'Jo', status: 'active' });
  return createInvite({
    donorId: donor.id,
    inviteId: `silo-invite:${donor.id}`,
    inviteUrl: 'https://silo.example.com/invite#t',
    recipientEmail: donor.email,
  });
}

function spy(impl = async () => {}) {
  const fn = async () => {
    fn.calls += 1;
    return impl();
  };
  fn.calls = 0;
  return fn;
}

test('Silo sent it: Member Hub stays quiet and marks it sent', async () => {
  const invite = setup();
  const sendOwnEmail = spy();
  const result = await deliverInviteEmail({
    inviteId: invite.id,
    providerId: 'silo',
    created: { deliveryStatus: 'sent' },
    sendOwnEmail,
  });
  assert.equal(sendOwnEmail.calls, 0);
  assert.deepEqual(result, { deliveredBy: 'server', error: null });
  const stored = getInviteById(invite.id);
  assert.equal(stored.emailDeliveredBy, 'server');
  assert.ok(stored.emailSentAt);
});

for (const status of ['not_configured', 'failed_or_unknown', 'not_requested', undefined]) {
  test(`Silo did not send it: Member Hub sends its email (${status})`, async () => {
    const invite = setup();
    const sendOwnEmail = spy();
    const result = await deliverInviteEmail({
      inviteId: invite.id,
      providerId: 'silo',
      created: { deliveryStatus: status },
      sendOwnEmail,
    });
    assert.equal(sendOwnEmail.calls, 1);
    assert.deepEqual(result, { deliveredBy: 'member_hub', error: null });
    const stored = getInviteById(invite.id);
    assert.equal(stored.emailDeliveredBy, 'member_hub');
    assert.ok(stored.emailSentAt);
  });
}

test('Re-enabled Silo account: no email', async () => {
  const invite = setup();
  const sendOwnEmail = spy();
  const result = await deliverInviteEmail({
    inviteId: invite.id,
    providerId: 'silo',
    created: { existingAccount: true, deliveryStatus: 'sent' },
    sendOwnEmail,
  });
  assert.equal(sendOwnEmail.calls, 0);
  assert.deepEqual(result, { deliveredBy: 'none', error: null });
  assert.equal(getInviteById(invite.id).emailDeliveredBy, 'none');
});

test('Plex sends its own: email_sent_at stays empty', async () => {
  const invite = setup();
  const result = await deliverInviteEmail({
    inviteId: invite.id,
    providerId: 'plex',
    created: {},
    sendOwnEmail: null,
  });
  assert.deepEqual(result, { deliveredBy: 'server', error: null });
  const stored = getInviteById(invite.id);
  assert.equal(stored.emailDeliveredBy, 'server');
  assert.equal(stored.emailSentAt, null);
});

test('Our email fails: error returned and recorded', async () => {
  const invite = setup();
  const sendOwnEmail = spy(async () => {
    throw new Error('SMTP down');
  });
  const result = await deliverInviteEmail({
    inviteId: invite.id,
    providerId: 'silo',
    created: { deliveryStatus: 'not_configured' },
    sendOwnEmail,
  });
  assert.deepEqual(result, { deliveredBy: 'none', error: 'SMTP down' });
  const stored = getInviteById(invite.id);
  assert.equal(stored.emailDeliveryError, 'SMTP down');
  assert.equal(stored.emailSentAt, null);
});

test('a thrown string is recorded as the delivery error', async () => {
  const invite = setup();
  const result = await deliverInviteEmail({
    inviteId: invite.id,
    providerId: 'silo',
    created: { deliveryStatus: 'not_configured' },
    sendOwnEmail: async () => {
      throw 'SMTP refused';
    },
  });
  assert.deepEqual(result, { deliveredBy: 'none', error: 'SMTP refused' });
  assert.equal(getInviteById(invite.id).emailDeliveryError, 'SMTP refused');
});
