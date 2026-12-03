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

function getProviderId() {
  const { provider } = getMediaServerSettings();
  return provider === 'silo' ? 'silo' : 'plex';
}

function getProvider() {
  return getProviderId() === 'silo' ? silo : plex;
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
  cancelInvite: dispatch('cancelInvite'),
  listUsers: dispatch('listUsers'),
  getCurrentPlexShares: dispatch('getCurrentPlexShares'),
  revokeUser: dispatch('revokeUser'),
  checkDonorHasPlexShare: dispatch('checkDonorHasPlexShare'),
  // Silo needs no account linking: invites go to the member's email.
  requiresAccountLink: () => getProviderId() === 'plex',
  // Plex-only helpers that remain available to Plex-specific code paths.
  listSharedServerMembers: (...args) => plex.listSharedServerMembers(...args),
};
