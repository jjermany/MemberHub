'use strict';

/**
 * Moves members between media servers (Plex ⇄ Silo).
 *
 * A move makes the target server active, then invites every member entitled
 * to access who is not already on it. Access on the previous server is left
 * alone: the admin removes it when they are ready, and cancellations keep
 * revoking it there (see revokeOnInactiveProvider in routes/webhook.js).
 *
 * Each member's library picks travel with them, matched by library title
 * (see member-libraries.mapPicks); members with nothing that matches get the
 * target's defaults.
 *
 * The target server's own member and pending-invite lists are the source of
 * truth for "already there", so re-running a move is safe: members who
 * already have access or a pending invite are skipped.
 *
 * The admin picks who is invited: the preview lists every candidate, marked
 * with whether they have access on the server they are moving from, and
 * runMove invites only the chosen ids (everyone, when no list is given).
 */

const mediaServer = require('./media-server');
const memberLibraries = require('./member-libraries');
const settingsStore = require('../state/settings');
const logger = require('../utils/logger');
const { hasAccessEntitlement } = require('../utils/donor-entitlements');
const { annotateDonorWithPlex, loadPlexContext } = require('../utils/plex');
const { emailInviteLink } = require('../utils/invite-email');
const { deliverInviteEmail } = require('../utils/invite-delivery');
const { listDonorsWithDetails, createInvite: createInviteRecord, logEvent } = require('../db');

let moveInProgress = false;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Sorts entitled members by their state on the target server. Throws (400 or
 * 502) when the target is unknown, not configured or cannot be read, so
 * nothing is changed in that case.
 */
async function planMove(target) {
  const id = String(target || '').trim().toLowerCase();
  const provider = mediaServer.getProviderById(id);
  if (!provider) {
    throw httpError(400, 'Choose plex or silo as the server to move members to.');
  }
  const { label } = settingsStore.MEDIA_SERVER_PROVIDERS[id];
  if (!provider.isConfigured()) {
    throw httpError(400, `Configure and test ${label} under Integrations before moving members to it.`);
  }

  const context = await loadPlexContext({ logContext: `move to ${label}`, provider });
  if (!context.configured || context.error) {
    throw httpError(
      502,
      `Could not read ${label} members: ${context.error || 'server unavailable'}. Nothing was changed.`
    );
  }

  const plan = { toInvite: [], alreadyThere: [], pending: [], missingEmail: [] };
  listDonorsWithDetails()
    .filter((donor) => hasAccessEntitlement(donor))
    .forEach((donor) => {
      if (!donor.email) {
        plan.missingEmail.push(donor);
        return;
      }
      // Invites recorded in Member Hub may belong to the other server, so only
      // the target's live state decides who is already there.
      const annotated = annotateDonorWithPlex({ ...donor, invites: [] }, context);
      if (annotated.plexShared) {
        plan.alreadyThere.push(donor);
      } else if (annotated.plexPending) {
        plan.pending.push(donor);
      } else {
        plan.toInvite.push(donor);
      }
    });

  return { id, label, provider, plan };
}

/**
 * Marks each member to invite with whether they have access on the server
 * they are moving from. `null` when that server is not set up or cannot be
 * read, so the admin is not told something we do not know.
 */
async function listCandidates(plan, id) {
  const sourceId = otherProvider(id);
  const source = mediaServer.getProviderById(sourceId);
  const sourceLabel = settingsStore.MEDIA_SERVER_PROVIDERS[sourceId].label;
  let context = null;
  try {
    if (source && source.isConfigured()) {
      const loaded = await loadPlexContext({ logContext: `members on ${sourceLabel}`, provider: source });
      if (loaded.configured && !loaded.error) context = loaded;
    }
  } catch (err) {
    context = null;
  }
  const candidates = plan.toInvite.map((donor) => ({
    donorId: donor.id,
    name: donor.name || '',
    email: donor.email,
    hasCurrentAccess: context
      ? annotateDonorWithPlex({ ...donor, invites: [] }, context).plexShared
      : null,
  }));
  return { sourceLabel, sourceChecked: Boolean(context), candidates };
}

function countPlan(plan) {
  return {
    toInvite: plan.toInvite.length,
    alreadyThere: plan.alreadyThere.length,
    pending: plan.pending.length,
    missingEmail: plan.missingEmail.length,
  };
}

async function previewMove(target) {
  const { id, label, plan } = await planMove(target);
  return {
    target: id,
    label,
    activeProvider: settingsStore.getMediaServerSettings().provider,
    counts: countPlan(plan),
    ...(await listCandidates(plan, id)),
  };
}

function otherProvider(id) {
  return id === 'silo' ? 'plex' : 'silo';
}

/**
 * Invites one member on the target. `outcome` is 'invited' or 'reactivated';
 * `serverEmailed` is true when the target emailed the invite itself (Silo).
 */
async function inviteDonor(donor, { id, label, provider }) {
  const sourceId = otherProvider(id);
  const mapped = memberLibraries.mapPicks(donor, sourceId, id);
  const libraryFields = mapped.length
    ? { librarySectionIds: mapped, libraryIds: mapped }
    : await memberLibraries.inviteLibraryFields(donor, id);

  // Providers ignore arguments they do not use (Silo has no invitedId).
  const created = await provider.createInvite({
    email: donor.email,
    friendlyName: donor.name || donor.email,
    invitedId: donor.plexAccountId || undefined,
    ...libraryFields,
  });

  if (mapped.length) {
    // Keep the original choice date so moved members are not asked again.
    const sourceSelection = donor.librarySelection || {};
    memberLibraries.saveMemberPicks(donor, id, mapped, {
      byAdmin: true,
      chosenAt: sourceSelection.chosenAt && sourceSelection.chosenAt[sourceId],
    });
  }

  if (created && created.existingAccount) {
    // Silo already had an account for this email; it was re-enabled if needed.
    return { outcome: 'reactivated', emailError: null, serverEmailed: false };
  }

  const record = createInviteRecord({
    donorId: donor.id,
    inviteId: created && created.inviteId,
    inviteUrl: created && created.inviteUrl,
    inviteStatus: created && created.status,
    invitedAt: created && created.invitedAt,
    sharedLibraries: created && created.sharedLibraries,
    note: `Moved to ${label}`,
    recipientEmail: donor.email,
    plexEmail: donor.email,
    createdBy: 'admin',
    expiresAt: (created && created.expiresAt) || null,
  });

  const { deliveredBy, error } = await deliverInviteEmail({
    inviteId: record.id,
    providerId: id,
    created,
    sendOwnEmail: mediaServer.sendsOwnInviteEmail(id)
      ? null
      : async () => {
          if (!record.inviteUrl) {
            throw new Error(`${label} returned no invite link to email`);
          }
          const emailError = await emailInviteLink(donor, record, {
            comingFromPlex: sourceId === 'plex',
          });
          if (emailError) throw new Error(emailError);
        },
  });
  const serverEmailed = deliveredBy === 'server' && !mediaServer.sendsOwnInviteEmail(id);
  return { outcome: 'invited', emailError: error, serverEmailed };
}

function parseDonorIds(donorIds) {
  if (donorIds === undefined || donorIds === null) return null;
  if (!Array.isArray(donorIds)) {
    throw httpError(400, 'Send the members to move as a list of subscriber ids.');
  }
  return new Set(donorIds.map(Number).filter(Number.isInteger));
}

/**
 * Switches the active server to `target` and invites members who are not on
 * it yet: all of them, or only `donorIds` when given (the rest are counted
 * as skipped). Members are processed one at a time: invitation endpoints
 * should not be hammered, and Silo invitations must never be retried.
 */
async function runMove(target, { donorIds } = {}) {
  const chosen = parseDonorIds(donorIds);
  if (moveInProgress) {
    throw httpError(409, 'A member move is already running. Wait for it to finish.');
  }
  moveInProgress = true;
  try {
    const planned = await planMove(target);
    const { id, label, plan } = planned;
    const toInvite = chosen ? plan.toInvite.filter((donor) => chosen.has(donor.id)) : plan.toInvite;
    const skipped = plan.toInvite.length - toInvite.length;
    // Both catalogs are needed to match picks by title.
    await memberLibraries.ensureCatalog(id);
    await memberLibraries.ensureCatalog(otherProvider(id));

    // Switch first, so invite emails and the member portal name the new server.
    const switched = settingsStore.getMediaServerSettings().provider !== id;
    if (switched) {
      settingsStore.updateGroup('mediaServer', { provider: id });
    }

    let invited = 0;
    let reactivated = 0;
    let serverEmailed = 0;
    const failures = [];
    const emailFailures = [];
    for (const donor of toInvite) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const { outcome, emailError, serverEmailed: emailedByServer } = await inviteDonor(donor, planned);
        if (outcome === 'reactivated') reactivated += 1;
        else invited += 1;
        if (emailedByServer) serverEmailed += 1;
        if (emailError) {
          emailFailures.push({ donorId: donor.id, email: donor.email, error: emailError });
        }
      } catch (err) {
        if (err && err.plexAlreadyInvited) {
          plan.pending.push(donor);
          continue;
        }
        const error = (err && err.message) || 'Invite failed';
        logger.warn(`Failed to invite member while moving to ${label}`, { donorId: donor.id, error });
        failures.push({ donorId: donor.id, email: donor.email, error });
      }
    }

    const counts = countPlan(plan);
    const totals = {
      target: id,
      switched,
      invited,
      reactivated,
      alreadyThere: counts.alreadyThere,
      pending: counts.pending,
      skipped,
      failed: failures.length,
      emailFailed: emailFailures.length,
      serverEmailed,
    };
    logEvent('media_server.members_moved', totals);
    logger.info(`Moved members to ${label}`, totals);

    return {
      ...totals,
      label,
      counts,
      missingEmail: plan.missingEmail.map((donor) => ({ donorId: donor.id, name: donor.name || '' })),
      failures,
      emailFailures,
    };
  } finally {
    moveInProgress = false;
  }
}

module.exports = {
  previewMove,
  runMove,
};
