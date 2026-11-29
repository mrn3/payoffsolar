'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { FaExternalLinkAlt, FaMapMarkerAlt, FaSpinner, FaSyncAlt } from 'react-icons/fa';
import { FREIGHT_CARRIERS, findFreightCarrier, getCarrierTrackingUrl } from '@/lib/fulfillment/carrierTracking';

interface OrderTrackingCardProps {
  orderId: string;
  carrierName: string | null;
  proNumber: string | null;
  canEdit: boolean;
  hasInxpressShipments: boolean;
}

const inputClass =
  'block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500';

export default function OrderTrackingCard({ orderId, carrierName, proNumber, canEdit, hasInxpressShipments }: OrderTrackingCardProps) {
  const router = useRouter();
  const [saved, setSaved] = useState({ carrier: carrierName || '', pro: proNumber || '' });
  const [carrier, setCarrier] = useState(saved.carrier);
  const [pro, setPro] = useState(saved.pro);
  const [busy, setBusy] = useState<'save' | 'refresh' | null>(null);

  const trackingUrl = getCarrierTrackingUrl(carrier, pro);
  const knownCarrier = findFreightCarrier(carrier);
  const dirty = carrier.trim() !== saved.carrier || pro.trim() !== saved.pro;

  if (!canEdit) {
    const url = getCarrierTrackingUrl(carrierName, proNumber);
    if (!proNumber) return null;
    return (
      <div className="bg-white shadow rounded-lg p-6">
        <h2 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
          <FaMapMarkerAlt className="mr-2 h-5 w-5 text-gray-400" />
          Tracking
        </h2>
        <dl className="space-y-2 text-sm">
          {carrierName && (
            <div>
              <dt className="text-gray-500">Carrier</dt>
              <dd className="text-gray-900">{carrierName}</dd>
            </div>
          )}
          <div>
            <dt className="text-gray-500">PRO number</dt>
            <dd className="text-gray-900">{proNumber}</dd>
          </div>
        </dl>
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center text-sm text-blue-600 hover:text-blue-800">
            Track shipment <FaExternalLinkAlt className="ml-1 h-3 w-3" />
          </a>
        )}
      </div>
    );
  }

  const save = async () => {
    setBusy('save');
    try {
      const res = await fetch(`/api/orders/${orderId}/tracking`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ carrier_name: carrier, pro_number: pro }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save tracking');
      const next = { carrier: data.carrier_name || '', pro: data.pro_number || '' };
      setSaved(next);
      setCarrier(next.carrier);
      setPro(next.pro);
      toast.success('Tracking saved');
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save tracking');
    } finally {
      setBusy(null);
    }
  };

  const refreshFromInxpress = async () => {
    setBusy('refresh');
    try {
      const res = await fetch(`/api/orders/${orderId}/fulfillment/inxpress/tracking`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to get tracking from InXpress');
      const next = { carrier: data.carrierName || '', pro: data.proNumber || '' };
      setSaved(next);
      setCarrier(next.carrier);
      setPro(next.pro);
      toast.success(data.proNumber ? `PRO ${data.proNumber}` : 'InXpress has not assigned a PRO number yet');
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to get tracking from InXpress');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-white shadow rounded-lg p-6">
      <h2 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
        <FaMapMarkerAlt className="mr-2 h-5 w-5 text-gray-400" />
        Tracking
      </h2>
      <div className="space-y-3">
        <div>
          <label htmlFor="tracking-carrier" className="block text-sm font-medium text-gray-500">Carrier</label>
          <input
            id="tracking-carrier"
            list="tracking-carrier-options"
            className={inputClass}
            value={carrier}
            placeholder="e.g. Saia, XPO, ABF"
            onChange={e => setCarrier(e.target.value)}
          />
          <datalist id="tracking-carrier-options">
            {FREIGHT_CARRIERS.map(c => (
              <option key={c.name} value={c.name} />
            ))}
          </datalist>
        </div>
        <div>
          <label htmlFor="tracking-pro" className="block text-sm font-medium text-gray-500">PRO number</label>
          <input id="tracking-pro" className={inputClass} value={pro} onChange={e => setPro(e.target.value)} />
        </div>

        <div className="text-sm">
          {trackingUrl ? (
            <a href={trackingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-blue-600 hover:text-blue-800 break-all">
              Track on {knownCarrier?.name} <FaExternalLinkAlt className="ml-1 h-3 w-3 flex-shrink-0" />
            </a>
          ) : (
            <span className="text-gray-500">
              {!pro.trim()
                ? 'Enter a PRO number to get a tracking link.'
                : carrier.trim()
                  ? `No tracking link for "${carrier.trim()}".`
                  : 'Choose a carrier to get a tracking link.'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={save}
            disabled={!dirty || !!busy}
            className="inline-flex items-center rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'save' && <FaSpinner className="mr-2 h-3 w-3 animate-spin" />}
            Save
          </button>
          {hasInxpressShipments && (
            <button
              type="button"
              onClick={refreshFromInxpress}
              disabled={!!busy}
              className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              {busy === 'refresh' ? <FaSpinner className="mr-2 h-3 w-3 animate-spin" /> : <FaSyncAlt className="mr-2 h-3 w-3" />}
              Get PRO from InXpress
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
