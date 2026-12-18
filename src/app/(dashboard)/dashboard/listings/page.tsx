import ListingStudio from '@/components/listings/ListingStudio';
import { LISTING_CHANNELS, type ListingChannel } from '@/lib/marketing/listingCopy';

export default async function ListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ product?: string | string[]; channel?: string | string[] }>;
}) {
  const { product, channel } = await searchParams;
  const initialChannel = LISTING_CHANNELS.find(c => c === channel);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">Listings</h1>
        <p className="mt-2 text-sm text-gray-700">
          Your Facebook Marketplace and KSL to-do list: what to post, renew, reprice or take down. Copy is written for you;
          posting takes about a minute each.
        </p>
      </div>

      <ListingStudio
        initialProductId={typeof product === 'string' ? product : undefined}
        initialChannel={initialChannel as ListingChannel | undefined}
      />
    </div>
  );
}
