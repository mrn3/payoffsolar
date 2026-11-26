'use client';

import React, { useEffect, useState } from 'react';
import GooglePlacesAddressInput from '@/components/ui/GooglePlacesAddressInput';
import { loadShippingLocation, saveShippingLocation, type ShippingLocation } from '@/lib/utils/checkoutStorage';

interface EstimateMethod {
  name: string;
  cost: number;
  type?: string;
}

interface EstimateResult {
  methods: EstimateMethod[];
  palletShipping?: {
    zoneLabel?: string;
    error?: string;
    lines: Array<{ pallets: number; firstPalletCost: number; additionalPalletCost: number; cost: number }>;
  };
}

interface ShippingEstimatorProps {
  productId: string;
  quantity: number; // Units, also for full-pallet purchases
  isPallet: boolean;
}

const EMPTY_LOCATION: ShippingLocation = { city: '', state: '', zip: '' };

const formatPrice = (price: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(price);

const isEstimable = (location: ShippingLocation) => !!location.state.trim() || /^\d{5}$/.test(location.zip.trim());

const describeLocation = (location: ShippingLocation) => {
  const cityState = [location.city, location.state].filter(Boolean).join(', ');
  return [cityState, location.zip].filter(Boolean).join(' ');
};

const inputClass = 'w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent';

/**
 * Product-page shipping estimate from a city, state and/or ZIP. The location is saved so
 * checkout can pre-fill the same city, state and ZIP.
 */
export default function ShippingEstimator({ productId, quantity, isPallet }: ShippingEstimatorProps) {
  // Only rendered on the client, so reading storage during initialization is safe
  const [saved] = useState(() => {
    const location = loadShippingLocation();
    return location ? { city: location.city, state: location.state, zip: location.zip } : EMPTY_LOCATION;
  });
  const [location, setLocation] = useState<ShippingLocation>(saved);
  const [submitted, setSubmitted] = useState<ShippingLocation | null>(isEstimable(saved) ? saved : null);
  const [result, setResult] = useState<EstimateResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!submitted || quantity <= 0) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch('/api/shipping/estimate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId, quantity, isPallet, location: submitted }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data?.error || 'Unable to estimate shipping right now');
        }
        setResult(data);
      } catch (err) {
        if (controller.signal.aborted) return;
        setResult(null);
        setError(err instanceof Error ? err.message : 'Unable to estimate shipping right now');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [submitted, productId, quantity, isPallet]);

  const requestEstimate = (next: ShippingLocation) => {
    const trimmed = { city: next.city.trim(), state: next.state.trim(), zip: next.zip.trim() };
    setLocation(trimmed);
    if (!isEstimable(trimmed)) {
      setResult(null);
      setError('Enter a state or a 5-digit ZIP code');
      return;
    }
    saveShippingLocation(trimmed);
    setSubmitted(trimmed);
  };

  const palletLine = result?.palletShipping?.lines[0];

  return (
    <section aria-labelledby="shipping-estimate-heading" className="mt-6 border border-gray-200 rounded-lg p-4">
      <h3 id="shipping-estimate-heading" className="text-sm font-semibold text-gray-900">Estimate shipping</h3>
      <p className="text-xs text-gray-500 mb-2">Look up your city or ZIP code, or enter it below.</p>

      <GooglePlacesAddressInput
        ariaLabel="Look up your location"
        placeholder="Search for your city or ZIP code..."
        onAddressSelect={({ city, state, zip }) => requestEstimate({ city, state, zip })}
        className={inputClass}
      />

      <form
        className="mt-2 grid grid-cols-2 sm:grid-cols-[1fr_5rem_6rem_auto] gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          requestEstimate(location);
        }}
      >
        <input
          aria-label="City"
          placeholder="City"
          value={location.city}
          onChange={e => setLocation(prev => ({ ...prev, city: e.target.value }))}
          className={`${inputClass} col-span-2 sm:col-span-1`}
        />
        <input
          aria-label="State"
          placeholder="State"
          value={location.state}
          onChange={e => setLocation(prev => ({ ...prev, state: e.target.value }))}
          className={inputClass}
        />
        <input
          aria-label="ZIP code"
          placeholder="ZIP"
          inputMode="numeric"
          value={location.zip}
          onChange={e => setLocation(prev => ({ ...prev, zip: e.target.value }))}
          className={inputClass}
        />
        <button
          type="submit"
          className="col-span-2 sm:col-span-1 px-4 py-2 rounded-md text-sm font-medium bg-gray-800 text-white hover:bg-gray-900 transition-colors"
        >
          Estimate
        </button>
      </form>

      <div className="mt-3 text-sm" aria-live="polite">
        {loading ? (
          <p className="text-gray-500">Calculating shipping...</p>
        ) : error ? (
          <p role="alert" className="text-red-600">{error}</p>
        ) : result && submitted ? (
          <div>
            <p className="text-gray-700 mb-1">
              Shipping to <span className="font-medium">{describeLocation(submitted)}</span>
              {isPallet && result.palletShipping?.zoneLabel && ` (${result.palletShipping.zoneLabel} pallet rate)`}:
            </p>
            {result.palletShipping?.error && (
              <p className="text-red-600 mb-1">{result.palletShipping.error}</p>
            )}
            {result.methods.length > 0 ? (
              <ul className="space-y-1">
                {result.methods.map(method => (
                  <li key={method.name} className="flex justify-between gap-4">
                    <span className="text-gray-700">{method.name}</span>
                    <span className="font-medium text-gray-900">{method.cost === 0 ? 'Free' : formatPrice(method.cost)}</span>
                  </li>
                ))}
              </ul>
            ) : !result.palletShipping?.error && (
              <p className="text-gray-600">No shipping options are available to this location.</p>
            )}
            {palletLine && palletLine.pallets > 1 && (
              <p className="mt-1 text-xs text-gray-600">
                Pallet freight: {formatPrice(palletLine.firstPalletCost)} for the first pallet
                + {palletLine.pallets - 1} × {formatPrice(palletLine.additionalPalletCost)} for additional pallets
              </p>
            )}
            <p className="mt-2 text-xs text-gray-500">
              Estimate for this item only. Final shipping is calculated at checkout.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
