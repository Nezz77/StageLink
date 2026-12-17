import { useEffect, useState } from 'react';
import { connectedPortfolio, type ListingPhoto } from './connectedPortfolio';

type PhotoSource = ListingPhoto & { url: string };

export function useListingPhotoSources(photos?: ListingPhoto[], publicView = true) {
  const [result, setResult] = useState<{ photos: ListingPhoto[]; sources: PhotoSource[] } | null>(null);
  useEffect(() => {
    const api = connectedPortfolio;
    if (!api || !photos?.length) return;
    const request = new AbortController();
    const sources: PhotoSource[] = [];
    void (async () => {
      for (const photo of photos) {
        try {
          const blob = await api.photoPreview(photo.assetId, request.signal, publicView ? photo.itemId : undefined);
          if (request.signal.aborted) return;
          sources.push({ ...photo, url: URL.createObjectURL(blob) });
          setResult({ photos, sources: [...sources] });
        } catch {
          if (request.signal.aborted) return;
        }
      }
    })();
    return () => {
      request.abort();
      sources.forEach(photo => URL.revokeObjectURL(photo.url));
    };
  }, [photos, publicView]);
  return result?.photos === photos ? result?.sources ?? [] : [];
}
