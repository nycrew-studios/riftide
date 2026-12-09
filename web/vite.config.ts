import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { mapEditorApiPlugin } from './tools/mapEditorPlugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const inputs: Record<string, string> = {
  main: path.resolve(__dirname, 'index.html'),
  ruptureCamp: path.resolve(__dirname, 'rupture-camp.html'),
  styleLab: path.resolve(__dirname, 'style-lab.html'),
  mapEditor: path.resolve(__dirname, 'map-editor.html'),
};
const vbPath = path.resolve(__dirname, 'vaultbreakers.html');
if (fs.existsSync(vbPath)) {
  inputs.vaultbreakers = vbPath;
}

export default defineConfig({
  base: './',
  plugins: [mapEditorApiPlugin(__dirname)],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: inputs,
    },
  },
});
