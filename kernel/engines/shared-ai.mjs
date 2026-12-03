import { createHash } from 'node:crypto';

// The runtime holds one lease. A future request can reconnect after a daemon
// crash without replaying a previously submitted prompt or tool operation.
export function sharedAILease(connect) {
  let pending, client, closed = false;
  return {
    async call(method, args) {
      if (closed) throw sharedCredentialError('AI_MANAGER_DISCONNECTED');
      if (!client || client.closed) {
        pending ||= Promise.resolve().then(connect).then(result => {
          if (closed) {
            result.close();
            throw sharedCredentialError('AI_MANAGER_DISCONNECTED');
          }
          return client = result;
        }).finally(() => { pending = null; });
        await pending;
      }
      const target = client;
      try {
        return await target.call(method, args);
      } catch (error) {
        if (error.code === 'AI_MANAGER_DISCONNECTED' && client === target) {
          target.close();
          client = null;
        }
        throw error;
      }
    },
    close() {
      closed = true;
      return client?.close();
    },
  };
}

export function sharedCredentialError(code = 'SHARED_AI_CREDENTIAL_UNAVAILABLE') {
  return Object.assign(new Error('The shared AI account is unavailable. Check the shared account in AI settings and retry.'), { code, status: 503 });
}

export function sharedProviderId(account) {
  return `sapling-shared-${account.id}`;
}

export async function availableSharedAI(accounts, prepare) {
  const results = await Promise.allSettled(accounts.map(prepare));
  return results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
}

export function redactCredentialError(error, secrets) {
  if (typeof error?.message !== 'string') return error;
  let message = error.message;
  for (const secret of secrets) if (typeof secret === 'string' && secret) message = message.replaceAll(secret, '[redacted]');
  return message === error.message ? error : Object.assign(new Error(message), { code: error.code, status: error.status });
}

export async function resolveSharedAI(lease, account) {
  const result = await lease.call('resolve', { id: account.id, engine: account.engine });
  const resolved = result?.account;
  if (!resolved || resolved.id !== account.id || resolved.engine !== account.engine || resolved.kind !== account.kind) throw sharedCredentialError();
  // An edit in another project must never send a saved credential to a
  // different origin or silently rebind an existing conversation's model.
  if (account.kind === 'api' && (resolved.baseUrl !== account.baseUrl || resolved.protocol !== account.protocol || resolved.model !== account.model)) {
    throw Object.assign(sharedCredentialError('SHARED_AI_CONFIGURATION_CHANGED'), { status: 409 });
  }
  if (account.kind === 'api' && (typeof resolved.apiKey !== 'string' || !resolved.apiKey)) throw sharedCredentialError();
  if (account.kind === 'chatgpt' && (typeof resolved.accessToken !== 'string' || !resolved.accessToken)) throw sharedCredentialError();
  return resolved;
}

export function sharedCodexConnection(account) {
  const isPlan = account.kind === 'chatgpt';
  const token = isPlan ? account.accessToken : account.apiKey;
  if (typeof token !== 'string' || !token) throw sharedCredentialError();
  const accountKey = createHash('sha256').update(account.id).digest('hex').slice(0, 24);
  const provider = 'sapling_shared_' + accountKey;
  const envKey = isPlan ? 'SAPLING_CODEX_PLAN_ACCESS_TOKEN' : 'SAPLING_CODEX_API_KEY';
  const field = key => `model_providers.${provider}.${key}`;
  const settings = {
    model_provider: provider, [field('name')]: isPlan ? 'ChatGPT plan' : account.label,
    [field('base_url')]: isPlan ? 'https://api.openai.com/v1' : account.baseUrl,
    [field('env_key')]: envKey, [field('wire_api')]: 'responses',
    [field('requires_openai_auth')]: false,
    ...(isPlan ? { [field('supports_websockets')]: false } : { model: account.model }),
  };
  return {
    args: Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${JSON.stringify(value)}`]),
    env: { [envKey]: token },
    profile: account,
  };
}
