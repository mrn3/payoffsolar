import React from 'react';
import { format } from 'date-fns';
import { FaExternalLinkAlt, FaTruck } from 'react-icons/fa';
import type { OrderFulfillment } from '@/lib/models';
import { getFulfillmentProvider } from '@/lib/fulfillment/providers';
import { getCarrierTrackingUrl } from '@/lib/fulfillment/carrierTracking';

interface OrderFulfillmentsCardProps {
  fulfillments: OrderFulfillment[];
}

export default function OrderFulfillmentsCard({ fulfillments }: OrderFulfillmentsCardProps) {
  if (fulfillments.length === 0) return null;

  return (
    <div className="bg-white shadow rounded-lg p-6">
      <h2 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
        <FaTruck className="mr-2 h-5 w-5 text-gray-400" />
        Shipments
      </h2>
      <ul className="space-y-4">
        {fulfillments.map(f => (
          <li key={f.id} className="text-sm">
            <div className="flex justify-between">
              <span className="font-medium text-gray-900">{f.carrier_name || getFulfillmentProvider(f.provider)?.name || f.provider}</span>
              {f.price != null && <span className="text-gray-700">${Number(f.price).toFixed(2)}</span>}
            </div>
            <div className="text-gray-500">
              {getFulfillmentProvider(f.provider)?.name || f.provider}
              {f.pickup_date && <> · Pickup {format(new Date(`${f.pickup_date}T12:00:00`), 'MMM d, yyyy')}</>}
            </div>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 text-gray-700">
              {f.bol_number && (<><dt className="text-gray-500">BOL #</dt><dd>{f.bol_number}</dd></>)}
              {f.pro_number && (<><dt className="text-gray-500">PRO #</dt><dd>{f.pro_number}</dd></>)}
              {f.pickup_number && (<><dt className="text-gray-500">Pickup #</dt><dd>{f.pickup_number}</dd></>)}
              {f.external_id && (<><dt className="text-gray-500">{f.provider === 'ware_solar' ? 'Order #' : 'Shipment ID'}</dt><dd>{f.external_id}</dd></>)}
            </dl>
            {getCarrierTrackingUrl(f.carrier_name, f.pro_number) && (
              <a
                href={getCarrierTrackingUrl(f.carrier_name, f.pro_number)!}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center text-blue-600 hover:text-blue-800"
              >
                Track shipment <FaExternalLinkAlt className="ml-1 h-3 w-3" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
