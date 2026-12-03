import {failure} from './store.mjs';

const idPattern = /^[a-z0-9-]{1,80}$/;
const validId = value => typeof value === 'string' && idPattern.test(value);
const safeText = (value, max) => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) ? value.slice(0, max) : '';
const loginPhases = new Set(['idle', 'starting', 'pending', 'completing', 'completed', 'cancelled', 'failed']);
const activeLogin = new Set(['starting', 'pending', 'completing']);
const accountTypes = {api: ['claude', 'codex', 'opencode'], chatgpt: ['codex'], 'grok-account': ['grok']};
const statusTypes = new Set(['ready', 'expired', 'reconnect']);
const sharedErrors = new Map([
  ['INVALID_CONFIG', [400, 'Check the account name, API address, model and credential.']],
  ['INVALID_SHARED_ACCOUNT', [400, 'Check the account name, API address, model and credential.']],
  ['KEY_REQUIRED', [400, 'Enter the API key for this connection.']],
  ['KEY_ORIGIN_CHANGED', [400, 'Enter an API key for the new provider address.']],
  ['NOT_FOUND', [404, 'Refresh the shared account list and try again.']],
  ['SHARED_ACCOUNT_NOT_FOUND', [404, 'Refresh the shared account list and try again.']],
  ['LOGIN_BUSY', [409, 'Finish or cancel the current shared sign-in before trying again.']],
  ['LOGIN_REQUIRED', [409, 'Sign in with the official provider before using this account.']],
  ['SHARED_RECONNECT_REQUIRED', [409, 'Reconnect this account in Shared AI settings.']],
  ['SHARED_AI_INVALID_ACCOUNT', [400, 'Check the account name, API address, model and credential.']],
  ['SHARED_AI_ACCOUNT_NOT_FOUND', [404, 'Refresh the shared account list and try again.']],
  ['SHARED_AI_STORE_UNSAFE', [500, 'The local AI credentials folder could not be verified.']],
  ['SHARED_AI_STORE_INVALID', [500, 'The local AI account store is invalid.']],
  ['SHARED_AI_STORE_FULL', [409, 'The local AI account list is full.']],
  ['SHARED_AI_ENDPOINT_CHANGED', [400, 'Enter an API key for the new provider address.']],
  ['SHARED_AI_RECONNECT', [409, 'Reconnect this account in Shared AI settings.']],
  ['SHARED_AI_GROK_EXPIRED', [409, 'Refresh your login in the official Grok Build CLI.']],
  ['SHARED_AI_LOGIN_INVALID', [400, 'Start a new shared ChatGPT sign-in.']],
  ['SHARED_AI_LOGIN_UNAVAILABLE', [503, 'The official ChatGPT sign-in is temporarily unavailable.']],
  ['SHARED_AI_LOGIN_TIMEOUT', [408, 'Shared ChatGPT sign-in expired. Start a new sign-in.']],
  ['SHARED_AI_PLAN_NOT_AUTHORIZED', [409, 'Authorize use of your ChatGPT plan or choose an API connection.']],
  ['SHARED_AI_AUTH_UNAVAILABLE', [503, 'Shared authorization is temporarily unavailable.']],
]);

export { sharedAIAvailable, sharedDefaultReady } from '../../contracts/shared-ai.mjs';

function publicAccounts(result) {
  const values = Array.isArray(result?.accounts) ? result.accounts : [];
  const accounts = values.flatMap(account => {
    if (!validId(account?.id) || !Object.hasOwn(accountTypes, account.kind)
      || !accountTypes[account.kind].includes(account.engine)) return [];
    return [{
      id: account.id,
      label: safeText(account.label, 80),
      engine: account.engine,
      kind: account.kind,
      model: safeText(account.model, 240),
      status: statusTypes.has(account.status) ? account.status : 'reconnect',
    }];
  });
  return {
    accounts,
    defaultId: accounts.some(account => account.id === result?.defaultId) ? result.defaultId : null,
    discovery: {
      codex: result?.discovery?.codex === true,
      grok: result?.discovery?.grok === true,
      claude: result?.discovery?.claude === true,
    },
  };
}

function loginLink(value) {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    if (url.origin === 'https://auth.openai.com' && !url.username && !url.password) return url.href;
  } catch { /* A malformed or unexpected provider URL is never shown. */ }
}

export class SharedAIConfiguration {
  constructor(open = async () => (await import('../ai-manager/client.mjs')).openAIManager()) {
    this.open = open;
  }
  async call(method, args) {
    if (this.closed) throw failure('CLOSING', 'Configuration is closing. Reopen it to continue.', 503);
    const connection = this.connection ??= Promise.resolve().then(this.open);
    try {
      const client = await connection;
      return await client.call(method, args);
    } catch (error) {
      const details = sharedErrors.get(error?.code);
      if (details) throw failure(error.code, details[1], details[0]);
      if (this.connection === connection) {
        this.connection = undefined;
        await connection.then(client => client.close()).catch(() => {});
      }
      throw failure('SHARED_AI_UNAVAILABLE', 'The local AI account manager could not complete this request. Refresh the shared account list and try again.', 503);
    }
  }
  async accounts(method = 'list', args = {}) {
    return publicAccounts(await this.call(method, args));
  }
  async login(method = 'getCodexLogin', args = {}) {
    if (method !== 'startCodexLogin' && !this.ownsSignIn) return { phase: 'idle' };
    const result = await this.call(method, args);
    const phase = loginPhases.has(result?.phase) ? result.phase : 'failed';
    if (method === 'startCodexLogin') this.ownsSignIn = activeLogin.has(phase);
    else if (!activeLogin.has(phase)) this.ownsSignIn = false;
    const authUrl = activeLogin.has(phase) ? loginLink(result?.authUrl) : undefined;
    return {phase, ...(authUrl ? {authUrl} : {}), ...(phase === 'failed' ? {code: sharedErrors.has(result?.code) ? result.code : 'LOGIN_FAILED'} : {})};
  }
  async pending() {
    return this.ownsSignIn && activeLogin.has((await this.login()).phase);
  }
  async close() {
    this.closed = true;
    const connection = this.connection;
    this.connection = undefined;
    this.ownsSignIn = false;
    if (connection) await connection.then(client => client.close()).catch(() => {});
  }
}
