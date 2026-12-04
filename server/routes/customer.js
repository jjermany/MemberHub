const express = require('express');
const { nanoid } = require('../utils/nanoid-shim');
const { authLimiter, emailVerificationLimiter } = require('../middleware/rate-limit');
const loginLockout = require('../utils/login-lockout');
const {
  getDonorById,
  getDonorBySubscriptionId,
  getLatestActiveInviteForDonor,
  getLatestInviteForDonor,
  createInvite: createInviteRecord,
  listInvitesForDonor,
  createProspect,
  createOrUpdateShareLink,
  logEvent,
  updateDonorContact,
  updateDonorPassword,
  getDonorAuthByEmail,
  getDonorTwoFactorSecret,
  getDonorTwoFactorStatus,
  enableDonorTwoFactor,
  disableDonorTwoFactor,
  replaceDonorTwoFactorRecoveryCodes,
  listDonorTwoFactorRecoveryCodes,
  markDonorTwoFactorRecoveryCodeUsed,
  updateDonorSubscriptionId,
  updateDonorPlexIdentity,
  clearDonorPlexIdentity,
  updateInvitePlexDetails,
  revokeInvite,
  setDonorPreexistingAccess,
  getDonorEmailVerificationToken,
  getDonorByEmailAddress,
  setDonorPendingEmail,
  destroyCustomerSessions,
  createDonorEmailVerificationToken,
  markDonorEmailVerified,
  markEmailVerificationTokenUsed,
  clearDonorEmailVerificationTokens,
  createDonorPasswordResetToken,
  getPasswordResetToken,
  markPasswordResetTokenUsed,
  clearDonorPasswordResetTokens,
  deletePasswordResetTokenById,
  createSupportRequest,
  addSupportMessageToRequest,
  listSupportRequests,
  getSupportThreadForDonor,
  startDonorTrial,
  recordInviteResend,
  listInviteResendsSince,
} = require('../db');
const settingsStore = require('../state/settings');
const { getBranding } = require('../utils/branding');
const { buildSiloWelcome } = require('../utils/silo-welcome');
const { isComingFromPlex } = require('../utils/invite-email');
const { deliverInviteEmail } = require('../utils/invite-delivery');
const paypalService = require('../services/paypal');
const emailService = require('../services/email');
const adminNotifications = require('../services/admin-notifications');
const logger = require('../utils/logger');
const {
  hashPassword,
  verifyPassword,
  isPasswordStrong,
  MIN_PASSWORD_LENGTH,
} = require('../utils/passwords');
const {
  buildOtpAuthUrl,
  generateSecret,
  normalizeBase32,
  verifyTotp,
} = require('../utils/totp');
const {
  createRecoveryCodeSet,
  verifyRecoveryCode,
} = require('../utils/recovery-codes');
const {
  getSubscriptionCheckoutUrl,
  getPaypalEnvironment,
  isSubscriptionCheckoutConfigured,
  buildSubscriberDetails,
} = require('../utils/paypal');
const config = require('../config');
const plexOAuth = require('../services/plex-oauth');
const plexService = require('../services/media-server');
const memberLibraries = require('../services/member-libraries');
const memberInvites = require('../services/member-invites');
const silo = require('../services/silo');
const { resendSiloInvite } = require('../services/invite-resend');
const {
  ensureSessionToken,
  hasValidSessionToken,
} = require('../utils/session-tokens');
const {
  evaluateInviteCooldown,
  getInviteCreatedAtMs,
} = require('../utils/invite-cooldown');
const {
  normalizeSubscriptionId,
  isValidSubscriptionId,
  needsSubscriptionRefresh,
  refreshDonorSubscription,
  fetchVerifiedPayPalSubscription,
  applyPayPalSubscriptionSnapshot,
} = require('../utils/donor-subscriptions');
const {
  normalizeEmail,
  isValidEmail,
  getRelayEmailWarning,
  getInviteEmailDiagnostics,
} = require('../utils/validation');
const { resolvePublicBaseUrl } = require('../utils/public-base-url');
const {
  hasActivePaidAccess,
  canSendReferralInvites,
} = require('../utils/donor-entitlements');

const router = express.Router();

// Named before the Member Hub rename; renaming it would sign everyone out.
const SESSION_COOKIE_NAME = 'plex-donate.sid';
const PENDING_CUSTOMER_LOGIN_TTL_MS = 10 * 60 * 1000;

const PLEX_LINK_EXPIRY_GRACE_MS = 60 * 1000;
const ANNOUNCEMENT_TONES = new Set([
  'info',
  'success',
  'warning',
  'danger',
  'neutral',
]);
const PASSWORD_RESET_SUCCESS_MESSAGE =
  'If we find an account for that email, we will send a reset link shortly.';

function getPendingCustomerLogin(req) {
  const pending =
    req &&
    req.session &&
    req.session.pendingCustomerLogin &&
    typeof req.session.pendingCustomerLogin === 'object'
      ? req.session.pendingCustomerLogin
      : null;

  if (!pending) {
    return null;
  }

  const createdAt = Number(pending.createdAt) || 0;
  if (!createdAt || Date.now() - createdAt > PENDING_CUSTOMER_LOGIN_TTL_MS) {
    delete req.session.pendingCustomerLogin;
    return null;
  }

  return pending;
}

function clearPendingCustomerLogin(req) {
  if (req && req.session) {
    delete req.session.pendingCustomerLogin;
  }
}

function getPendingCustomerTwoFactorSetup(req) {
  const pending =
    req &&
    req.session &&
    req.session.pendingCustomerTwoFactorSetup &&
    typeof req.session.pendingCustomerTwoFactorSetup === 'object'
      ? req.session.pendingCustomerTwoFactorSetup
      : null;

  if (!pending) {
    return null;
  }

  const createdAt = Number(pending.createdAt) || 0;
  if (!createdAt || Date.now() - createdAt > PENDING_CUSTOMER_LOGIN_TTL_MS) {
    delete req.session.pendingCustomerTwoFactorSetup;
    return null;
  }

  return pending;
}

function clearPendingCustomerTwoFactorSetup(req) {
  if (req && req.session) {
    delete req.session.pendingCustomerTwoFactorSetup;
  }
}

async function buildTwoFactorSetupPayload(email, secret) {
  const normalizedEmail =
    typeof email === 'string' && email.trim() ? email.trim() : 'customer';
  const normalizedSecret = normalizeBase32(secret);
  const issuer = getBranding().brandName;
  const otpauthUrl = buildOtpAuthUrl({
    secret: normalizedSecret,
    accountName: normalizedEmail,
    issuer,
  });
  const QRCode = require('qrcode');
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 240,
  });

  return {
    issuer,
    accountName: normalizedEmail,
    manualEntryKey: normalizedSecret,
    otpauthUrl,
    qrCodeDataUrl,
  };
}

function getSessionCookieOptions(req) {
  const cookie = (req.session && req.session.cookie) || {};

  const sameSite = cookie.sameSite === undefined ? 'lax' : cookie.sameSite;
  const secure =
    cookie.secure === undefined
      ? config.sessionCookieSecure
        ? 'auto'
        : false
      : cookie.secure;

  return {
    httpOnly: true,
    sameSite,
    secure,
    path: cookie.path || '/',
  };
}

function resolveSupportDisplayName(donor, preferred) {
  const trimmedPreferred = typeof preferred === 'string' ? preferred.trim() : '';
  if (trimmedPreferred) {
    return trimmedPreferred;
  }
  if (donor && donor.name) {
    return donor.name;
  }
  if (donor && donor.email) {
    return donor.email;
  }
  return 'Supporter';
}

function notifyAdminOfSupportUpdate({ thread, donor, type }) {
  if (!thread || !thread.request || !Array.isArray(thread.messages)) {
    return;
  }
  const latestMessage = thread.messages[thread.messages.length - 1];
  if (!latestMessage) {
    return;
  }
  emailService
    .sendSupportRequestNotification({
      request: thread.request,
      message: latestMessage,
      donor,
      type,
    })
    .catch((err) => {
      logger.warn('Failed to send support notification email', {
        donorId: donor && donor.id,
        requestId: thread.request && thread.request.id,
        error: err && err.message,
      });
    });
}

function sanitizeAnnouncement(settings) {
  const announcementSettings = settings || {};
  const enabled = Boolean(announcementSettings.bannerEnabled);
  const title = typeof announcementSettings.bannerTitle === 'string'
    ? announcementSettings.bannerTitle.trim()
    : '';
  const body = typeof announcementSettings.bannerBody === 'string'
    ? announcementSettings.bannerBody.trim()
    : '';
  const dismissible = Boolean(announcementSettings.bannerDismissible);
  const ctaEnabled = Boolean(announcementSettings.bannerCtaEnabled);
  const ctaLabel = typeof announcementSettings.bannerCtaLabel === 'string'
    ? announcementSettings.bannerCtaLabel.trim()
    : '';
  const ctaUrl = typeof announcementSettings.bannerCtaUrl === 'string'
    ? announcementSettings.bannerCtaUrl.trim()
    : '';
  const ctaOpenInNewTab = Boolean(announcementSettings.bannerCtaOpenInNewTab);
  const toneRaw = typeof announcementSettings.bannerTone === 'string'
    ? announcementSettings.bannerTone.trim().toLowerCase()
    : '';
  const tone = ANNOUNCEMENT_TONES.has(toneRaw) ? toneRaw : 'info';

  const cta = ctaEnabled && ctaLabel && ctaUrl
    ? {
        label: ctaLabel,
        url: ctaUrl,
        openInNewTab: ctaOpenInNewTab,
      }
    : null;

  return {
    enabled,
    title,
    body,
    tone,
    dismissible,
    cta,
  };
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.use(express.json());
router.use((req, res, next) => {
  res.locals.sessionToken = undefined;

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      let sessionToken = res.locals.sessionToken;
      if (sessionToken === undefined) {
        if (req.session && req.session.customerId && hasValidSessionToken(req)) {
          sessionToken = ensureSessionToken(req);
        } else {
          sessionToken = null;
        }
      }

      if (body.sessionToken === undefined) {
        body.sessionToken = sessionToken;
      }
    }

    return originalJson(body);
  };

  next();
});

function buildShareInviteDetails(shareInvite, origin) {
  if (!shareInvite) {
    return null;
  }

  const details = {
    id: shareInvite.id,
    token: shareInvite.token,
    createdAt: shareInvite.createdAt || null,
    lastUsedAt: shareInvite.lastUsedAt || null,
    expiresAt: shareInvite.expiresAt || null,
    usedAt: shareInvite.usedAt || null,
  };

  if (origin) {
    details.inviteUrl = `${origin}/share/${shareInvite.token}`;
  }

  return details;
}

function isShareInviteExpired(shareInvite) {
  if (!shareInvite || !shareInvite.expiresAt) {
    return false;
  }

  const expiresAtMs = Date.parse(shareInvite.expiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return false;
  }

  return Date.now() >= expiresAtMs;
}

function isShareInviteUsed(shareInvite) {
  if (!shareInvite) {
    return false;
  }
  if (!shareInvite.usedAt) {
    return false;
  }

  const usedAtMs = Date.parse(shareInvite.usedAt);
  if (!Number.isFinite(usedAtMs)) {
    return Boolean(shareInvite.usedAt);
  }

  return true;
}


function hasPlexLink(donor) {
  // Only Plex requires members to link an account; other media servers
  // (Silo) invite by email.
  if (!plexService.requiresAccountLink()) {
    return Boolean(donor);
  }
  return Boolean(donor && donor.plexAccountId);
}

function plexEmailsMatch(donor) {
  if (!donor || !donor.plexAccountId) {
    return false;
  }
  const plexEmail = normalizeEmail(donor.plexEmail);
  const contactEmail = normalizeEmail(donor.email);
  if (!plexEmail || !contactEmail) {
    return true;
  }
  return plexEmail === contactEmail;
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

function getDonorRelayWarning(donor) {
  if (!donor) {
    return '';
  }

  const plexEmail = normalizeEmail(donor.plexEmail);
  const contactEmail = normalizeEmail(donor.email);
  const diagnostics = getInviteEmailDiagnostics(contactEmail, plexEmail);
  const warningSource = plexEmail || contactEmail;
  const relayWarning = getRelayEmailWarning(warningSource);
  const relayMismatch =
    diagnostics.emailsDiffer &&
    (diagnostics.donorEmailIsRelay || diagnostics.plexEmailIsRelay);

  const shouldWarn = !plexEmail
    ? diagnostics.donorEmailIsRelay
    : diagnostics.plexEmailIsRelay || relayMismatch;

  if (!relayWarning || !shouldWarn) {
    return '';
  }

  if (!diagnostics.emailsDiffer) {
    return relayWarning;
  }

  return `${relayWarning} Your Plex account email and ${getBranding().brandName} login email are different, which can increase mapping issues.`;
}

function getActivePlexLinkSession(req, donor) {
  if (!req.session || !req.session.plexLink) {
    return null;
  }
  const link = req.session.plexLink;
  if (!link || !donor || link.donorId !== donor.id) {
    return null;
  }
  if (link.expiresAt) {
    const expiresAtMs = Date.parse(link.expiresAt);
    if (
      Number.isFinite(expiresAtMs) &&
      Date.now() > expiresAtMs + PLEX_LINK_EXPIRY_GRACE_MS
    ) {
      delete req.session.plexLink;
      return null;
    }
  }
  return link;
}

function getPendingPlexLink(req, donor) {
  const link = getActivePlexLinkSession(req, donor);
  if (!link) {
    return null;
  }
  return {
    code: link.code || '',
    authUrl: link.authUrl || '',
    expiresAt: link.expiresAt || null,
    pollIntervalMs:
      link.pollIntervalMs || plexOAuth.DEFAULT_POLL_INTERVAL_MS,
  };
}

function getMostRecentInvite(activeInvite, latestInvite) {
  if (activeInvite && latestInvite) {
    const activeCreatedAt = getInviteCreatedAtMs(activeInvite);
    const latestCreatedAt = getInviteCreatedAtMs(latestInvite);

    if (Number.isFinite(activeCreatedAt) && Number.isFinite(latestCreatedAt)) {
      return activeCreatedAt >= latestCreatedAt ? activeInvite : latestInvite;
    }

    if (Number.isFinite(activeCreatedAt)) {
      return activeInvite;
    }

    if (Number.isFinite(latestCreatedAt)) {
      return latestInvite;
    }
  }

  return activeInvite || latestInvite || null;
}

function getInviteState(donorId) {
  const activeInvite = getLatestActiveInviteForDonor(donorId);
  const latestInviteRecord = getLatestInviteForDonor(donorId);
  const mostRecentInvite = getMostRecentInvite(activeInvite, latestInviteRecord);
  const { nextInviteAvailableAt, cooldownActive } = mostRecentInvite
    ? evaluateInviteCooldown(mostRecentInvite)
    : { nextInviteAvailableAt: null, cooldownActive: false };
  const inviteLimitReached = mostRecentInvite
    ? nextInviteAvailableAt === null
      ? Boolean(activeInvite)
      : cooldownActive
    : false;

  return {
    activeInvite: activeInvite || null,
    latestInvite: mostRecentInvite || null,
    inviteLimitReached,
    nextInviteAvailableAt,
  };
}

async function verifyRequestedSubscription({
  subscriptionId,
  expectedEmail,
  activeDonorId = null,
}) {
  const normalizedSubscriptionId = normalizeSubscriptionId(subscriptionId).toUpperCase();
  if (!normalizedSubscriptionId) {
    return null;
  }

  if (!isValidSubscriptionId(normalizedSubscriptionId)) {
    const err = new Error('Enter a valid PayPal subscription ID (format like I-XXXX).');
    err.code = 'INVALID_SUBSCRIPTION_ID';
    throw err;
  }

  const activeDonor = getDonorById(activeDonorId);
  const currentSubscriptionId = normalizeSubscriptionId(
    activeDonor && activeDonor.subscriptionId
  ).toUpperCase();

  if (currentSubscriptionId && currentSubscriptionId === normalizedSubscriptionId) {
    return null;
  }

  const linkedDonor = getDonorBySubscriptionId(normalizedSubscriptionId);
  if (linkedDonor && linkedDonor.id && linkedDonor.id !== activeDonorId) {
    const err = new Error('This PayPal subscription is already linked to another account.');
    err.code = 'SUBSCRIPTION_ALREADY_LINKED';
    throw err;
  }

  return fetchVerifiedPayPalSubscription(normalizedSubscriptionId, {
    expectedEmail,
  });
}

/**
 * Silo makes the invited address the account's username. Only a Silo invite
 * says which address that was (a Plex invite's address does not), so use the
 * newest unrevoked one, else the member's email.
 */
function siloUsernameFor(donor) {
  if (!donor) return '';
  const siloInvite = donor.id
    ? listInvitesForDonor(donor.id).find(
        (item) =>
          !item.revokedAt &&
          String(item.plexInviteId || '').startsWith('silo-invite:') &&
          item.recipientEmail
      )
    : null;
  return (siloInvite && siloInvite.recipientEmail) || donor.email || '';
}

const INVITE_RESEND_SPACING_MS = 2 * 60 * 1000;
const INVITE_RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;
const INVITE_RESEND_DAILY_LIMIT = 3;

/**
 * When the member may resend their invite again, as an ISO time, or null when
 * they may resend now: at least 2 minutes apart, at most 3 in 24 hours.
 */
function inviteResendAvailableAt(donorId, now = Date.now()) {
  const recent = listInviteResendsSince(
    donorId,
    new Date(now - INVITE_RESEND_WINDOW_MS).toISOString()
  );
  let availableAt = 0;
  if (recent.length > 0) {
    availableAt = Date.parse(recent[0]) + INVITE_RESEND_SPACING_MS;
  }
  if (recent.length >= INVITE_RESEND_DAILY_LIMIT) {
    availableAt = Math.max(
      availableAt,
      Date.parse(recent[INVITE_RESEND_DAILY_LIMIT - 1]) + INVITE_RESEND_WINDOW_MS
    );
  }
  return availableAt > now ? new Date(availableAt).toISOString() : null;
}

/**
 * The member's pending Silo invite, from stored data only (no Silo call), or
 * null once the "you're all set" email has gone out.
 */
function buildSiloInviteStatus(donor) {
  if (!donor || !donor.id || plexService.getProviderId() !== 'silo') {
    return null;
  }
  const invite = getLatestActiveInviteForDonor(donor.id);
  if (!invite || !silo.isSiloInviteId(invite.plexInviteId) || invite.readyEmailSentAt !== null) {
    return null;
  }
  const sentBy =
    invite.emailDeliveredBy === 'server'
      ? 'silo'
      : invite.emailDeliveredBy === 'member_hub'
      ? 'member_hub'
      : null;
  return {
    sentTo: invite.recipientEmail || donor.email,
    sentBy,
    resendAvailableAt: inviteResendAvailableAt(donor.id),
  };
}

function buildDashboardResponse({
  donor,
  invite,
  pendingPlexLink = null,
  pendingTwoFactor = false,
  inviteLimitReached = Boolean(invite),
  nextInviteAvailableAt = null,
  paypalError = '',
}) {
  const paypal = settingsStore.getPaypalSettings();
  let appSettings = {};
  try {
    appSettings = settingsStore.getAppSettings();
  } catch (err) {
    appSettings = {};
  }
  const mediaServer = plexService.getProviderInfo();
  const onSilo = mediaServer.id === 'silo';
  const overseerrUrlRaw =
    appSettings && appSettings.overseerrBaseUrl
      ? String(appSettings.overseerrBaseUrl).trim()
      : '';
  const overseerrUrl =
    overseerrUrlRaw && /^https?:\/\//i.test(overseerrUrlRaw)
      ? overseerrUrlRaw
      : '';
  let announcementSettings;
  try {
    announcementSettings = settingsStore.getAnnouncementSettings();
  } catch (err) {
    announcementSettings = {};
  }
  const paypalEnvironment = getPaypalEnvironment(paypal.apiBase);
  const checkoutAvailable = isSubscriptionCheckoutConfigured(paypal);
  const subscriptionUrl = checkoutAvailable
    ? getSubscriptionCheckoutUrl({
        planId: paypal.planId,
        apiBase: paypal.apiBase,
      })
    : '';
  return {
    authenticated: Boolean(donor),
    warning: getDonorRelayWarning(donor),
    donor: donor
      ? {
          id: donor.id,
          email: donor.email,
          name: donor.name,
          paymentProvider: donor.paymentProvider || 'paypal',
          status: donor.status,
          subscriptionId: donor.subscriptionId,
          lastPaymentAt: donor.lastPaymentAt,
          accessExpiresAt: donor.accessExpiresAt || null,
          hasPassword: Boolean(donor.hasPassword),
          emailVerified: Boolean(donor.emailVerified),
          emailVerifiedAt: donor.emailVerifiedAt || null,
          twoFactor:
            donor && donor.twoFactor && typeof donor.twoFactor === 'object'
              ? {
                  enabled: Boolean(donor.twoFactor.enabled),
                  setupCompletedAt: donor.twoFactor.setupCompletedAt || null,
                  recoveryCodesGeneratedAt:
                    donor.twoFactor.recoveryCodesGeneratedAt || null,
                }
              : {
                  enabled: false,
                  setupCompletedAt: null,
                  recoveryCodesGeneratedAt: null,
                },
          plexAccountId: donor.plexAccountId || '',
          plexEmail: donor.plexEmail || '',
          plexLinked: hasPlexLink(donor),
          plexEmailMatches: donor.plexAccountId ? plexEmailsMatch(donor) : true,
          plexRequiresRelink: requiresPlexRelink(donor),
          courtesyAccess: Boolean(donor.courtesyAccess),
          canSendReferralInvites: canSendReferralInvites(donor),
        }
      : null,
    invite: invite || null,
    paypal: {
      planId: paypal.planId || '',
      subscriptionPrice: paypal.subscriptionPrice || 0,
      currency: paypal.currency || '',
      environment: paypalEnvironment,
      subscriptionUrl,
      subscriptionCheckoutAvailable: checkoutAvailable,
      refreshError: paypalError ? String(paypalError) : '',
    },
    plexLink: pendingPlexLink
      ? {
          pending: true,
          code: pendingPlexLink.code || '',
          authUrl: pendingPlexLink.authUrl || '',
          expiresAt: pendingPlexLink.expiresAt || null,
          pollIntervalMs:
            pendingPlexLink.pollIntervalMs ||
            plexOAuth.DEFAULT_POLL_INTERVAL_MS,
        }
      : { pending: false },
    twoFactorPending: Boolean(pendingTwoFactor),
    inviteLimitReached: Boolean(inviteLimitReached),
    nextInviteAvailableAt:
      nextInviteAvailableAt instanceof Date
        ? nextInviteAvailableAt.toISOString()
        : typeof nextInviteAvailableAt === 'string'
        ? nextInviteAvailableAt
        : null,
    announcement: sanitizeAnnouncement(announcementSettings),
    mediaServer,
    libraries: donor && donor.id ? memberInvites.getLibrarySummarySync(donor) : null,
    siloWelcome: onSilo
      ? buildSiloWelcome({
          serverUrl: mediaServer.appUrl,
          username: siloUsernameFor(donor),
          comingFromPlex: isComingFromPlex(donor),
        })
      : null,
    siloInvite: onSilo ? buildSiloInviteStatus(donor) : null,
    integrations: {
      // Silo's apps have requests built in, so Overseerr is not offered.
      overseerr: {
        url: onSilo ? '' : overseerrUrl,
        enabled: !onSilo && Boolean(overseerrUrl),
      },
    },
  };
}

function buildCustomerTwoFactorChallenge(donor, options = {}) {
  return {
    authenticated: false,
    requiresTwoFactor: true,
    twoFactorPending: true,
    donor: donor
      ? {
          id: donor.id,
          email: donor.email,
          name: donor.name,
          twoFactor: donor.twoFactor || { enabled: true },
        }
      : null,
    recoveryCodeAvailable: true,
    challengeReason:
      typeof options.reason === 'string' && options.reason
        ? options.reason
        : 'login',
  };
}

async function finalizeCustomerAuthentication(req, res, donor, options = {}) {
  let authenticatedDonor = donor;
  let subscriptionRefreshError = '';

  if (needsSubscriptionRefresh(authenticatedDonor, false)) {
    const donorForRefresh = authenticatedDonor;
    const { donor: refreshedDonor, error } = await refreshDonorSubscription(
      donorForRefresh,
      {
        onError: (refreshErr) =>
          logger.warn('Failed to refresh PayPal subscription during auth finalize', {
            donorId: donorForRefresh.id,
            subscriptionId: donorForRefresh.subscriptionId,
            error: refreshErr && refreshErr.message,
          }),
      }
    );
    if (refreshedDonor) {
      authenticatedDonor = refreshedDonor;
    }
    subscriptionRefreshError = error || '';
  }

  req.session.customerId = authenticatedDonor.id;
  clearPendingCustomerLogin(req);
  res.locals.sessionToken = ensureSessionToken(req);

  const {
    activeInvite: invite,
    inviteLimitReached,
    nextInviteAvailableAt,
  } = getInviteState(authenticatedDonor.id);
  const pendingPlexLink = getPendingPlexLink(req, authenticatedDonor);

  return res.json(
    buildDashboardResponse({
      donor: authenticatedDonor,
      invite,
      pendingPlexLink,
      inviteLimitReached,
      nextInviteAvailableAt,
      paypalError: subscriptionRefreshError,
    })
  );
}

function hasActiveSubscription(donor) {
  return hasActivePaidAccess(donor);
}

async function ensureCourtesyPlexAccess(donor) {
  if (!donor || !donor.courtesyAccess || !plexService.isConfigured()) {
    return null;
  }

  const sharesResult = await plexService.getCurrentPlexShares();
  if (
    sharesResult.success &&
    plexService.checkDonorHasPlexShare(donor, sharesResult.shares)
  ) {
    return null;
  }

  const plexEmail = (donor.plexEmail || donor.email || '').trim();
  if (!plexEmail) {
    return null;
  }
  const providerId = plexService.getProviderId();
  if (await memberLibraries.waitsForLibraryChoice(donor, providerId)) {
    // Created when the member saves their library picks.
    return null;
  }
  const inviteData = await plexService.createInvite({
    email: plexEmail,
    friendlyName: donor.name || undefined,
    invitedId: donor.plexAccountId || undefined,
    ...(await memberLibraries.inviteLibraryFields(donor, providerId)),
  });
  const invite = createInviteRecord({
    donorId: donor.id,
    inviteId: inviteData.inviteId,
    inviteUrl: inviteData.inviteUrl || '',
    inviteStatus: inviteData.status || null,
    invitedAt: inviteData.invitedAt || new Date().toISOString(),
    sharedLibraries: Array.isArray(inviteData.sharedLibraries)
      ? inviteData.sharedLibraries
      : undefined,
    recipientEmail: plexEmail,
    note: 'Admin-granted courtesy access',
    plexAccountId: donor.plexAccountId,
    plexEmail: donor.plexEmail,
    createdBy: 'system',
    expiresAt: inviteData.expiresAt || null,
  });
  const inviteUrl =
    invite.inviteUrl ||
    'https://app.plex.tv/desktop#!/settings/manage-library-access';
  const { error: emailError } = await deliverInviteEmail({
    inviteId: invite.id,
    providerId,
    created: inviteData,
    sendOwnEmail: () =>
      emailService.sendInviteEmail({
        to: donor.email,
        username: plexEmail,
        inviteUrl,
        name: donor.name,
        subscriptionId: donor.subscriptionId,
        comingFromPlex: isComingFromPlex(donor),
      }),
  });
  if (emailError) {
    logger.warn('Courtesy Plex access was granted but its email could not be sent', {
      donorId: donor.id,
      error: emailError,
    });
  }
  logEvent('invite.courtesy.generated', {
    donorId: donor.id,
    inviteId: invite.id,
    plexInviteId: invite.plexInviteId || null,
  });
  return invite;
}

function getAuthenticatedDonor(req) {
  if (!req.session || !req.session.customerId) {
    return null;
  }
  const donor = getDonorById(req.session.customerId);
  if (!donor) {
    delete req.session.customerId;
    return null;
  }
  return donor;
}

function requireCustomer(req, res, next) {
  const donor = getAuthenticatedDonor(req);
  if (!donor) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!hasValidSessionToken(req)) {
    return res.status(401).json({ error: 'Invalid session token' });
  }
  req.customer = { donor };
  return next();
}

router.get(
  '/session',
  asyncHandler(async (req, res) => {
    const pendingLogin = getPendingCustomerLogin(req);
    let donor = getAuthenticatedDonor(req);
    let subscriptionRefreshError = '';
    if (!donor && !pendingLogin) {
      res.locals.sessionToken = null;
      return res.json({ authenticated: false });
    }
    if (!donor && pendingLogin && pendingLogin.donorId) {
      donor = getDonorById(pendingLogin.donorId);
      res.locals.sessionToken = null;
      return res.json(buildCustomerTwoFactorChallenge(donor, { reason: pendingLogin.reason }));
    }

    res.locals.sessionToken = ensureSessionToken(req);

    if (needsSubscriptionRefresh(donor, false)) {
      const donorForRefresh = donor;
      const { donor: refreshedDonor, error } = await refreshDonorSubscription(
        donorForRefresh,
        {
          onError: (err) =>
            logger.warn('Failed to refresh PayPal subscription during session load', {
              donorId: donorForRefresh.id,
              subscriptionId: donorForRefresh.subscriptionId,
              error: err && err.message,
            }),
        }
      );
      if (refreshedDonor) {
        donor = refreshedDonor;
      }
      subscriptionRefreshError = error || '';
    }

    // Note: We do NOT need to clear plexAccountId/plexEmail even if donor has no current share.
    // The dashboard UI correctly shows Plex status by matching against LIVE Plex shares.
    // Preserving these fields allows seamless re-invitation without requiring re-linking.

    const {
      activeInvite: invite,
      inviteLimitReached,
      nextInviteAvailableAt,
    } = getInviteState(donor.id);
    const pendingPlexLink = getPendingPlexLink(req, donor);
    return res.json(
      buildDashboardResponse({
        donor,
        invite,
        pendingPlexLink,
        pendingTwoFactor: false,
        inviteLimitReached,
        nextInviteAvailableAt,
        paypalError: subscriptionRefreshError,
      })
    );
  })
);

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    const normalizedEmail = normalizeEmail(email);
    const providedPassword = typeof password === 'string' ? password : '';

    if (!normalizedEmail || !providedPassword) {
      return res.status(400).json({
        error: 'Email and password are required to sign in.',
      });
    }

    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({
        error: 'Please provide a valid email address.',
      });
    }

    if (loginLockout.rejectIfLocked(res, 'customer', normalizedEmail)) {
      return undefined;
    }
    // Count the attempt before any await so parallel guesses cannot all
    // pass the lock check first; a successful sign-in clears it.
    loginLockout.recordFailure('customer', normalizedEmail);

    // One message for unknown accounts, accounts without a password, and
    // wrong passwords, so sign-in does not reveal which emails exist.
    const authRecord = getDonorAuthByEmail(normalizedEmail);
    if (!authRecord || !authRecord.donor || !authRecord.passwordHash) {
      return res.status(401).json({ error: 'Invalid email or password. If you have not set a password yet, use "Forgot password" to create one.' });
    }

    let passwordMatches = false;
    try {
      passwordMatches = await verifyPassword(providedPassword, authRecord.passwordHash);
    } catch (err) {
      logger.warn('Password verification failed', err.message);
      passwordMatches = false;
    }

    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password. If you have not set a password yet, use "Forgot password" to create one.' });
    }
    loginLockout.recordSuccess('customer', normalizedEmail);

    if (!authRecord.donor.emailVerified) {
      return res.status(403).json({
        error:
          'Verify your email address from the link we sent before signing in.',
        verificationRequired: true,
      });
    }

    let donor = authRecord.donor;
    const existingPlexLink =
      req.session && req.session.plexLink && req.session.plexLink.donorId === donor.id
        ? { ...req.session.plexLink }
        : null;

    if (!req.session || typeof req.session.regenerate !== 'function') {
      logger.error('Session is not available for customer login regeneration');
      return res
        .status(500)
        .json({ error: 'Failed to sign in. Please try again shortly.' });
    }

    return req.session.regenerate(async (err) => {
      if (err) {
        logger.error('Failed to regenerate customer session', err);
        return res
          .status(500)
          .json({ error: 'Failed to sign in. Please try again shortly.' });
      }

      try {
        if (existingPlexLink) {
          req.session.plexLink = existingPlexLink;
        }

        clearPendingCustomerTwoFactorSetup(req);
        clearPendingCustomerLogin(req);

        if (authRecord.twoFactorEnabled && authRecord.twoFactorSecret) {
          req.session.customerId = null;
          req.session.pendingCustomerLogin = {
            donorId: donor.id,
            createdAt: Date.now(),
            reason: 'login',
          };
          res.locals.sessionToken = null;
          return res.json(buildCustomerTwoFactorChallenge(donor, { reason: 'login' }));
        }

        logger.info('Customer signed in with email/password', {
          donorId: donor.id,
        });

        return finalizeCustomerAuthentication(req, res, donor);
      } catch (handlerErr) {
        logger.error('Failed to finalize customer login', handlerErr);
        return res
          .status(500)
          .json({ error: 'Failed to sign in. Please try again shortly.' });
      }
    });
  })
);

router.post(
  '/login/totp',
  authLimiter,
  asyncHandler(async (req, res) => {
    const pending = getPendingCustomerLogin(req);
    if (!pending || !pending.donorId) {
      return res.status(401).json({
        error: 'Two-factor verification has expired. Please sign in again.',
      });
    }

    const donor = getDonorById(pending.donorId);
    if (!donor) {
      clearPendingCustomerLogin(req);
      return res.status(404).json({ error: 'Account not found.' });
    }

    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    if (!code) {
      return res.status(400).json({ error: 'Authentication code is required.' });
    }

    if (loginLockout.rejectIfLocked(res, 'customer-2fa', donor.id)) {
      return undefined;
    }

    const secret = getDonorTwoFactorSecret(donor.id);
    if (!secret) {
      clearPendingCustomerLogin(req);
      return res.status(400).json({
        error: 'Two-factor authentication is not configured for this account.',
      });
    }

    if (!verifyTotp(code, secret, { window: 1 })) {
      loginLockout.recordFailure('customer-2fa', donor.id);
      return res.status(401).json({ error: 'Invalid authentication code.' });
    }
    loginLockout.recordSuccess('customer-2fa', donor.id);

    logger.info('Customer completed two-factor login', { donorId: donor.id });
    return finalizeCustomerAuthentication(req, res, donor);
  })
);

router.post(
  '/login/recovery',
  authLimiter,
  asyncHandler(async (req, res) => {
    const pending = getPendingCustomerLogin(req);
    if (!pending || !pending.donorId) {
      return res.status(401).json({
        error: 'Two-factor verification has expired. Please sign in again.',
      });
    }

    const donor = getDonorById(pending.donorId);
    if (!donor) {
      clearPendingCustomerLogin(req);
      return res.status(404).json({ error: 'Account not found.' });
    }

    const code =
      typeof req.body.recoveryCode === 'string'
        ? req.body.recoveryCode.trim()
        : typeof req.body.code === 'string'
        ? req.body.code.trim()
        : '';

    if (!code) {
      return res.status(400).json({ error: 'Recovery code is required.' });
    }

    if (loginLockout.rejectIfLocked(res, 'customer-2fa', donor.id)) {
      return undefined;
    }
    // Counted before the awaits below, for the same reason as sign-in.
    loginLockout.recordFailure('customer-2fa', donor.id);

    const recoveryCodes = listDonorTwoFactorRecoveryCodes(donor.id).filter(
      (record) => !record.usedAt
    );

    let matchedRecord = null;
    for (const record of recoveryCodes) {
      // eslint-disable-next-line no-await-in-loop
      const matches = await verifyRecoveryCode(code, record.codeHash);
      if (matches) {
        matchedRecord = record;
        break;
      }
    }

    if (!matchedRecord) {
      return res.status(401).json({ error: 'Invalid recovery code.' });
    }
    loginLockout.recordSuccess('customer-2fa', donor.id);

    markDonorTwoFactorRecoveryCodeUsed(matchedRecord.id);
    logger.info('Customer signed in with recovery code', { donorId: donor.id });
    return finalizeCustomerAuthentication(req, res, getDonorById(donor.id));
  })
);

router.post(
  '/login/totp/cancel',
  asyncHandler(async (req, res) => {
    clearPendingCustomerLogin(req);
    clearPendingCustomerTwoFactorSetup(req);
    res.locals.sessionToken = null;
    return res.json({ success: true });
  })
);

router.post(
  '/password/reset/request',
  emailVerificationLimiter,
  asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body && req.body.email);
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        error: 'Enter a valid email to reset your password.',
      });
    }

    const authRecord = getDonorAuthByEmail(email);
    const genericResponse = {
      success: true,
      message: PASSWORD_RESET_SUCCESS_MESSAGE,
    };

    if (!authRecord || !authRecord.donor) {
      return res.json(genericResponse);
    }

    // Accounts that have never set a password (for example, created by a
    // PayPal webhook) may use the emailed link to set one: the link itself
    // proves control of the mailbox. Accounts with a password still need a
    // verified email first.
    if (authRecord.passwordHash && !authRecord.donor.emailVerified) {
      return res.json(genericResponse);
    }

    let tokenRecord;
    try {
      tokenRecord = createDonorPasswordResetToken(authRecord.donor.id, {
        expiresInHours: 2,
      });
    } catch (err) {
      logger.error('Failed to create password reset token', {
        donorId: authRecord.donor.id,
        error: err && err.message,
      });
      return res.status(500).json({
        error: 'Unable to start password reset. Try again shortly.',
      });
    }

    const origin = resolvePublicBaseUrl(req);
    if (!origin) {
      return res.status(503).json({
        error: 'Public base URL is not configured. Configure it before sending reset emails.',
      });
    }
    const resetUrl = `${origin}/dashboard?reset=${encodeURIComponent(tokenRecord.token)}`;
    const loginUrl = `${origin}/dashboard`;

    try {
      await emailService.sendPasswordResetEmail({
        to: authRecord.donor.email,
        name: authRecord.donor.name,
        resetUrl,
        loginUrl,
      });
      logEvent('customer.password_reset.requested', {
        donorId: authRecord.donor.id,
      });
    } catch (err) {
      logger.error('Failed to send password reset email', {
        donorId: authRecord.donor.id,
        error: err && err.message,
      });
      return res.status(500).json({
        error: 'Unable to send password reset email. Try again shortly.',
      });
    }

    return res.json(genericResponse);
  })
);

router.post(
  '/password/reset',
  asyncHandler(async (req, res) => {
    const token =
      req.body && typeof req.body.token === 'string'
        ? req.body.token.trim()
        : '';
    const password =
      req.body && typeof req.body.password === 'string' ? req.body.password : '';
    const confirmPassword =
      req.body && typeof req.body.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (!token) {
      return res.status(400).json({
        error: 'A password reset token is required to continue.',
      });
    }

    if (!password || !confirmPassword) {
      return res.status(400).json({
        error: 'Enter and confirm your new password to continue.',
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        error: 'New password and confirmation must match.',
      });
    }

    if (!isPasswordStrong(password)) {
      return res.status(400).json({
        error: `Choose a password with at least ${MIN_PASSWORD_LENGTH} characters.`,
      });
    }

    const tokenRecord = getPasswordResetToken(token);
    if (!tokenRecord) {
      return res.status(400).json({
        error: 'This reset link is invalid or has expired.',
      });
    }

    if (tokenRecord.usedAt) {
      return res.status(410).json({
        error: 'This reset link has already been used.',
      });
    }

    if (tokenRecord.expiresAt) {
      const expiresAtMs = Date.parse(tokenRecord.expiresAt);
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
        deletePasswordResetTokenById(tokenRecord.id);
        return res.status(410).json({
          error: 'This reset link has expired. Request a new one to continue.',
        });
      }
    }

    const donor = getDonorById(tokenRecord.donorId);
    if (!donor) {
      deletePasswordResetTokenById(tokenRecord.id);
      return res.status(404).json({
        error: 'Account not found for this reset link.',
      });
    }

    const existingPlexLink =
      req.session && req.session.plexLink && req.session.plexLink.donorId === donor.id
        ? { ...req.session.plexLink }
        : null;

    let hashedPassword = '';
    try {
      hashedPassword = await hashPassword(password);
    } catch (err) {
      logger.error('Failed to hash reset password', {
        donorId: donor.id,
        error: err && err.message,
      });
      return res
        .status(500)
        .json({ error: 'Failed to update your password. Please try again shortly.' });
    }

    if (!req.session || typeof req.session.regenerate !== 'function') {
      logger.error('Session is not available for password reset regeneration');
      return res
        .status(500)
        .json({ error: 'Failed to update your password. Please try again shortly.' });
    }

    return req.session.regenerate(async (err) => {
      if (err) {
        logger.error('Failed to regenerate session for password reset', err);
        return res.status(500).json({
          error: 'Failed to update your password. Please try again shortly.',
        });
      }

      try {
        if (existingPlexLink) {
          req.session.plexLink = existingPlexLink;
        }

        let updatedDonor = updateDonorPassword(donor.id, hashedPassword);
        if (!updatedDonor.emailVerified) {
          // The emailed reset link proves control of this address.
          updatedDonor = markDonorEmailVerified(updatedDonor.id) || updatedDonor;
        }
        markPasswordResetTokenUsed(tokenRecord.id);
        clearDonorPasswordResetTokens(updatedDonor.id);
        // Whoever knew the old password should not stay signed in elsewhere.
        destroyCustomerSessions(updatedDonor.id, req.sessionID);

        let subscriptionRefreshError = '';
        if (needsSubscriptionRefresh(updatedDonor, false)) {
          const donorForRefresh = updatedDonor;
          const { donor: refreshedDonor, error } = await refreshDonorSubscription(
            donorForRefresh,
            {
              onError: (refreshErr) =>
                logger.warn('Failed to refresh PayPal subscription during reset', {
                  donorId: donorForRefresh.id,
                  subscriptionId: donorForRefresh.subscriptionId,
                  error: refreshErr && refreshErr.message,
                }),
            }
          );
          if (refreshedDonor) {
            updatedDonor = refreshedDonor;
          }
          subscriptionRefreshError = error || '';
        }

        logEvent('customer.password_reset.completed', { donorId: updatedDonor.id });

        clearPendingCustomerTwoFactorSetup(req);
        clearPendingCustomerLogin(req);

        if (updatedDonor.twoFactor && updatedDonor.twoFactor.enabled) {
          req.session.customerId = null;
          req.session.pendingCustomerLogin = {
            donorId: updatedDonor.id,
            createdAt: Date.now(),
            reason: 'password-reset',
          };
          res.locals.sessionToken = null;
          return res.json(
            buildCustomerTwoFactorChallenge(updatedDonor, {
              reason: 'password-reset',
            })
          );
        }

        logger.info('Customer reset password and signed in', { donorId: updatedDonor.id });
        return finalizeCustomerAuthentication(req, res, updatedDonor);
      } catch (handlerErr) {
        logger.error('Failed to finalize password reset', handlerErr);
        return res.status(500).json({
          error: 'Failed to update your password. Please try again shortly.',
        });
      }
    });
  })
);

router.post(
  '/verify',
  asyncHandler(async (req, res) => {
    const tokenInput =
      req.body && typeof req.body.token === 'string'
        ? req.body.token
        : req.query && typeof req.query.token === 'string'
        ? req.query.token
        : '';
    const token = tokenInput.trim();

    if (!token) {
      return res.status(400).json({
        error: 'A verification token is required to confirm your email.',
      });
    }

    const tokenRecord = getDonorEmailVerificationToken(token);
    if (!tokenRecord) {
      return res.status(400).json({
        error: 'This verification link is invalid or has expired.',
      });
    }

    if (tokenRecord.usedAt) {
      clearDonorEmailVerificationTokens(tokenRecord.donorId);
      return res.status(410).json({
        error: 'This verification link has already been used.',
      });
    }

    if (tokenRecord.expiresAt) {
      const expiresAtMs = Date.parse(tokenRecord.expiresAt);
      if (Number.isFinite(expiresAtMs) && Date.now() > expiresAtMs) {
        clearDonorEmailVerificationTokens(tokenRecord.donorId);
        return res.status(410).json({
          error: 'This verification link has expired. Request a new one.',
        });
      }
    }

    const donor = getDonorById(tokenRecord.donorId);
    if (!donor) {
      clearDonorEmailVerificationTokens(tokenRecord.donorId);
      return res.status(404).json({
        error: 'Account not found for this verification link.',
      });
    }

    const existingPlexLink =
      req.session && req.session.plexLink && req.session.plexLink.donorId === donor.id
        ? { ...req.session.plexLink }
        : null;

    if (!req.session || typeof req.session.regenerate !== 'function') {
      logger.error('Session is not available for email verification regeneration');
      return res
        .status(500)
        .json({ error: 'Failed to verify email. Please try again shortly.' });
    }

    return req.session.regenerate(async (err) => {
      if (err) {
        logger.error('Failed to regenerate session for email verification', err);
        return res
          .status(500)
          .json({ error: 'Failed to verify email. Please try again shortly.' });
      }

      try {
        if (existingPlexLink) {
          req.session.plexLink = existingPlexLink;
        }

        if (donor.pendingEmail) {
          const owner = getDonorByEmailAddress(donor.pendingEmail);
          if (owner && owner.id !== donor.id) {
            setDonorPendingEmail(donor.id, null);
            clearDonorEmailVerificationTokens(donor.id);
            return res.status(409).json({
              error: 'That email is now used by another account. Choose a different address.',
            });
          }
          updateDonorContact(donor.id, { email: donor.pendingEmail, name: donor.name });
          setDonorPendingEmail(donor.id, null);
          clearDonorPasswordResetTokens(donor.id);
          logEvent('customer.email_change.confirmed', { donorId: donor.id });
        }
        let verifiedDonor = markDonorEmailVerified(donor.id);
        markEmailVerificationTokenUsed(tokenRecord.id);
        clearDonorEmailVerificationTokens(verifiedDonor.id);

        let subscriptionRefreshError = '';
        if (needsSubscriptionRefresh(verifiedDonor, false)) {
          const donorForRefresh = verifiedDonor;
          const { donor: refreshedDonor, error } = await refreshDonorSubscription(
            donorForRefresh,
            {
              onError: (refreshErr) =>
                logger.warn('Failed to refresh PayPal subscription after verification', {
                  donorId: donorForRefresh.id,
                  subscriptionId: donorForRefresh.subscriptionId,
                  error: refreshErr && refreshErr.message,
                }),
            }
          );
          if (refreshedDonor) {
            verifiedDonor = refreshedDonor;
          }
          subscriptionRefreshError = error || '';
        }

        logEvent('customer.email.verified', {
          donorId: verifiedDonor.id,
          verificationTokenId: tokenRecord.id,
        });

        clearPendingCustomerTwoFactorSetup(req);
        clearPendingCustomerLogin(req);

        if (verifiedDonor.twoFactor && verifiedDonor.twoFactor.enabled) {
          req.session.customerId = null;
          req.session.pendingCustomerLogin = {
            donorId: verifiedDonor.id,
            createdAt: Date.now(),
            reason: 'email-verification',
          };
          res.locals.sessionToken = null;
          return res.json(
            buildCustomerTwoFactorChallenge(verifiedDonor, {
              reason: 'email-verification',
            })
          );
        }

        logger.info('Customer verified email and signed in', {
          donorId: verifiedDonor.id,
        });
        return finalizeCustomerAuthentication(req, res, verifiedDonor);
      } catch (handlerErr) {
        logger.error('Failed to finalize email verification', handlerErr);
        return res
          .status(500)
          .json({ error: 'Failed to verify email. Please try again shortly.' });
      }
    });
  })
);

router.post(
  '/password',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const currentPassword =
      req.body && typeof req.body.currentPassword === 'string'
        ? req.body.currentPassword
        : '';
    const newPassword =
      req.body && typeof req.body.newPassword === 'string'
        ? req.body.newPassword
        : '';
    const confirmPassword =
      req.body && typeof req.body.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (!newPassword || !confirmPassword) {
      return res.status(400).json({
        error: 'Enter and confirm your new password to continue.',
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        error: 'New password and confirmation must match.',
      });
    }

    if (!isPasswordStrong(newPassword)) {
      return res.status(400).json({
        error: `Choose a password with at least ${MIN_PASSWORD_LENGTH} characters.`,
      });
    }

    const authRecord = getDonorAuthByEmail(donor.email);
    if (donor.hasPassword) {
      if (!currentPassword) {
        return res.status(400).json({
          error: 'Current password is required.',
        });
      }

      const passwordMatches = await verifyPassword(
        currentPassword,
        authRecord && authRecord.passwordHash ? authRecord.passwordHash : ''
      );
      if (!passwordMatches) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }

    const passwordHash = await hashPassword(newPassword);
    const updatedDonor = updateDonorPassword(donor.id, passwordHash);
    destroyCustomerSessions(donor.id, req.sessionID);
    req.customer.donor = updatedDonor;

    logEvent('customer.password.updated', {
      donorId: updatedDonor.id,
      hadPassword: Boolean(donor.hasPassword),
    });

    const {
      activeInvite: invite,
      inviteLimitReached,
      nextInviteAvailableAt,
    } = getInviteState(updatedDonor.id);
    const pendingPlexLink = getPendingPlexLink(req, updatedDonor);
    res.locals.sessionToken = ensureSessionToken(req);
    return res.json(
      buildDashboardResponse({
        donor: updatedDonor,
        invite,
        pendingPlexLink,
        inviteLimitReached,
        nextInviteAvailableAt,
      })
    );
  })
);

router.post(
  '/2fa/setup',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    if (!donor.emailVerified) {
      return res.status(403).json({
        error: 'Verify your email before setting up two-factor authentication.',
      });
    }

    const secret = generateSecret();
    req.session.pendingCustomerTwoFactorSetup = {
      donorId: donor.id,
      secret,
      createdAt: Date.now(),
    };
    const setup = await buildTwoFactorSetupPayload(donor.email, secret);
    return res.json({
      success: true,
      setup,
      twoFactor: getDonorTwoFactorStatus(donor.id),
    });
  })
);

router.post(
  '/2fa/setup/verify',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const pending = getPendingCustomerTwoFactorSetup(req);
    if (!pending || pending.donorId !== donor.id || !pending.secret) {
      return res.status(400).json({
        error: 'Start two-factor setup before verifying a code.',
      });
    }

    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    if (!code) {
      return res.status(400).json({ error: 'Authentication code is required.' });
    }

    if (!verifyTotp(code, pending.secret, { window: 1 })) {
      return res.status(401).json({ error: 'Invalid authentication code.' });
    }

    const recoverySet = createRecoveryCodeSet();
    clearPendingCustomerTwoFactorSetup(req);
    const twoFactor = enableDonorTwoFactor(
      donor.id,
      pending.secret,
      recoverySet.records.map((record) => record.codeHash)
    );
    req.customer.donor = getDonorById(donor.id);

    logEvent('customer.two_factor.enabled', { donorId: donor.id });

    return res.json({
      success: true,
      twoFactor,
      recoveryCodes: recoverySet.codes,
    });
  })
);

router.post(
  '/2fa/recovery-codes/regenerate',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    if (!donor.twoFactor || !donor.twoFactor.enabled) {
      return res.status(400).json({
        error: 'Two-factor authentication is not enabled for this account.',
      });
    }

    const currentPassword =
      req.body && typeof req.body.currentPassword === 'string'
        ? req.body.currentPassword
        : '';
    if (!currentPassword) {
      return res.status(400).json({ error: 'Current password is required.' });
    }

    const authRecord = getDonorAuthByEmail(donor.email);
    const passwordMatches = await verifyPassword(
      currentPassword,
      authRecord && authRecord.passwordHash ? authRecord.passwordHash : ''
    );
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const recoverySet = createRecoveryCodeSet();
    const twoFactor = replaceDonorTwoFactorRecoveryCodes(
      donor.id,
      recoverySet.records.map((record) => record.codeHash)
    );
    req.customer.donor = getDonorById(donor.id);

    logEvent('customer.two_factor.recovery_codes_regenerated', {
      donorId: donor.id,
    });

    return res.json({
      success: true,
      twoFactor,
      recoveryCodes: recoverySet.codes,
    });
  })
);

router.delete(
  '/2fa',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const currentPassword =
      req.body && typeof req.body.currentPassword === 'string'
        ? req.body.currentPassword
        : '';

    if (!currentPassword) {
      return res.status(400).json({ error: 'Current password is required.' });
    }

    const authRecord = getDonorAuthByEmail(donor.email);
    const passwordMatches = await verifyPassword(
      currentPassword,
      authRecord && authRecord.passwordHash ? authRecord.passwordHash : ''
    );
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    clearPendingCustomerTwoFactorSetup(req);
    const twoFactor = disableDonorTwoFactor(donor.id);
    req.customer.donor = getDonorById(donor.id);

    logEvent('customer.two_factor.disabled', { donorId: donor.id });

    return res.json({
      success: true,
      twoFactor,
    });
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    res.locals.sessionToken = null;
    clearPendingCustomerLogin(req);
    clearPendingCustomerTwoFactorSetup(req);

    const clearOptions = getSessionCookieOptions(req);

    const destroyError = await new Promise((resolve) => {
      if (req.session && typeof req.session.destroy === 'function') {
        req.session.destroy((err) => resolve(err));
      } else {
        resolve(null);
      }
    });

    res.clearCookie(SESSION_COOKIE_NAME, clearOptions);

    if (destroyError) {
      logger.warn('Failed to destroy customer session on logout', destroyError);
      return res.status(500).json({ error: 'Failed to log out' });
    }

    return res.json({ success: true });
  })
);

router.post(
  '/paypal-checkout',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const paypalSettings = settingsStore.getPaypalSettings();
    if (!isSubscriptionCheckoutConfigured(paypalSettings)) {
      return res
        .status(503)
        .json({ error: 'Subscription checkout is not available right now.' });
    }

    const donor = req.customer.donor;
    const overrides =
      req.body && typeof req.body === 'object'
        ? {
            email: req.body.email,
            name: req.body.name,
          }
        : {};

    const subscriber = buildSubscriberDetails(
      {
        email: overrides.email || donor.email,
        name: overrides.name || donor.name,
      },
      { email: donor.email, name: donor.name }
    );

    try {
      const checkout = await paypalService.createSubscription(
        paypalSettings.planId,
        subscriber,
        paypalSettings
      );

      let updatedDonor = donor;
      if (
        checkout.subscriptionId &&
        checkout.subscriptionId !== (donor.subscriptionId || '').trim()
      ) {
        updatedDonor = updateDonorSubscriptionId(
          donor.id,
          checkout.subscriptionId
        );
      }

      logEvent('paypal.checkout.created', {
        donorId: updatedDonor.id,
        subscriptionId: checkout.subscriptionId,
        context: 'customer-dashboard',
      });

      return res.json({
        approvalUrl: checkout.approvalUrl,
        subscriptionId: checkout.subscriptionId,
      });
    } catch (err) {
      logger.error('Failed to create PayPal checkout for donor', {
        donorId: donor.id,
        error: err && err.message,
      });
      return res.status(502).json({
        error: 'Failed to start PayPal subscription. Try again shortly.',
      });
    }
  })
);

router.post(
  '/profile',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const email = normalizeEmail(req.body && req.body.email);
    const name = req.body && typeof req.body.name === 'string'
      ? req.body.name.trim()
      : '';
    const subscriptionInputRaw =
      req.body && typeof req.body.subscriptionId === 'string'
        ? req.body.subscriptionId
        : req.body && typeof req.body.paypalSubscriptionId === 'string'
        ? req.body.paypalSubscriptionId
        : '';
    const subscriptionInput = normalizeSubscriptionId(subscriptionInputRaw);
    const normalizedSubscriptionInput = subscriptionInput
      ? subscriptionInput.toUpperCase()
      : '';

    if (!email) {
      return res.status(400).json({
        error: 'A valid email is required to update your profile.',
      });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({
        error: 'Please provide a valid email address.',
      });
    }

    if (subscriptionInput && !isValidSubscriptionId(subscriptionInput)) {
      return res.status(400).json({
        error: 'Enter a valid PayPal subscription ID (format like I-XXXX).',
      });
    }

    if (email !== normalizeEmail(donor.email)) {
      const owner = getDonorByEmailAddress(email);
      if (owner && owner.id !== donor.id) {
        return res.status(409).json({
          error: 'That email is already used by another account.',
        });
      }
    }

    // A new email only takes effect once the member proves they control it.
    // Until then the account (sign-in, revocation matching, receipts) keeps
    // the current address.
    const emailChanged = email !== normalizeEmail(donor.email);
    let pendingEmailSentTo = '';
    if (emailChanged) {
      const origin = resolvePublicBaseUrl(req);
      if (!origin) {
        return res.status(503).json({
          error: 'Email changes are unavailable until the public base URL is configured.',
        });
      }
      // Outstanding reset links were sent to the old address.
      clearDonorPasswordResetTokens(donor.id);
      setDonorPendingEmail(donor.id, email);
      const verificationRecord = createDonorEmailVerificationToken(donor.id);
      const verificationUrl = `${origin}/dashboard/verify?token=${encodeURIComponent(
        verificationRecord.token
      )}`;
      try {
        await emailService.sendEmailChangeVerificationEmail({
          to: email,
          name: name || donor.name,
          verificationUrl,
        });
        pendingEmailSentTo = email;
        logEvent('customer.email_change.requested', { donorId: donor.id });
      } catch (err) {
        setDonorPendingEmail(donor.id, null);
        logger.warn('Failed to send email change verification', err && err.message);
        return res.status(502).json({
          error: 'We could not send a confirmation email to that address. Try again shortly.',
        });
      }
    }
    const updates = { email: normalizeEmail(donor.email) || email, name };
    let updatedDonor = updateDonorContact(donor.id, updates);
    const existingSubscription = normalizeSubscriptionId(
      updatedDonor.subscriptionId || ''
    );
    const normalizedExisting = existingSubscription
      ? existingSubscription.toUpperCase()
      : '';
    let subscriptionLinked = false;
    const profileUpdates = {
      email: updatedDonor.email,
      name: updatedDonor.name,
    };

    if (
      normalizedSubscriptionInput &&
      normalizedSubscriptionInput !== normalizedExisting
    ) {
      let verifiedSubscription;
      try {
        verifiedSubscription = await verifyRequestedSubscription({
          subscriptionId: normalizedSubscriptionInput,
          expectedEmail: email,
          activeDonorId: updatedDonor.id,
        });
      } catch (err) {
        if (err && err.code === 'INVALID_SUBSCRIPTION_ID') {
          return res.status(400).json({ error: err.message });
        }
        if (err && err.code === 'SUBSCRIPTION_ALREADY_LINKED') {
          return res.status(409).json({ error: err.message });
        }
        if (
          err &&
          ['SUBSCRIPTION_EMAIL_MISMATCH', 'SUBSCRIPTION_SUBSCRIBER_MISSING'].includes(
            err.code
          )
        ) {
          return res.status(403).json({ error: err.message });
        }
        throw err;
      }

      updatedDonor = updateDonorSubscriptionId(
        updatedDonor.id,
        normalizedSubscriptionInput
      );
      updatedDonor = applyPayPalSubscriptionSnapshot(updatedDonor, verifiedSubscription);
      subscriptionLinked = true;
      logEvent('customer.subscription.linked', {
        donorId: donor.id,
        subscriptionId: updatedDonor.subscriptionId,
        context: 'customer-dashboard',
      });
    }

    const shouldRefreshSubscription = needsSubscriptionRefresh(
      updatedDonor,
      subscriptionLinked
    );

    const previousStatus = updatedDonor.status;
    const previousLastPaymentAt = updatedDonor.lastPaymentAt;

    let subscriptionRefreshError = '';
    if (shouldRefreshSubscription && !subscriptionLinked) {
      const donorForRefresh = updatedDonor;
      const { donor: refreshedDonor, error } = await refreshDonorSubscription(
        donorForRefresh,
        {
          onError: (err) =>
            logger.warn('Failed to refresh PayPal subscription after manual link', {
              donorId: donorForRefresh.id,
              subscriptionId: donorForRefresh.subscriptionId,
              error: err && err.message,
            }),
        }
      );
      if (refreshedDonor) {
        updatedDonor = refreshedDonor;
      }
      subscriptionRefreshError = error || '';
    }

    if (updatedDonor.status !== previousStatus) {
      profileUpdates.status = updatedDonor.status;
    }
    if (updatedDonor.lastPaymentAt !== previousLastPaymentAt) {
      profileUpdates.lastPaymentAt = updatedDonor.lastPaymentAt;
    }

    profileUpdates.email = updatedDonor.email;
    profileUpdates.name = updatedDonor.name;
    if (subscriptionLinked) {
      profileUpdates.subscriptionId = updatedDonor.subscriptionId;
    }

    logEvent('customer.profile.updated', {
      donorId: donor.id,
      updates: profileUpdates,
    });

    const {
      activeInvite: invite,
      inviteLimitReached,
      nextInviteAvailableAt,
    } = getInviteState(updatedDonor.id);
    const pendingPlexLink = getPendingPlexLink(req, updatedDonor);
    req.customer.donor = updatedDonor;
    return res.json({
      ...buildDashboardResponse({
        donor: updatedDonor,
        invite,
        pendingPlexLink,
        inviteLimitReached,
        nextInviteAvailableAt,
        paypalError: subscriptionRefreshError,
      }),
      ...(pendingEmailSentTo
        ? {
            pendingEmail: pendingEmailSentTo,
            message: `Check ${pendingEmailSentTo} for a confirmation link. Your email changes once you confirm it.`,
          }
        : {}),
    }
    );
  })
);

router.post(
  '/plex/link/start',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;

    try {
      const pin = await plexOAuth.requestPin({});
      if (!pin.pinId || !pin.code) {
        throw new Error('Plex did not return a valid PIN');
      }

      req.session.plexLink = {
        donorId: donor.id,
        pinId: pin.pinId,
        clientIdentifier: pin.clientIdentifier,
        code: pin.code,
        authUrl: pin.authUrl,
        expiresAt: pin.expiresAt,
        pollIntervalMs: pin.pollIntervalMs || plexOAuth.DEFAULT_POLL_INTERVAL_MS,
        createdAt: new Date().toISOString(),
      };

      logEvent('plex.link.started', {
        donorId: donor.id,
        pinId: pin.pinId,
      });

      const {
        activeInvite: invite,
        inviteLimitReached,
        nextInviteAvailableAt,
      } = getInviteState(donor.id);
      const pendingPlexLink = getPendingPlexLink(req, donor);

      return res.json(
        buildDashboardResponse({
          donor,
          invite,
          pendingPlexLink,
          inviteLimitReached,
          nextInviteAvailableAt,
        })
      );
    } catch (err) {
      logger.warn('Failed to start Plex OAuth link', err.message);
      return res.status(502).json({
        error: 'Failed to start Plex authentication. Try again shortly.',
      });
    }
  })
);

router.get(
  '/plex/link/status',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const sessionLink = getActivePlexLinkSession(req, donor);

    if (!sessionLink) {
      const {
        activeInvite: invite,
        inviteLimitReached,
        nextInviteAvailableAt,
      } = getInviteState(donor.id);
      return res.json(
        buildDashboardResponse({
          donor,
          invite,
          pendingPlexLink: null,
          inviteLimitReached,
          nextInviteAvailableAt,
        })
      );
    }

    try {
      const poll = await plexOAuth.pollPin({
        pinId: sessionLink.pinId,
        clientIdentifier: sessionLink.clientIdentifier,
      });

      if (poll.expiresAt) {
        req.session.plexLink.expiresAt = poll.expiresAt;
      }

      if (!poll.authToken) {
        if (poll.expired) {
          delete req.session.plexLink;
          const {
            activeInvite: invite,
            inviteLimitReached,
            nextInviteAvailableAt,
          } = getInviteState(donor.id);
          return res.status(410).json({
            error: 'Plex authentication expired. Start the link again.',
            payload: buildDashboardResponse({
              donor,
              invite,
              pendingPlexLink: null,
              inviteLimitReached,
              nextInviteAvailableAt,
            }),
          });
        }

        const {
          activeInvite: invite,
          inviteLimitReached,
          nextInviteAvailableAt,
        } = getInviteState(donor.id);
        const pendingPlexLink = getPendingPlexLink(req, donor);
        return res.json(
          buildDashboardResponse({
            donor,
            invite,
            pendingPlexLink,
            inviteLimitReached,
            nextInviteAvailableAt,
          })
        );
      }

      const identity = await plexOAuth.fetchIdentity({
        authToken: poll.authToken,
        clientIdentifier: sessionLink.clientIdentifier,
      });

      // DEBUG: Log what we got from Plex
      logger.info('Plex OAuth identity received', {
        plexAccountId: identity.plexAccountId,
        plexEmail: identity.plexEmail,
        plexUsername: identity.plexUsername,
        hasAccountId: !!identity.plexAccountId,
      });

      delete req.session.plexLink;

      const updatedDonor = updateDonorPlexIdentity(donor.id, {
        plexAccountId: identity.plexAccountId,
        plexEmail: identity.plexEmail,
      });

      // DEBUG: Log what was saved
      logger.info('Updated donor Plex identity in database', {
        donorId: updatedDonor.id,
        plexAccountId: updatedDonor.plexAccountId,
        plexEmail: updatedDonor.plexEmail,
      });

      let invite = getLatestActiveInviteForDonor(donor.id);
      if (!invite && updatedDonor.courtesyAccess) {
        try {
          invite = await ensureCourtesyPlexAccess(updatedDonor);
        } catch (err) {
          logger.warn('Failed to grant Plex access after courtesy account linking', {
            donorId: updatedDonor.id,
            error: err && err.message,
          });
        }
      }
      if (invite) {
        invite = updateInvitePlexDetails(invite.id, {
          plexAccountId: identity.plexAccountId,
          plexEmail: identity.plexEmail,
        });
      }

      logEvent('plex.link.completed', {
        donorId: donor.id,
        plexAccountId: identity.plexAccountId,
        plexEmail: identity.plexEmail,
      });

      req.customer.donor = updatedDonor;

      const { inviteLimitReached, nextInviteAvailableAt } = getInviteState(
        updatedDonor.id
      );

      return res.json(
        buildDashboardResponse({
          donor: updatedDonor,
          invite,
          pendingPlexLink: null,
          inviteLimitReached,
          nextInviteAvailableAt,
        })
      );
    } catch (err) {
      logger.warn('Failed to complete Plex OAuth link', err.message);
      delete req.session.plexLink;
      const {
        activeInvite: invite,
        inviteLimitReached,
        nextInviteAvailableAt,
      } = getInviteState(donor.id);
      return res.status(502).json({
        error: 'Failed to verify Plex authentication. Start the link again.',
        payload: buildDashboardResponse({
          donor,
          invite,
          pendingPlexLink: null,
          inviteLimitReached,
          nextInviteAvailableAt,
        }),
      });
    }
  })
);

router.post(
  '/plex/link/cancel',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    if (req.session && req.session.plexLink) {
      delete req.session.plexLink;
    }
    const {
      activeInvite: invite,
      inviteLimitReached,
      nextInviteAvailableAt,
    } = getInviteState(donor.id);
    return res.json(
      buildDashboardResponse({
        donor,
        invite,
        pendingPlexLink: null,
        inviteLimitReached,
        nextInviteAvailableAt,
      })
    );
  })
);

router.post(
  '/plex/unlink',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const updatedDonor = clearDonorPlexIdentity(donor.id);
    if (req.session && req.session.plexLink) {
      delete req.session.plexLink;
    }

    let invite = getLatestActiveInviteForDonor(donor.id);
    if (invite) {
      invite = updateInvitePlexDetails(invite.id, {
        plexAccountId: updatedDonor.plexAccountId,
        plexEmail: updatedDonor.plexEmail,
      });
    }

    logEvent('plex.link.cleared', { donorId: donor.id });

    req.customer.donor = updatedDonor;

    const { inviteLimitReached, nextInviteAvailableAt } = getInviteState(
      updatedDonor.id
    );

    return res.json(
      buildDashboardResponse({
        donor: updatedDonor,
        invite,
        pendingPlexLink: null,
        inviteLimitReached,
        nextInviteAvailableAt,
      })
    );
  })
);

const INVITE_RESEND_LIMITED_MESSAGE =
  "You've asked for a new invitation recently. Please wait before trying again.";
const INVITE_RESEND_FAILURES = {
  already_has_access: [409, 'Your Silo account is already set up. Open Silo and sign in with your email.'],
  revoked: [403, "This invitation can't be resent. Contact Support and we'll help."],
  not_eligible: [403, "This invitation can't be resent. Contact Support and we'll help."],
  unreachable: [502, "We couldn't reach the server. Try again in a few minutes."],
  no_invite: [404, "There's no pending invitation to resend."],
};
// Donors with a resend under way, so two clicks never both reach Silo.
const inviteResendsInFlight = new Set();

router.post(
  '/invite/resend',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    // Only Silo invites can be resent by members.
    if (plexService.getProviderId() !== 'silo') {
      const [status, error] = INVITE_RESEND_FAILURES.no_invite;
      return res.status(status).json({ error });
    }
    const resendAvailableAt = inviteResendAvailableAt(donor.id);
    if (resendAvailableAt || inviteResendsInFlight.has(donor.id)) {
      return res.status(429).json({ error: INVITE_RESEND_LIMITED_MESSAGE, resendAvailableAt });
    }

    inviteResendsInFlight.add(donor.id);
    let result;
    try {
      result = await resendSiloInvite(donor, { actor: 'member' });
      const sent = result.outcome === 'resent' || result.outcome === 'reissued';
      if (sent && (result.deliveredBy === 'server' || result.deliveredBy === 'member_hub')) {
        recordInviteResend(donor.id);
      }
    } finally {
      inviteResendsInFlight.delete(donor.id);
    }

    const { outcome, deliveredBy, email } = result;
    if (outcome === 'resent' || outcome === 'reissued') {
      if (deliveredBy === 'server' || deliveredBy === 'member_hub') {
        const message =
          deliveredBy === 'server'
            ? `We asked Silo to send a new invitation to ${email}. It should arrive within a few minutes.`
            : `We sent a new invitation to ${email}. It should arrive within a few minutes.`;
        return res.json({ message, siloInvite: buildSiloInviteStatus(donor) });
      }
      if (result.error) {
        return res.status(502).json({
          error: "We couldn't send the email. Try again in a few minutes, or contact Support.",
        });
      }
      // Re-issued, but Silo says the account already exists, so nothing was sent.
      const [status, error] = INVITE_RESEND_FAILURES.already_has_access;
      return res.status(status).json({ error });
    }
    const [status, error] =
      INVITE_RESEND_FAILURES[outcome] || INVITE_RESEND_FAILURES.unreachable;
    return res.status(status).json({ error });
  })
);

router.post(
  '/invite',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    const requestedEmail = normalizeEmail(
      req.body && (req.body.email || donor.email)
    );
    const requestedName = req.body && typeof req.body.name === 'string'
      ? req.body.name.trim()
      : donor.name || '';
    const inviteIntent =
      req.body && req.body.intent === 'restore' ? 'restore' : 'referral';

    if (!requestedEmail) {
      return res
        .status(400)
        .json({ error: 'Email is required to generate an invite.' });
    }

    if (!isValidEmail(requestedEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    if (!canSendReferralInvites(donor)) {
      return res.status(403).json({
        error:
          'An active subscription or admin-confirmed courtesy access is required to generate a referral invite.',
      });
    }

    if (!hasPlexLink(donor)) {
      return res.status(409).json({
        error: 'Link your Plex account before generating a new invite.',
      });
    }

    const {
      activeInvite: activeInviteFromState,
      latestInvite,
      inviteLimitReached,
      nextInviteAvailableAt,
      shareInvite,
    } = getInviteState(donor.id);
    let invite = activeInviteFromState || latestInvite || null;
    const origin = resolvePublicBaseUrl(req);
    if (!origin) {
      return res.status(503).json({
        error: 'Public base URL is not configured. Configure it before generating invites.',
      });
    }
    const currentShareInviteDetails = buildShareInviteDetails(shareInvite, origin);
    const shareInviteReusable =
      shareInvite &&
      !isShareInviteUsed(shareInvite) &&
      !isShareInviteExpired(shareInvite);
    const canReuseInvite =
      invite &&
      shareInviteReusable &&
      !invite.revokedAt &&
      invite.recipientEmail &&
      invite.recipientEmail.toLowerCase() === requestedEmail.toLowerCase();

    let activeDonor = donor;
    const updates = {};
    if (requestedEmail && requestedEmail !== normalizeEmail(donor.email)) {
      updates.email = requestedEmail;
    }
    if (requestedName && requestedName !== (donor.name || '').trim()) {
      updates.name = requestedName;
    }

    if (inviteIntent === 'restore' && updates.email) {
      // Restoring access must not switch the account to an unverified
      // address; email changes go through Account, which confirms them.
      return res.status(409).json({
        error:
          'To restore access at a different email, change your email in Account first. We will ask you to confirm it.',
      });
    }

    if (inviteIntent === 'restore' && Object.keys(updates).length > 0) {
      activeDonor = updateDonorContact(donor.id, updates);
    }

    const warnings = [];
    if (requiresPlexRelink(activeDonor)) {
      warnings.push(
        'Your Plex account email does not match your dashboard email. The invite was processed, but consider re-linking Plex to keep them in sync.'
      );
    }

    if (canReuseInvite) {
      if (
        activeDonor.plexAccountId &&
        (!invite.plexAccountId ||
          invite.plexAccountId !== activeDonor.plexAccountId ||
          normalizeEmail(invite.plexEmail) !==
            normalizeEmail(activeDonor.plexEmail))
      ) {
        invite = updateInvitePlexDetails(invite.id, {
          plexAccountId: activeDonor.plexAccountId,
          plexEmail: activeDonor.plexEmail,
        });
      }
      logEvent('invite.customer.reused', {
        donorId: donor.id,
        inviteId: invite.id,
        shareInviteId: shareInvite ? shareInvite.id : null,
      });
      const pendingPlexLink = getPendingPlexLink(req, activeDonor);
      req.customer.donor = activeDonor;
      const invitePayload = invite
        ? {
            ...invite,
            inviteUrl:
              currentShareInviteDetails?.inviteUrl || invite.inviteUrl || '',
          }
        : null;
      if (invitePayload && currentShareInviteDetails) {
        invitePayload.shareLink = currentShareInviteDetails;
      }
      const response = buildDashboardResponse({
        donor: activeDonor,
        invite: invitePayload,
        pendingPlexLink,
        inviteLimitReached: true,
        nextInviteAvailableAt,
      });
      if (warnings.length > 0) {
        response.warnings = warnings;
      }
      return res.json(response);
    }

    if (inviteLimitReached) {
      const pendingPlexLink = getPendingPlexLink(req, activeDonor);
      req.customer.donor = activeDonor;
      const invitePayload = invite
        ? {
            ...invite,
            inviteUrl:
              currentShareInviteDetails?.inviteUrl || invite.inviteUrl || '',
          }
        : null;
      if (invitePayload && currentShareInviteDetails) {
        invitePayload.shareLink = currentShareInviteDetails;
      }
      const payload = buildDashboardResponse({
        donor: activeDonor,
        invite: invitePayload,
        pendingPlexLink,
        inviteLimitReached: true,
        nextInviteAvailableAt,
      });
      if (warnings.length > 0) {
        payload.warnings = warnings;
      }
      return res.status(409).json({
        error:
          'An invite has already been generated for this subscription. Contact the server admin if you need help updating access.',
        payload,
      });
    }

    const providedNote =
      req.body && typeof req.body.note === 'string'
        ? req.body.note.trim()
        : '';
    const noteParts = ['Generated from customer dashboard'];
    if (requestedName) {
      noteParts.push(`for ${requestedName}`);
    }
    if (requestedEmail) {
      noteParts.push(`<${requestedEmail}>`);
    }
    const note = providedNote || noteParts.join(' ');

    const prospectRecord = createProspect({
      email: requestedEmail,
      name: requestedName,
      note,
    });
    const shareInviteRecord = createOrUpdateShareLink({
      prospectId: prospectRecord.id,
      token: nanoid(36),
    });
    const shareInviteDetails = buildShareInviteDetails(
      shareInviteRecord,
      origin
    );
    const inviteRecord = createInviteRecord({
      donorId: donor.id,
      inviteId: shareInviteRecord.token,
      inviteUrl: shareInviteDetails ? shareInviteDetails.inviteUrl : '',
      recipientEmail: requestedEmail,
      note,
      plexAccountId: activeDonor.plexAccountId,
      plexEmail: activeDonor.plexEmail,
      createdBy: 'subscriber',
    });

    logEvent('invite.customer.generated', {
      donorId: donor.id,
      inviteId: inviteRecord.id,
      shareInviteId: shareInviteRecord.id,
    });

    const pendingPlexLink = getPendingPlexLink(req, activeDonor);
    req.customer.donor = activeDonor;
    const { nextInviteAvailableAt: updatedNextInviteAvailableAt } =
      evaluateInviteCooldown(inviteRecord);
    const invitePayload = {
      ...inviteRecord,
      inviteUrl: shareInviteDetails ? shareInviteDetails.inviteUrl : '',
    };
    if (shareInviteDetails) {
      invitePayload.shareLink = shareInviteDetails;
    }
    const response = buildDashboardResponse({
      donor: activeDonor,
      invite: invitePayload,
      pendingPlexLink,
      inviteLimitReached: true,
      nextInviteAvailableAt: updatedNextInviteAvailableAt,
    });
    if (warnings.length > 0) {
      response.warnings = warnings;
    }
    return res.json(response);
  })
);

router.post(
  '/trial',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    res.locals.sessionToken = ensureSessionToken(req);

    if (donor.courtesyAccess) {
      return res.status(409).json({
        error:
          'Your courtesy access is already active. Optional PayPal support remains available if you would like to help with server costs.',
      });
    }

    if (!hasPlexLink(donor)) {
      return res.status(409).json({
        error: 'Link your Plex account before starting a trial.',
      });
    }

    const status = (donor.status || '').toLowerCase();
    if (status === 'active') {
      return res.status(409).json({
        error: 'Your access is already active.',
      });
    }

    if (status === 'trial') {
      return res.status(409).json({
        error: 'A trial is already in progress.',
      });
    }

    if (status === 'trial_expired') {
      return res.status(409).json({
        error: 'Trial has already been used for this account.',
      });
    }

    if (
      (await memberLibraries.waitsForLibraryChoice(donor, plexService.getProviderId())) &&
      !(await memberInvites.isOnServer(donor))
    ) {
      return res.status(409).json({
        error: 'Choose your libraries before starting your trial.',
        needsLibraries: true,
      });
    }

    const trialDonor = startDonorTrial(donor.id);
    req.customer.donor = trialDonor;

    logEvent('donor.trial.started', {
      donorId: trialDonor.id,
      route: 'customer',
      accessExpiresAt: trialDonor.accessExpiresAt,
    });

    adminNotifications
      .notifyTrialStarted({
        donor: trialDonor,
        route: 'customer',
        accessExpiresAt: trialDonor.accessExpiresAt,
      })
      .catch((err) =>
        logger.warn('Failed to send admin trial notification', err && err.message)
      );

    // Attempt to automatically create and email a Plex invite for the trial.
    let inviteError = null;
    const inviteEmailDiagnostics = getInviteEmailDiagnostics(
      trialDonor.email,
      trialDonor.plexEmail
    );
    try {
      if (plexService.isConfigured()) {
        // First, try to detect if the donor already has access on the Plex server
        // to avoid creating duplicate invites and to preserve preexisting access.
        let donorHasAccess = false;
        try {
          const plexUsers = await plexService.listUsers();
          if (Array.isArray(plexUsers) && plexUsers.length > 0) {
            const normalizedEmail = normalizeEmail(trialDonor.plexEmail);
            const normalizedAccountId = (trialDonor.plexAccountId || '')
              .toString()
              .trim()
              .toLowerCase();
            donorHasAccess = plexUsers.some((user) => {
              const candidateEmails = [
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
              const emailMatch =
                normalizedEmail &&
                candidateEmails.some((value) => normalizeEmail(value) === normalizedEmail);
              const accountMatch =
                normalizedAccountId &&
                candidateIds.some((value) => {
                  if (value === undefined || value === null) return false;
                  return String(value).trim().toLowerCase() === normalizedAccountId;
                });
              return emailMatch || accountMatch;
            });
          }
        } catch (err) {
          logger.warn('Unable to verify existing Plex users before trial invite', err.message);
        }

        if (donorHasAccess) {
          logEvent('invite.trial.skipped', {
            donorId: trialDonor.id,
            reason: 'already_on_server',
            ...inviteEmailDiagnostics,
          });
          if (!trialDonor.hadPreexistingAccess) {
            setDonorPreexistingAccess(trialDonor.id, true);
            logEvent('donor.preexisting_access.detected', {
              donorId: trialDonor.id,
              email: trialDonor.email,
              plexAccountId: trialDonor.plexAccountId,
            });
          }
        } else {
          // Create Plex invite
          try {
            const note = 'Auto-generated for trial';
            // Plex invite target email should prefer Plex identity.
            const trialPlexInviteEmail =
              (trialDonor.plexEmail || trialDonor.email || '').trim();
            // Notification email continues to go to billing/contact email.
            const trialNotificationEmail = (trialDonor.email || '').trim();

            // Debug logging to see what we're passing
            logger.info('Trial: About to create Plex invite', {
              donorId: trialDonor.id,
              plexInviteEmail: trialPlexInviteEmail,
              notificationEmail: trialNotificationEmail,
              plexAccountId: trialDonor.plexAccountId,
              plexEmail: trialDonor.plexEmail,
              hasPlexAccountId: !!trialDonor.plexAccountId,
            });

            const inviteData = await plexService.createInvite({
              email: trialPlexInviteEmail,
              friendlyName: trialDonor.name || undefined,
              invitedId: trialDonor.plexAccountId || undefined,
              ...(await memberLibraries.inviteLibraryFields(
                trialDonor,
                plexService.getProviderId()
              )),
            });

            const inviteRecord = createInviteRecord({
              donorId: trialDonor.id,
              inviteId: inviteData.inviteId,
              inviteUrl: inviteData.inviteUrl || '',
              inviteStatus: inviteData.status || null,
              invitedAt: inviteData.invitedAt || new Date().toISOString(),
              sharedLibraries: Array.isArray(inviteData.sharedLibraries)
                ? inviteData.sharedLibraries
                : undefined,
              recipientEmail: trialPlexInviteEmail,
              note,
              plexAccountId: trialDonor.plexAccountId,
              plexEmail: trialDonor.plexEmail,
              createdBy: 'system',
              expiresAt: inviteData.expiresAt || null,
            });

            logEvent('invite.trial.generated', {
              donorId: trialDonor.id,
              inviteId: inviteRecord.id,
              plexInviteId: inviteRecord.plexInviteId || inviteData.inviteId || null,
              ...inviteEmailDiagnostics,
            });

            // When Plex uses a direct share (e.g. /api/v2/shared_servers), the user is
            // immediately granted access and no invite URL is returned. Fall back to the
            // Plex web app URL so the notification email can still be sent.
            const emailInviteUrl = inviteRecord.inviteUrl || 'https://app.plex.tv/desktop#!/settings/manage-library-access';

            if (!inviteRecord.inviteUrl) {
              logger.info('Plex invite created without shareable URL (direct share) - using Plex app URL for email', {
                donorId: trialDonor.id,
                plexInviteId: inviteRecord.plexInviteId,
              });
              logEvent('invite.trial.direct_share', {
                donorId: trialDonor.id,
                inviteId: inviteRecord.id,
                ...inviteEmailDiagnostics,
              });
            }

            const delivery = await deliverInviteEmail({
              inviteId: inviteRecord.id,
              providerId: plexService.getProviderId(),
              created: inviteData,
              sendOwnEmail: () =>
                emailService.sendInviteEmail({
                  // Notification email goes to billing/contact email by product behavior.
                  to: trialNotificationEmail,
                  username: trialPlexInviteEmail,
                  inviteUrl: emailInviteUrl,
                  name: trialDonor.name,
                  subscriptionId: trialDonor.subscriptionId,
                  comingFromPlex: isComingFromPlex(trialDonor),
                }),
            });
            if (delivery.deliveredBy === 'member_hub') {
              logEvent('invite.trial.email_sent', {
                donorId: trialDonor.id,
                inviteId: inviteRecord.id,
              });
            } else if (delivery.error) {
              logger.error('Failed to send trial invite email', delivery.error);
              inviteError = 'Trial started but failed to send invite email. Check your email or contact support.';
              logEvent('invite.trial.failed', {
                donorId: trialDonor.id,
                reason: 'invite_email_failed',
                inviteId: inviteRecord.id,
                ...inviteEmailDiagnostics,
              });
              if (inviteRecord.plexInviteId && inviteRecord.inviteUrl) {
                try {
                  await plexService.cancelInvite(inviteRecord.plexInviteId);
                } catch (cancelErr) {
                  logger.warn('Failed to cancel Plex invite after email failure', cancelErr.message);
                }
              }
              try {
                revokeInvite(inviteRecord.id);
              } catch (revokeErr) {
                logger.warn('Failed to revoke invite record after email failure', revokeErr.message);
              }
            }
          } catch (err) {
            logger.error('Failed to create automatic trial invite', err.message);
            inviteError = `Failed to create Plex invite: ${err.message}`;
            logEvent('invite.trial.failed', {
              donorId: trialDonor.id,
              reason: 'invite_create_failed',
              ...inviteEmailDiagnostics,
            });
          }
        }
      } else {
        logger.warn('Plex service not configured - cannot send trial invite');
        inviteError = 'Plex service is not configured. Please contact the administrator.';
      }
    } catch (err) {
      logger.error('Automatic trial invite workflow failed', err.message);
      inviteError = `Trial invite failed: ${err.message}`;
    }

    const {
      activeInvite: invite,
      inviteLimitReached,
      nextInviteAvailableAt,
    } = getInviteState(trialDonor.id);
    const pendingPlexLink = getPendingPlexLink(req, trialDonor);

    const response = buildDashboardResponse({
      donor: trialDonor,
      invite,
      pendingPlexLink,
      inviteLimitReached,
      nextInviteAvailableAt,
    });

    // Add invite error to response if there was one
    if (inviteError) {
      response.inviteError = inviteError;
    }

    return res.json(response);
  })
);

router.get(
  '/libraries',
  requireCustomer,
  asyncHandler(async (req, res) => {
    res.locals.sessionToken = ensureSessionToken(req);
    res.json(await memberInvites.getLibraryView(req.customer.donor));
  })
);

router.put(
  '/libraries',
  requireCustomer,
  asyncHandler(async (req, res) => {
    res.locals.sessionToken = ensureSessionToken(req);
    const libraryIds = req.body && req.body.libraryIds;
    const { status, body } = await memberInvites.updateMemberLibraries(
      req.customer.donor,
      libraryIds
    );
    res.status(status).json(body);
  })
);

router.get(
  '/support',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    res.locals.sessionToken = ensureSessionToken(req);
    const includeResolvedParam = String(req.query.includeResolved || '').trim();
    const includeResolved = includeResolvedParam
      ? !['0', 'false', 'no'].includes(includeResolvedParam.toLowerCase())
      : true;
    const requests = listSupportRequests({
      includeResolved,
      donorId: donor.id,
    });
    const threads = requests
      .map((request) => getSupportThreadForDonor(request.id, donor.id))
      .filter(Boolean);
    res.json({
      threads,
    });
  })
);

router.get(
  '/support/:id',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    res.locals.sessionToken = ensureSessionToken(req);
    const requestId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ error: 'Invalid support request id' });
    }
    const thread = getSupportThreadForDonor(requestId, donor.id);
    if (!thread) {
      return res.status(404).json({ error: 'Support request not found' });
    }
    res.json({ thread });
  })
);

router.post(
  '/support',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    res.locals.sessionToken = ensureSessionToken(req);
    const { subject, message, displayName } = req.body || {};
    const donorDisplayName = resolveSupportDisplayName(donor, displayName);
    let thread;
    try {
      thread = createSupportRequest({
        donorId: donor.id,
        subject,
        message,
        donorDisplayName,
        authorName: donorDisplayName,
      });
    } catch (err) {
      return res.status(400).json({
        error: err && err.message ? String(err.message) : 'Failed to create support request',
      });
    }
    notifyAdminOfSupportUpdate({ thread, donor, type: 'new' });
    res.status(201).json({ thread });
  })
);

router.post(
  '/support/:id/replies',
  requireCustomer,
  asyncHandler(async (req, res) => {
    const donor = req.customer.donor;
    res.locals.sessionToken = ensureSessionToken(req);
    const requestId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ error: 'Invalid support request id' });
    }
    const existingThread = getSupportThreadForDonor(requestId, donor.id);
    if (!existingThread) {
      return res.status(404).json({ error: 'Support request not found' });
    }
    const { message, displayName } = req.body || {};
    const donorDisplayName = resolveSupportDisplayName(donor, displayName);
    let thread;
    try {
      thread = addSupportMessageToRequest({
        requestId,
        donorId: donor.id,
        authorRole: 'donor',
        authorName: donorDisplayName,
        message,
      });
    } catch (err) {
      return res.status(400).json({
        error: err && err.message ? String(err.message) : 'Failed to send reply',
      });
    }
    if (!thread || thread.request.donorId !== donor.id) {
      return res.status(404).json({ error: 'Support request not found' });
    }
    notifyAdminOfSupportUpdate({ thread, donor, type: 'message' });
    res.status(201).json({ thread });
  })
);

module.exports = router;
module.exports.ensureCourtesyPlexAccess = ensureCourtesyPlexAccess;
