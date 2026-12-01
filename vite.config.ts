import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import tailwindcss from '@tailwindcss/postcss';
import vinext from 'vinext';
import { defineConfig, type Plugin } from 'vite';

const LOCAL_STATE_PATH = '.wrangler/state';

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === 'seatbelt';

function localD1Migrations(): Plugin {
  return {
    name: 'lyricards:local-d1-migrations',
    apply: 'serve',
    configureServer: {
      order: 'pre',
      handler(server) {
        const { root } = server.config;
        const wrangler = createRequire(import.meta.url).resolve(
          'wrangler/bin/wrangler.js',
        );
        execFileSync(
          process.execPath,
          [
            wrangler,
            'd1',
            'migrations',
            'apply',
            'DB',
            '--local',
            '--config',
            join(root, 'wrangler.json'),
            '--persist-to',
            join(root, LOCAL_STATE_PATH),
          ],
          {
            cwd: root,
            env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
            stdio: ['ignore', 'inherit', 'inherit'],
          },
        );
      },
    },
  };
}

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= 'false';
  process.env.WRANGLER_LOG_PATH ??= '.wrangler/logs';
  process.env.MINIFLARE_REGISTRY_PATH ??= '.wrangler/registry';

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import('@cloudflare/vite-plugin');

  return {
    css: { postcss: { plugins: [tailwindcss()] } },
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      vinext(),
      localD1Migrations(),
      cloudflare({
        viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
        persistState: { path: LOCAL_STATE_PATH },
      }),
    ],
  };
});
