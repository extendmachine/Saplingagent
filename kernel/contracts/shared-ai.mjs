import fs from 'node:fs/promises';
import path from 'node:path';

// A kernel-only update cannot make an older application Agent consume shared
// credentials. Setup and boot must agree on the installed application support.
export async function sharedAIAvailable(root) {
  try {
    const file = path.join(root, 'backend/agent-runtime/capabilities.json');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 4096) return false;
    const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
    return manifest?.schemaVersion === 1 && manifest.sharedAI === true;
  } catch { return false; }
}

export const sharedDefaultReady = state =>
  state?.accounts?.some(account => account.id === state.defaultId && account.status === 'ready') === true;
