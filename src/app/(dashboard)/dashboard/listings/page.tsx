'use client';

import React from 'react';
import Link from 'next/link';
import ListingStatusDashboard from '@/components/listings/ListingStatusDashboard';

export default function ListingsPage() {
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Marketplace Listings</h1>
          <p className="mt-2 text-sm text-gray-700">
            Manage and monitor your product listings across multiple platforms.
          </p>
        </div>
        <Link
          href="/dashboard/listings/studio"
          className="inline-flex items-center rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
        >
          Open Listing Studio
        </Link>
      </div>

      <ListingStatusDashboard />
    </div>
  );
}
