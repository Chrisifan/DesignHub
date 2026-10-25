import { expect, test } from 'playwright/test';

type MaterialSample = { backgroundAlpha: number; borderAlpha: number; blurRadius: number };

for (const theme of ['dark', 'light'] as const) {
  test(`${theme} glass surfaces keep a readable frosted material`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
      document.body.innerHTML = `
        <div class="conversation-dock conversation-dock--expanded" data-material="home-conversation">Conversation</div>
        <div class="project-canvas-surface">
        <div class="project-canvas-composer" data-material="canvas-composer">
            <div class="conversation-dock conversation-dock--compact" data-material="canvas-conversation">Conversation</div>
          </div>
        </div>
        <div class="project-canvas-toolbar__actions" data-material="project-canvas-tools">Tools</div>
        <div class="project-canvas-toolbar__selection" data-material="project-canvas-selection">Selection</div>
      `;
    }, theme);

    const sample = async (name: string): Promise<MaterialSample> => page.locator(`[data-material="${name}"]`).evaluate((element) => {
      const style = getComputedStyle(element);
      const alpha = (color: string): number => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        if (!context) return 0;
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3]! / 255;
      };
      const filter = style.backdropFilter
        || (style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter
        || '';
      return {
        backgroundAlpha: alpha(style.backgroundColor),
        borderAlpha: alpha(style.borderTopColor),
        blurRadius: Number(filter.match(/blur\((\d+(?:\.\d+)?)px\)/u)?.[1] ?? 0),
      };
    });

    const projectCanvasTools = await sample('project-canvas-tools');
    const projectCanvasSelection = await sample('project-canvas-selection');
    const homeConversation = await sample('home-conversation');
    const canvasConversation = await sample('canvas-conversation');
    const canvasComposer = await sample('canvas-composer');

    for (const conversation of [homeConversation, canvasComposer]) {
      expect(conversation.backgroundAlpha).toBeCloseTo(0.5, 2);
      expect(conversation.borderAlpha).toBeCloseTo(0.15, 2);
      expect(conversation.blurRadius).toBe(40);
    }
    expect(canvasConversation.blurRadius).toBe(0);

    for (const surface of [projectCanvasTools, projectCanvasSelection]) {
      expect(surface.backgroundAlpha).toBeCloseTo(0.5, 2);
      expect(surface.borderAlpha).toBeCloseTo(0.15, 2);
      expect(surface.blurRadius).toBe(40);
    }
  });
}
