import type { AssetReadInput } from '../../features/assets/asset-store';
import { getDesktopApi } from '../../platform/runtime';

type AssetImage = { consumers: number; url?: string };
const images = new Map<string, { image: AssetImage; source: Promise<string | null> }>();

export const acquireProjectAssetImage = (input: AssetReadInput) => {
  const key = JSON.stringify([input.libraryId, input.projectId, input.assetId]);
  let entry = images.get(key);
  if (!entry) {
    const image: AssetImage = { consumers: 0 };
    const load = async (): Promise<string | null> => {
      try {
        if (image.consumers === 0) return null;
        const bytes = await getDesktopApi().readAsset?.(input);
        if (!bytes || image.consumers === 0) return null;
        image.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
        return image.url;
      } catch {
        return null;
      } finally {
        if (!image.url && images.get(key)?.image === image) images.delete(key);
      }
    };
    entry = { image, source: Promise.resolve().then(load) };
    images.set(key, entry);
  }

  const { image, source } = entry;
  image.consumers += 1;
  let released = false;
  return {
    source,
    release: () => {
      if (released) return;
      released = true;
      image.consumers -= 1;
      if (image.consumers > 0) return;
      if (images.get(key)?.image === image) images.delete(key);
      if (image.url) URL.revokeObjectURL(image.url);
    },
  };
};
