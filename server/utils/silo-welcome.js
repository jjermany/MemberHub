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

const INTRO_FROM_PLEX =
  'We’re migrating from Plex to Silo, the new home for our movies and shows. It’s our own server, and its apps have requests and Watch Party built right in. Plex keeps working while you switch over.';
const INTRO_NEW =
  'Silo is where you’ll watch. It’s our own streaming server for our movies and shows, with apps for your phone, tablet, and TV. Requests and Watch Party are built right in.';

/**
 * True for members who had Plex access with us before: imported from Plex, a
 * linked Plex account, or a Plex invite on record. They get the "migrating"
 * welcome; everyone else is new and is told what Silo is.
 */
function comingFromPlex(donor, invites = []) {
  if (!donor) return false;
  if (donor.hadPreexistingAccess) return true;
  const accountId = String(donor.plexAccountId || '');
  if (accountId && !accountId.startsWith('silo:')) return true;
  return (Array.isArray(invites) ? invites : []).some((invite) => {
    const id = String((invite && invite.plexInviteId) || '');
    return Boolean(id) && !id.startsWith('silo-invite:');
  });
}

/**
 * `username` is the address the Silo invitation was bound to: Silo makes it
 * the account's username, and the member chooses only a password.
 * `accountCreated` switches the password line to the past tense.
 * `comingFromPlex` picks the "migrating" intro over the one for new members.
 */
function buildSiloWelcome({
  serverUrl = '',
  username = '',
  accountCreated = false,
  comingFromPlex: fromPlex = false,
} = {}) {
  const address = String(serverUrl || '').trim().replace(/\/+$/, '');
  const login = String(username || '').trim();
  return {
    title: 'Welcome to Silo',
    intro: fromPlex ? INTRO_FROM_PLEX : INTRO_NEW,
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
    signIn: {
      intro: 'Open the app, enter the server address, and sign in:',
      details: [
        { label: 'Server', value: address || 'the address we gave you' },
        { label: 'Username', value: login ? `${login} (your email)` : 'your email address' },
        {
          label: 'Password',
          value: accountCreated
            ? 'the one you chose when you created your account'
            : 'the one you choose when you create your account',
        },
      ],
      help: 'Forgot your password? Use “Forgot password” on the sign-in screen, or contact us and we’ll help.',
    },
    serverUrl: address,
  };
}

module.exports = { buildSiloWelcome, comingFromPlex, SILO_APPS, SILO_TV_APPS };
