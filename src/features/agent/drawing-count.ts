/** Bound independent output files; subjects inside one file do not affect this count. */
export const drawingImageCounts = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type DrawingImageCount = typeof drawingImageCounts[number];
export const isDrawingImageCount = (value: unknown): value is DrawingImageCount => typeof value === 'number' && drawingImageCounts.includes(value as DrawingImageCount);
