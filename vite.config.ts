import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const isHostedProxy = process.env.AI_STUDIO_PROXY === 'true';

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Only force wss:443 when running behind an HTTPS reverse proxy; use standard local HMR on localhost
      hmr: process.env.DISABLE_HMR === 'true'
        ? false
        : isHostedProxy
        ? { protocol: 'wss', clientPort: 443 }
        : true,
      watch:
        process.env.DISABLE_HMR === 'true'
          ? null
          : {
              ignored: [
                '**/memories.json',
                '**/sessions.json',
                '**/character_config.json',
                '**/delilah.db',
                '**/delilah.db-wal',
                '**/delilah.db-shm',
                '**/.env',
                '**/downloads/**',
              ],
            },
    },
  };
});
