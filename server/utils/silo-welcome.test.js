const assert = require('node:assert/strict');
const { test } = require('node:test');

const { buildSiloWelcome, SILO_APPS } = require('./silo-welcome');

test('the Silo welcome names both features and links the official mobile apps', () => {
  const welcome = buildSiloWelcome({ serverUrl: 'https://silo.example.com' });
  assert.equal(welcome.title, 'Welcome to Silo');
  assert.match(welcome.intro, /requests and Watch Party built right in/);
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
  assert.match(welcome.signIn, /https:\/\/silo\.example\.com/);
});

test('without a server address the sign-in step does not invent one', () => {
  const welcome = buildSiloWelcome({ serverUrl: '' });
  assert.match(welcome.signIn, /server address/);
  assert.doesNotMatch(welcome.signIn, /https?:/);
});
