const {
  normalizeStatus,
  hasActivePaidAccess,
  hasActiveTrialAccess,
} = require('./donor-entitlements');

// How long a member keeps media-server access after an admin removes courtesy
// access when they have no paid or trial access to fall back on.
const COURTESY_REMOVAL_GRACE_HOURS = 24;

// Statuses the scheduled expiry job acts on (see listDonorsWithExpiredAccess).
const EXPIRY_JOB_STATUSES = new Set([
  'cancelled',
  'expired',
  'suspended',
  'trial',
  'trial_expired',
]);

const ENDED_SUBSCRIPTION_STATUSES = new Set([
  'cancelled',
  'canceled',
  'expired',
  'suspended',
]);

/**
 * True when the member still has a PayPal subscription that may bill them:
 * one is on record and PayPal has not reported it ended.
 */
function hasBillingSubscription(donor) {
  if (!donor || !donor.subscriptionId) {
    return false;
  }
  return !ENDED_SUBSCRIPTION_STATUSES.has(normalizeStatus(donor));
}

/**
 * Decides what happens to access when courtesy is removed.
 *
 * Returns `{ action: 'keep' }` when the member keeps access on their own
 * (paid, trial, a still-billing subscription, or access they held before
 * joining), otherwise `{ action: 'grace', accessExpiresAt, status }`: access
 * ends at `accessExpiresAt` and `status` is the status to record so the
 * scheduled expiry job picks the member up (null to leave it unchanged).
 */
function planCourtesyRemoval(donor, now = Date.now()) {
  if (
    !donor ||
    hasActivePaidAccess(donor) ||
    hasActiveTrialAccess(donor, now) ||
    hasBillingSubscription(donor) ||
    donor.hadPreexistingAccess
  ) {
    return { action: 'keep' };
  }

  let expiresAt = now + COURTESY_REMOVAL_GRACE_HOURS * 60 * 60 * 1000;
  // A paid-through date already on record that runs longer wins.
  const existing = donor.accessExpiresAt ? Date.parse(donor.accessExpiresAt) : NaN;
  if (Number.isFinite(existing) && existing > expiresAt) {
    expiresAt = existing;
  }

  const status = normalizeStatus(donor);
  return {
    action: 'grace',
    accessExpiresAt: new Date(expiresAt).toISOString(),
    status: EXPIRY_JOB_STATUSES.has(status) && status !== 'trial' ? null : 'expired',
  };
}

module.exports = {
  COURTESY_REMOVAL_GRACE_HOURS,
  hasBillingSubscription,
  planCourtesyRemoval,
};
