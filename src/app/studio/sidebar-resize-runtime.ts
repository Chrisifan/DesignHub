// Handle motion adapted from OneLoop's ElasticPanelResizeEngine.js.
export const SIDEBAR_WIDTH = { collapsed: 56, min: 200, max: 360, expand: 344, default: 232 } as const;
type Options = {
  width: number;
  collapsed: boolean;
  onWidthChange: (width: number) => void;
  onCollapsedChange: (collapsed: boolean) => void;
  reducedMotion?: boolean;
};
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const boundWidth = (width: number): number => Math.round(clamp(width, SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max));

export const mountSidebarResize = (handle: HTMLElement, frame: HTMLElement, initialOptions: Options) => {
  let options = initialOptions;
  const svg = handle.querySelector('svg')!;
  const paths = [...handle.querySelectorAll('path')];
  const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = (): boolean => options.reducedMotion ?? media?.matches ?? false;
  const projectPreview = (): boolean => frame.classList.contains('is-project-open');
  let width = boundWidth(options.width), collapsed = options.collapsed;
  let position: number = collapsed ? SIDEBAR_WIDTH.collapsed : width, target = position, velocity = 0;
  let bend = 0, bendVelocity = 0, offset = 0, offsetVelocity = 0;
  let length = 60, thickness = 0, reveal = 0;
  let dragging = false, pointerId: number | null = null, startX = 0, startRaw = position;
  let before = { width, collapsed }, lastRaw = position, lastTime = 0, lastMove = -Infinity, speed = 0, excess = 0;
  let hovered = false, focused = false, visible = false, hideTimer = 0;
  let animationFrame = 0, previousFrame: number | null = null, layoutActive = false, destroyed = false;
  let layoutWidth: number | undefined;
  const listeners: Array<() => void> = [];
  const on = <K extends keyof WindowEventMap>(node: EventTarget, type: K, listener: (event: WindowEventMap[K]) => void): void => {
    node.addEventListener(type, listener as EventListener);
    listeners.push(() => node.removeEventListener(type, listener as EventListener));
  };
  const clearLayout = (): void => {
    layoutActive = false;
    if (layoutWidth === undefined) return;
    layoutWidth = undefined;
    frame.style.removeProperty('--sidebar-resize-width');
    frame.removeAttribute('data-sidebar-resizing');
  };
  const render = (motion = 0): void => {
    if (layoutActive) {
      const nextWidth = collapsed && !projectPreview() ? SIDEBAR_WIDTH.collapsed : Math.max(SIDEBAR_WIDTH.collapsed, position);
      if (layoutWidth === undefined) frame.dataset.sidebarResizing = '';
      if (layoutWidth !== nextWidth) {
        frame.style.setProperty('--sidebar-resize-width', `${nextWidth}px`);
        layoutWidth = nextWidth;
      }
    }
    // Outside a project, a closed rail previews the pull with the handle alone.
    handle.style.transform = collapsed && dragging && !projectPreview() ? `translateX(${position - SIDEBAR_WIDTH.collapsed}px)` : '';
    const d = `M${40 + offset} ${80 - length / 2} Q${40 + offset + 2 * bend} 80 ${40 + offset} ${80 + length / 2}`;
    paths.forEach((path) => path.setAttribute('d', d));
    svg.setAttribute('opacity', String(reveal));
    paths[0].setAttribute('stroke-width', String(thickness * .4 + 2 * reveal));
    paths[1].setAttribute('stroke-width', String(thickness * .4));
    paths[1].style.opacity = String(.6 + .4 * motion);
    handle.setAttribute('aria-valuenow', String(collapsed ? SIDEBAR_WIDTH.collapsed : width));
  };
  const animate = (now: number): void => {
    animationFrame = 0;
    if (destroyed) return;
    const dt = Math.min(previousFrame === null ? 1 / 60 : Math.max(0, (now - previousFrame) / 1000), 1 / 30);
    previousFrame = now;
    const direction = dragging && now - lastMove <= 70 ? clamp(speed / 60, -1, 1) : 0;
    const pull = dragging ? clamp(Math.abs(excess) / 80, 0, 1) : 0;
    const motion = Math.max(Math.abs(direction) * (1 - pull), pull);
    const nextBend = 4.5 * direction * (1 - pull);
    const nextOffset = 9 * direction * (1 - pull) + 6 * Math.sign(excess) * pull;
    const nextReveal = visible ? 1 : 0;
    const nextLength = 60 + 30 * motion + 21 * pull;
    const nextThickness = (15 - 10 * motion - 2 * pull) * nextReveal;
    if (reduced()) {
      position = target; velocity = bend = bendVelocity = offset = offsetVelocity = 0;
      reveal = nextReveal; length = 60; thickness = 15 * reveal;
      render(); previousFrame = null;
      if (!dragging) clearLayout();
      return;
    }
    const h = dt / 4;
    for (let i = 0; i < 4; i++) {
      if (!dragging) { velocity += ((target - position) * 400 - velocity * 26) * h; position += velocity * h; }
      const oldBend = bend, oldOffset = offset;
      bendVelocity += ((nextBend - bend) * 680 - bendVelocity * 34) * h; bend += bendVelocity * h;
      offsetVelocity += ((nextOffset - offset) * 680 - offsetVelocity * 34) * h; offset += offsetVelocity * h;
      if (!dragging && (oldBend === 0 || oldBend * bend < 0)) bend = bendVelocity = 0;
      if (!dragging && (oldOffset === 0 || oldOffset * offset < 0)) offset = offsetVelocity = 0;
    }
    const alpha = 1 - Math.exp(-32 * dt);
    length += (nextLength - length) * alpha; thickness += (nextThickness - thickness) * alpha; reveal += (nextReveal - reveal) * alpha;
    const positionSettled = Math.abs(position - target) < .01 && Math.abs(velocity) < .05;
    if (!dragging && positionSettled) clearLayout();
    render(motion);
    const settled = (dragging || positionSettled)
      && Math.abs(bend - nextBend) < .01 && Math.abs(bendVelocity) < .03
      && Math.abs(offset - nextOffset) < .01 && Math.abs(offsetVelocity) < .03
      && Math.abs(length - nextLength) < .01 && Math.abs(thickness - nextThickness) < .01 && Math.abs(reveal - nextReveal) < .001;
    if (settled && (!dragging || now - lastMove > 70)) {
      if (!dragging) { position = target; velocity = bend = bendVelocity = offset = offsetVelocity = 0; }
      reveal = nextReveal; render(motion); previousFrame = null;
      if (!dragging) clearLayout();
    } else animationFrame = window.requestAnimationFrame(animate);
  };
  const wake = (): void => {
    if (destroyed) return;
    if (reduced()) { window.cancelAnimationFrame(animationFrame); animationFrame = 0; animate(performance.now()); }
    else if (!animationFrame) animationFrame = window.requestAnimationFrame(animate);
  };
  const clearHide = (): void => { window.clearTimeout(hideTimer); hideTimer = 0; };
  const visibility = (): void => {
    if (hovered || focused || dragging) { clearHide(); visible = true; wake(); }
    else if (!hideTimer) hideTimer = window.setTimeout(() => { hideTimer = 0; visible = false; wake(); }, 450);
  };
  const changeCollapsed = (next: boolean): void => {
    if (next === collapsed) return;
    collapsed = next; options.onCollapsedChange(next);
  };
  const finish = (cancel: boolean, event?: PointerEvent): void => {
    if (!dragging || event && event.pointerId !== pointerId) return;
    dragging = false;
    if (cancel) { width = before.width; changeCollapsed(before.collapsed); }
    else if (!collapsed) options.onWidthChange(width);
    target = collapsed ? SIDEBAR_WIDTH.collapsed : width;
    velocity = speed = excess = 0;
    if (collapsed && !projectPreview()) {
      position = target;
      bend = bendVelocity = offset = offsetVelocity = 0;
      clearLayout();
    }
    const id = pointerId; pointerId = null;
    if (id !== null && handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
    handle.removeAttribute('data-dragging');
    hovered = false; visibility(); render(); wake();
  };
  on(handle, 'pointerenter', (event) => { if (event.pointerType !== 'touch') { hovered = true; visibility(); } });
  on(handle, 'pointerleave', () => { hovered = false; visibility(); });
  on(handle, 'focus', () => { focused = true; visibility(); });
  on(handle, 'blur', () => { focused = false; visibility(); });
  on(handle, 'pointerdown', (event) => {
    if (dragging || event.button !== 0 || event.isPrimary === false) return;
    event.preventDefault();
    before = { width, collapsed }; startX = event.clientX;
    const bounded = clamp(position, collapsed ? SIDEBAR_WIDTH.collapsed : SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max);
    const delta = position - bounded;
    startRaw = lastRaw = bounded - Math.sign(delta) * 35 * Math.log(1 - Math.min(Math.abs(delta) / 15, .999999));
    lastTime = event.timeStamp; speed = velocity = excess = 0;
    dragging = layoutActive = true; pointerId = event.pointerId; handle.dataset.dragging = '';
    try { handle.setPointerCapture?.(event.pointerId); } catch { finish(true); return; }
    visibility(); render();
  });
  on(handle, 'pointermove', (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const raw = startRaw + event.clientX - startX;
    speed = clamp((raw - lastRaw) / Math.max((event.timeStamp - lastTime) / 1000, .008), -2200, 2200);
    lastRaw = raw; lastTime = event.timeStamp; lastMove = performance.now();
    if (!collapsed && raw < SIDEBAR_WIDTH.min) changeCollapsed(true);
    else if (collapsed && raw >= SIDEBAR_WIDTH.expand) changeCollapsed(false);
    target = clamp(raw, SIDEBAR_WIDTH.collapsed, SIDEBAR_WIDTH.max);
    excess = raw - target;
    if (!collapsed) width = boundWidth(raw);
    position = reduced() ? target : target + Math.sign(excess) * 15 * (1 - Math.exp(-Math.abs(excess) / 35));
    render(); wake();
  });
  on(handle, 'pointerup', (event) => finish(false, event));
  on(handle, 'pointercancel', (event) => finish(true, event));
  on(handle, 'lostpointercapture', (event) => finish(false, event));
  on(window, 'blur', () => { finish(true); hovered = focused = false; visibility(); });
  on(window, 'keydown', (event) => { if (event.key === 'Escape' && dragging) { event.preventDefault(); finish(true); } });
  on(handle, 'keydown', (event) => {
    if (dragging || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowLeft' && (collapsed || width === SIDEBAR_WIDTH.min)) changeCollapsed(true);
    else {
      const next = event.key === 'Home' ? SIDEBAR_WIDTH.min : event.key === 'End' ? SIDEBAR_WIDTH.max
        : collapsed ? width : width + (event.key === 'ArrowLeft' ? -16 : 16);
      width = boundWidth(next); changeCollapsed(false); options.onWidthChange(width);
    }
    position = target = collapsed ? SIDEBAR_WIDTH.collapsed : width; velocity = 0;
    clearLayout(); render(); wake();
  });
  const preferenceChanged = (): void => { wake(); };
  media?.addEventListener('change', preferenceChanged);
  render();
  return {
    update: (next: Options): void => {
      options = next;
      if (dragging) { render(); return; }
      width = boundWidth(next.width); collapsed = next.collapsed;
      target = collapsed ? SIDEBAR_WIDTH.collapsed : width;
      if (!layoutActive) { position = target; velocity = 0; }
      render(); wake();
    },
    getState: () => ({ position, bend, offset, dragging, collapsed }),
    destroy: (): void => {
      if (destroyed) return;
      destroyed = true; dragging = false;
      if (pointerId !== null && handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      window.cancelAnimationFrame(animationFrame); clearHide(); clearLayout();
      handle.removeAttribute('data-dragging'); handle.style.removeProperty('transform');
      media?.removeEventListener('change', preferenceChanged);
      listeners.splice(0).forEach((remove) => remove());
    },
  };
};
