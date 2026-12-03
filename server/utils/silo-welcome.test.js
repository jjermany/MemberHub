const assert = require('node:assert/strict');
const { test } = require('node:test');

const { buildSiloWelcome, SILO_APPS, comingFromPlex } = require('./silo-welcome');

test('the Silo welcome names both features and links the official mobile apps', () => {
  const welcome = buildSiloWelcome({ serverUrl: 'https://silo.example.com', comingFromPlex: true });
  assert.equal(welcome.title, 'Welcome to Silo');
  assert.equal(
    welcome.intro,
    'We’re migrating from Plex to Silo, the new home for our movies and shows. It’s our own server, and its apps have requests and Watch Party built right in. Plex keeps working while you switch over.'
  );
  assert.deepEqual(welcome.features.map((f) => f.title), ['Request what’s missing', 'Watch Party']);
  assert.deepEqual(
    welcome.apps.map((app) => app.url),
    [
      'https://apps.apple.com/us/app/silo-media-player/id6784878771',
      'https://play.google.com/store/apps/details?id=org.siloserver.silo',
    ]
  );
  assert.equal(SILO_APPS.length, 2);
  assert.deepEqual(
    welcome.tv.map((tv) => [tv.device, tv.store, tv.search]),
    [
      ['Apple TV', 'App Store', 'Silo Media Player'],
      ['Android TV and Google TV', 'Play Store', 'Silo'],
      ['Roku', 'Roku Channel Store', 'Silo Media Player'],
      ['Fire TV', 'Amazon Appstore', 'Silo Media Player'],
    ]
  );
  assert.equal(welcome.tv[3].url, 'https://www.amazon.com/Silo-Media-Player/dp/B0HSQRZ55N');
  assert.equal(welcome.tv[0].url, 'https://apps.apple.com/us/app/silo-media-player/id6784878771');
  assert.match(welcome.tv[2].text, /^Roku: search “Silo Media Player” in the Roku Channel Store\.$/);
  assert.equal(welcome.tv[2].url, 'https://channelstore.roku.com/details/3870f32c3519de21064dfb40bd9c5e4d:290595e8fc2f8a2e115eb24059e53eee/silo-media-player');
});

test('the sign-in step lists the server, the member’s username, and how passwords work', () => {
  const welcome = buildSiloWelcome({ serverUrl: 'https://silo.example.com/', username: 'jo@example.com' });
  assert.match(welcome.signIn.intro, /Open the app/);
  assert.deepEqual(welcome.signIn.details, [
    { label: 'Server', value: 'https://silo.example.com' },
    { label: 'Username', value: 'jo@example.com (your email)' },
    { label: 'Password', value: 'the one you choose when you create your account' },
  ]);
  assert.match(welcome.signIn.help, /Forgot password/);
});

test('once the account exists the password line is in the past tense', () => {
  const welcome = buildSiloWelcome({ serverUrl: 'https://silo.example.com', username: 'jo@example.com', accountCreated: true });
  assert.equal(welcome.signIn.details[2].value, 'the one you chose when you created your account');
});

test('without a server address or username the sign-in step does not invent them', () => {
  const welcome = buildSiloWelcome({ serverUrl: '' });
  assert.equal(welcome.signIn.details[0].value, 'the address we gave you');
  assert.equal(welcome.signIn.details[1].value, 'your email address');
});

test('someone new to the server is told what Silo is, not that they are migrating', () => {
  const welcome = buildSiloWelcome({ serverUrl: 'https://silo.example.com' });
  assert.equal(
    welcome.intro,
    'Silo is where you’ll watch. It’s our own streaming server for our movies and shows, with apps for your phone, tablet, and TV. Requests and Watch Party are built right in.'
  );
});

test('members count as coming from Plex when they had Plex access before', () => {
  const plexInvite = { plexInviteId: 'abc123', revokedAt: null };
  const siloInvite = { plexInviteId: 'silo-invite:4' };
  assert.equal(comingFromPlex({ hadPreexistingAccess: true }, []), true);
  assert.equal(comingFromPlex({ plexAccountId: '12345' }, []), true);
  assert.equal(comingFromPlex({}, [siloInvite, plexInvite]), true);
  assert.equal(comingFromPlex({ plexAccountId: 'silo:7' }, [siloInvite]), false);
  assert.equal(comingFromPlex({}, [{ plexInviteId: null }]), false);
  assert.equal(comingFromPlex(null, []), false);
});
