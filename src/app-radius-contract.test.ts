import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const readStyle = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');
const allowedRadii = new Set([
  'var(--radius-ui)',
  '0',
  '50%',
  '995px',
  'inherit',
  '45% 45% 16% 16%',
  '40% 40% 30% 30%',
  '0 55% 55% 0',
]);

// Custom shapes belong to the controls that draw them. Keep these values out of
// the shared set so they cannot silently spread to ordinary panels and buttons.
const componentRadii: Record<string, readonly [RegExp, RegExp][]> = {
  'src/app/styles/studio.css': [
    [/^\.tool-inspector__watermark-region$/u, /^4px$/u],
    [/^\.tool-inspector__watermark-region > span$/u, /^3px$/u],
  ],
  'src/app/studio/conversation-dock.css': [
    [/^\.conversation-dock$/u, /^(16|20|34)px$/u],
    [/^\.conversation-dock__attachment-preview$/u, /^4px$/u],
    [/^\.conversation-dock__attachment-preview img$/u, /^5px$/u],
    [/^\.conversation-dock .*(?:\.ui-select__trigger|\.icon-button:not\(\.conversation-dock__send-control\))$/u, /^14px$/u],
  ],
  'src/app/studio/project-canvas.css': [
    [/^\.project-canvas-(composer|approval-tray)$/u, /^var\(--radius-conversation\)$/u],
    [/^\.project-canvas-approval-tray__item$/u, /^calc\(var\(--radius-conversation\) - 5px\)$/u],
    [/^\.project-canvas-approval-tray__actions > button$/u, /^9px$/u],
  ],
  'src/app/studio/library.css': [
    [/^\.provider-(settings-search input|model-options button)$/u, /^5px$/u],
    [/^\.provider-(model-catalog-list|configured-model-list|model-manual-form)$/u, /^6px$/u],
    [/^\.provider-(settings-row-mark|model-options)$/u, /^7px$/u],
    [/^\.provider-settings-(card|add)$/u, /^8px$/u],
  ],
};

const expectUnifiedRadii = (paths: readonly string[]): void => {
  const offenders = paths.flatMap((path) => {
    const source = readStyle(path);
    return Array.from(source.matchAll(/border-radius:\s*([^;]+);/gu)).flatMap((match) => {
      const value = match[1].trim();
      if (allowedRadii.has(value)) return [];
      const blockStart = source.lastIndexOf('{', match.index);
      const selector = source.slice(0, blockStart).trimEnd().split('\n').at(-1)?.trim() ?? '';
      if (componentRadii[path]?.some(([rule, radius]) => rule.test(selector) && radius.test(value))) return [];
      const line = source.slice(0, match.index).split('\n').length;
      return [`${path}:${line}:${value}`];
    });
  });
  expect(offenders).toEqual([]);
};

describe('application corner radius contract', () => {
  it('defines the analysis-panel radius as the shared rectangular token', () => {
    expect(readStyle('src/app/styles/tokens.css')).toMatch(/--radius-ui:\s*6px;/u);
  });

  it('shares the outer dock shape across home and project chat, with a compact mobile radius', () => {
    const tokens = readStyle('src/app/styles/tokens.css');
    const conversation = readStyle('src/app/studio/conversation-dock.css');

    expect(tokens).toMatch(/--radius-conversation:\s*10px;/u);
    expect(readStyle('src/app/styles/oneloop-theme.css')).toMatch(/--radius-ui:\s*4px;\s*--radius-conversation:\s*8px;/u);
    for (const styles of [conversation, readStyle('src/app/studio/project-workspace.css')]) {
      expect(styles).toMatch(/\.conversation-dock\s*\{[^}]*border-radius:\s*20px;/u);
      expect(styles).toMatch(/@supports \(corner-shape: superellipse\(1\.6\)\)\s*\{[^}]*\.conversation-dock\s*\{[^}]*border-radius:\s*34px;\s*corner-shape:\s*superellipse\(1\.6\);/u);
    }
    expect(conversation).toMatch(/@media \(max-width: 560px\)\s*\{\s*\.conversation-dock\s*\{[^}]*border-radius:\s*16px;/u);
    const canvas = readStyle('src/app/studio/project-canvas.css');
    expect(canvas).toMatch(/\.project-canvas-composer\s*\{[^}]*border-radius:\s*var\(--radius-conversation\);/u);
    expect(canvas).toMatch(/\.project-canvas-approval-tray\s*\{[^}]*border-radius:\s*var\(--radius-conversation\);/u);
  });

  it('uses the shared radius in window and studio primitives', () => {
    expectUnifiedRadii([
      'src/app/styles/window.css',
      'src/app/styles/studio.css',
    ]);
  });

  it('uses the shared radius in primary creation and editing workflows', () => {
    expectUnifiedRadii([
      'src/app/studio/studio-home.css',
      'src/app/studio/project-canvas.css',
      'src/app/studio/conversation-dock.css',
    ]);
  });

  it('uses the shared radius in designer and library surfaces', () => {
    expectUnifiedRadii([
      'src/app/studio/persona.css',
      'src/app/studio/library.css',
    ]);
  });
});

export { expectUnifiedRadii };
