import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountSidebarResize } from './sidebar-resize-runtime';

let time = 0;
let nextFrame = 0;
const frames = new Map<number, FrameRequestCallback>();
const cleanups: Array<() => void> = [];
const tick = (count = 180): void => {
  for (let i = 0; i < count; i++) {
    time += 1000 / 60;
    const pending = [...frames.values()]; frames.clear();
    pending.forEach((callback) => callback(time));
  }
};
const pointer = (node: Element, type: string, x: number, extra = {}): void => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0 });
  Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, timeStamp: time, ...extra }).forEach(([key, value]) => Object.defineProperty(event, key, { value }));
  node.dispatchEvent(event);
};
const mount = (collapsed = false, reducedMotion = false) => {
  const frame = document.createElement('div');
  frame.innerHTML = '<div role="separator" tabindex="0"><svg><path/><path/></svg></div>';
  document.body.append(frame);
  const handle = frame.firstElementChild as HTMLElement;
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => false;
  const onWidthChange = vi.fn();
  const onCollapsedChange = vi.fn();
  const controller = mountSidebarResize(handle, frame, { width: 232, collapsed, onWidthChange, onCollapsedChange, reducedMotion });
  cleanups.push(controller.destroy);
  return { frame, handle, onWidthChange, onCollapsedChange, ...controller };
};

beforeEach(() => {
  time = 0; nextFrame = 0; frames.clear();
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  document.body.replaceChildren(); vi.restoreAllMocks();
});

it('follows the pointer, bends with motion and springs back from the maximum', () => {
  const c = mount();
  pointer(c.handle, 'pointerdown', 232);
  time += 16; pointer(c.handle, 'pointermove', 300); tick(3);
  expect(c.getState().position).toBe(300);
  expect(c.getState().bend).toBeGreaterThan(0);
  time += 16; pointer(c.handle, 'pointermove', 260); tick(5);
  expect(c.getState().bend).toBeLessThan(0);
  time += 16; pointer(c.handle, 'pointermove', 1000); tick();
  expect(c.getState().position).toBeGreaterThan(360);
  expect(c.getState().position).toBeLessThanOrEqual(375);
  pointer(c.handle, 'pointerup', 1000); tick();
  expect(c.getState()).toMatchObject({ position: 360, bend: 0, dragging: false });
  expect(c.onWidthChange).toHaveBeenLastCalledWith(360);
  expect(c.frame.style.getPropertyValue('--sidebar-resize-width')).toBe('');
  expect(frames.size).toBe(0);
});

it('collapses strictly below the minimum and keeps the same drag alive until near the maximum', () => {
  const c = mount();
  pointer(c.handle, 'pointerdown', 232);
  pointer(c.handle, 'pointermove', 200);
  expect(c.onCollapsedChange).not.toHaveBeenCalled();
  pointer(c.handle, 'pointermove', 199);
  expect(c.onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true);
  expect(c.getState().dragging).toBe(true);
  expect(c.frame.style.getPropertyValue('--sidebar-resize-width')).toBe('56px');
  pointer(c.handle, 'pointermove', 343);
  expect(c.onCollapsedChange).toHaveBeenCalledTimes(1);
  pointer(c.handle, 'pointermove', 344);
  expect(c.onCollapsedChange).toHaveBeenLastCalledWith(false);
  pointer(c.handle, 'pointermove', 320);
  pointer(c.handle, 'pointerup', 320); tick();
  expect(c.onWidthChange).toHaveBeenLastCalledWith(320);
});

it('returns the handle to the collapsed edge immediately after release and reopens to a chosen width', () => {
  const c = mount();
  pointer(c.handle, 'pointerdown', 232);
  pointer(c.handle, 'pointermove', 199);
  pointer(c.handle, 'pointerup', 199);
  expect(c.frame).not.toHaveAttribute('data-sidebar-resizing');
  expect(c.handle.style.transform).toBe('');
  expect(c.getState()).toMatchObject({ position: 56, collapsed: true, dragging: false });

  pointer(c.handle, 'pointerdown', 56);
  pointer(c.handle, 'pointermove', 344);
  pointer(c.handle, 'pointermove', 296);
  pointer(c.handle, 'pointerup', 296);
  expect(c.onCollapsedChange).toHaveBeenLastCalledWith(false);
  expect(c.onWidthChange).toHaveBeenLastCalledWith(296);
  expect(c.getState()).toMatchObject({ position: 296, collapsed: false, dragging: false });
});

it('allows pulling out a collapsed rail and snaps back when the expansion threshold is not reached', () => {
  const c = mount(true);
  pointer(c.handle, 'pointerdown', 56);
  pointer(c.handle, 'pointermove', 330);
  expect(c.frame.style.getPropertyValue('--sidebar-resize-width')).toBe('56px');
  expect(c.onCollapsedChange).not.toHaveBeenCalled();
  pointer(c.handle, 'pointerup', 330); tick();
  expect(c.getState().position).toBe(56);
  expect(c.onWidthChange).not.toHaveBeenCalled();
  pointer(c.handle, 'pointerdown', 56);
  pointer(c.handle, 'pointermove', 350);
  expect(c.onCollapsedChange).toHaveBeenLastCalledWith(false);
  pointer(c.handle, 'pointerup', 350); tick();
  expect(c.onWidthChange).toHaveBeenLastCalledWith(350);
});

it.each(['pointercancel', 'escape', 'blur'])('rolls back width and collapse state on %s', (cancel) => {
  const c = mount();
  pointer(c.handle, 'pointerdown', 232);
  pointer(c.handle, 'pointermove', 190);
  if (cancel === 'escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  else if (cancel === 'blur') window.dispatchEvent(new Event('blur'));
  else pointer(c.handle, cancel, 190);
  tick();
  expect(c.getState()).toMatchObject({ position: 232, dragging: false });
  expect(c.onCollapsedChange).toHaveBeenLastCalledWith(false);
  expect(c.onWidthChange).not.toHaveBeenCalled();
});

it('ignores secondary pointers, ends lost capture and cleans up an active drag', () => {
  const c = mount();
  pointer(c.handle, 'pointerdown', 232, { button: 2 });
  expect(c.getState().dragging).toBe(false);
  pointer(c.handle, 'pointerdown', 232);
  pointer(c.handle, 'pointermove', 300, { pointerId: 2 });
  pointer(c.handle, 'pointerup', 300, { pointerId: 2 });
  expect(c.getState()).toMatchObject({ position: 232, dragging: true });
  pointer(c.handle, 'pointermove', 300);
  pointer(c.handle, 'lostpointercapture', 300); tick();
  expect(c.onWidthChange).toHaveBeenLastCalledWith(300);
  pointer(c.handle, 'pointerdown', 300);
  c.destroy(); tick();
  expect(c.frame).not.toHaveAttribute('data-sidebar-resizing');
  expect(c.frame.style.getPropertyValue('--sidebar-resize-width')).toBe('');
  expect(frames.size).toBe(0);
});

it('supports keyboard resize and collapse/expand without requiring a long pointer drag', () => {
  const c = mount();
  const key = (value: string): void => { c.handle.dispatchEvent(new KeyboardEvent('keydown', { key: value, cancelable: true })); tick(); };
  key('ArrowRight'); expect(c.onWidthChange).toHaveBeenLastCalledWith(248);
  key('Home'); expect(c.onWidthChange).toHaveBeenLastCalledWith(200);
  key('ArrowLeft'); expect(c.onCollapsedChange).toHaveBeenLastCalledWith(true);
  key('ArrowRight'); expect(c.onCollapsedChange).toHaveBeenLastCalledWith(false);
  key('End'); expect(c.onWidthChange).toHaveBeenLastCalledWith(360);
});

it('honors reduced motion and cancels all scheduled work when destroyed', () => {
  const c = mount(false, true);
  pointer(c.handle, 'pointerdown', 232);
  pointer(c.handle, 'pointermove', 600);
  expect(c.getState()).toMatchObject({ position: 360, bend: 0 });
  pointer(c.handle, 'pointerup', 600);
  expect(c.getState().position).toBe(360);
  c.destroy();
  expect(frames.size).toBe(0);
});
