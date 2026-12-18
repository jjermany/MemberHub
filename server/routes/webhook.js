const express = require('express');
const { webhookLimiter } = require('../middleware/rate-limit');
const paypalService = require('../services/paypal');
const {
  upsertDonor,
  updateDonorStatus,
  getDonorBySubscriptionId,
  getLatestActiveInviteForDonor,
  getLatestInviteForDonor,
  createInvite: createInviteRecord,
  revokeInvite: revokeInviteRecord,
  markPlexRevoked,
  recordPayment,
  logEvent,
  updateInvitePlexDetails,
  updateInviteLink,
  setDonorAccessExpirationBySubscription,
  setDonorPreexistingAccess,
} = require('../db');
const plexService = require('../services/media-server');
const memberLibraries = require('../services/member-libraries');
const plexProvider = require('../services/plex');
const siloProvider = require('../services/silo');
const emailService = require('../services/email');
const adminNotifications = require('../services/admin-notifications');
const logger = require('../utils/logger');
const { isInviteStale } = require('../utils/invite-stale');
const { isComingFromPlex } = require('../utils/invite-email');
const { deliverInviteEmail } = require('../utils/invite-delivery');
const { resendSiloInvite } = require('../services/invite-resend');
const { mapPaypalSubscriptionStatus } = require('../utils/paypal');
const {
  normalizeEmail,
  getInviteEmailDiagnostics,
} = require('../utils/validation');

const router = express.Router();

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.post(
  '/',
  webhookLimiter,
  express.raw({ type: 'application/json' }),
  asyncHandler(async (req, res) => {
    const rawBody = req.body.toString('utf8');
    let event;
    try {
      event = JSON.parse(rawBody);
    } catch (err) {
      logger.warn('Failed to parse PayPal webhook body', err.message);
      return res.status(400).json({ error: 'Invalid webhook payload' });
    }

    let verification;
    try {
      verification = await paypalService.verifyWebhookSignature(req.headers, event);
    } catch (err) {
      logger.error('PayPal webhook verification error', err.message);
      return res.status(400).json({ error: 'Webhook verification failed' });
    }

    if (!verification.verified) {
      logger.warn('PayPal webhook signature invalid', verification.reason);
      return res.status(400).json({ error: 'Webhook signature invalid' });
    }

    // Log only verified events so unauthenticated callers cannot write to the
    // activity log.
    logEvent('paypal.webhook.received', {
      id: event.id,
      eventType: event.event_type,
    });

    await handleEvent(event);

    res.status(200).json({ received: true });
  })
);

async function handleEvent(event) {
  const type = event.event_type;
  switch (type) {
    case 'BILLING.SUBSCRIPTION.ACTIVATED':
    case 'BILLING.SUBSCRIPTION.UPDATED':
    case 'BILLING.SUBSCRIPTION.RE-ACTIVATED':
    case 'BILLING.SUBSCRIPTION.SUSPENDED':
    case 'BILLING.SUBSCRIPTION.CANCELLED':
    case 'BILLING.SUBSCRIPTION.EXPIRED':
      await handleSubscriptionEvent(event);
      break;
    case 'PAYMENT.SALE.COMPLETED':
    case 'PAYMENT.CAPTURE.COMPLETED':
      await handlePaymentEvent(event);
      break;
    default:
      logger.info('Unhandled PayPal event type', type);
      break;
  }
}

function buildCandidateEmails(donor, inviteRecipientEmail) {
  const seen = new Set();
  const ordered = [];
  [donor && donor.plexEmail, inviteRecipientEmail].forEach((value) => {
    const normalized = normalizeEmail(value);
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    ordered.push(normalized);
  });
  return ordered;
}

function normalizeAccessExpirationTimestamp(value) {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    const timestamp = value.getTime();
    if (Number.isNaN(timestamp)) {
      return null;
    }
    return value.toISOString();
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

function hasPlexLink(donor) {
  // Only Plex requires members to link an account; other media servers
  // (Silo) invite by email.
  if (!plexService.requiresAccountLink()) {
    return Boolean(donor);
  }
  return Boolean(donor && donor.plexAccountId);
}

function requiresPlexRelink(donor) {
  if (!plexService.requiresAccountLink()) {
    return false;
  }
  if (!donor || !donor.plexAccountId) {
    return false;
  }
  if (!donor.plexEmail || !donor.email) {
    return false;
  }
  return normalizeEmail(donor.plexEmail) !== normalizeEmail(donor.email);
}

function extractSubscriber(resource) {
  const subscriber = resource.subscriber || resource.payer || {};
  const name = subscriber.name || subscriber.payer_info || {};
  const displayName = [
    name.given_name || name.first_name,
    name.surname || name.last_name,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    email: subscriber.email_address || subscriber.email || resource.email_address || '',
    name: displayName || subscriber.full_name || '',
  };
}

async function resolveAccessExpirationTimestamp(subscriptionId, resource = {}) {
  if (!subscriptionId) {
    return { expiresAt: null, source: 'missing-subscription' };
  }

  const billingInfo = resource.billing_info || {};
  let nextBillingTime = billingInfo.next_billing_time;
  let source = 'webhook';

  if (!nextBillingTime) {
    try {
      const subscription = await paypalService.getSubscription(subscriptionId);
      nextBillingTime =
        subscription &&
        subscription.billing_info &&
        subscription.billing_info.next_billing_time;
      source = 'api';
    } catch (err) {
      logger.warn('Unable to fetch subscription to determine access expiration', {
        subscriptionId,
        message: err.message,
      });
    }
  }

  const normalized = normalizeAccessExpirationTimestamp(nextBillingTime);
  if (!normalized) {
    return { expiresAt: null, source: source || 'unknown' };
  }

  return { expiresAt: normalized, source };
}

async function handleSubscriptionEvent(event) {
  const resource = event.resource || {};
  const subscriptionId = resource.id || resource.subscription_id;
  const status = (resource.status || '').toLowerCase();
  const billingInfo = resource.billing_info || {};
  const lastPaymentAt =
    (billingInfo.last_payment && billingInfo.last_payment.time) || null;
  const subscriber = extractSubscriber(resource);
  const previousDonor = subscriptionId ? getDonorBySubscriptionId(subscriptionId) : null;
  const previousStatus = ((previousDonor && previousDonor.status) || '').toLowerCase();

  let donor = upsertDonor({
    subscriptionId,
    email: subscriber.email,
    name: subscriber.name,
    status: status || 'active',
    lastPaymentAt,
  });

  logEvent('paypal.subscription.updated', {
    subscriptionId,
    status,
    donorId: donor.id,
  });

  const terminationEventStatusMap = {
    'BILLING.SUBSCRIPTION.CANCELLED': 'cancelled',
    'BILLING.SUBSCRIPTION.EXPIRED': 'expired',
    'BILLING.SUBSCRIPTION.SUSPENDED': 'suspended',
  };

  // An UPDATED (or other) event can be the first to report that the
  // subscription ended; treat that transition like a cancellation.
  const terminalStatuses = new Set(Object.values(terminationEventStatusMap));
  const transitionedToTerminal =
    terminalStatuses.has(status) && !terminalStatuses.has(previousStatus);

  if (terminationEventStatusMap[event.event_type] || transitionedToTerminal) {
    const terminationStatus = status || terminationEventStatusMap[event.event_type];
    donor =
      (await handleCancellation(donor, {
        subscriptionId,
        resource,
        status: terminationStatus,
        eventType: event.event_type,
        previousStatus,
      })) || donor;
    return;
  }

  if (status === 'active') {
    const refreshed = setDonorAccessExpirationBySubscription(
      subscriptionId,
      null
    );
    if (refreshed) {
      donor = refreshed;
    }
    // Ensure an invite is created/emailed when a subscription becomes active
    try {
      await ensureInviteForActiveDonor(donor);
    } catch (err) {
      logger.warn('Failed to create automatic invite when subscription activated', err.message);
    }
  }
}

async function handleCancellation(
  donor,
  { subscriptionId, resource, status: statusOverride, eventType, previousStatus = '' }
) {
  const normalizedStatus = (statusOverride || 'cancelled').toLowerCase();

  const updatedDonor = updateDonorStatus(subscriptionId, normalizedStatus);
  if (updatedDonor) {
    donor = updatedDonor;
  }

  if (donor.courtesyAccess) {
    return handleCourtesyCancellation(donor, { subscriptionId, eventType, previousStatus });
  }

  const { expiresAt, source } = await resolveAccessExpirationTimestamp(
    subscriptionId,
    resource
  );

  let expirationSource = source || 'unknown';
  let accessExpiresAt = expiresAt;
  if (!accessExpiresAt) {
    accessExpiresAt = new Date().toISOString();
    expirationSource = `${expirationSource}-fallback-now`;
    logger.warn('Defaulting cancellation access expiration to immediate', {
      subscriptionId,
    });
  }

  const donorWithExpiration = setDonorAccessExpirationBySubscription(
    subscriptionId,
    accessExpiresAt
  );
  if (donorWithExpiration) {
    donor = donorWithExpiration;
  }

  logEvent('donor.access.expiration.scheduled', {
    donorId: donor.id,
    subscriptionId,
    accessExpiresAt: donor.accessExpiresAt,
    source: expirationSource,
    status: donor.status,
    eventType,
  });

  if (donor.email) {
    try {
      await emailService.sendCancellationEmail({
        to: donor.email,
        name: donor.name,
        subscriptionId,
        paidThrough: donor.accessExpiresAt,
      });
      logEvent('donor.cancellation.email.sent', {
        donorId: donor.id,
        subscriptionId,
        paidThrough: donor.accessExpiresAt,
      });
    } catch (err) {
      logger.warn('Failed to send cancellation email', err.message);
    }
  }

  if (!donor.accessExpiresAt) {
    return donor;
  }

  const expirationDate = new Date(donor.accessExpiresAt);
  if (Number.isNaN(expirationDate.getTime())) {
    logger.warn('Unable to parse donor access expiration timestamp', {
      donorId: donor.id,
      accessExpiresAt: donor.accessExpiresAt,
    });
    return donor;
  }

  if (expirationDate.getTime() > Date.now()) {
    return donor;
  }

  const revocation = await revokeDonorAccess(donor, {
    context: 'paypal-webhook',
    reason: 'subscription_cancelled',
  });
  if (revocation && revocation.completed === false) {
    // Keep the expiry so the scheduled job retries the revocation.
    logEvent('donor.access.revoke.retry_scheduled', {
      donorId: donor.id,
      subscriptionId,
      source: 'webhook-immediate',
      error: revocation.error || '',
    });
    return donor;
  }
  setDonorAccessExpirationBySubscription(subscriptionId, null);
  logEvent('donor.access.expiration.reached', {
    donorId: donor.id,
    subscriptionId,
    source: 'webhook-immediate',
    status: donor.status,
    eventType,
  });
  return donor;
}

/**
 * A courtesy member's PayPal subscription ended. Their support stopped but
 * their access did not: schedule no end date and thank them rather than send
 * the "your access is ending" email.
 */
async function handleCourtesyCancellation(
  donor,
  { subscriptionId, eventType, previousStatus = '' }
) {
  if (donor.accessExpiresAt) {
    donor = setDonorAccessExpirationBySubscription(subscriptionId, null) || donor;
  }
  logEvent('donor.access.expiration.preserved', {
    donorId: donor.id,
    subscriptionId,
    status: donor.status,
    reason: 'courtesy_access',
    source: 'paypal-webhook',
    eventType,
  });

  // PayPal can send cancelled, then expired, for the same subscription:
  // thank the member only when it first ends.
  const alreadyThanked = ['cancelled', 'canceled', 'expired', 'suspended'].includes(
    previousStatus
  );
  if (donor.email && !alreadyThanked) {
    try {
      await emailService.sendCourtesySupportEndedEmail({
        to: donor.email,
        name: donor.name,
        subscriptionId,
      });
      logEvent('donor.courtesy_support_ended.email.sent', {
        donorId: donor.id,
        subscriptionId,
      });
    } catch (err) {
      logger.warn('Failed to send courtesy support-ended email', err.message);
    }
  }
  return donor;
}

/**
 * Removes a member's media-server access.
 *
 * Resolves to `{ completed: true }` when nothing more needs doing (revoked,
 * already gone, intentionally preserved, or no media server configured) and
 * `{ completed: false, error }` when the server could not be reached or
 * refused the request. Callers keep the access expiry on failure so the
 * scheduled job retries instead of leaving access in place forever.
 */
async function revokeDonorAccess(donor, options = {}) {
  if (!donor.email && !donor.plexAccountId && !donor.plexEmail) {
    return { completed: true, skipped: true };
  }

  if (donor.courtesyAccess) {
    logger.info('Preserving Plex access for donor with courtesy access', {
      donorId: donor.id,
      email: donor.email,
    });
    logEvent('plex.access.preserved', {
      donorId: donor.id,
      email: donor.email,
      reason: 'courtesy_access',
    });
    return { completed: true, preserved: true };
  }

  // Preserve access for users who had it before subscribing
  if (donor.hadPreexistingAccess) {
    logger.info('Preserving Plex access for donor with pre-existing access', {
      donorId: donor.id,
      email: donor.email,
      plexAccountId: donor.plexAccountId,
    });
    logEvent('plex.access.preserved', {
      donorId: donor.id,
      email: donor.email,
      reason: 'had_preexisting_access',
    });
    return { completed: true, preserved: true };
  }

  let completed = true;
  let failure = '';
  const latestInvite = getLatestActiveInviteForDonor(donor.id);
  // The server-side identity may differ from the billing email: try the
  // linked/invited addresses too, so unlinking cannot dodge revocation.
  const identityEmails = [
    donor.plexEmail,
    latestInvite && latestInvite.plexEmail,
    latestInvite && latestInvite.recipientEmail,
    donor.email,
  ].filter(Boolean);

  if (plexService.isConfigured()) {
    try {
      const result = await plexService.revokeUser({
        plexAccountId: donor.plexAccountId,
        email: identityEmails[0] || donor.email,
        emails: identityEmails,
      });
      if (result.success) {
        const invite = getLatestActiveInviteForDonor(donor.id);
        if (invite) {
          markPlexRevoked(invite.id);
        }
        logEvent('plex.access.revoked', {
          donorId: donor.id,
          email: donor.email,
          plexAccountId: donor.plexAccountId,
          unfriended: Boolean(result.unfriended),
        });
        adminNotifications
          .notifyPlexRevoked({
            donor,
            reason: options.reason,
            context: options.context,
          })
          .catch((err) =>
            logger.warn('Failed to send admin Plex revocation notification', err.message)
          );
      }
      // Losing the share is what matters; a friend left behind is only
      // reported, so the revocation still counts as complete.
      if (result.unfriendError) {
        logger.warn('Failed to remove Plex friend automatically', result.unfriendError);
        logEvent('plex.access.unfriend_failed', {
          donorId: donor.id,
          error: result.unfriendError,
          context: options.context,
        });
      }
    } catch (err) {
      completed = false;
      failure = err && err.message ? err.message : String(err);
      logger.warn('Failed to revoke Plex access automatically', failure);
      logEvent('plex.access.revoke_failed', {
        donorId: donor.id,
        error: failure,
        context: options.context,
      });
    }
  }

  await revokeOnInactiveProvider(donor, identityEmails, latestInvite, options);

  const invite = getLatestActiveInviteForDonor(donor.id);
  if (invite && invite.plexInviteId) {
    try {
      await plexService.cancelInvite(invite.plexInviteId);
      revokeInviteRecord(invite.id);
      logEvent('plex.invite.cancelled', {
        donorId: donor.id,
        inviteId: invite.id,
      });
    } catch (err) {
      logger.warn('Failed to cancel Plex invite automatically', err.message);
    }
  }

  return completed ? { completed: true } : { completed: false, error: failure };
}

/**
 * After the admin switches media servers, members granted access on the
 * previous server still hold it there. Best effort: also revoke on the
 * inactive provider when the member has an identity that belongs to it.
 *  - Plex: a linked Plex account id (Silo ids are namespaced `silo:`).
 *  - Silo: an invite record created on Silo, or a namespaced Silo id.
 * Failures are logged for the admin but do not block the active revocation.
 */
async function revokeOnInactiveProvider(donor, identityEmails, latestInvite, options = {}) {
  const activeProvider = plexService.getProviderId();
  const accountId = donor.plexAccountId ? String(donor.plexAccountId) : '';
  let provider = null;
  let name = '';
  if (activeProvider === 'silo') {
    if (!accountId || accountId.startsWith('silo:') || !plexProvider.isConfigured()) {
      return;
    }
    provider = plexProvider;
    name = 'plex';
  } else {
    const createdOnSilo =
      accountId.startsWith('silo:') ||
      Boolean(latestInvite && siloProvider.isSiloInviteId(String(latestInvite.plexInviteId || '')));
    if (!createdOnSilo || !siloProvider.isConfigured()) {
      return;
    }
    provider = siloProvider;
    name = 'silo';
  }
  try {
    const result = await provider.revokeUser({
      plexAccountId: donor.plexAccountId,
      email: identityEmails[0] || donor.email,
      emails: identityEmails,
    });
    logEvent('media_server.secondary_revoke', {
      donorId: donor.id,
      provider: name,
      success: Boolean(result && result.success),
      reason: (result && result.reason) || '',
      context: options.context,
    });
  } catch (err) {
    logger.warn(`Failed to revoke access on inactive ${name} server`, err.message);
    logEvent('media_server.secondary_revoke_failed', {
      donorId: donor.id,
      provider: name,
      error: err.message,
    });
  }
}

function extractSubscriptionIdFromPayment(resource = {}) {
  const supplementaryData =
    resource.supplementary_data || resource.supplementaryData || {};
  const relatedIds =
    supplementaryData.related_ids || supplementaryData.relatedIds || {};

  const candidates = [
    relatedIds.subscription_id,
    relatedIds.billing_agreement_id,
    relatedIds.order_id,
    resource.subscription_id,
    resource.custom_id,
    resource.billing_agreement_id,
    resource.custom,
  ];

  for (const value of candidates) {
    if (value === undefined || value === null) {
      continue;
    }
    const normalized = String(value).trim();
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

async function handlePaymentEvent(event) {
  const resource = event.resource || {};
  const subscriptionId = extractSubscriptionIdFromPayment(resource);
  if (!subscriptionId) {
    logger.warn('Payment event missing subscription reference');
    return;
  }

  let donor = getDonorBySubscriptionId(subscriptionId);
  const donorWasMissing = !donor;
  if (!donor) {
    try {
      const subscription = await paypalService.getSubscription(subscriptionId);
      const subscriber = extractSubscriber(subscription || {});
      donor = upsertDonor({
        subscriptionId,
        email: subscriber.email,
        name: subscriber.name,
        status: (subscription.status || '').toLowerCase(),
        lastPaymentAt:
          (subscription.billing_info &&
            subscription.billing_info.last_payment &&
            subscription.billing_info.last_payment.time) ||
          null,
      });
    } catch (err) {
      logger.warn('Unable to fetch subscription for payment event', err.message);
    }
  }

  if (!donor) {
    logger.warn('Payment received for unknown donor', subscriptionId);
    return;
  }

  if (donorWasMissing) {
    adminNotifications
      .notifyDonorCreated({
        donor,
        source: 'PayPal payment webhook',
      })
      .catch((err) =>
        logger.warn('Failed to send admin donor created notification', err.message)
      );
  }

  const amount =
    resource.amount && (resource.amount.total || resource.amount.value);
  const currency =
    resource.amount && (resource.amount.currency || resource.amount.currency_code);
  const paidAt = resource.create_time || new Date().toISOString();

  const previousStatus = (donor.status || '').toLowerCase();

  recordPayment({
    donorId: donor.id,
    paypalPaymentId: resource.id,
    amount,
    currency,
    paidAt,
  });

  // A delayed or replayed payment must not resurrect a subscription that has
  // ended. Confirm with PayPal before reactivating a terminal member.
  if (['cancelled', 'expired', 'suspended'].includes(previousStatus)) {
    let liveStatus = '';
    try {
      const live = await paypalService.getSubscription(subscriptionId);
      liveStatus = mapPaypalSubscriptionStatus((live && live.status) || '');
    } catch (err) {
      logger.warn('Unable to confirm subscription status for payment event', err.message);
    }
    if (liveStatus !== 'active') {
      logEvent('paypal.payment.reactivation_skipped', {
        donorId: donor.id,
        subscriptionId,
        previousStatus,
        liveStatus: liveStatus || 'unknown',
      });
      return;
    }
  }

  const updatedDonor = updateDonorStatus(subscriptionId, 'active', paidAt);
  if (updatedDonor) {
    donor = updatedDonor;
  }
  const clearedDonor = setDonorAccessExpirationBySubscription(
    subscriptionId,
    null
  );
  if (clearedDonor) {
    donor = clearedDonor;
  }

  const becameActive = previousStatus !== 'active' && donor.status === 'active';

  if (becameActive && donor.email) {
    try {
      await emailService.sendSubscriptionThankYouEmail({
        to: donor.email,
        name: donor.name,
        subscriptionId,
        amount,
        currency,
        paidAt,
      });
      logEvent('donor.subscription.thank_you.email.sent', {
        donorId: donor.id,
        subscriptionId,
      });
    } catch (err) {
      logger.warn('Failed to send subscription thank-you email', err.message);
    }
  }

  // Clear pre-existing access flag on first successful payment
  // User is now managed by the Member Hub subscription system
  if (donor.hadPreexistingAccess) {
    const transitionedDonor = setDonorPreexistingAccess(donor.id, false);
    if (transitionedDonor) {
      donor = transitionedDonor;
    }
    logEvent('donor.transitioned_to_subscription', {
      donorId: donor.id,
      email: donor.email,
      subscriptionId,
    });
  }

  logEvent('paypal.payment.recorded', {
    donorId: donor.id,
    amount,
    currency,
  });

  if (becameActive) {
    adminNotifications
      .notifySubscriptionStarted({
        donor,
        subscriptionId,
        amount,
        currency,
        paidAt,
        source: 'PayPal payment webhook',
      })
      .catch((err) =>
        logger.warn('Failed to send admin subscription notification', err.message)
      );
  }

  try {
    await ensureInviteForActiveDonor(donor, {
      paymentId: resource.id,
    });
  } catch (err) {
    logger.warn('Automatic invite workflow failed after payment', err.message);
  }
}

async function ensureInviteForActiveDonor(donor, { paymentId } = {}) {
  if (!donor || (donor.status || '').toLowerCase() !== 'active') {
    return;
  }

  // Plex invite target email should use the Plex identity address when available.
  // Contact/billing notifications continue to use donor.email.
  const plexInviteEmail = ((donor.plexEmail || donor.email || '') + '').trim();
  const contactEmail = (donor.email || '').trim();
  const inviteEmailDiagnostics = getInviteEmailDiagnostics(donor.email, donor.plexEmail);
  if (!plexInviteEmail) {
    logger.info('Skipping automatic invite: Plex invite target email missing', {
      donorId: donor.id,
    });
    logEvent('invite.auto.skipped', {
      donorId: donor.id,
      subscriptionId: donor.subscriptionId,
      reason: 'missing_email',
      ...inviteEmailDiagnostics,
    });
    return;
  }

  if (!hasPlexLink(donor)) {
    logger.info('Skipping automatic invite: Plex account not linked', {
      donorId: donor.id,
    });
    logEvent('invite.auto.skipped', {
      donorId: donor.id,
      subscriptionId: donor.subscriptionId,
      reason: 'plex_not_linked',
      ...inviteEmailDiagnostics,
    });
    return;
  }

  const providerId = plexService.getProviderId();

  if (requiresPlexRelink(donor)) {
    logger.info('Proceeding with automatic invite despite Plex email mismatch', {
      donorId: donor.id,
      plexEmail: donor.plexEmail,
      donorEmail: donor.email,
    });
  }

  const existingInvite = getLatestActiveInviteForDonor(donor.id);
  const candidateEmails = buildCandidateEmails(
    donor,
    existingInvite && existingInvite.recipientEmail
  );
  const normalizedAccountId = (donor.plexAccountId || '')
    .toString()
    .trim()
    .toLowerCase();
  let donorHasShare = false;
  let donorHasPendingShare = false;

  if (plexService.isConfigured()) {
    try {
      const plexUsers = await plexService.listUsers();
      if (Array.isArray(plexUsers) && plexUsers.length > 0) {
        const donorHasAccess = plexUsers.some((user) => {
          const candidateUserEmails = [
            user.email,
            user.username,
            user.title,
            user.account && user.account.email,
          ];
          const candidateIds = [
            user.id,
            user.uuid,
            user.userID,
            user.machineIdentifier,
            user.account && user.account.id,
          ];
          const emailMatch = candidateEmails.some((candidateEmail) =>
            candidateUserEmails.some(
              (value) => normalizeEmail(value) === candidateEmail
            )
          );
          const accountMatch =
            normalizedAccountId &&
            candidateIds.some((value) => {
              if (value === undefined || value === null) {
                return false;
              }
              return String(value).trim().toLowerCase() === normalizedAccountId;
            });
          return emailMatch || accountMatch;
        });

        if (donorHasAccess) {
          logger.info('Skipping automatic invite: donor already present on Plex server', {
            donorId: donor.id,
          });
          logEvent('invite.auto.skipped', {
            donorId: donor.id,
            subscriptionId: donor.subscriptionId,
            reason: 'already_on_server',
            ...inviteEmailDiagnostics,
          });
          const latestInvite =
            getLatestActiveInviteForDonor(donor.id) ||
            getLatestInviteForDonor(donor.id);
          const inviteNote = latestInvite && latestInvite.note ? latestInvite.note : '';
          const inviteIndicatesTrial = inviteNote
            .toLowerCase()
            .includes('auto-generated for trial');

          if (latestInvite) {
            logEvent('donor.access.granted_by_invite', {
              donorId: donor.id,
              email: donor.email,
              plexAccountId: donor.plexAccountId,
              inviteId: latestInvite.id,
              reason: inviteIndicatesTrial ? 'trial_invite' : 'invite_recorded',
            });
          } else if (!donor.hadPreexistingAccess) {
            // Mark this donor as having pre-existing access so we don't revoke it on cancellation
            setDonorPreexistingAccess(donor.id, true);
            logEvent('donor.preexisting_access.detected', {
              donorId: donor.id,
              email: donor.email,
              plexAccountId: donor.plexAccountId,
            });
          }
          return;
        }
      }
    } catch (err) {
      logger.warn('Unable to verify existing Plex users before inviting', err.message);
    }

    try {
      const shareState = await plexService.getCurrentPlexShares();
      if (shareState.success && Array.isArray(shareState.shares)) {
        shareState.shares.forEach((share) => {
          if (!share) {
            return;
          }
          const emails = Array.isArray(share.emails) ? share.emails : [];
          const ids = Array.isArray(share.userIds) ? share.userIds : [];
          const matchesEmail = candidateEmails.some((candidateEmail) =>
            emails.some((value) => normalizeEmail(value) === candidateEmail)
          );
          const matchesId =
            normalizedAccountId &&
            ids.some(
              (value) =>
                String(value || '')
                  .trim()
                  .toLowerCase() === normalizedAccountId
            );
          if (!matchesEmail && !matchesId) {
            return;
          }

          const statusValue = (share.status || '').toString().toLowerCase();
          const pending = Boolean(share.pending) || statusValue.includes('pending');
          if (pending) {
            donorHasPendingShare = true;
          } else {
            donorHasShare = true;
          }
        });
      }
    } catch (err) {
      logger.warn('Unable to verify Plex share status before inviting', err.message);
    }
  }

  // A direct share via /api/v2/shared_servers grants access immediately and
  // returns a plexInviteId but no inviteUrl. Treat those as usable too.
  const existingInviteUsable =
    existingInvite &&
    (existingInvite.inviteUrl || existingInvite.plexInviteId) &&
    !existingInvite.revokedAt;
  const existingInviteMatches =
    existingInviteUsable &&
    candidateEmails.some(
      (candidateEmail) =>
        normalizeEmail(existingInvite.recipientEmail) === candidateEmail
    );

  if (existingInvite) {
    let invite = existingInvite;
    if (
      donor.plexAccountId &&
      (!invite.plexAccountId ||
        invite.plexAccountId !== donor.plexAccountId ||
        normalizeEmail(invite.plexEmail) !== normalizeEmail(donor.plexEmail))
    ) {
      invite = updateInvitePlexDetails(invite.id, {
        plexAccountId: donor.plexAccountId,
        plexEmail: donor.plexEmail,
      });
    }

    if (!donorHasShare && !donorHasPendingShare) {
      const inviteIsStale = isInviteStale(invite);
      // A direct share (plexInviteId present, no inviteUrl) has already granted
      // access — no need to recreate just because there is no URL.
      const inviteMissingUrl = !invite.inviteUrl && !invite.plexInviteId;
      const shouldRecreateInvite = inviteIsStale || inviteMissingUrl;
      const shouldResendEmail =
        Boolean(invite.emailSentAt) && !inviteIsStale && !inviteMissingUrl;

      // Silo shows neither an account nor a pending invitation, so the stored
      // link is dead. Ask Silo what happened to the invitation and resend or
      // re-issue it with a fresh link rather than emailing the old one.
      if (
        (shouldRecreateInvite || shouldResendEmail) &&
        providerId === 'silo' &&
        siloProvider.isSiloInviteId(String(invite.plexInviteId || ''))
      ) {
        const resend = await resendSiloInvite(donor, { actor: 'member' });
        logEvent('invite.auto.resent', {
          donorId: donor.id,
          inviteId: invite.id,
          outcome: resend.outcome,
          deliveredBy: resend.deliveredBy,
          error: resend.error || null,
          source: 'payment-webhook',
        });
        return;
      }

      if (shouldRecreateInvite || shouldResendEmail) {
        let recreatedInvite = invite;
        // The new invitation, when one is created below; null otherwise.
        let createdInvite = null;
        let reinviteAction = null;
        let reinviteReason = null;

        if (shouldRecreateInvite) {
          reinviteAction = 'recreate_invite';
          reinviteReason = inviteMissingUrl ? 'missing_invite_url' : 'stale_invite';

          if (!plexService.isConfigured()) {
            logger.warn('Plex service not configured - cannot recreate invite');
          } else {
            try {
              const inviteData = await plexService.createInvite({
                email: plexInviteEmail,
                friendlyName: donor.name || undefined,
                invitedId: donor.plexAccountId || undefined,
                ...(await memberLibraries.inviteLibraryFields(donor, providerId)),
              });

              recreatedInvite = updateInvitePlexDetails(invite.id, {
                plexInviteId: inviteData.inviteId,
                plexInviteUrl: inviteData.inviteUrl || '',
                plexInviteStatus: inviteData.status || null,
                plexInvitedAt: inviteData.invitedAt || new Date().toISOString(),
                plexSharedLibraries: Array.isArray(inviteData.sharedLibraries)
                  ? inviteData.sharedLibraries
                  : undefined,
                plexAccountId: donor.plexAccountId,
                plexEmail: donor.plexEmail,
              });
              createdInvite = inviteData;
              // Plex invites carry no expiry; Silo's replace the old one.
              if (inviteData.expiresAt !== undefined) {
                recreatedInvite = updateInviteLink(recreatedInvite.id, {
                  inviteUrl: recreatedInvite.inviteUrl,
                  expiresAt: inviteData.expiresAt,
                });
              }
            } catch (err) {
              logger.warn('Failed to recreate Plex invite automatically', err.message);
            }
          }
        } else if (shouldResendEmail) {
          reinviteAction = 'resend_email';
          reinviteReason = 'email_already_sent';
        }

        if (reinviteAction) {
          logEvent('invite.auto.reinvited', {
            donorId: donor.id,
            inviteId: recreatedInvite.id,
            action: reinviteAction,
            reason: reinviteReason,
            plexInviteId: recreatedInvite.plexInviteId || null,
            source: 'payment-webhook',
          });
        }

        // When Plex uses a direct share (e.g. /api/v2/shared_servers), the user is
        // immediately granted access and no invite URL is returned. Fall back to the
        // Plex web app URL so the notification email can still be sent.
        const autoEmailInviteUrl = recreatedInvite.inviteUrl || 'https://app.plex.tv/desktop#!/settings/manage-library-access';
        const delivery = await deliverInviteEmail({
          inviteId: recreatedInvite.id,
          providerId,
          created: createdInvite,
          sendOwnEmail: () =>
            emailService.sendInviteEmail({
              // Notification email goes to billing/contact email by product behavior.
              to: contactEmail,
              username:
                reinviteAction === 'recreate_invite'
                  ? plexInviteEmail
                  : recreatedInvite.recipientEmail || plexInviteEmail,
              inviteUrl: autoEmailInviteUrl,
              name: donor.name,
              subscriptionId: donor.subscriptionId,
              comingFromPlex: isComingFromPlex(donor),
            }),
        });
        if (delivery.deliveredBy === 'member_hub') {
          logEvent('invite.auto.email_sent', {
            donorId: donor.id,
            inviteId: recreatedInvite.id,
            source: 'payment-webhook',
          });
        } else if (delivery.error) {
          logger.warn('Automatic invite email failed', delivery.error);
          if (
            reinviteAction === 'recreate_invite' &&
            recreatedInvite.plexInviteId &&
            recreatedInvite.inviteUrl
          ) {
            try {
              await plexService.cancelInvite(recreatedInvite.plexInviteId);
            } catch (cancelErr) {
              logger.warn(
                'Failed to cancel Plex invite after email failure',
                cancelErr.message
              );
            }
          }
        }

        return;
      }
    }

    if (existingInviteUsable && existingInviteMatches) {
      if (donorHasShare || donorHasPendingShare) {
        logEvent('invite.auto.skipped', {
          donorId: donor.id,
          subscriptionId: donor.subscriptionId,
          reason: donorHasPendingShare ? 'share_pending' : 'share_already_present',
          inviteId: invite.id,
          ...inviteEmailDiagnostics,
        });
        return;
      }
      if (!invite.emailSentAt) {
        const existingEmailUrl = invite.inviteUrl || 'https://app.plex.tv/desktop#!/settings/manage-library-access';
        // No new invitation here, so Silo's delivery is unknown: we send.
        const delivery = await deliverInviteEmail({
          inviteId: invite.id,
          providerId,
          created: null,
          sendOwnEmail: () =>
            emailService.sendInviteEmail({
              // Notification email goes to billing/contact email by product behavior.
              to: contactEmail,
              username: invite.recipientEmail || plexInviteEmail,
              inviteUrl: existingEmailUrl,
              name: donor.name,
              subscriptionId: donor.subscriptionId,
              comingFromPlex: isComingFromPlex(donor),
            }),
        });
        if (delivery.deliveredBy === 'member_hub') {
          logEvent('invite.auto.email_sent', {
            donorId: donor.id,
            inviteId: invite.id,
            source: 'payment-webhook',
          });
        } else if (delivery.error) {
          logger.warn('Automatic invite email failed', delivery.error);
        }
      } else {
        logEvent('invite.auto.skipped', {
          donorId: donor.id,
          subscriptionId: donor.subscriptionId,
          reason: 'existing_invite_reused',
          inviteId: invite.id,
          ...inviteEmailDiagnostics,
        });
      }
      return;
    }
  }

  // Checked only now, after the server lookups above: members who already
  // have access (or an invite) are never held back.
  if (await memberLibraries.waitsForLibraryChoice(donor, providerId)) {
    // The invite is created when the member saves their library picks.
    logger.info('Skipping automatic invite: member has not chosen libraries yet', {
      donorId: donor.id,
    });
    logEvent('invite.auto.skipped', {
      donorId: donor.id,
      subscriptionId: donor.subscriptionId,
      reason: 'libraries_not_chosen',
      ...inviteEmailDiagnostics,
    });
    return;
  }

  try {
    const noteParts = ['Auto-generated after successful payment'];
    if (paymentId) {
      noteParts.push(`#${paymentId}`);
    }
    const note = noteParts.join(' ');

    const inviteData = await plexService.createInvite({
      email: plexInviteEmail,
      friendlyName: donor.name || undefined,
      invitedId: donor.plexAccountId || undefined,
      ...(await memberLibraries.inviteLibraryFields(donor, providerId)),
    });

    const inviteRecord = createInviteRecord({
      donorId: donor.id,
      inviteId: inviteData.inviteId,
      inviteUrl: inviteData.inviteUrl || '',
      inviteStatus: inviteData.status || null,
      invitedAt: inviteData.invitedAt || new Date().toISOString(),
      sharedLibraries: Array.isArray(inviteData.sharedLibraries)
        ? inviteData.sharedLibraries
        : undefined,
      recipientEmail: plexInviteEmail,
      note,
      plexAccountId: donor.plexAccountId,
      plexEmail: donor.plexEmail,
      createdBy: 'system',
      expiresAt: inviteData.expiresAt || null,
    });

    logEvent('invite.auto.generated', {
      donorId: donor.id,
      inviteId: inviteRecord.id,
      source: 'payment-webhook',
      plexInviteId: inviteRecord.plexInviteId || inviteData.inviteId || null,
      ...inviteEmailDiagnostics,
    });

    if (!inviteRecord.inviteUrl) {
      logger.warn('Plex invite created without a shareable URL', {
        donorId: donor.id,
        plexInviteId: inviteRecord.plexInviteId,
      });
      return;
    }

    const delivery = await deliverInviteEmail({
      inviteId: inviteRecord.id,
      providerId,
      created: inviteData,
      sendOwnEmail: () =>
        emailService.sendInviteEmail({
          // Notification email goes to billing/contact email by product behavior.
          to: contactEmail,
          username: plexInviteEmail,
          inviteUrl: inviteRecord.inviteUrl,
          name: donor.name,
          subscriptionId: donor.subscriptionId,
          comingFromPlex: isComingFromPlex(donor),
        }),
    });
    if (delivery.deliveredBy === 'member_hub') {
      logEvent('invite.auto.email_sent', {
        donorId: donor.id,
        inviteId: inviteRecord.id,
        source: 'payment-webhook',
      });
    } else if (delivery.error) {
      logger.warn('Automatic invite email failed', delivery.error);
      if (inviteRecord.plexInviteId) {
        try {
          await plexService.cancelInvite(inviteRecord.plexInviteId);
        } catch (cancelErr) {
          logger.warn(
            'Failed to cancel Plex invite after email failure',
            cancelErr.message
          );
        }
      }
    }
  } catch (err) {
    logger.warn('Failed to create automatic invite after payment', err.message);
    logEvent('invite.auto.failed', {
      donorId: donor.id,
      subscriptionId: donor.subscriptionId,
      reason: 'invite_create_failed',
      ...inviteEmailDiagnostics,
    });
  }
}

router.revokeDonorAccess = revokeDonorAccess;

module.exports = router;
module.exports.revokeDonorAccess = revokeDonorAccess;
module.exports.ensureInviteForActiveDonor = ensureInviteForActiveDonor;
