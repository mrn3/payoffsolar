'use client';

import React, { useState } from 'react';
import { FaTruck } from 'react-icons/fa';
import type { FulfillmentProviderId } from '@/lib/fulfillment/providers';
import FulfillmentModal from './FulfillmentModal';

interface FulfillOrderButtonProps {
  orderId: string;
  suggestedProvider: FulfillmentProviderId | null;
}

export default function FulfillOrderButton({ orderId, suggestedProvider }: FulfillOrderButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500"
      >
        <FaTruck className="mr-2 h-4 w-4" />
        Fulfill Order
      </button>
      {open && <FulfillmentModal orderId={orderId} suggestedProvider={suggestedProvider} onClose={() => setOpen(false)} />}
    </>
  );
}
