import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const defaults = {codex:'.codex/auth.json',grok:'.grok/auth.json',claude:'.claude/settings.json'};
const maxBytes = 32 * 1024;
const issue = (code,message,status=400) => Object.assign(new Error(message),{code,status});
const invalid = () => issue('INVALID_CREDENTIAL_SOURCE','Choose the default provider file or enter an absolute local JSON path.');

export function validCredentialSource(source) {
  if (!source || Array.isArray(source) || typeof source !== 'object') return false;
  if (source.type === 'local') return Object.keys(source).length === 1;
  return source.type === 'path' && Object.keys(source).length === 2 &&
    typeof source.path === 'string' && source.path.length <= 4096 &&
    !/[\x00-\x1f\x7f]/.test(source.path) && path.isAbsolute(source.path) &&
    (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(source.path));
}

export function credentialSourcePath(engine,source,{home=os.homedir()}={}) {
  if (!Object.hasOwn(defaults,engine) || !validCredentialSource(source)) throw invalid();
  return source.type === 'local' ? path.join(home,defaults[engine]) : path.normalize(source.path);
}

export async function readCredentialSource(engine,source,options) {
  const file=credentialSourcePath(engine,source,options);
  let handle;
  try {
    const info=await fs.stat(file);
    if (!info.isFile()) throw invalid();
    handle=await fs.open(file,constants.O_RDONLY | (constants.O_NONBLOCK || 0));
    if (!(await handle.stat()).isFile()) throw invalid();
    const bytes=Buffer.alloc(maxBytes+1);
    let end=0;
    while (end<bytes.length) {
      const {bytesRead}=await handle.read(bytes,end,bytes.length-end,null);
      if (!bytesRead) break;
      end+=bytesRead;
    }
    if (end>maxBytes) throw issue('CREDENTIALS_TOO_LARGE','Credential files must be no larger than 32 KiB.');
    let value;
    try { value=JSON.parse(bytes.subarray(0,end).toString('utf8').replace(/^\uFEFF/,'')); } catch {}
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw issue('INVALID_CREDENTIALS','The credential file must contain a JSON object.');
    return value;
  } catch(error) {
    if (error.status) throw error;
    if (['ENOENT','ENOTDIR'].includes(error.code))
      throw issue('CREDENTIAL_SOURCE_NOT_FOUND','Sign in with the provider or select its current local JSON file.',404);
    throw issue('CREDENTIAL_SOURCE_UNREADABLE','The credential file cannot be read. Check its access permissions and try again.',409);
  } finally { await handle?.close(); }
}

const token = value => typeof value==='string' && value.length>0 && value.length<=16384 && !/[\x00-\x20\x7f]/.test(value);

export async function codexSourceAccess(source,options) {
  const value=await readCredentialSource('codex',source,options);
  const accessToken=value.tokens?.access_token;
  let claims;
  try { claims=JSON.parse(Buffer.from(accessToken.split('.')[1],'base64url').toString()); } catch {}
  const auth=claims?.['https://api.openai.com/auth'];
  const account=value.tokens?.account_id || auth?.chatgpt_account_id;
  if ((value.auth_mode && value.auth_mode!=='chatgpt') || !token(accessToken) || !token(account))
    throw issue('INVALID_CREDENTIALS','Select a Codex ChatGPT login file with an access token and account ID.');
  const expiresAt=Number.isFinite(claims?.exp) ? claims.exp*1000 : undefined;
  if (expiresAt!==undefined && expiresAt<=Date.now())
    throw issue('AUTH_REQUIRED','The Codex login expired. Sign in again in official Codex.',401);
  const user=auth?.chatgpt_user_id||claims?.sub;
  return {accessToken,chatgptAccountId:account,...(token(user)?{chatgptUserId:user}:{}),...(typeof auth?.chatgpt_plan_type==='string'?{chatgptPlanType:auth.chatgpt_plan_type}:{}),...(expiresAt===undefined?{}:{expiresAt})};
}

export function claudeSourceKey(value) {
  const apiKey=value.apiKey ?? value.ANTHROPIC_API_KEY ?? value.env?.ANTHROPIC_API_KEY;
  if (!token(apiKey) || apiKey.length>8192 || value.claudeAiOauth || value.CLAUDE_CODE_OAUTH_TOKEN || value.env?.CLAUDE_CODE_OAUTH_TOKEN || value.tokens)
    throw issue('INVALID_CREDENTIALS','Select a Claude settings file with an API key.');
  const baseUrl=value.baseUrl ?? value.ANTHROPIC_BASE_URL ?? value.env?.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com/v1';
  let origin;
  try { origin=new URL(baseUrl); } catch {}
  if (!origin || !['http:','https:'].includes(origin.protocol) || origin.username || origin.password)
    throw issue('INVALID_CREDENTIALS','The Claude settings file has an invalid API origin.');
  return {apiKey,baseUrl,model:value.model ?? value.ANTHROPIC_MODEL ?? value.env?.ANTHROPIC_MODEL};
}

export async function codexFileSourceAvailable(root) {
  try {
    const file=path.join(root,'backend/agent-runtime/capabilities.json');
    const stat=await fs.lstat(file);
    if (!stat.isFile() || stat.size>4096) return false;
    const capabilities=JSON.parse(await fs.readFile(file,'utf8'));
    return capabilities.schemaVersion===1 && Array.isArray(capabilities.credentialSources) && capabilities.credentialSources.includes('codex');
  } catch { return false; }
}
