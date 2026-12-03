const crypto = require('crypto');
const { getAllSettings, saveSettings } = require('../db');

const DEFAULT_SETTINGS = {
  app: {
    brandName: 'Member Hub',
    emailSenderName: '',
    emailSignoff: '',
    publicBaseUrl: '',
    overseerrBaseUrl: '',
  },
  notifications: {
    adminEmail: '',
    onDonorCreated: true,
    onTrialStarted: true,
    onSubscriptionStarted: true,
    onPlexRevoked: true,
    onPowerOutage: true,
    onPowerRestored: true,
    powerOutageDelaySeconds: 10,
    powerRestoreDelaySeconds: 10,
  },
  announcements: {
    bannerEnabled: false,
    bannerTitle: '',
    bannerBody: '',
    bannerTone: 'info',
    bannerDismissible: true,
    bannerCtaEnabled: false,
    bannerCtaLabel: '',
    bannerCtaUrl: '',
    bannerCtaOpenInNewTab: true,
  },
  paypal: {
    clientId: '',
    clientSecret: '',
    webhookId: '',
    apiBase: 'https://api-m.sandbox.paypal.com',
    planId: '',
    productId: '',
    subscriptionPrice: 0,
    currency: 'USD',
  },
  smtp: {
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    from: '',
    supportNotificationEmail: '',
  },
  plex: {
    baseUrl: '',
    token: '',
    serverIdentifier: '',
    librarySectionIds: '',
    allowSync: false,
    allowCameraUpload: false,
    allowChannels: false,
  },
  mediaServer: {
    provider: 'plex',
  },
  silo: {
    baseUrl: '',
    apiKey: '',
    libraryIds: '',
    revokeMode: 'disable',
    inviteDelivery: 'memberhub',
  },
  health: {
    appStatus: 'untested',
    appTestedAt: '',
    appMessage: '',
    paypalStatus: 'untested',
    paypalTestedAt: '',
    paypalMessage: '',
    smtpStatus: 'untested',
    smtpTestedAt: '',
    smtpMessage: '',
    plexStatus: 'untested',
    plexTestedAt: '',
    plexMessage: '',
    siloStatus: 'untested',
    siloTestedAt: '',
    siloMessage: '',
  },
};

const MEDIA_SERVER_PROVIDERS = {
  plex: { id: 'plex', label: 'Plex', appUrl: 'https://app.plex.tv/' },
  silo: { id: 'silo', label: 'Silo', appUrl: '' },
};

function coerceValue(value, defaultValue, fallbackValue) {
  if (typeof defaultValue === 'number') {
    if (value === '' || value === null || value === undefined) {
      return fallbackValue !== undefined ? fallbackValue : defaultValue;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        return fallbackValue !== undefined ? fallbackValue : defaultValue;
      }
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) {
        return numeric;
      }
    } else {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) {
        return numeric;
      }
    }
    return fallbackValue !== undefined ? fallbackValue : defaultValue;
  }

  if (typeof defaultValue === 'boolean') {
    if (value === undefined || value === null) {
      return fallbackValue !== undefined ? Boolean(fallbackValue) : defaultValue;
    }
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      return value !== 0;
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (['1', 'true', 'yes', 'on'].includes(normalized)) {
        return true;
      }
      if (['0', 'false', 'no', 'off'].includes(normalized)) {
        return false;
      }
      if (normalized.length === 0) {
        return fallbackValue !== undefined
          ? Boolean(fallbackValue)
          : defaultValue;
      }
    }
    return Boolean(value);
  }

  if (value === undefined || value === null) {
    return fallbackValue !== undefined ? fallbackValue : '';
  }
  return String(value).trim();
}

// Secrets are never sent back to the browser. The admin UI shows this
// placeholder instead, and sending it back means "keep the stored value".
const SECRET_MASK = '••••••••';
const SECRET_FIELDS = {
  paypal: ['clientSecret'],
  smtp: ['pass'],
  plex: ['token'],
  silo: ['apiKey'],
};

function isSecretField(group, key) {
  return Boolean(SECRET_FIELDS[group] && SECRET_FIELDS[group].includes(key));
}

function maskGroup(name, values) {
  if (!values || typeof values !== 'object' || !SECRET_FIELDS[name]) {
    return values;
  }
  const masked = { ...values };
  SECRET_FIELDS[name].forEach((key) => {
    if (typeof masked[key] === 'string' && masked[key]) {
      // The Plex token gets a short one-way fingerprint so the UI can tell
      // when it changed (it caches libraries per token). Lower-entropy
      // secrets such as the SMTP password get none.
      if (name === 'plex') {
        masked[`${key}Fingerprint`] = crypto
          .createHash('sha256')
          .update(masked[key])
          .digest('hex')
          .slice(0, 12);
      }
      masked[key] = SECRET_MASK;
    }
  });
  return masked;
}

function maskSettings(settings) {
  if (!settings || typeof settings !== 'object') {
    return settings;
  }
  return Object.keys(settings).reduce((acc, group) => {
    acc[group] = maskGroup(group, settings[group]);
    return acc;
  }, {});
}

function normalizeGroup(name, values = {}, baseValues) {
  const defaults = DEFAULT_SETTINGS[name];
  if (!defaults) {
    throw new Error(`Unknown settings group: ${name}`);
  }

  const normalized = { ...defaults };

  if (baseValues && typeof baseValues === 'object') {
    Object.keys(defaults).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(baseValues, key)) {
        normalized[key] = coerceValue(
          baseValues[key],
          defaults[key],
          defaults[key]
        );
      }
    });
  }

  if (values && typeof values === 'object') {
    Object.keys(defaults).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        if (isSecretField(name, key) && values[key] === SECRET_MASK) {
          return;
        }
        normalized[key] = coerceValue(values[key], defaults[key], normalized[key]);
      }
    });
  }

  if (name === 'plex') {
    normalized.allowSync = false;
    normalized.allowCameraUpload = false;
    normalized.allowChannels = false;
  }

  if (name === 'mediaServer') {
    const provider = String(normalized.provider || '').trim().toLowerCase();
    normalized.provider = MEDIA_SERVER_PROVIDERS[provider] ? provider : 'plex';
  }

  if (name === 'silo') {
    normalized.baseUrl = String(normalized.baseUrl || '').trim().replace(/\/+$/, '');
    normalized.revokeMode = normalized.revokeMode === 'delete' ? 'delete' : 'disable';
    normalized.inviteDelivery =
      normalized.inviteDelivery === 'silo' ? 'silo' : 'memberhub';
    normalized.libraryIds = String(normalized.libraryIds || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .join(',');
  }

  if (name === 'notifications') {
    normalized.powerOutageDelaySeconds = Math.min(
      300,
      Math.max(0, Math.round(normalized.powerOutageDelaySeconds))
    );
    normalized.powerRestoreDelaySeconds = Math.min(
      300,
      Math.max(0, Math.round(normalized.powerRestoreDelaySeconds))
    );
  }

  if (name === 'app') {
    normalized.brandName =
      String(normalized.brandName || '').trim().slice(0, 80) || 'Member Hub';
    normalized.emailSenderName = String(
      normalized.emailSenderName || ''
    ).trim().slice(0, 80);
    normalized.emailSignoff = String(
      normalized.emailSignoff || ''
    ).trim().slice(0, 80);
  }

  return normalized;
}

function getSettings() {
  const stored = getAllSettings();
  return Object.keys(DEFAULT_SETTINGS).reduce((acc, group) => {
    const persisted = stored[group];
    acc[group] = normalizeGroup(group, persisted);
    return acc;
  }, {});
}

function getGroup(name) {
  const settings = getSettings();
  return settings[name] || normalizeGroup(name, {});
}

function updateGroup(name, updates) {
  const current = getGroup(name);
  const normalized = normalizeGroup(name, updates, current);
  saveSettings({ [name]: normalized });
  return normalized;
}

function previewGroup(name, overrides) {
  const current = getGroup(name);
  return normalizeGroup(name, overrides, current);
}

const ANNOUNCEMENT_TONES = new Set(['info', 'success', 'warning', 'danger', 'neutral']);

function normalizeAnnouncementValue(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

function getAnnouncementSettings(overrides) {
  const baseGroup = getGroup('announcements');
  const group =
    overrides && typeof overrides === 'object'
      ? normalizeGroup('announcements', overrides, baseGroup)
      : baseGroup;
  const tone = typeof group.bannerTone === 'string' ? group.bannerTone.trim().toLowerCase() : '';
  const normalizedTone = ANNOUNCEMENT_TONES.has(tone) ? tone : 'info';

  return {
    bannerEnabled: Boolean(group.bannerEnabled),
    bannerTitle: normalizeAnnouncementValue(group.bannerTitle),
    bannerBody: normalizeAnnouncementValue(group.bannerBody),
    bannerTone: normalizedTone,
    bannerDismissible: Boolean(group.bannerDismissible),
    bannerCtaEnabled: Boolean(group.bannerCtaEnabled),
    bannerCtaLabel: normalizeAnnouncementValue(group.bannerCtaLabel),
    bannerCtaUrl: normalizeAnnouncementValue(group.bannerCtaUrl),
    bannerCtaOpenInNewTab: Boolean(group.bannerCtaOpenInNewTab),
  };
}

function getNotificationSettings() {
  return getGroup('notifications');
}

function getPaypalSettings() {
  return getGroup('paypal');
}

function getAppSettings() {
  return getGroup('app');
}

function getSmtpSettings() {
  return getGroup('smtp');
}

function getPlexSettings() {
  return getGroup('plex');
}

function getMediaServerSettings() {
  return getGroup('mediaServer');
}

/**
 * Describes the media server the admin selected, for labels and links.
 * `appUrl` is where members go to watch: Plex's web app, or the Silo server.
 */
function getMediaServerInfo() {
  const { provider } = getMediaServerSettings();
  const info = MEDIA_SERVER_PROVIDERS[provider] || MEDIA_SERVER_PROVIDERS.plex;
  if (info.id === 'silo') {
    const silo = getGroup('silo');
    return { ...info, appUrl: silo.baseUrl ? `${silo.baseUrl}/` : '' };
  }
  return { ...info };
}

module.exports = {
  DEFAULT_SETTINGS,
  SECRET_MASK,
  maskGroup,
  maskSettings,
  MEDIA_SERVER_PROVIDERS,
  getMediaServerSettings,
  getMediaServerInfo,
  getSettings,
  getGroup,
  updateGroup,
  previewGroup,
  getAppSettings,
  getPaypalSettings,
  getSmtpSettings,
  getPlexSettings,
  getAnnouncementSettings,
  getNotificationSettings,
};
