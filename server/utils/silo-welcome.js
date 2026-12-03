'use strict';

/**
 * The "Welcome to Silo" content shown to members when Silo is the active
 * server: in the invite email (services/email.js) and on the member portal
 * (routes/customer.js). One source, so both say the same thing.
 *
 * The app links are the official Silo Media L.L.C. store listings, kept here
 * rather than in settings; update them here if they change.
 */

const SILO_APPS = [
  {
    store: 'App Store',
    devices: 'iPhone and iPad',
    url: 'https://apps.apple.com/us/app/silo-media-player/id6784878771',
  },
  {
    store: 'Google Play',
    devices: 'Android',
    url: 'https://play.google.com/store/apps/details?id=org.siloserver.silo',
  },
];

// TVs: how to find the app on each, plus a store link where we have one.
// Add a `url` here when a store page is available.
const SILO_TV_APPS = [
  {
    device: 'Apple TV',
    store: 'App Store',
    search: 'Silo Media Player',
    url: 'https://apps.apple.com/us/app/silo-media-player/id6784878771',
  },
  {
    device: 'Android TV and Google TV',
    store: 'Play Store',
    search: 'Silo',
    url: 'https://play.google.com/store/apps/details?id=org.siloserver.silo',
  },
  {
    device: 'Roku',
    store: 'Roku Channel Store',
    search: 'Silo Media Player',
    url: 'https://channelstore.roku.com/details/3870f32c3519de21064dfb40bd9c5e4d:290595e8fc2f8a2e115eb24059e53eee/silo-media-player',
  },
  {
    device: 'Fire TV',
    store: 'Amazon Appstore',
    search: 'Silo Media Player',
    url: 'https://www.amazon.com/Silo-Media-Player/dp/B0HSQRZ55N',
  },
];

function buildSiloWelcome({ serverUrl = '' } = {}) {
  const address = String(serverUrl || '').trim().replace(/\/+$/, '');
  return {
    title: 'Welcome to Silo',
    intro: 'Silo is our new media server, with apps that have requests and Watch Party built right in.',
    features: [
      {
        title: 'Request what’s missing',
        text: 'Find a movie or show in Discover and tap Request. You can follow it until it’s ready to watch.',
      },
      {
        title: 'Watch Party',
        text: 'Start a Watch Party, invite friends, and everyone’s playback stays in sync.',
      },
    ],
    apps: SILO_APPS.map((app) => ({ ...app })),
    tv: SILO_TV_APPS.map((tv) => ({
      ...tv,
      text: `${tv.device}: search “${tv.search}” in the ${tv.store}.`,
    })),
    signIn: address
      ? `Open the app, enter ${address}, and sign in with your Silo username or email and password.`
      : 'Open the app, enter the server address we gave you, and sign in with your Silo username or email and password.',
    serverUrl: address,
  };
}

module.exports = { buildSiloWelcome, SILO_APPS, SILO_TV_APPS };
