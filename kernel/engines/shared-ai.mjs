// The original 1.0.2 application imports these names after a kernel-only update.
import { openAIManager } from '../services/ai-manager/client.mjs';

export const sharedAILease = () => null;
export const sharedProviderId = account => `sapling-shared-${account.id}`;
export const availableSharedAI = async () => [];
export const resolveSharedAI = openAIManager;
export function sharedCodexConnection() {
  throw Object.assign(new Error('Configure an AI connection for this project.'), { code: 'SHARED_AI_DISABLED' });
}

export function redactCredentialError(error, secrets) {
  if (typeof error?.message !== 'string') return error;
  let message = error.message;
  for (const secret of secrets) if (typeof secret === 'string' && secret) message = message.replaceAll(secret, '[redacted]');
  return message === error.message ? error : Object.assign(new Error(message), { code: error.code, status: error.status });
}
