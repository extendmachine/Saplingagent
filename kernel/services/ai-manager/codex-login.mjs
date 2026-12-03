import http from 'node:http';
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { accountError, isRecord } from './credential-store.mjs';

const issuer = 'https://auth.openai.com';
const authorizeEndpoint = issuer + '/api/accounts/authorize';
const tokenEndpoint = issuer + '/api/accounts/oauth/token';
const keysEndpoint = issuer + '/.well-known/jwks.json';
const resource = 'https://api.openai.com/v1';
const registration = 'dynamic_agent_client';
const callbackPath = '/auth/callback';
const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const control = /[\x00-\x1f\x7f]/;
const loginLimit = 5 * 60_000;
const reconnect = () => accountError('SHARED_AI_RECONNECT', 'Reconnect this shared ChatGPT account in AI settings.', 409);
const invalid = () => accountError('SHARED_AI_LOGIN_INVALID', 'OpenAI did not return a valid ChatGPT authorization.', 502);
const unavailable = () => accountError('SHARED_AI_AUTH_UNAVAILABLE', 'OpenAI authorization is temporarily unavailable. Try again.', 503);
const denied = () => accountError('SHARED_AI_PLAN_NOT_AUTHORIZED', 'ChatGPT plan usage was not authorized for this connection.', 409);
const unusableGrant = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

const random = () => randomBytes(32).toString('base64url');
const validString = (value, limit = 16384) => typeof value === 'string' && value.length > 0 && value.length <= limit && !control.test(value);
const validToken = value => validString(value) && !/\s/.test(value);
const issuedClient = value => typeof value === 'string' && value !== registration && /^[a-zA-Z0-9._-]{3,256}$/.test(value);
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function getJSON(fetchImpl, url, options = {}) {
  let response;
  try {
    response = await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12_000) });
    const reader = response.body?.getReader();
    if (!reader) throw invalid();
    const pieces = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 128 * 1024) {
          await reader.cancel();
          throw invalid();
        }
        pieces.push(value);
      }
    } finally { reader.releaseLock(); }
    const value = JSON.parse(Buffer.concat(pieces).toString('utf8'));
    if (!isRecord(value)) throw invalid();
    if (response.ok) return value;
    const providerCode = typeof value.error === 'string' ? value.error : value.error?.code;
    if (response.status < 500 && unusableGrant.has(providerCode)) throw reconnect();
    if (response.status >= 500 || response.status === 429) throw unavailable();
    throw invalid();
  } catch (error) {
    if (typeof error.code === 'string' && error.code.startsWith('SHARED_AI_')) throw error;
    throw unavailable();
  }
}

const tokenRequest = (fetchImpl, fields) => getJSON(fetchImpl, tokenEndpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  body: new URLSearchParams({ ...fields, resource }),
});

function tokenSet(value, now, oldScopes = '') {
  const scope = value.scope ?? oldScopes;
  if (typeof scope !== 'string' || scope.length > 4096 ||
      !['chatgpt.tokens.use.direct', 'resource.invoke'].every(item => scope.split(/\s+/).includes(item))) throw denied();
  if (!validToken(value.access_token) || !validToken(value.refresh_token) ||
      !Number.isFinite(value.expires_in) || value.expires_in <= 0 || value.expires_in > 86400 ||
      (value.token_type !== undefined && String(value.token_type).toLowerCase() !== 'bearer')) throw invalid();
  const earliest = typeof value.earliest_refresh_at === 'number'
    ? value.earliest_refresh_at * 1000 : Date.parse(value.earliest_refresh_at);
  return {
    accessToken: value.access_token, refreshToken: value.refresh_token, scope,
    expiresAt: now + value.expires_in * 1000, revision: randomUUID(),
    ...(Number.isFinite(earliest) && earliest > now ? { earliestRefreshAt: earliest } : {}),
  };
}

export async function refreshCodex(account, fetchImpl, now) {
  if (!issuedClient(account.clientId) || !validToken(account.refreshToken)) throw reconnect();
  const value = await tokenRequest(fetchImpl, {
    grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.refreshToken,
  });
  return tokenSet(value, now(), account.scope);
}

async function identity(token, attempt, clientId, fetchImpl, now) {
  if (!validToken(token) || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(token)) throw invalid();
  const [first, second, third] = token.split('.');
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(first, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(second, 'base64url').toString('utf8'));
  } catch { throw invalid(); }
  if (header?.alg !== 'RS256' || !validString(header.kid, 256)) throw invalid();
  const jwks = await getJSON(fetchImpl, keysEndpoint);
  const key = Array.isArray(jwks.keys) && jwks.keys.find(item =>
    item.kid === header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig') && (!item.alg || item.alg === 'RS256'));
  let valid = false;
  if (key) try {
    valid = verify('RSA-SHA256', Buffer.from(first + '.' + second), createPublicKey({ key, format: 'jwk' }), Buffer.from(third, 'base64url'));
  } catch {}
  const seconds = now() / 1000;
  const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
  if (!valid || claims?.iss !== issuer || !audiences.includes(clientId) ||
      ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) ||
      !Number.isFinite(claims.exp) || claims.exp < seconds - 5 ||
      !Number.isFinite(claims.iat) || claims.iat > seconds + 5 ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > seconds + 5)) ||
      !same(claims.nonce, attempt.nonce) || !validString(claims.sub, 1024) ||
      (attempt.previous && claims.sub !== attempt.previous.subject)) throw invalid();
  return claims;
}

function resultPage(res, ok, status = ok ? 200 : 400) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close',
    'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(ok
    ? '<!doctype html><meta charset="utf-8"><title>Saplingagent</title><p>Sign-in completed. Return to Saplingagent.</p><p>登录成功，请返回 Saplingagent。</p>'
    : '<!doctype html><meta charset="utf-8"><title>Saplingagent</title><p>Sign-in could not be completed. Return to Saplingagent.</p><p>登录未完成，请返回 Saplingagent。</p>');
}

export function createCodexLogin({ store, fetchImpl, now }) {
  let current = { phase: 'idle' };
  let attempt;
  let completing;
  let starting;
  let closed = false;
  const snapshot = () => ({ ...current });

  function stop(authorization, force = false) {
    clearTimeout(authorization.timer);
    authorization.server.close();
    if (force) authorization.server.closeAllConnections();
  }

  async function callback(authorization, req, res) {
    let query;
    try {
      if (req.method !== 'GET' || req.headers.host !== authorization.host ||
          typeof req.url !== 'string' || !req.url.startsWith(callbackPath + '?') || req.url.length > 8192) {
        return resultPage(res, false, 404);
      }
      query = new URL(req.url, authorization.redirect).searchParams;
    } catch { return resultPage(res, false); }
    if (attempt !== authorization || current.phase !== 'pending' || query.getAll('state').length !== 1 ||
        !same(query.get('state'), authorization.state)) return resultPage(res, false);

    current = { phase: 'completing' };
    stop(authorization);
    completing = (async () => {
      const previous = authorization.previous;
      const returned = query.get('client_id');
      const clientId = previous?.clientId ?? returned;
      if (query.has('error')) throw denied();
      const code = query.get('code');
      if (query.getAll('code').length !== 1 || query.getAll('client_id').length > 1 || !validToken(code) ||
          !issuedClient(clientId) || (returned !== null && returned !== clientId)) throw invalid();
      const value = await tokenRequest(fetchImpl, {
        grant_type: 'authorization_code', client_id: clientId, code,
        code_verifier: authorization.verifier, redirect_uri: authorization.redirect,
      });
      const tokens = tokenSet(value, now());
      const claims = await identity(value.id_token, authorization, clientId, fetchImpl, now);
      const id = previous?.id ?? 'chatgpt-' + createHash('sha256').update(JSON.stringify([clientId, claims.sub])).digest('hex').slice(0, 32);
      const email = validString(claims.email, 150) ? claims.email : null;
      await store.mutate(data => {
        const index = data.accounts.findIndex(item => item.id === id);
        const label = previous?.label ?? (email ? 'ChatGPT · ' + email : 'ChatGPT · ' + id.slice(-6));
        const saved = { id, label, engine: 'codex', kind: 'chatgpt', clientId, subject: claims.sub, idToken: value.id_token, ...tokens };
        if (index < 0) data.accounts.push(saved); else data.accounts[index] = saved;
        data.defaultId ??= id;
      });
      current = { phase: 'completed', accountId: id };
      resultPage(res, true);
    })().catch(error => {
      const recognized = ['SHARED_AI_PLAN_NOT_AUTHORIZED', 'SHARED_AI_AUTH_UNAVAILABLE', 'SHARED_AI_RECONNECT'].includes(error.code);
      const safe = recognized ? error : invalid();
      current = { phase: 'failed', code: safe.code, message: safe.message };
      resultPage(res, false);
    });
    try { await completing; }
    finally { completing = null; attempt = null; }
  }

  async function begin({ id } = {}) {
    const data = await store.mutate(state => {
      if (state.hostId) return false;
      state.hostId = 'urn:uuid:' + randomUUID();
    });
    const previous = id === undefined ? null : data.accounts.find(item => item.id === id && item.kind === 'chatgpt');
    if (id !== undefined && !previous) throw accountError('SHARED_AI_ACCOUNT_NOT_FOUND', 'The shared ChatGPT account does not exist.', 404);
    if (closed) return { phase: 'cancelled' };
    const authorization = { previous, state: random(), verifier: random(), nonce: random() };
    const server = http.createServer({ maxHeaderSize: 8192, requestTimeout: 15_000, headersTimeout: 5_000 },
      (req, res) => { void callback(authorization, req, res); });
    authorization.server = server;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
      });
    } catch { throw accountError('SHARED_AI_LOGIN_UNAVAILABLE', 'The local sign-in callback could not start. Try again.', 503); }
    if (closed) {
      stop(authorization, true);
      return { phase: 'cancelled' };
    }
    authorization.host = '127.0.0.1:' + server.address().port;
    authorization.redirect = 'http://' + authorization.host + callbackPath;
    server.on('error', () => {
      if (attempt === authorization && current.phase === 'pending') {
        stop(authorization, true);
        attempt = null;
        current = { phase: 'failed', code: 'SHARED_AI_LOGIN_UNAVAILABLE', message: 'The local sign-in callback stopped. Try again.' };
      }
    });
    authorization.timer = setTimeout(() => {
      stop(authorization, true);
      if (attempt === authorization) {
        attempt = null;
        current = { phase: 'failed', code: 'SHARED_AI_LOGIN_TIMEOUT', message: 'Sign-in timed out. Try again.' };
      }
    }, loginLimit);
    authorization.timer.unref();
    attempt = authorization;
    const url = new URL(authorizeEndpoint);
    url.search = new URLSearchParams({
      client_id: previous?.clientId ?? registration, ext_agent_host_id: data.hostId,
      ...(previous ? {} : { agent_name_hint: 'Saplingagent' }),
      response_type: 'code', redirect_uri: authorization.redirect, scope: scopes, resource,
      state: authorization.state, nonce: authorization.nonce,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(authorization.verifier).digest('base64url'),
    }).toString();
    current = { phase: 'pending', authUrl: url.href };
    return snapshot();
  }

  async function start(options) {
    if (closed) throw accountError('SHARED_AI_LOGIN_UNAVAILABLE', 'The shared AI manager is shutting down.', 503);
    if (starting || current.phase === 'pending' || current.phase === 'completing') {
      throw accountError('LOGIN_BUSY', 'A shared ChatGPT sign-in is already running.', 409);
    }
    current = { phase: 'starting' };
    starting = begin(options).catch(error => {
      current = { phase: 'failed', code: error.code || 'SHARED_AI_LOGIN_UNAVAILABLE', message: 'Could not start sign-in. Try again.' };
      throw error;
    });
    try { return await starting; } finally { starting = null; }
  }

  async function cancel() {
    await starting?.catch(() => {});
    if (completing) {
      await completing;
    } else if (attempt) {
      stop(attempt, true);
      attempt = null;
      current = { phase: 'cancelled' };
    }
    return snapshot();
  }

  return { start, snapshot, cancel, async close() { closed = true; await cancel(); } };
}
