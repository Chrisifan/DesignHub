import { isDrawingImageCount, type DrawingImageCount } from '../../features/agent/drawing-count';
const countKey = 'designhub.drawing.default-count';
export const readDefaultImageCount = (): DrawingImageCount => {
  try { const value = Number(localStorage.getItem(countKey)); return isDrawingImageCount(value) ? value : 1; } catch { return 1; }
};
export const saveDefaultImageCount = (count: DrawingImageCount): void => {
  try { localStorage.setItem(countKey, String(count)); } catch { /* Session preference still applies when storage is unavailable. */ }
};
