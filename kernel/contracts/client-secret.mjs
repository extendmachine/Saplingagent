// App-owned loopback client secret.
//
// A host app (currently the standalone Android APK) can set
// SAPLING_CLIENT_SECRET before starting the project. Other apps on the same
// device can reach 127.0.0.1 and forge Origin, Host and Sec-Fetch-* headers,
// so header checks alone cannot identify the owning WebView. When the secret is
// configured, every browser-facing loopback request must carry it as the
// `sapling_client` cookie, or present the project service token as a Bearer
// header (internal launcher and service callers). Without the variable the
// existing desktop behaviour is unchanged.
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const CLIENT_COOKIE = 'sapling_client';
const FORMAT = /^[A-Za-z0-9_-]{32,256}$/;

export function readClientSecret(env = process.env) {
  const value = env.SAPLING_CLIENT_SECRET;
  if (value === undefined || value === '') return null;
  // Fail closed: a malformed secret must not silently disable the check.
  if (!FORMAT.test(value)) throw Object.assign(new Error('SAPLING_CLIENT_SECRET must be 32-256 URL-safe characters.'), { code: 'CLIENT_SECRET_INVALID' });
  return value;
}

const same = (given, expected) => {
  const a = Buffer.from(String(given)), b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
};

export function cookieValue(header, name = CLIENT_COOKIE) {
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export function hasServiceToken(req, token) {
  return !!token && same(req.headers.authorization || '', `Bearer ${token}`);
}

export function hasClientSecret(req, secret) {
  const supplied = cookieValue(req.headers.cookie);
  return !!secret && supplied !== null && same(supplied, secret);
}

/** Throws a 401 error unless the request proves it comes from the owning app or an internal caller. */
export function requireAppClient(req, { secret, token } = {}) {
  if (!secret) return;
  if (hasClientSecret(req, secret) || hasServiceToken(req, token)) return;
  throw Object.assign(new Error('This local project only accepts requests from its own app.'), { code: 'APP_CLIENT_REQUIRED', status: 401 });
}

/** Reads the project service token on demand; an absent file yields '' so only the cookie can pass. */
export function serviceTokenReader(root) {
  const file = new URL('local-secrets/runtime/service-token', root instanceof URL ? root : new URL(`file://${root.endsWith('/') ? root : root + '/'}`));
  return () => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
}
