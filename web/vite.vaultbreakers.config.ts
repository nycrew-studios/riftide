import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VB_HTML_PATH = path.resolve(__dirname, 'vaultbreakers.html');

/**
 * Dedicated Vite dev server config for the Vaultbreakers art-style app on port 5174,
 * allowing side-by-side playtesting against Chiaroscuro Torch-Ink on port 5173.
 */
export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'vaultbreakers-root-entry',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const url = req.url ?? '';
          if (url === '/' || url.startsWith('/?') || url === '/index.html' || url.startsWith('/index.html?')) {
            try {
              const rawHtml = fs.readFileSync(VB_HTML_PATH, 'utf8');
              const transformed = await server.transformIndexHtml(url, rawHtml);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end(transformed);
              return;
            } catch (err) {
              next(err);
              return;
            }
          }
          next();
        });
      },
    },
  ],
  server: {
    port: 5181,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: VB_HTML_PATH,
    },
  },
});
