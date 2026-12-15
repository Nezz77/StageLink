import { useDashboard } from "../lib/DashboardContext"
import { collectionsFor } from "../lib/catalogPresentation"
import type { CollectionListing } from "./CollectionDetailPage"
import CollectionBrowsePage from "./CollectionBrowsePage"

export default function BrowseArtistsPage({
  onOpenCollection,
  initialQuery,
}: {
  onOpenCollection: (listing: CollectionListing) => void
  initialQuery?: string
}) {
  const { state } = useDashboard()
  return (
    <CollectionBrowsePage
      listings={collectionsFor(state, "artist")}
      type="artist"
      title="Browse Collections"
      description="Curated artist portfolios and recent drops"
      onOpenCollection={onOpenCollection}
      initialQuery={initialQuery}
    />
  )
}
