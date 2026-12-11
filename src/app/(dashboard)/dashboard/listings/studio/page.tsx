import ListingStudio from '@/components/listings/ListingStudio';

export default function ListingStudioPage() {
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">Listing Studio</h1>
        <p className="mt-2 text-sm text-gray-700">
          Generate Facebook Marketplace and KSL listings from your catalog, post them in about a minute each, and track renewals.
        </p>
      </div>

      <ListingStudio />
    </div>
  );
}
