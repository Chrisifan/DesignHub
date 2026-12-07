import { defineConfig } from 'vite';
import { builtinModules } from 'node:module';

export default defineConfig({ define: { DESIGNHUB_UPDATE_BASE_URL: JSON.stringify(process.env.DESIGNHUB_UPDATE_BASE_URL ?? ''), DESIGNHUB_UPDATE_CHANNEL: JSON.stringify(process.env.DESIGNHUB_UPDATE_CHANNEL === 'test' ? 'test' : 'stable') }, build: { lib: { entry: 'src/desktop/main.ts', formats: ['cjs'], fileName: 'main' }, outDir: '.vite/build', rollupOptions: { external: ['electron', ...builtinModules, ...builtinModules.map((name) => `node:${name}`), 'better-sqlite3', '@napi-rs/keyring', 'sharp', 'tesseract.js'] } } });
