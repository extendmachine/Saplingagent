// Node http.IncomingMessage; kept structural so callers without @types/node can type-check.
type IncomingMessage = object;

export const CLIENT_COOKIE: 'sapling_client';
export function readClientSecret(env?: Record<string, string | undefined>): string | null;
export function cookieValue(header: string | undefined, name?: string): string | null;
export function hasServiceToken(req: IncomingMessage, token?: string | null): boolean;
export function hasClientSecret(req: IncomingMessage, secret?: string | null): boolean;
export function requireAppClient(req: IncomingMessage, options?: { secret?: string | null; token?: string | null }): void;
export function serviceTokenReader(root: string | URL): () => string;
