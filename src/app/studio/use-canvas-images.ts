import { useEffect, useRef, useState } from 'react';
import type { ProjectDesign } from '../../features/projects/metadata';
import { getDesktopApi } from '../../platform/runtime';

type CanvasImage = { url?: string; image?: HTMLImageElement; loaded?: boolean };
type CanvasImages = { libraryId?: string; projectId: string; assets: Map<string, CanvasImage> };

const releaseImage = (entry: CanvasImage): void => {
  if (entry.image) {
    entry.image.onload = null;
    entry.image.onerror = null;
  }
  if (entry.url) URL.revokeObjectURL(entry.url);
};

/** Polling changes snapshot identity; only asset identity invalidates a decoded image. */
export const useCanvasImages = (libraryId: string | undefined, projectId: string, designs: readonly ProjectDesign[]): Record<string, HTMLImageElement> => {
  const cacheRef = useRef<CanvasImages | null>(null);
  const [, updateImages] = useState(0);

  useEffect(() => {
    const cache: CanvasImages = { libraryId, projectId, assets: new Map() };
    cacheRef.current = cache;
    return () => {
      cache.assets.forEach(releaseImage);
      cache.assets.clear();
      if (cacheRef.current === cache) cacheRef.current = null;
    };
  }, [libraryId, projectId]);

  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache || !libraryId) return;
    const assetIds = new Set(designs.map((design) => design.assetId));
    cache.assets.forEach((entry, assetId) => {
      if (assetIds.has(assetId)) return;
      releaseImage(entry);
      cache.assets.delete(assetId);
    });
    assetIds.forEach((assetId) => {
      if (cache.assets.has(assetId)) return;
      const entry: CanvasImage = {};
      cache.assets.set(assetId, entry);
      const isCurrent = (): boolean => cacheRef.current === cache && cache.assets.get(assetId) === entry;
      const discard = (): void => {
        if (!isCurrent()) return;
        releaseImage(entry);
        cache.assets.delete(assetId);
      };
      const load = async (): Promise<void> => {
        const bytes = await getDesktopApi().readAsset?.({ libraryId, projectId, assetId });
        if (!isCurrent()) return;
        if (!bytes) { discard(); return; }
        entry.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
        const image = new Image();
        entry.image = image;
        image.onload = () => {
          if (!isCurrent()) return;
          entry.loaded = true;
          updateImages((version) => version + 1);
        };
        image.onerror = discard;
        image.src = entry.url;
      };
      // A failed asset must not restart all other image loads on the next poll.
      void load().catch(discard);
    });
  }, [designs, libraryId, projectId]);

  const cache = cacheRef.current;
  if (!cache || cache.libraryId !== libraryId || cache.projectId !== projectId) return {};
  return Object.fromEntries(designs.flatMap((design) => {
    const entry = cache.assets.get(design.assetId);
    return entry?.loaded && entry.image ? [[design.id, entry.image]] : [];
  }));
};
