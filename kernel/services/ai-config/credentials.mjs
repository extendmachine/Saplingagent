import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { codexAuthFile, grokAuthFile } from '../../contracts/configuration-transaction.mjs';
import { grokAccountCredential, grokCredentialExpired, requireGrokApp } from '../../contracts/grok-auth.mjs';
import { failure } from './store.mjs';
import {readCredentialSource,codexSourceAccess,claudeSourceKey,codexFileSourceAvailable,credentialSourcePath} from '../../contracts/credential-sources.mjs';

export const credentialLimit = 32768;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function secret(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 16384 || /[\x00-\x20\x7f]/.test(value)) throw failure('INVALID_CREDENTIALS', 'Credential strings are missing or invalid.');
  return value;
}
export function parseCredentialJSON(text) {
  if (typeof text !== 'string') throw failure('INVALID_CREDENTIALS', 'Choose a credential JSON file.');
  if (Buffer.byteLength(text, 'utf8') > credentialLimit) throw failure('CREDENTIALS_TOO_LARGE', 'Credential files must be no larger than 32 KiB.');
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw failure('INVALID_CREDENTIALS', 'The selected file is not valid credential JSON.'); }
  if (!object(value)) throw failure('INVALID_CREDENTIALS', 'Credentials must be a JSON object.');
  return value;
}
export function codexCredentials(value) {
  if (!object(value.tokens) || value.auth_mode && value.auth_mode !== 'chatgpt') throw failure('UNSUPPORTED_AUTH', 'Choose a Codex ChatGPT auth.json with account tokens. API keys use the API tab.');
  const tokens = Object.fromEntries(['id_token', 'access_token', 'refresh_token'].map(key => [key, secret(value.tokens[key])]));
  if (value.tokens.account_id != null) tokens.account_id = secret(value.tokens.account_id);
  const result = { auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens };
  if (value.last_refresh != null) {
    if (typeof value.last_refresh !== 'string' || value.last_refresh.length > 80 || !Number.isFinite(Date.parse(value.last_refresh))) throw failure('INVALID_CREDENTIALS', 'The credential refresh date is invalid.');
    result.last_refresh = value.last_refresh;
  }
  return result;
}
export function claudeCredentials(value) {
  if (value.claudeAiOauth || value.tokens || value.CLAUDE_CODE_OAUTH_TOKEN || value.env?.CLAUDE_CODE_OAUTH_TOKEN) throw failure('UNSUPPORTED_AUTH', 'Claude subscription login files are not supported. Import a Claude API key JSON or configure an API provider.');
  const apiKey = secret(value.apiKey ?? value.ANTHROPIC_API_KEY ?? value.env?.ANTHROPIC_API_KEY);
  return { apiKey, baseUrl: value.baseUrl ?? value.ANTHROPIC_BASE_URL ?? value.env?.ANTHROPIC_BASE_URL, model: value.model ?? value.ANTHROPIC_MODEL ?? value.env?.ANTHROPIC_MODEL };
}
export class CredentialImport {
  constructor(store, { home = os.homedir() } = {}) { Object.assign(this, { store, home }); }
  async run(input) {
    if (this.busy) throw failure('IMPORT_BUSY', 'Another credential import is running. Wait for it to finish.', 409);
    if (!['codex', 'claude', 'grok'].includes(input.engine) || !['local', 'path', 'upload'].includes(input.source) || !Number.isSafeInteger(input.revision) || input.revision < 0 || input.replace !== undefined && typeof input.replace !== 'boolean') throw failure('INVALID_CONFIG', 'Choose an import method and reload configuration before importing.');
    this.busy = true;
    try {
      if (input.engine === 'grok') await requireGrokApp(this.store.root);
      const codexReference=input.engine!=='codex'||await codexFileSourceAvailable(this.store.root);
      if (input.source!=='upload' && !codexReference)
        throw failure('CREDENTIAL_SOURCE_UNSUPPORTED','Update the application Agent to use a Codex credential file reference.',409);
      if (input.source!=='upload') {
        const source=input.source==='path'?{type:'path',path:input.path}:{type:'local'};
        const options={home:this.home};
        if (input.engine==='codex' || input.engine==='grok') {
          const candidate=credentialSourcePath(input.engine,source,options);
          const destination=path.join(this.store.root,'local-secrets',input.engine==='codex'?codexAuthFile:grokAuthFile);
          const actual=await fs.stat(candidate,{bigint:true}).catch(()=>null);
          const own=await fs.stat(destination,{bigint:true}).catch(()=>null);
          if (candidate===destination || actual && own && actual.ino!==0n && actual.ino===own.ino && actual.dev===own.dev)
            throw failure('INVALID_CREDENTIAL_SOURCE','Select the original provider login file outside the project’s managed credential path.');
        }
        if (input.engine==='codex') {
          await codexSourceAccess(source,options);
          return await this.store.bindCredentialSource(input,source);
        }
        const value=await readCredentialSource(input.engine,source,options);
        if (input.engine==='grok') {
          if (grokCredentialExpired(grokAccountCredential(value))) throw failure('GROK_AUTH_EXPIRED','Sign in again to Grok Build.');
          return await this.store.bindCredentialSource(input,source);
        }
        return await this.store.bindCredentialSource(input,source,claudeSourceKey(value));
      }
      const value=parseCredentialJSON(input.json);
      if (input.engine === 'codex') return await this.store.importCodex(input, codexCredentials(value));
      if (input.engine === 'grok') {
        const credential = grokAccountCredential(value);
        if (grokCredentialExpired(credential)) throw failure('GROK_AUTH_EXPIRED', 'The Grok account access token expired. Sign in to Grok Build and import the renewed login.');
        return await this.store.importGrok(input, credential);
      }
      return await this.store.importClaude(input, claudeCredentials(value));
    } finally { this.busy = false; }
  }
}
