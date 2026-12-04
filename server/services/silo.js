'use strict';

/**
 * Silo media server provider.
 *
 * Talks to Silo's native administrator API (`/api/v2`). The Jellyfin
 * compatibility layer is deliberately not used: it does not expose account
 * management or invitations.
 *
 * Authentication uses an unscoped API key (prefixed `sa_`) owned by a Silo
 * administrator, sent as `Authorization: Bearer <key>`.
 *
 * The exported functions mirror the subset of the Plex service that routes
 * depend on, so `services/media-server.js` can dispatch to either provider.
 * Return shapes intentionally match the Plex service:
 *   - createInvite  -> { inviteId, inviteUrl, sharedLibraries, status, invitedAt }
 *   - getCurrentPlexShares -> { success, shares: [{ id, emails, userIds, status, pending }] }
 *   - revokeUser    -> { success, shareId } | { success: false, reason } | { skipped, reason }
 */

const fetch = require('node-fetch');
const { getGroup } = require('../state/settings');
const logger = require('../utils/logger');

const API_PREFIX = '/api/v2';
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;
const REQUEST_TIMEOUT_MS = 15000;
// Silo account ids are small numeric strings that could collide with Plex
// account ids stored on members. Ids leaving this module are namespaced so
// provider-neutral matching never confuses the two.
const EXTERNAL_ID_PREFIX = 'silo:';

// Invitation ids are stored on invite records (`plexInviteId`); namespace
// them so a Plex invite id is never sent to Silo (or the reverse) after the
// admin switches providers.
const INVITE_ID_PREFIX = 'silo-invite:';

function isSiloInviteId(value) {
  return typeof value === 'string' && value.startsWith(INVITE_ID_PREFIX);
}

function toExternalId(id) {
  return id == null || id === '' ? '' : `${EXTERNAL_ID_PREFIX}${id}`;
}

function getSiloConfig(overrideSettings) {
  const base = getGroup('silo');
  if (overrideSettings && typeof overrideSettings === 'object') {
    return { ...base, ...overrideSettings };
  }
  return base;
}

function normalizeBaseUrl(value) {
  const raw = value == null ? '' : String(value).trim();
  return raw.replace(/\/+$/, '');
}

function isConfigured(overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  return Boolean(normalizeBaseUrl(silo.baseUrl) && String(silo.apiKey || '').trim());
}

function parseLibraryIds(value) {
  if (Array.isArray(value)) {
    return value.map((id) => String(id).trim()).filter(Boolean);
  }
  return String(value || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

function ensureConfiguration(silo) {
  const baseUrl = normalizeBaseUrl(silo.baseUrl);
  if (!baseUrl) {
    throw new Error('Silo server URL is not configured');
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch (err) {
    throw new Error('Silo server URL must be a valid http(s) URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Silo server URL must start with http:// or https://');
  }
  if (!String(silo.apiKey || '').trim()) {
    throw new Error('Silo API key is not configured');
  }
  return baseUrl;
}

function buildUrl(baseUrl, pathname, query) {
  const url = new URL(`${baseUrl}${API_PREFIX}${pathname}`);
  if (query && typeof query === 'object') {
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
  }
  return url.toString();
}

async function extractErrorMessage(response) {
  try {
    const text = await response.text();
    if (!text) {
      return '';
    }
    try {
      const data = JSON.parse(text);
      // Silo uses RFC 9457 problem details.
      const detail = data.detail || data.title || data.message || data.error;
      const errors = Array.isArray(data.errors)
        ? data.errors
            .map((entry) =>
              entry && (entry.location || entry.message)
                ? [entry.location, entry.message].filter(Boolean).join(': ')
                : ''
            )
            .filter(Boolean)
            .join('; ')
        : '';
      return [detail, errors].filter(Boolean).join(' — ').slice(0, 400);
    } catch (err) {
      return text.slice(0, 400);
    }
  } catch (err) {
    return '';
  }
}

async function siloRequest(silo, method, pathname, { query, body, headers } = {}) {
  const baseUrl = ensureConfiguration(silo);
  const url = buildUrl(baseUrl, pathname, query);
  const requestHeaders = {
    Accept: 'application/json',
    Authorization: `Bearer ${String(silo.apiKey).trim()}`,
    ...(headers || {}),
  };
  const init = { method, headers: requestHeaders, timeout: REQUEST_TIMEOUT_MS };
  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    throw new Error(`Failed to connect to Silo: ${err.message}`);
  }

  if (response.status === 401) {
    throw new Error('Silo rejected the API key (401). Check the key in Integrations.');
  }
  if (response.status === 403) {
    const details = await extractErrorMessage(response);
    throw new Error(
      `Silo denied the request (403)${details ? `: ${details}` : ''}. Use an unscoped API key owned by a Silo administrator.`
    );
  }
  return response;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (err) {
    return {};
  }
}

async function failWith(response, action) {
  const details = await extractErrorMessage(response);
  const statusText = response.statusText || 'Error';
  throw new Error(
    `Silo ${action} failed with ${response.status} (${statusText})${details ? `: ${details}` : ''}`
  );
}

async function listAllPages(silo, pathname, extraQuery = {}) {
  const items = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await siloRequest(silo, 'GET', pathname, {
      query: { ...extraQuery, limit: PAGE_LIMIT, cursor },
    });
    if (!response.ok) {
      await failWith(response, `request to ${pathname}`);
    }
    const data = await readJson(response);
    if (Array.isArray(data.items)) {
      items.push(...data.items);
    }
    const next = data.page && data.page.has_more ? data.page.next_cursor : null;
    if (!next) {
      break;
    }
    cursor = next;
  }
  return items;
}

function normalizeEmail(value) {
  return value == null ? '' : String(value).trim().toLowerCase();
}

function mapUser(user) {
  if (!user || typeof user !== 'object') {
    return null;
  }
  const id = user.id == null ? '' : String(user.id);
  return {
    id,
    uuid: id,
    email: user.email || '',
    username: user.username || '',
    title: user.username || user.email || '',
    enabled: user.enabled !== false,
    role: user.role || 'user',
    isOwner: Boolean(user.is_owner),
    lastActiveAt: user.last_active_at || null,
    createdAt: user.created_at || null,
  };
}

function toPublicUser(user) {
  if (!user) {
    return null;
  }
  const externalId = toExternalId(user.id);
  return { ...user, id: externalId, uuid: externalId, siloUserId: user.id };
}

function isManagedMember(user) {
  return user && user.role !== 'admin' && !user.isOwner;
}

async function findUserByIdentity(silo, identity) {
  const value = String(identity || '').trim();
  if (!value) {
    return null;
  }
  const response = await siloRequest(silo, 'GET', '/admin/users', {
    query: { identity: value, limit: 10 },
  });
  if (!response.ok) {
    await failWith(response, 'user lookup');
  }
  const data = await readJson(response);
  const wanted = normalizeEmail(value);
  // Never trust the filter alone: act only on an exact email/username match.
  const match = (Array.isArray(data.items) ? data.items : []).find(
    (item) =>
      item &&
      (normalizeEmail(item.email) === wanted || normalizeEmail(item.username) === wanted)
  );
  return mapUser(match || null);
}

async function getUserWithEtag(silo, userId) {
  const response = await siloRequest(
    silo,
    'GET',
    `/admin/users/${encodeURIComponent(userId)}`
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    await failWith(response, 'user read');
  }
  const etag = response.headers.get('etag') || '*';
  const data = await readJson(response);
  return { user: mapUser(data), etag, raw: data };
}

async function setUserEnabled(silo, userId, enabled) {
  const current = await getUserWithEtag(silo, userId);
  if (!current) {
    return { success: false, reason: 'User not found on Silo server' };
  }
  if (!isManagedMember(current.user)) {
    return {
      success: false,
      reason: 'Silo administrator and owner accounts are never modified by Member Hub',
    };
  }
  if (current.user.enabled === enabled) {
    return { success: true, unchanged: true, user: current.user };
  }
  const response = await siloRequest(
    silo,
    'PUT',
    `/admin/users/${encodeURIComponent(userId)}`,
    { body: { enabled }, headers: { 'If-Match': current.etag } }
  );
  if (response.status === 404) {
    return { success: false, reason: 'User not found on Silo server' };
  }
  if (!response.ok) {
    await failWith(response, enabled ? 'account re-enable' : 'account disable');
  }
  return { success: true, user: { ...current.user, enabled } };
}

const NOT_MANAGED_REASON = 'That Silo account is an administrator; change its libraries in Silo.';

/** Replaces an account's library allowlist. A stale ETag is retried once. */
async function putUserLibraries(silo, userId, libraryIds) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const current = await getUserWithEtag(silo, userId);
    if (!current) {
      return { success: false, notFound: true, reason: 'User not found on Silo server' };
    }
    if (!isManagedMember(current.user)) {
      return { success: false, notManaged: true, reason: NOT_MANAGED_REASON };
    }
    // eslint-disable-next-line no-await-in-loop
    const response = await siloRequest(
      silo,
      'PUT',
      `/admin/users/${encodeURIComponent(userId)}`,
      { body: { library_ids: libraryIds }, headers: { 'If-Match': current.etag } }
    );
    if (response.status === 412 && attempt === 0) {
      continue; // Someone else changed the account; re-read and retry (PUT is idempotent).
    }
    if (response.status === 404) {
      return { success: false, notFound: true, reason: 'User not found on Silo server' };
    }
    if (!response.ok) {
      // eslint-disable-next-line no-await-in-loop
      await failWith(response, 'library update');
    }
    return { success: true };
  }
  return { success: false, reason: 'The Silo account kept changing; try again.' };
}

async function deleteUser(silo, userId) {
  const current = await getUserWithEtag(silo, userId);
  if (!current) {
    return { success: false, reason: 'User not found on Silo server (may already be removed)' };
  }
  if (!isManagedMember(current.user)) {
    return {
      success: false,
      reason: 'Silo administrator and owner accounts are never modified by Member Hub',
    };
  }
  const response = await siloRequest(
    silo,
    'DELETE',
    `/admin/users/${encodeURIComponent(userId)}`,
    { headers: { 'If-Match': current.etag } }
  );
  if (response.status === 404) {
    return { success: false, reason: 'User not found on Silo server (may already be removed)' };
  }
  if (!response.ok) {
    await failWith(response, 'account deletion');
  }
  return { success: true };
}

function mapInvitationResponse(data, baseUrl) {
  const invitation = (data && data.invitation) || {};
  return {
    inviteId: invitation.id == null ? null : `${INVITE_ID_PREFIX}${invitation.id}`,
    inviteUrl: data && data.claim_url ? String(data.claim_url) : `${baseUrl}/`,
    // False when Silo sent no claim link and inviteUrl is only the server root.
    hasClaimLink: Boolean(data && data.claim_url),
    sharedLibraries: Array.isArray(invitation.library_ids)
      ? invitation.library_ids.map((id) => ({ id: String(id) }))
      : [],
    status: invitation.status || 'pending',
    invitedAt: invitation.created_at || new Date().toISOString(),
    deliveryStatus: (data && data.delivery_status) || null,
    expiresAt: invitation.expires_at || null,
  };
}

/**
 * Create access for a member.
 *
 * When the address already has a Silo account, that account is re-enabled
 * (if Member Hub disabled it on cancellation) instead of issuing an invitation
 * Silo would reject at accept time. Otherwise a native invitation bound to the
 * address is created and its claim link returned so Member Hub can email it.
 */
/**
 * Drops library ids that no longer exist on the server, so a library deleted
 * in Silo never makes an invitation or update fail. If the list cannot be
 * read, the ids are used as given.
 */
async function keepLiveLibraryIds(silo, ids) {
  try {
    const response = await siloRequest(silo, 'GET', '/libraries');
    if (!response.ok) return ids;
    const live = new Set(mapLibraries(await readJson(response)).map((library) => library.id));
    return ids.filter((id) => live.has(id));
  } catch (err) {
    return ids;
  }
}

async function createInvite(
  { email, libraryIds: requestedLibraryIds, keepAccountLibraries = false } = {},
  overrideSettings
) {
  const silo = getSiloConfig(overrideSettings);
  const baseUrl = ensureConfiguration(silo);

  const normalizedEmail = email ? String(email).trim() : '';
  if (!normalizedEmail) {
    throw new Error('Recipient email is required to create Silo invites');
  }

  const existing = await findUserByIdentity(silo, normalizedEmail);
  if (existing) {
    if (!isManagedMember(existing)) {
      throw new Error(
        'That address belongs to a Silo administrator account; no invite was created.'
      );
    }
    if (!existing.enabled) {
      const result = await setUserEnabled(silo, existing.id, true);
      if (!result.success) {
        throw new Error(result.reason || 'Unable to re-enable the Silo account');
      }
      logger.info('Re-enabled existing Silo account instead of inviting', {
        userId: existing.id,
      });
    }
    // A member who never chose keeps whatever the account already has.
    const liveIds =
      Array.isArray(requestedLibraryIds) && requestedLibraryIds.length && !keepAccountLibraries
        ? await keepLiveLibraryIds(silo, parseLibraryIds(requestedLibraryIds))
        : [];
    if (liveIds.length) {
      const applied = await putUserLibraries(silo, existing.id, liveIds);
      if (!applied.success) {
        throw new Error(applied.reason || 'Unable to set the Silo account libraries');
      }
    }
    return {
      inviteId: null,
      inviteUrl: `${baseUrl}/`,
      sharedLibraries: [],
      status: 'accepted',
      invitedAt: new Date().toISOString(),
      existingAccount: true,
      reactivated: !existing.enabled,
    };
  }

  const body = { email: normalizedEmail, role: 'user' };
  const libraryIds =
    Array.isArray(requestedLibraryIds) && requestedLibraryIds.length
      ? await keepLiveLibraryIds(silo, parseLibraryIds(requestedLibraryIds))
      : parseLibraryIds(silo.libraryIds);
  if (libraryIds.length) {
    body.library_ids = libraryIds;
  }
  // `delivery` is omitted on purpose: the invitation stays bound to this
  // address (so revocation can match the account by email later) and Silo
  // returns the claim link, which Member Hub emails. A `link` invitation
  // cannot carry an email, so it is not used. If Silo has its own SMTP
  // configured it may also email the member.

  // Invitation creation is non-retryable per the Silo contract: never retry.
  const response = await siloRequest(silo, 'POST', '/admin/invitations', { body });
  if (response.status === 409) {
    const details = await extractErrorMessage(response);
    throw new Error(
      `Silo could not create the invitation${details ? `: ${details}` : ''}`
    );
  }
  if (!response.ok) {
    await failWith(response, 'invitation creation');
  }
  const data = await readJson(response);
  const mapped = mapInvitationResponse(data, baseUrl);
  if (!mapped.inviteId && !data.claim_url) {
    throw new Error('Silo did not return an invitation identifier');
  }
  return mapped;
}

async function cancelInvite(inviteId, overrideSettings) {
  if (!inviteId) {
    throw new Error('Invite id is required to cancel Silo invites');
  }
  if (!isSiloInviteId(String(inviteId))) {
    return { success: false, reason: 'Invite was not created on Silo' };
  }
  const silo = getSiloConfig(overrideSettings);
  const rawId = String(inviteId).slice(INVITE_ID_PREFIX.length);
  const response = await siloRequest(
    silo,
    'DELETE',
    `/admin/invitations/${encodeURIComponent(rawId)}`
  );
  if (response.status === 404 || response.status === 410) {
    return { success: false, reason: 'Invite not found on Silo server' };
  }
  if (!response.ok) {
    await failWith(response, 'invitation revoke');
  }
  return { success: true };
}

/**
 * Reads one invitation. Returns null when the invitation no longer exists (or
 * the id is not a Silo invite id); throws on any other failure, including an
 * unconfigured integration, so callers can tell "gone" from "unknown".
 */
async function getInvitation(inviteId, overrideSettings) {
  if (!inviteId || !isSiloInviteId(String(inviteId))) {
    return null;
  }
  const silo = getSiloConfig(overrideSettings);
  const rawId = String(inviteId).slice(INVITE_ID_PREFIX.length);
  const response = await siloRequest(
    silo,
    'GET',
    `/admin/invitations/${encodeURIComponent(rawId)}`
  );
  if (response.status === 404 || response.status === 410) {
    return null;
  }
  if (!response.ok) {
    await failWith(response, 'invitation lookup');
  }
  const data = await readJson(response);
  return {
    // Never guessed: a missing status is not 'pending'.
    status: data.status || null,
    expiresAt: data.expires_at || null,
    email: data.email || '',
  };
}

/**
 * Asks Silo to resend an invitation. `delivery` is omitted so Silo emails the
 * member when it has email configured. Never retried: a resend is not
 * idempotent.
 */
async function resendInvite(inviteId, overrideSettings) {
  if (!inviteId || !isSiloInviteId(String(inviteId))) {
    throw new Error('A Silo invite id is required to resend a Silo invite');
  }
  const silo = getSiloConfig(overrideSettings);
  const baseUrl = ensureConfiguration(silo);
  const rawId = String(inviteId).slice(INVITE_ID_PREFIX.length);
  const response = await siloRequest(
    silo,
    'POST',
    `/admin/invitations/${encodeURIComponent(rawId)}/resend`,
    { body: {} }
  );
  if (!response.ok) {
    await failWith(response, 'invitation resend');
  }
  return mapInvitationResponse(await readJson(response), baseUrl);
}

async function listUsers(overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  if (!isConfigured(silo)) {
    return [];
  }
  // Only accounts that currently have access count as "on the server":
  // disabled accounts (revoked members) must be re-enabled through
  // createInvite, and administrator accounts are never managed here.
  const items = await listAllPages(silo, '/admin/users');
  return items
    .map(mapUser)
    .filter((user) => user && user.enabled && isManagedMember(user))
    .map(toPublicUser);
}

async function listInvitations(silo) {
  const items = await listAllPages(silo, '/admin/invitations');
  return items.filter((item) => item && typeof item === 'object');
}

/**
 * Silo accounts are identified by email; stored Plex account ids never match.
 */
function checkDonorHasPlexShare(donor, currentShares) {
  if (!donor || !Array.isArray(currentShares) || currentShares.length === 0) {
    return false;
  }
  const candidates = [donor.plexEmail, donor.email]
    .map(normalizeEmail)
    .filter(Boolean);
  if (!candidates.length) {
    return false;
  }
  return currentShares.some(
    (share) =>
      Array.isArray(share.emails) &&
      share.emails.some((value) => candidates.includes(normalizeEmail(value)))
  );
}

/**
 * Current access, expressed in the Plex service's "shares" shape so existing
 * matching logic (`checkDonorHasPlexShare`) works unchanged. Enabled member
 * accounts are accepted shares; pending invitations are pending shares.
 */
async function getCurrentPlexShares() {
  const silo = getSiloConfig();
  if (!isConfigured(silo)) {
    return { success: false, reason: 'Silo integration disabled', shares: [] };
  }

  const users = (await listAllPages(silo, '/admin/users'))
    .map(mapUser)
    .filter((user) => user && user.enabled && isManagedMember(user));

  const shares = users.map((user) => ({
    id: toExternalId(user.id),
    // Only real addresses: these feed imports that email members.
    emails: [user.email, user.username].filter(
      (value) => typeof value === 'string' && value.includes('@')
    ),
    userIds: [toExternalId(user.id)],
    status: 'accepted',
    pending: false,
  }));

  try {
    const invitations = await listInvitations(silo);
    invitations
      .filter((invitation) => invitation.status === 'pending' && invitation.email)
      .forEach((invitation) => {
        shares.push({
          id: `invitation:${invitation.id}`,
          emails: [invitation.email],
          userIds: [],
          status: 'pending',
          pending: true,
        });
      });
  } catch (err) {
    logger.warn('Unable to load pending Silo invitations', err.message);
  }

  return { success: true, shares };
}

/**
 * Members are matched to Silo accounts by email only. A stored
 * `plexAccountId` is a Plex identity and is deliberately ignored unless it is
 * a namespaced Silo id produced by this module.
 */
async function resolveUserForRevoke(silo, { plexAccountId, email, emails }) {
  const accountId = plexAccountId == null ? '' : String(plexAccountId);
  if (accountId.startsWith(EXTERNAL_ID_PREFIX)) {
    const byId = await getUserWithEtag(
      silo,
      accountId.slice(EXTERNAL_ID_PREFIX.length)
    ).catch(() => null);
    if (byId && byId.user) {
      return byId.user;
    }
  }
  const candidates = [];
  [email, ...(Array.isArray(emails) ? emails : [])].forEach((value) => {
    const normalized = normalizeEmail(value);
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  });
  for (const candidate of candidates) {
    const user = await findUserByIdentity(silo, candidate);
    if (user) {
      return user;
    }
  }
  return null;
}

async function revokeUser({ plexAccountId, email, emails } = {}) {
  const silo = getSiloConfig();
  if (!isConfigured(silo)) {
    return { skipped: true, reason: 'Silo integration disabled' };
  }
  const hasSiloId = String(plexAccountId || '').startsWith(EXTERNAL_ID_PREFIX);
  if (!email && !(Array.isArray(emails) && emails.length) && !hasSiloId) {
    throw new Error('An email address is required to revoke Silo access');
  }

  const user = await resolveUserForRevoke(silo, { plexAccountId, email, emails });
  if (!user) {
    return { success: false, reason: 'No Silo account matches this member (may already be removed)' };
  }

  const mode = silo.revokeMode === 'delete' ? 'delete' : 'disable';
  const result =
    mode === 'delete'
      ? await deleteUser(silo, user.id)
      : await setUserEnabled(silo, user.id, false);
  if (!result.success) {
    return result;
  }
  return { success: true, shareId: toExternalId(user.id), mode };
}

function mapLibraries(data) {
  return (Array.isArray(data && data.items) ? data.items : [])
    .filter((library) => library && library.id != null)
    .map((library) => ({
      id: String(library.id),
      title: library.name ? String(library.name) : `Library ${library.id}`,
      type: library.type || undefined,
      enabled: library.enabled !== false,
    }));
}

/** Every library on the server: [{ id, title, type }]. */
async function listLibraries(overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  ensureConfiguration(silo);
  const response = await siloRequest(silo, 'GET', '/libraries');
  if (!response.ok) {
    await failWith(response, 'library listing');
  }
  return mapLibraries(await readJson(response)).map(({ id, title, type }) => ({ id, title, type }));
}

/** Sets a member account's libraries. Accounts are matched like revocation. */
async function setUserLibraries(identity = {}, libraryIds, overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  ensureConfiguration(silo);
  const user = await resolveUserForRevoke(silo, identity);
  if (!user) {
    return { success: false, notFound: true, reason: 'No Silo account matches this member yet' };
  }
  if (!isManagedMember(user)) {
    return { success: false, notManaged: true, reason: NOT_MANAGED_REASON };
  }
  const liveIds = await keepLiveLibraryIds(silo, parseLibraryIds(libraryIds));
  if (!liveIds.length) {
    return { success: false, reason: 'None of those libraries exist on the Silo server any more.' };
  }
  return putUserLibraries(silo, user.id, liveIds);
}

/**
 * The libraries a member account can see: its own allowlist, else its
 * effective policy. null means every library; undefined means no account.
 */
async function getUserLibraries(identity = {}, overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  ensureConfiguration(silo);
  const user = await resolveUserForRevoke(silo, identity);
  if (!user) return undefined;
  const current = await getUserWithEtag(silo, user.id);
  if (!current) return undefined;
  const raw = current.raw || {};
  const own = Array.isArray(raw.library_ids) ? raw.library_ids : null;
  const effective =
    raw.effective_policy && Array.isArray(raw.effective_policy.library_ids)
      ? raw.effective_policy.library_ids
      : null;
  const ids = own || effective;
  return ids ? ids.map(String) : null;
}

async function verifyConnection(overrideSettings) {
  const silo = getSiloConfig(overrideSettings);
  const baseUrl = ensureConfiguration(silo);

  // Public, unauthenticated reachability check.
  let info = {};
  try {
    const response = await fetch(`${baseUrl}${API_PREFIX}/system/info`, {
      headers: { Accept: 'application/json' },
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (!response.ok) {
      throw new Error(`returned ${response.status}`);
    }
    info = await readJson(response);
  } catch (err) {
    throw new Error(
      `Could not reach Silo at ${baseUrl} (${err.message}). Check the server URL; it should be the native Silo address, not the Jellyfin-compatible port.`
    );
  }

  // Authenticated check: the key must reach administrator account routes.
  const usersResponse = await siloRequest(silo, 'GET', '/admin/users', {
    query: { limit: 1 },
  });
  if (!usersResponse.ok) {
    await failWith(usersResponse, 'administrator access check');
  }

  const librariesResponse = await siloRequest(silo, 'GET', '/libraries');
  if (!librariesResponse.ok) {
    await failWith(librariesResponse, 'library listing');
  }
  const libraries = mapLibraries(await readJson(librariesResponse));

  // The old `libraryIds` setting is only read once, to seed the library
  // catalog; it is no longer validated here because it cannot be edited.
  const configured = parseLibraryIds(silo.libraryIds);

  const version = info.server_version ? ` (Silo ${info.server_version})` : '';
  return {
    message: `Silo connection verified${version}. ${libraries.length} ${
      libraries.length === 1 ? 'library' : 'libraries'
    } found.`,
    details: {
      serverVersion: info.server_version || '',
      librarySectionIds: configured.join(','),
    },
    libraries,
  };
}

module.exports = {
  getSiloConfig,
  isConfigured,
  isSiloInviteId,
  createInvite,
  cancelInvite,
  getInvitation,
  resendInvite,
  listUsers,
  getCurrentPlexShares,
  checkDonorHasPlexShare,
  revokeUser,
  verifyConnection,
  listLibraries,
  setUserLibraries,
  getUserLibraries,
  // exported for tests
  _internal: { toExternalId, toPublicUser, mapUser, mapInvitationResponse, parseLibraryIds, normalizeBaseUrl },
};
