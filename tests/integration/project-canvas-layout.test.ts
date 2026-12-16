import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const styles = readFileSync('src/app/studio/project-canvas.css', 'utf8');
const neuralStyles = readFileSync('src/app/previews/agent-constellation-preview.css', 'utf8');

it('places the analysis result above and history below while keeping the canvas tool rail on the left', () => {
  const analysisStack = styles.match(/\.project-canvas-analysis-stack\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';
  const analysisPanel = styles.match(/\.project-canvas-analysis-panel\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';
  const analysisHistory = styles.match(/\.project-canvas-analysis-history\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';
  const toolRail = [...styles.matchAll(/\.project-canvas-toolbar__actions\s*\{([\s\S]*?)\n\}/gu)]
    .map((match) => match[1])
    .join('\n');

  expect(analysisStack).toMatch(/pointer-events:\s*none/);
  expect(analysisPanel).toMatch(/top:\s*78px/);
  expect(analysisPanel).toMatch(/right:\s*16px/);
  expect(analysisPanel).toMatch(/max-height:\s*min\(62vh,\s*520px\)/u);
  expect(analysisPanel).not.toMatch(/left:\s*16px/);
  expect(analysisHistory).toMatch(/right:\s*16px/);
  expect(analysisHistory).toMatch(/bottom:\s*var\(--project-canvas-dock-bottom\)/u);
  expect(styles).toMatch(/\.project-canvas-analysis-history__list\s*\{[\s\S]*?max-height:\s*180px/u);
  expect(analysisHistory).not.toMatch(/top:\s*24px/);
  expect(analysisHistory).not.toMatch(/left:\s*16px/);
  expect(toolRail).toMatch(/left:\s*0/);
  expect(toolRail).toMatch(/right:\s*auto/);
});

it('keeps the canvas dock and both analysis panels on the frosted glass surface', () => {
  const canvasAnalysisPanel = styles.match(/\.project-canvas-analysis-panel \.workbench-analysis-panel\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';

  expect(styles).toMatch(/--project-canvas-panel-background:\s*var\(--shell-glass\)/u);
  expect(styles).toMatch(/\.project-canvas-composer\s*\{[\s\S]*?background:\s*var\(--conversation-glass\)[\s\S]*?backdrop-filter:\s*var\(--conversation-backdrop\)/u);
  expect(canvasAnalysisPanel).toMatch(/border:\s*1px solid var\(--shell-glass-border\)/u);
  expect(styles).toMatch(/\.project-canvas-analysis-panel \.workbench-analysis-panel\s*\{[\s\S]*?background:\s*var\(--project-canvas-panel-background\)[\s\S]*?backdrop-filter:\s*var\(--shell-backdrop\)/u);
  expect(styles).toMatch(/\.project-canvas-analysis-history\s*\{[\s\S]*?background:\s*var\(--project-canvas-panel-background\)[\s\S]*?backdrop-filter:\s*var\(--shell-backdrop\)/u);
});

it('defines shared analysis presence anchors and reduced-motion behavior', () => {
  const stack = styles.match(/\.project-canvas-composer-stack\s*\{([^}]*)\}/u)?.[1] ?? '';
  expect(stack).toMatch(/bottom:\s*var\(--project-canvas-dock-bottom\)/u);
  expect(stack).toMatch(/width:\s*min\(620px,\s*calc\(100% - 48px\)\)/u);
  expect(stack).toMatch(/z-index:\s*3/u);
  expect(stack).toMatch(/overflow:\s*visible/u);
  expect(styles).toMatch(/\.project-canvas-composer\s*\{[^}]*grid-template-columns:\s*72px\s*minmax\(0,\s*1fr\)[^}]*align-items:\s*center[^}]*min-height:\s*96px[^}]*overflow:\s*visible/u);
  const workspace = readFileSync('src/app/studio/project-workspace.css', 'utf8');
  expect(workspace).toMatch(/\.project-chat-pane \.project-canvas-composer-stack\s*\{[^}]*position:\s*relative;[^}]*bottom:\s*auto;[^}]*width:\s*min\(100%,\s*708px\)/u);
  expect(styles).toMatch(/\.project-canvas-composer \.conversation-dock\s*\{[\s\S]*?grid-column:\s*2[\s\S]*?grid-row:\s*1[\s\S]*?align-self:\s*center[\s\S]*?padding:\s*12px 14px 9px 12px/u);
  expect(styles).toMatch(/\.project-canvas-analysis-presence\s*\{[\s\S]*?width:\s*96px[\s\S]*?height:\s*96px[\s\S]*?grid-column:\s*1[\s\S]*?grid-row:\s*1[\s\S]*?justify-self:\s*center[\s\S]*?align-self:\s*center/u);
  expect(styles).toMatch(/\.project-canvas-analysis-presence__visual\s*\{[\s\S]*?width:\s*96px[\s\S]*?height:\s*96px[\s\S]*?place-self:\s*center/u);
  expect(styles).toMatch(/\.project-canvas-composer \.neural-presence\[data-compact='true'\]\s*\{[\s\S]*?width:\s*96px[\s\S]*?height:\s*96px[\s\S]*?animation:\s*none/u);
  expect(neuralStyles).toMatch(/\.neural-presence\[data-compact='true'\]\s*\{[\s\S]*?width:\s*208px/u);
  expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.project-canvas-analysis-presence/u);
});
