import fs from 'node:fs/promises';
import path from 'node:path';
import {grokAuthFile, withConfigurationSnapshot} from './configuration-transaction.mjs';

export const grokAccountId = 'grok-account';
export const grokProviderId = 'sapling-grok-account';

const issuer = 'https://auth.x.ai';
const clientId = 'b1a00492-073a-47ea-816f-4c329264a828';
export const grokAccountScope = issuer + '::' + clientId;
const defaultLifetime = 30 * 24 * 60 * 60 * 1000;
const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const parsedTime = value => typeof value === 'string' && value.length <= 80 && dateTime.test(value) ? Date.parse(value) : NaN;
const validString = value => typeof value === 'string' && value.length > 0 && value.length <= 16384 && !/[\x00-\x20\x7f]/.test(value);
const failure = (code, message) => Object.assign(new Error(message), {code, status:400});

// The Agent entry belongs to the application and survives kernel-only updates.
export async function grokAppAvailable(root) {
  try {
    const file = path.join(root,'backend/agent-runtime/capabilities.json');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 4096) return false;
    const capabilities = JSON.parse(await fs.readFile(file,'utf8'));
    return capabilities?.schemaVersion === 1 && Array.isArray(capabilities.accountEngines) && capabilities.accountEngines.includes('grok');
  } catch { return false; }
}

export async function requireGrokApp(root) {
  if (!await grokAppAvailable(root)) throw Object.assign(new Error('This application version does not support the Grok Build account engine. Update the application as well as the kernel before importing or selecting Grok.'), {code:'GROK_APP_UNSUPPORTED',status:409});
}

function readAccount(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, grokAccountScope)) return null;
  return value[grokAccountScope];
}

// Keeping only one official CLI scope and its access credential avoids copying
// a refresh token that the user's original login may rotate.
export function grokAccountCredential(document) {
  const value = readAccount(document);
  if (value?.auth_mode !== 'oidc' || value.oidc_issuer != null && value.oidc_issuer !== issuer || value.oidc_client_id != null && value.oidc_client_id !== clientId)
    throw failure('GROK_AUTH_UNSUPPORTED', 'Use the account login file created by the official Grok Build CLI.');
  const {key, user_id, create_time, expires_at, oidc_issuer, oidc_client_id} = value;
  if (!validString(key) || !validString(user_id) || !Number.isFinite(parsedTime(create_time)) || expires_at != null && !Number.isFinite(parsedTime(expires_at)))
    throw failure('INVALID_CREDENTIALS', 'The Grok Build credential file is missing valid account or expiration fields.');
  const result = {auth_mode:'oidc', key, user_id, create_time, coding_data_retention_opt_out:value.coding_data_retention_opt_out !== false};
  for (const field of ['expires_at','oidc_issuer','oidc_client_id','principal_type','principal_id','team_id','organization_id','user_blocked_reason']) {
    if (value[field] == null) continue;
    if (!validString(value[field])) throw failure('INVALID_CREDENTIALS', 'The Grok Build credential file contains invalid account fields.');
    result[field] = value[field];
  }
  if (value.team_blocked_reasons != null) {
    if (!Array.isArray(value.team_blocked_reasons) || !value.team_blocked_reasons.every(validString))
      throw failure('INVALID_CREDENTIALS', 'The Grok Build credential file contains invalid account fields.');
    result.team_blocked_reasons = value.team_blocked_reasons;
  }
  return result;
}

export function grokCredentialExpired(credential, now = Date.now()) {
  const expires = credential.expires_at ? parsedTime(credential.expires_at) : parsedTime(credential.create_time) + defaultLifetime;
  return now >= expires;
}

export async function grokAccountStatus(readFile,{allowRefreshField=false}={}) {
  try {
    const bytes = await readFile(grokAuthFile);
    if (bytes === null) return {saved:false, ready:false, expired:false, repairRequired:false};
    const auth = JSON.parse(bytes);
    const credential = grokAccountCredential(auth);
    if (!allowRefreshField && (Object.keys(auth).length !== 1 || Object.hasOwn(auth[grokAccountScope], 'refresh_token'))) throw new Error('The project credential must be access-only.');
    const expired = grokCredentialExpired(credential);
    return {saved:true, ready:!expired, expired, repairRequired:false};
  } catch {
    return {saved:true, ready:false, expired:false, repairRequired:true};
  }
}

export function grokCredentialStatus(root) {
  return withConfigurationSnapshot(root, grokAccountStatus);
}
