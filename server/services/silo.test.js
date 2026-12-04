process.env.NODE_ENV = 'test';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const fetchModulePath = require.resolve('node-fetch');
const siloModulePath = path.join(__dirname, 'silo.js');
const mediaServerModulePath = path.join(__dirname, 'media-server.js');
const settingsStore = require('../state/settings');

const BASE = 'https://silo.example.com';

function jsonResponse(status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (name) => headers[String(name).toLowerCase()] || null },
    json: async () => (text ? JSON.parse(text) : {}),
    text: async () => text,
  };
}

async function withMockedFetch(mockImpl, run) {
  require('node-fetch');
  const originalFetch = require.cache[fetchModulePath].exports;
  require.cache[fetchModulePath].exports = mockImpl;
  delete require.cache[siloModulePath];
  delete require.cache[mediaServerModulePath];
  const silo = require('./silo');
  try {
    return await run(silo);
  } finally {
    delete require.cache[siloModulePath];
    delete require.cache[mediaServerModulePath];
    require.cache[fetchModulePath].exports = originalFetch;
  }
}

beforeEach(() => {
  settingsStore.updateGroup('silo', {
    baseUrl: `${BASE}/`,
    apiKey: 'sa_test',
    libraryIds: '1, 2',
    revokeMode: 'disable',
  });
  settingsStore.updateGroup('mediaServer', { provider: 'plex' });
});

test('silo settings normalize URL, library ids and enum values', () => {
  const normalized = settingsStore.updateGroup('silo', {
    baseUrl: 'https://silo.example.com///',
    libraryIds: ' 3 ,, 4 ',
    revokeMode: 'nuke',
  });
  assert.equal(normalized.baseUrl, 'https://silo.example.com');
  assert.equal(normalized.libraryIds, '3,4');
  assert.equal(normalized.revokeMode, 'disable');
  assert.equal(settingsStore.updateGroup('mediaServer', { provider: 'emby' }).provider, 'plex');
});

test('createInvite creates a native invitation bound to the email', async () => {
  const calls = [];
  await withMockedFetch(async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [], page: { has_more: false } });
    }
    if (url === `${BASE}/api/v2/admin/invitations`) {
      return jsonResponse(201, {
        invitation: { id: '42', status: 'pending', created_at: '2026-12-03T00:00:00.000Z', library_ids: ['1', '2'] },
        claim_url: `${BASE}/invite#tok`,
        delivery_status: 'not_configured',
      });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    const result = await silo.createInvite({ email: 'Member@Example.com' });
    assert.equal(result.inviteId, 'silo-invite:42');
    assert.equal(result.inviteUrl, `${BASE}/invite#tok`);
    assert.equal(result.status, 'pending');
  });

  const lookup = calls[0];
  assert.match(lookup.url, /identity=Member%40Example\.com/);
  assert.equal(lookup.options.headers.Authorization, 'Bearer sa_test');
  const create = calls[1];
  assert.equal(create.options.method, 'POST');
  assert.deepEqual(JSON.parse(create.options.body), {
    email: 'Member@Example.com',
    role: 'user',
    library_ids: ['1', '2'],
  });
});

test('createInvite re-enables a disabled existing account instead of inviting', async () => {
  const calls = [];
  await withMockedFetch(async (url, options = {}) => {
    calls.push({ url, method: options.method, headers: options.headers, body: options.body });
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, {
        items: [{ id: '7', email: 'm@example.com', username: 'm', enabled: false, role: 'user' }],
      });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      return jsonResponse(
        200,
        { id: '7', email: 'm@example.com', enabled: false, role: 'user' },
        { etag: '"v1"' }
      );
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'PUT') {
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const result = await silo.createInvite({ email: 'm@example.com' });
    assert.equal(result.existingAccount, true);
    assert.equal(result.reactivated, true);
    assert.equal(result.inviteUrl, `${BASE}/`);
  });
  const put = calls.find((call) => call.method === 'PUT');
  assert.equal(put.headers['If-Match'], '"v1"');
  assert.deepEqual(JSON.parse(put.body), { enabled: true });
  assert.ok(!calls.some((call) => call.url.endsWith('/admin/invitations')));
});

test('createInvite refuses to touch administrator accounts', async () => {
  await withMockedFetch(async (url) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, {
        items: [{ id: '1', email: 'owner@example.com', enabled: true, role: 'admin', is_owner: true }],
      });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    await assert.rejects(silo.createInvite({ email: 'owner@example.com' }), /administrator/);
  });
});

test('revokeUser matches by email, never by a stored Plex account id', async () => {
  const calls = [];
  await withMockedFetch(async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    if (url.startsWith(`${BASE}/api/v2/admin/users?`) && url.includes('identity=plex%40example.com')) {
      return jsonResponse(200, { items: [] });
    }
    if (url.startsWith(`${BASE}/api/v2/admin/users?`) && url.includes('identity=billing%40example.com')) {
      return jsonResponse(200, { items: [{ id: '9', email: 'billing@example.com', enabled: true, role: 'user' }] });
    }
    if (url === `${BASE}/api/v2/admin/users/9` && options.method === 'GET') {
      return jsonResponse(200, { id: '9', enabled: true, role: 'user' }, { etag: 'W/"e"' });
    }
    if (url === `${BASE}/api/v2/admin/users/9` && options.method === 'PUT') {
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const result = await silo.revokeUser({
      plexAccountId: '9',
      email: 'plex@example.com',
      emails: ['plex@example.com', 'billing@example.com'],
    });
    assert.equal(result.success, true);
    assert.equal(result.shareId, 'silo:9');
    assert.equal(result.mode, 'disable');
  });
  // The raw Plex id "9" must not be looked up directly as a Silo user id.
  assert.ok(
    calls.findIndex((c) => c.url.endsWith('/admin/users/9')) >
      calls.findIndex((c) => c.url.includes('identity=billing'))
  );
});

test('revokeUser deletes the account when configured to', async () => {
  settingsStore.updateGroup('silo', { revokeMode: 'delete' });
  const methods = [];
  await withMockedFetch(async (url, options = {}) => {
    methods.push(`${options.method || 'GET'} ${url.replace(BASE, '')}`);
    if (url.includes('identity=')) {
      return jsonResponse(200, { items: [{ id: '5', email: 'a@example.com', enabled: true, role: 'user' }] });
    }
    if (url.endsWith('/admin/users/5') && options.method === 'GET') {
      return jsonResponse(200, { id: '5', enabled: true, role: 'user' }, { etag: '"x"' });
    }
    if (url.endsWith('/admin/users/5') && options.method === 'DELETE') {
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const result = await silo.revokeUser({ email: 'a@example.com' });
    assert.equal(result.success, true);
    assert.equal(result.mode, 'delete');
  });
  assert.ok(methods.includes('DELETE /api/v2/admin/users/5'));
});

test('getCurrentPlexShares maps enabled members and pending invitations', async () => {
  await withMockedFetch(async (url) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, {
        items: [
          { id: '1', email: 'owner@example.com', enabled: true, role: 'admin', is_owner: true },
          { id: '2', email: 'on@example.com', username: 'on', enabled: true, role: 'user' },
          { id: '3', email: 'off@example.com', enabled: false, role: 'user' },
        ],
        page: { has_more: false },
      });
    }
    if (url.startsWith(`${BASE}/api/v2/admin/invitations?`)) {
      return jsonResponse(200, {
        items: [
          { id: '10', status: 'pending', email: 'invited@example.com' },
          { id: '11', status: 'accepted', email: 'on@example.com' },
        ],
      });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    const { success, shares } = await silo.getCurrentPlexShares();
    assert.equal(success, true);
    assert.deepEqual(
      shares.map((share) => [share.id, share.pending]),
      [
        ['silo:2', false],
        ['invitation:10', true],
      ]
    );
    assert.equal(
      silo.checkDonorHasPlexShare({ email: 'ON@example.com', plexAccountId: '2' }, shares),
      true
    );
    // A Plex account id equal to a Silo id must not count as a match.
    assert.equal(
      silo.checkDonorHasPlexShare({ email: 'other@example.com', plexAccountId: 'silo:2' }, shares),
      false
    );
  });
});

test('verifyConnection reports libraries and ignores the retired library setting', async () => {
  const mock = async (url) => {
    if (url === `${BASE}/api/v2/system/info`) {
      return jsonResponse(200, { server_version: '0.9.0', api_major: 2 });
    }
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [] });
    }
    if (url === `${BASE}/api/v2/libraries`) {
      return jsonResponse(200, { items: [{ id: '1', name: 'Movies', type: 'movie', enabled: true }] });
    }
    throw new Error(`unexpected ${url}`);
  };
  await withMockedFetch(mock, async (silo) => {
    // The old "libraries for new members" setting can no longer be edited, so a
    // stale id in it must not fail the connection test.
    await silo.verifyConnection();
    const result = await silo.verifyConnection({ libraryIds: '1' });
    assert.match(result.message, /Silo 0\.9\.0/);
    assert.deepEqual(result.libraries, [{ id: '1', title: 'Movies', type: 'movie', enabled: true }]);
  });
});

test('a rejected API key produces an actionable error', async () => {
  await withMockedFetch(async () => jsonResponse(401, { title: 'Unauthorized' }), async (silo) => {
    await assert.rejects(silo.listUsers(), /rejected the API key/);
  });
});

test('media-server dispatcher follows the selected provider', async () => {
  await withMockedFetch(async (url) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [{ id: '4', email: 'x@example.com', enabled: true, role: 'user' }] });
    }
    throw new Error(`unexpected ${url}`);
  }, async () => {
    const mediaServer = require('./media-server');
    assert.equal(mediaServer.getProviderId(), 'plex');
    assert.equal(mediaServer.requiresAccountLink(), true);

    settingsStore.updateGroup('mediaServer', { provider: 'silo' });
    assert.equal(mediaServer.getProviderId(), 'silo');
    assert.equal(mediaServer.requiresAccountLink(), false);
    assert.equal(mediaServer.isConfigured(), true);
    assert.deepEqual(mediaServer.getProviderInfo(), {
      id: 'silo',
      label: 'Silo',
      appUrl: `${BASE}/`,
    });
    const users = await mediaServer.listUsers();
    assert.equal(users[0].id, 'silo:4');
  });
});

test('cancelInvite only sends Silo-created invite ids to Silo', async () => {
  const urls = [];
  await withMockedFetch(async (url, options = {}) => {
    urls.push(`${options.method} ${url}`);
    return jsonResponse(204);
  }, async (silo) => {
    assert.deepEqual(await silo.cancelInvite('42'), {
      success: false,
      reason: 'Invite was not created on Silo',
    });
    assert.deepEqual(await silo.cancelInvite('silo-invite:42'), { success: true });
  });
  assert.deepEqual(urls, [`DELETE ${BASE}/api/v2/admin/invitations/42`]);
});

test('listUsers hides disabled and administrator accounts so revoked members get re-enabled', async () => {
  await withMockedFetch(async (url) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, {
        items: [
          { id: '1', email: 'admin@example.com', enabled: true, role: 'admin' },
          { id: '2', email: 'revoked@example.com', enabled: false, role: 'user' },
          { id: '3', email: 'active@example.com', enabled: true, role: 'user' },
        ],
      });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    const users = await silo.listUsers();
    assert.deepEqual(users.map((u) => u.email), ['active@example.com']);
  });
});

test('identity lookup ignores loose matches from the server', async () => {
  await withMockedFetch(async (url) => {
    if (url.includes('identity=')) {
      return jsonResponse(200, {
        items: [{ id: '8', email: 'ann.other@example.com', username: 'ann', enabled: true, role: 'user' }],
      });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    const result = await silo.revokeUser({ email: 'ann@example.com' });
    assert.equal(result.success, false);
    assert.match(result.reason, /No Silo account matches/);
  });
});

function memberUser(overrides = {}) {
  return { id: '7', email: 'm@example.com', username: 'm', enabled: true, role: 'user', ...overrides };
}

test('createInvite sends the libraries it is given instead of the settings default', async () => {
  let body;
  await withMockedFetch(async (url, options = {}) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [] });
    }
    if (url === `${BASE}/api/v2/admin/invitations`) {
      body = JSON.parse(options.body);
      return jsonResponse(201, { invitation: { id: '5' }, claim_url: `${BASE}/invite#x` });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    await silo.createInvite({ email: 'm@example.com', libraryIds: ['lib_a', 'lib_c'] });
  });
  assert.deepEqual(body.library_ids, ['lib_a', 'lib_c']);
});

test('createInvite applies picked libraries to an existing account', async () => {
  const puts = [];
  await withMockedFetch(async (url, options = {}) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [memberUser({ enabled: false })] });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      const enabled = puts.some((put) => put.enabled === true);
      return jsonResponse(200, memberUser({ enabled }), { etag: `"v${puts.length}"` });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'PUT') {
      puts.push(JSON.parse(options.body));
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const result = await silo.createInvite({ email: 'm@example.com', libraryIds: ['lib_a'] });
    assert.equal(result.existingAccount, true);
  });
  assert.deepEqual(puts, [{ enabled: true }, { library_ids: ['lib_a'] }]);
});

test('setUserLibraries sends If-Match and retries once on a stale ETag', async () => {
  const puts = [];
  await withMockedFetch(async (url, options = {}) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [memberUser()] });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      return jsonResponse(200, memberUser(), { etag: `"v${puts.length}"` });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'PUT') {
      puts.push({ etag: options.headers['If-Match'], body: JSON.parse(options.body) });
      return jsonResponse(puts.length === 1 ? 412 : 204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const result = await silo.setUserLibraries({ email: 'm@example.com' }, ['lib_b']);
    assert.equal(result.success, true);
  });
  assert.deepEqual(puts, [
    { etag: '"v0"', body: { library_ids: ['lib_b'] } },
    { etag: '"v1"', body: { library_ids: ['lib_b'] } },
  ]);
});

test('setUserLibraries refuses administrator accounts and reports a missing account', async () => {
  await withMockedFetch(async (url, options = {}) => {
    if (url.includes('identity=admin%40example.com')) {
      return jsonResponse(200, { items: [memberUser({ email: 'admin@example.com', role: 'admin' })] });
    }
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [] });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      return jsonResponse(200, memberUser({ email: 'admin@example.com', role: 'admin' }), { etag: '"v"' });
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    const admin = await silo.setUserLibraries({ email: 'admin@example.com' }, ['lib_a']);
    assert.equal(admin.success, false);
    assert.equal(admin.notManaged, true);
    const missing = await silo.setUserLibraries({ email: 'nobody@example.com' }, ['lib_a']);
    assert.equal(missing.success, false);
    assert.equal(missing.notFound, true);
  });
});

test('getUserLibraries falls back to the effective policy', async () => {
  let user = memberUser({ library_ids: ['lib_a'] });
  await withMockedFetch(async (url, options = {}) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [memberUser()] });
    }
    if (url === `${BASE}/api/v2/admin/users/7`) {
      return jsonResponse(200, user, { etag: '"v"' });
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    assert.deepEqual(await silo.getUserLibraries({ email: 'm@example.com' }), ['lib_a']);
    user = memberUser({ library_ids: null, effective_policy: { library_ids: ['lib_b'] } });
    assert.deepEqual(await silo.getUserLibraries({ email: 'm@example.com' }), ['lib_b']);
    user = memberUser({ library_ids: null, effective_policy: { library_ids: null } });
    assert.equal(await silo.getUserLibraries({ email: 'm@example.com' }), null);
  });
});

test('listLibraries returns id, title and type', async () => {
  await withMockedFetch(async (url) => {
    if (url === `${BASE}/api/v2/libraries`) {
      return jsonResponse(200, { items: [{ id: 3, name: 'Movies', type: 'movies' }, { id: 4 }] });
    }
    throw new Error(`unexpected ${url}`);
  }, async (silo) => {
    assert.deepEqual(await silo.listLibraries(), [
      { id: '3', title: 'Movies', type: 'movies' },
      { id: '4', title: 'Library 4', type: undefined },
    ]);
  });
});

test('only Silo can change libraries after the invite', () => {
  const mediaServer = require('./media-server');
  assert.equal(mediaServer.canChangeLibrariesLater('silo'), true);
  assert.equal(mediaServer.canChangeLibrariesLater('plex'), false);
});

test('createInvite keeps an existing account’s libraries when asked to', async () => {
  const puts = [];
  await withMockedFetch(async (url, options = {}) => {
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [memberUser({ enabled: false })] });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      return jsonResponse(200, memberUser({ enabled: false }), { etag: '"v"' });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'PUT') {
      puts.push(JSON.parse(options.body));
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    await silo.createInvite({ email: 'm@example.com', libraryIds: ['lib_a'], keepAccountLibraries: true });
  });
  assert.deepEqual(puts, [{ enabled: true }]);
});

test('library ids deleted from Silo are dropped before inviting or updating', async () => {
  let inviteBody;
  const puts = [];
  await withMockedFetch(async (url, options = {}) => {
    if (url === `${BASE}/api/v2/libraries`) {
      return jsonResponse(200, { items: [{ id: 'lib_a', name: 'Movies' }] });
    }
    if (url.includes('identity=new%40example.com')) {
      return jsonResponse(200, { items: [] });
    }
    if (url.startsWith(`${BASE}/api/v2/admin/users?`)) {
      return jsonResponse(200, { items: [memberUser()] });
    }
    if (url === `${BASE}/api/v2/admin/invitations`) {
      inviteBody = JSON.parse(options.body);
      return jsonResponse(201, { invitation: { id: '9' }, claim_url: `${BASE}/c` });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'GET') {
      return jsonResponse(200, memberUser(), { etag: '"v"' });
    }
    if (url === `${BASE}/api/v2/admin/users/7` && options.method === 'PUT') {
      puts.push(JSON.parse(options.body));
      return jsonResponse(204);
    }
    throw new Error(`unexpected ${options.method} ${url}`);
  }, async (silo) => {
    await silo.createInvite({ email: 'new@example.com', libraryIds: ['lib_a', 'lib_gone'] });
    await silo.setUserLibraries({ email: 'm@example.com' }, ['lib_gone', 'lib_a']);
    const none = await silo.setUserLibraries({ email: 'm@example.com' }, ['lib_gone']);
    assert.equal(none.success, false);
  });
  assert.deepEqual(inviteBody.library_ids, ['lib_a']);
  assert.deepEqual(puts, [{ library_ids: ['lib_a'] }]);
});

test('getInvitation reads the invitation status', async () => {
  await withMockedFetch(async (url, options = {}) => {
    assert.equal(url, `${BASE}/api/v2/admin/invitations/42`);
    assert.equal(options.method, 'GET');
    return jsonResponse(200, {
      id: '42',
      status: 'pending',
      expires_at: '2026-12-10T00:00:00.000Z',
      email: 'm@example.com',
    });
  }, async (silo) => {
    assert.deepEqual(await silo.getInvitation('silo-invite:42'), {
      status: 'pending',
      expiresAt: '2026-12-10T00:00:00.000Z',
      email: 'm@example.com',
    });
  });
});

test('getInvitation does not guess a missing status', async () => {
  await withMockedFetch(async () => jsonResponse(200, { id: '42', email: 'm@example.com' }), async (silo) => {
    const result = await silo.getInvitation('silo-invite:42');
    assert.equal(result.status, null);
  });
});

test('getInvitation returns null when the invitation is gone', async () => {
  await withMockedFetch(async () => jsonResponse(404, { title: 'Not Found', status: 404 }), async (silo) => {
    assert.equal(await silo.getInvitation('silo-invite:42'), null);
  });
});

test('getInvitation throws when Silo errors', async () => {
  await withMockedFetch(async () => jsonResponse(503, { title: 'Unavailable' }), async (silo) => {
    await assert.rejects(() => silo.getInvitation('silo-invite:42'), /503/);
  });
});

test('resendInvite returns the new link and delivery status', async () => {
  const calls = [];
  await withMockedFetch(async (url, options = {}) => {
    calls.push({ url, options });
    return jsonResponse(201, {
      invitation: { id: '42', status: 'pending', expires_at: '2026-12-17T00:00:00.000Z' },
      claim_url: `${BASE}/invite#new`,
      delivery_status: 'sent',
    });
  }, async (silo) => {
    const result = await silo.resendInvite('silo-invite:42');
    assert.equal(result.inviteUrl, `${BASE}/invite#new`);
    assert.equal(result.deliveryStatus, 'sent');
    assert.equal(result.expiresAt, '2026-12-17T00:00:00.000Z');
    assert.equal(result.hasClaimLink, true);
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/api/v2/admin/invitations/42/resend`);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal('delivery' in JSON.parse(calls[0].options.body), false);
});

test('resendInvite flags a response without a claim link', async () => {
  await withMockedFetch(async () => jsonResponse(201, {
    invitation: { id: '42', status: 'pending' },
    delivery_status: 'sent',
  }), async (silo) => {
    const result = await silo.resendInvite('silo-invite:42');
    assert.equal(result.hasClaimLink, false);
    assert.equal(result.inviteUrl, `${BASE}/`);
  });
});
