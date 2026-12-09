import { defineConfig, loadEnv, type Plugin } from 'vite';
import { readClientSecret, requireAppClient, serviceTokenReader } from '../kernel/contracts/client-secret.mjs';

// When the host app (standalone Android APK) sets SAPLING_CLIENT_SECRET, the
// development server answers only its WebView (via the gateway, which forwards
// the app cookie) and internal callers holding the project service token.
function appClientOnly(): Plugin {
  const secret = readClientSecret();
  const token = serviceTokenReader(new URL('../', import.meta.url));
  return {
    name: 'saplingagent-app-client-only',
    configureServer(server) {
      if (!secret) return;
      server.middlewares.use((req, res, next) => {
        try { requireAppClient(req, { secret, token: token() }); next(); }
        catch { res.statusCode = 401; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('This local project only accepts requests from its own app.'); }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'SEED_');
  return {
  plugins: [appClientOnly()],
  server: { proxy: { '/api/runtime': { target: `http://127.0.0.1:${env.SEED_RUNTIME_MANAGER_PORT || 4314}`, changeOrigin: false }, '/api': { target: `http://127.0.0.1:${env.SEED_AGENT_PORT || 4310}`, changeOrigin: false } } },
  preview: { proxy: { '/api/runtime': { target: `http://127.0.0.1:${env.SEED_RUNTIME_MANAGER_PORT || 4314}`, changeOrigin: false }, '/api': { target: `http://127.0.0.1:${env.SEED_AGENT_PORT || 4310}`, changeOrigin: false } } },
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        // This browser SPA does not use React Server Components; omit their dependency directives.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return;
        warn(warning);
      },
    },
  },
  };
});
