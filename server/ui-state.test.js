const assert = require('node:assert/strict');
const { test } = require('node:test');
const { getMemberNextStep, getSubscriberAttention } = require('../public/ui-state');
const now = Date.parse('2026-10-19T12:00:00Z');
const ready = { hasPassword: true, emailVerified: true, plexLinked: true, status: 'active' };
test('member guidance prioritizes setup without inferring Plex acceptance', () => {
  assert.equal(getMemberNextStep({ donor: ready }, now).key, 'ready');
  assert.equal(getMemberNextStep({ donor: { ...ready, emailVerified: false } }, now).key, 'verify');
  assert.equal(getMemberNextStep({ donor: { ...ready, hasPassword: false, emailVerified: false } }, now).key, 'verify');
  assert.equal(getMemberNextStep({ donor: { ...ready, hasPassword: false } }, now).target, 'settings');
  assert.equal(getMemberNextStep({ donor: { ...ready, plexLinked: false } }, now).key, 'connect');
  assert.equal(getMemberNextStep({ donor: { ...ready, plexRequiresRelink: true } }, now).key, 'relink');
  assert.equal(getMemberNextStep({ donor: ready, invite: { inviteUrl: 'referral-link' } }, now).key, 'ready');
});
test('trial guidance handles boundaries, invalid dates, paid upgrades, and courtesy', () => {
  const trial = { ...ready, status: 'trial', accessExpiresAt: new Date(now + 86400000).toISOString() };
  assert.equal(getMemberNextStep({ donor: trial }, now).key, 'expiring');
  assert.equal(getMemberNextStep({ donor: { ...trial, accessExpiresAt: new Date(now).toISOString() } }, now).key, 'restore');
  assert.equal(getMemberNextStep({ donor: { ...trial, status: 'active' } }, now).key, 'ready');
  assert.equal(getMemberNextStep({ donor: { ...trial, courtesyAccess: true } }, now).key, 'ready');
  assert.equal(getMemberNextStep({ donor: { ...trial, accessExpiresAt: 'invalid' } }, now).key, 'ready');
});
test('courtesy grants remain independent of recorded billing status', () => {
  const donor = { ...ready, status: 'cancelled', courtesyAccess: true };
  assert.equal(getMemberNextStep({ donor }, now).key, 'ready');
  assert.deepEqual(getSubscriberAttention(donor, now), []);
  assert.equal(getMemberNextStep({ donor: ready, paypal: { refreshError: 'unavailable' } }, now).key, 'billing');
});
test('member guidance sends members who must pick libraries to the library step', () => {
  const libraries = { needsChoice: true, canChangeLater: true };
  const next = getMemberNextStep({ donor: ready, libraries }, now);
  assert.equal(next.key, 'libraries');
  assert.equal(next.target, 'libraries');
  assert.equal(next.tone, 'info');
  assert.equal(next.title, 'Choose your libraries');
  assert.equal(next.label, 'Choose libraries');
  assert.match(next.copy, /Your invite is created as soon as you choose\./);
  // Account and connection steps still come first.
  assert.equal(getMemberNextStep({ donor: { ...ready, emailVerified: false }, libraries }, now).key, 'verify');
  assert.equal(getMemberNextStep({ donor: { ...ready, hasPassword: false }, libraries }, now).key, 'password');
  assert.equal(getMemberNextStep({ donor: { ...ready, plexLinked: false }, libraries }, now).key, 'connect');
  // Before activation, and no longer once picks are saved.
  assert.equal(getMemberNextStep({ donor: { ...ready, status: 'pending' }, libraries }, now).key, 'libraries');
  assert.equal(getMemberNextStep({ donor: ready, libraries: { needsChoice: false } }, now).key, 'ready');
  assert.equal(getMemberNextStep({ donor: ready, libraries: null }, now).key, 'ready');
});
test('admin review flags known facts and does not infer a missing Plex share', () => {
  assert.deepEqual(getSubscriberAttention({ ...ready, plexShared: false }, now), []);
  const notes = getSubscriberAttention({ ...ready, hasPassword: false, needsPlexInvite: true, paypalRefreshError: 'failure' }, now);
  assert.deepEqual(notes.map(note => note.category), ['billing', 'plex', 'setup']);
  assert.ok(notes[0].rank > notes[1].rank);
});
