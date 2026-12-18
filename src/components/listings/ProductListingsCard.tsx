'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { FaExternalLinkAlt } from 'react-icons/fa';
import { LISTING_CHANNELS } from '@/lib/marketing/listingCopy';
import {
  ACTION_BADGE_CLASSES,
  CHANNEL_INFO,
  getChannelListing,
  getListingAction,
  type QueueProduct,
} from '@/lib/marketing/listingQueue';

/** Marketplace listing status for one product, linking into the Listings page to act on it. */
export default function ProductListingsCard({ productId }: { productId: string }) {
  const [product, setProduct] = useState<QueueProduct | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/listings?productId=${encodeURIComponent(productId)}`)
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('Failed to load'))))
      .then(data => !cancelled && setProduct(data.products?.[0] || null))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [productId]);

  return (
    <div className="rounded-lg bg-white p-6 shadow">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-medium text-gray-900">Marketplace listings</h2>
        <Link href={`/dashboard/listings?product=${productId}`} className="text-sm text-green-700 hover:underline">
          Open in Listings →
        </Link>
      </div>
      {error ? (
        <p className="text-sm text-red-600">Could not load listing status.</p>
      ) : !product ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {LISTING_CHANNELS.map(channel => {
            const action = getListingAction(product, channel);
            const listing = getChannelListing(product, channel);
            return (
              <li key={channel} className="flex flex-wrap items-center gap-3 py-3">
                <span className="w-44 text-sm font-medium text-gray-900">{CHANNEL_INFO[channel].label}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_BADGE_CLASSES[action.kind]}`}>
                  {action.label}
                </span>
                {listing?.status === 'active' && listing.listing_url && (
                  <a
                    href={listing.listing_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-xs text-gray-600 hover:underline"
                  >
                    View listing <FaExternalLinkAlt className="ml-1 h-3 w-3" />
                  </a>
                )}
                <Link
                  href={`/dashboard/listings?product=${productId}&channel=${channel}`}
                  className="ml-auto rounded-md border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  {action.todo ? 'Do it' : 'Open'}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
