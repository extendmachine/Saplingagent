import test from 'node:test';
import assert from 'node:assert/strict';
import { cookieValue, readClientSecret, requireAppClient } from '../../../contracts/client-secret.mjs';
import { localAccess } from '../server.mjs';

const secret = 'a'.repeat(64), token = 'service-token-1234567890abcdef';
const options = { token, frontPort: 5173, managerPort: 4314, clientSecret: secret };
const request = (headers, method = 'GET') => ({ method, headers: { host: '127.0.0.1:5173', ...headers } });
const rejected = (fn, code = 'APP_CLIENT_REQUIRED') => assert.throws(fn, error => error.code === code && error.status === 401);

test('client secret is optional, validated and fails closed when malformed', () => {
  assert.equal(readClientSecret({}), null);
  assert.equal(readClientSecret({ SAPLING_CLIENT_SECRET: '' }), null);
  assert.equal(readClientSecret({ SAPLING_CLIENT_SECRET: secret }), secret);
  for (const value of ['short', 'x'.repeat(31), 'a'.repeat(40) + ';b=c', 'a'.repeat(300)])
    assert.throws(() => readClientSecret({ SAPLING_CLIENT_SECRET: value }), error => error.code === 'CLIENT_SECRET_INVALID');
  assert.equal(cookieValue('theme=dark; sapling_client=abc ; other=1'), 'abc');
  assert.equal(cookieValue('xsapling_client=abc'), null);
  // Without a configured secret nothing changes.
  requireAppClient(request({}), { secret: null, token });
});

test('a forged browser request from another local app is refused when the app secret is set', () => {
  const forged = { origin: 'http://127.0.0.1:5173', 'sec-fetch-site': 'same-origin' };
  rejected(() => localAccess(request(forged), options));
  rejected(() => localAccess(request(forged, 'POST'), options));
  rejected(() => localAccess(request({ ...forged, cookie: 'sapling_client=' + 'b'.repeat(64) }), options));
  rejected(() => localAccess(request({ authorization: 'Bearer wrong' }), options));
});

test('the owning WebView cookie and internal service token are accepted', () => {
  localAccess(request({ cookie: 'sapling_client=' + secret }), options);
  localAccess(request({ cookie: 'sapling_client=' + secret, origin: 'http://127.0.0.1:5173' }, 'POST'), options);
  localAccess(request({ authorization: 'Bearer ' + token }), options);
  localAccess(request({ authorization: 'Bearer ' + token }, 'POST'), options);
  // Existing header checks still apply on top of the secret.
  assert.throws(() => localAccess(request({ cookie: 'sapling_client=' + secret, origin: 'http://evil.example' }), options), error => error.code === 'INVALID_ORIGIN');
});

test('desktop behaviour without the secret is unchanged', () => {
  const desktop = { ...options, clientSecret: null };
  localAccess(request({}), desktop);
  localAccess(request({ origin: 'http://127.0.0.1:5173' }, 'POST'), desktop);
  assert.throws(() => localAccess(request({}, 'POST'), desktop), error => error.code === 'UNAUTHORIZED');
});
