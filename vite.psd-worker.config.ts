import { defineConfig } from 'vite';
import { builtinModules } from 'node:module';

export default defineConfig({ build: { lib: { entry: 'src/desktop/services/psd-writer.ts', formats: ['cjs'], fileName: () => 'psd-writer.cjs' }, outDir: '.vite/build', emptyOutDir: false, rollupOptions: { external: [...builtinModules, ...builtinModules.map((name) => `node:${name}`)] } } });
