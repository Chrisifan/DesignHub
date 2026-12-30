import { useEffect, useRef, useState } from 'react';

import { acquireProjectAssetImage } from './project-asset-image';
import { defaultProjectCoverUrl } from './project-cover';

type ProjectCoverImageProps = {
  libraryId?: string;
  projectId: string;
  coverAssetId?: string;
  previewUrl?: string;
  alt: string;
};

export const ProjectCoverImage = ({ libraryId, projectId, coverAssetId, previewUrl, alt }: ProjectCoverImageProps) => {
  const imageRef = useRef<HTMLImageElement>(null);
  const [source, setSource] = useState(previewUrl ?? defaultProjectCoverUrl);

  useEffect(() => {
    setSource(previewUrl ?? defaultProjectCoverUrl);
    if (previewUrl || !libraryId || !coverAssetId) return;
    let cancelled = false;
    let asset: ReturnType<typeof acquireProjectAssetImage> | undefined;
    const load = () => {
      asset = acquireProjectAssetImage({ libraryId, projectId, assetId: coverAssetId });
      void asset.source.then((url) => { if (!cancelled && url) setSource(url); });
    };
    let observer: IntersectionObserver | undefined;
    if (imageRef.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        if (cancelled || asset || !entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        load();
      });
      observer.observe(imageRef.current);
    } else {
      load();
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      asset?.release();
    };
  }, [coverAssetId, previewUrl, projectId, libraryId]);

  return (
    <img
      ref={imageRef}
      className="project-cover__image"
      src={source}
      alt={alt}
      decoding="async"
      onError={() => {
        if (source !== defaultProjectCoverUrl) setSource(defaultProjectCoverUrl);
      }}
    />
  );
};
