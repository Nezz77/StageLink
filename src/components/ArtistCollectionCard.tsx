import type { CollectionListing } from './CollectionDetailPage';
import { useListingPhotoSources } from '../lib/useListingPhotoSources';

interface ArtistCollectionCardProps {
  listing: CollectionListing;
  onOpen: (listing: CollectionListing) => void;
}

const fallbackImage = '/dashboard-stage-fallback.svg';

export default function ArtistCollectionCard({ listing, onOpen }: ArtistCollectionCardProps) {
  const photos = useListingPhotoSources(listing.portfolioPhotos);
  const displayImages = photos.length ? photos.map(photo => photo.url) :
    listing.images.length ? listing.images.slice(0, 5) : [fallbackImage];
  const target = listing.type === 'artist' ? 'Collection' : 'Listing';

  return (
    <button
      type="button"
      className={`collection-card relative isolate mx-auto block h-[350px] w-[300px] max-w-full cursor-pointer select-none rounded-[40px] text-left shadow-sm ${listing.type === 'equipment' ? 'restored-equipment-card' : 'restored-artist-card'}`}
      aria-label={`View ${listing.name} ${target.toLowerCase()}`}
      onClick={() => onOpen(listing)}
    >
      <span aria-hidden="true" className="absolute inset-0 z-10 flex justify-center pt-8">
        {displayImages.map((src, index) => (
          <span
            key={`${src}-${index}`}
            className="collection-card-photo absolute h-[250px] w-[200px] max-w-[80%] overflow-hidden rounded-[24px] border border-white/75 bg-white shadow-xl"
            style={{ zIndex: displayImages.length - index }}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              className="h-full w-full object-cover"
              onError={(event) => {
                if (event.currentTarget.getAttribute('src') !== fallbackImage) event.currentTarget.src = fallbackImage;
              }}
            />
            {index === 0 && (
              <span className="absolute right-3 top-3 text-[10px] font-bold tracking-wider text-white/80">
                {listing.name.toUpperCase().replace(/\s+/g, '').slice(0, 8)}
              </span>
            )}
          </span>
        ))}
      </span>
      <span className="collection-card-folder absolute inset-x-0 bottom-0 z-50 h-[180px]">
        <svg aria-hidden="true" viewBox="0 0 300 180" preserveAspectRatio="none" className="absolute inset-0 h-full w-full drop-shadow-[0_-4px_16px_rgba(0,0,0,0.1)]">
          <path d="M 0,80 C 0,80 0,60 20,60 L 80,60 C 100,60 110,80 130,80 L 280,80 C 300,80 300,100 300,100 L 300,140 A 40,40 0 0,1 260,180 L 40,180 A 40,40 0 0,1 0,140 Z" fill="#1A1A1A" />
        </svg>
        <span className="absolute inset-0 flex flex-col justify-between px-8 py-6 text-white/90">
          <span className="mt-14 text-xl font-medium leading-tight">View<br />{target}</span>
          <span className="mb-2 line-clamp-3 text-xs leading-relaxed text-white/75">{listing.description}</span>
        </span>
      </span>
    </button>
  );
}
