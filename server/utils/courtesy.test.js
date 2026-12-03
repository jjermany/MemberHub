const assert = require('node:assert/strict');
const { test } = require('node:test');

const { hasBillingSubscription, planCourtesyRemoval } = require('./courtesy');

const NOW = Date.parse('2026-12-03T12:00:00Z');
const HOUR = 60 * 60 * 1000;

test('hasBillingSubscription is true only for subscriptions PayPal has not ended', () => {
  assert.equal(hasBillingSubscription({ subscriptionId: 'I-1', status: 'active' }), true);
  assert.equal(hasBillingSubscription({ subscriptionId: 'I-1', status: 'pending' }), true);
  assert.equal(hasBillingSubscription({ subscriptionId: 'I-1', status: 'cancelled' }), false);
  assert.equal(hasBillingSubscription({ subscriptionId: 'I-1', status: 'suspended' }), false);
  assert.equal(hasBillingSubscription({ status: 'active' }), false);
  assert.equal(hasBillingSubscription(null), false);
});

test('planCourtesyRemoval keeps access for paid, trial, billing and pre-existing members', () => {
  assert.equal(planCourtesyRemoval({ status: 'active' }, NOW).action, 'keep');
  assert.equal(
    planCourtesyRemoval(
      { status: 'trial', accessExpiresAt: new Date(NOW + 48 * HOUR).toISOString() },
      NOW
    ).action,
    'keep'
  );
  assert.equal(
    planCourtesyRemoval({ status: 'pending', subscriptionId: 'I-2' }, NOW).action,
    'keep'
  );
  assert.equal(
    planCourtesyRemoval({ status: 'pending', hadPreexistingAccess: true }, NOW).action,
    'keep'
  );
});

test('planCourtesyRemoval gives members without paid access 24 hours', () => {
  const pending = planCourtesyRemoval({ status: 'pending' }, NOW);
  assert.equal(pending.action, 'grace');
  assert.equal(Date.parse(pending.accessExpiresAt), NOW + 24 * HOUR);
  // Pending is not a status the expiry job acts on.
  assert.equal(pending.status, 'expired');

  const cancelled = planCourtesyRemoval(
    { status: 'cancelled', subscriptionId: 'I-3' },
    NOW
  );
  assert.equal(cancelled.action, 'grace');
  assert.equal(cancelled.status, null);
});

test('planCourtesyRemoval honours a longer paid-through date', () => {
  const paidThrough = new Date(NOW + 10 * 24 * HOUR).toISOString();
  const plan = planCourtesyRemoval(
    { status: 'cancelled', subscriptionId: 'I-4', accessExpiresAt: paidThrough },
    NOW
  );
  assert.equal(plan.accessExpiresAt, paidThrough);
});
