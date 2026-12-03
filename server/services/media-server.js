'use strict';

/**
 * Media server dispatcher.
 *
 * Routes call this module instead of a specific provider. The admin chooses
 * the active provider (Plex or Silo) under Integrations → Media server; every
 * call is dispatched at call time so switching providers takes effect without
 * a restart.
 *
 * Provider functions are looked up on the provider module at call time (not
 * captured at require time) so tests that replace `plexService.fn` keep
 * working.
 */

const plex = require('./plex');
const silo = require('./silo');
const { getMediaServerSettings, getMediaServerInfo } = require('../state/settings');

const PROVIDERS = { plex, silo };

function getProviderId() {
  const { provider } = getMediaServerSettings();
  return provider === 'silo' ? 'silo' : 'plex';
}

/** The provider module for an id ('plex' or 'silo'), or null. */
function getProviderById(id) {
  return PROVIDERS[id] || null;
}

function getProvider() {
  return PROVIDERS[getProviderId()];
}

function dispatch(name) {
  return (...args) => {
    const provider = getProvider();
    if (typeof provider[name] !== 'function') {
      throw new Error(`${getMediaServerInfo().label} does not support ${name}`);
    }
    return provider[name](...args);
  };
}

module.exports = {
  getProviderId,
  getProviderInfo: getMediaServerInfo,
  isConfigured: dispatch('isConfigured'),
  createInvite: dispatch('createInvite'),
  // An invite is cancelled on the server that created it, whichever provider
  // is active now.
  cancelInvite: (inviteId, ...rest) =>
    silo.isSiloInviteId(String(inviteId || ''))
      ? silo.cancelInvite(inviteId, ...rest)
      : plex.cancelInvite(inviteId, ...rest),
  listUsers: dispatch('listUsers'),
  getCurrentPlexShares: dispatch('getCurrentPlexShares'),
  revokeUser: dispatch('revokeUser'),
  checkDonorHasPlexShare: dispatch('checkDonorHasPlexShare'),
  getProviderById,
  // Silo needs no account linking: invites go to the member's email.
  requiresAccountLink: () => getProviderId() === 'plex',
  // Plex emails its own invitations; Silo returns a claim link that Member
  // Hub must deliver.
  sendsOwnInviteEmail: (id = getProviderId()) => id === 'plex',
  // Silo accepts library changes on an existing account; Plex members choose
  // their libraries once, when the invite is created.
  canChangeLibrariesLater: (id = getProviderId()) => id === 'silo',
  // Plex-only helpers that remain available to Plex-specific code paths.
  listSharedServerMembers: (...args) => plex.listSharedServerMembers(...args),
};
