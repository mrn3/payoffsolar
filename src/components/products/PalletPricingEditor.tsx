'use client';

import React from 'react';
import {
  DEFAULT_PALLET_PRICING,
  PALLET_SHIPPING_ZONES,
  resolvePalletPricing,
  validatePalletSettings,
  type PalletPricingConfig,
  type PalletShippingZone,
} from '@/lib/utils/pallet';

export interface PalletFormValues {
  pallet_quantity: string;
  discount_per_unit: string;
  additional_pallet_percentage: string;
  shipping_rates: Record<PalletShippingZone, string>;
}

function configToForm(config: PalletPricingConfig, palletQuantity: string): PalletFormValues {
  const shipping_rates = {} as Record<PalletShippingZone, string>;
  for (const { key } of PALLET_SHIPPING_ZONES) {
    shipping_rates[key] = String(config.shipping_rates[key]);
  }
  return {
    pallet_quantity: palletQuantity,
    discount_per_unit: String(config.discount_per_unit),
    additional_pallet_percentage: String(config.additional_pallet_percentage),
    shipping_rates,
  };
}

export function palletFormFromProduct(product?: { pallet_quantity?: number | null; pallet_pricing?: unknown } | null): PalletFormValues {
  return configToForm(
    resolvePalletPricing(product?.pallet_pricing),
    product?.pallet_quantity ? String(product.pallet_quantity) : ''
  );
}

function formToPricing(values: PalletFormValues) {
  const shipping_rates = {} as Record<PalletShippingZone, string>;
  for (const { key } of PALLET_SHIPPING_ZONES) {
    shipping_rates[key] = values.shipping_rates[key];
  }
  return {
    discount_per_unit: values.discount_per_unit,
    additional_pallet_percentage: values.additional_pallet_percentage,
    shipping_rates,
  };
}

export function validatePalletForm(values: PalletFormValues): string | null {
  const blank = [values.discount_per_unit, values.additional_pallet_percentage, ...Object.values(values.shipping_rates)]
    .some(v => !v.trim());
  if (blank) return 'All pallet pricing fields are required';
  return validatePalletSettings(values.pallet_quantity.trim(), formToPricing(values))[0] || null;
}

/**
 * API payload; pricing equal to the defaults is stored as null so it follows future default changes.
 */
export function palletPayloadFromForm(values: PalletFormValues): {
  pallet_quantity: number | null;
  pallet_pricing: PalletPricingConfig | null;
} {
  const pricing = resolvePalletPricing(formToPricing(values));
  return {
    pallet_quantity: values.pallet_quantity.trim() ? Number(values.pallet_quantity) : null,
    pallet_pricing: JSON.stringify(pricing) === JSON.stringify(DEFAULT_PALLET_PRICING) ? null : pricing,
  };
}

interface PalletPricingEditorProps {
  value: PalletFormValues;
  onChange: (value: PalletFormValues) => void;
  error?: string | null;
}

const inputClass = 'block w-full py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-green-500 focus:border-green-500';

export default function PalletPricingEditor({ value, onChange, error }: PalletPricingEditorProps) {
  const update = (patch: Partial<PalletFormValues>) => onChange({ ...value, ...patch });
  const updateRate = (zone: PalletShippingZone, rate: string) =>
    onChange({ ...value, shipping_rates: { ...value.shipping_rates, [zone]: rate } });

  return (
    <div className="border border-gray-200 rounded-lg p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium text-gray-900">Full Pallet Pricing</h3>
          <p className="text-xs text-gray-500">
            Customers can buy full pallets of this solar panel at a per-panel discount, shipped by pallet freight.
            Leave the pallet quantity empty to disable pallet purchases.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(configToForm(DEFAULT_PALLET_PRICING, value.pallet_quantity))}
          className="text-xs text-green-700 hover:text-green-800 whitespace-nowrap"
        >
          Reset pricing to defaults
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="pallet_quantity" className="block text-sm font-medium text-gray-700">Pallet Quantity</label>
          <div className="mt-1 relative">
            <input
              id="pallet_quantity"
              type="number"
              min="1"
              step="1"
              value={value.pallet_quantity}
              onChange={e => update({ pallet_quantity: e.target.value })}
              className={`${inputClass} pl-3 pr-16`}
              placeholder="e.g. 31"
            />
            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
              <span className="text-gray-500 sm:text-sm">panels</span>
            </div>
          </div>
        </div>
        <div>
          <label htmlFor="pallet_discount_per_unit" className="block text-sm font-medium text-gray-700">Pallet Discount per Panel</label>
          <div className="mt-1 relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <span className="text-gray-500 sm:text-sm">$</span>
            </div>
            <input
              id="pallet_discount_per_unit"
              type="number"
              min="0"
              step="0.01"
              value={value.discount_per_unit}
              onChange={e => update({ discount_per_unit: e.target.value })}
              className={`${inputClass} pl-7 pr-3`}
            />
          </div>
        </div>
        <div>
          <label htmlFor="pallet_additional_percentage" className="block text-sm font-medium text-gray-700">Additional Pallet Shipping</label>
          <div className="mt-1 relative">
            <input
              id="pallet_additional_percentage"
              type="number"
              min="0"
              max="100"
              step="1"
              value={value.additional_pallet_percentage}
              onChange={e => update({ additional_pallet_percentage: e.target.value })}
              className={`${inputClass} pl-3 pr-8`}
            />
            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
              <span className="text-gray-500 sm:text-sm">%</span>
            </div>
          </div>
          <p className="mt-1 text-xs text-gray-500">Of the first pallet rate</p>
        </div>
      </div>

      <div>
        <h4 className="text-sm font-medium text-gray-700 mb-2">Shipping per Pallet (first pallet)</h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PALLET_SHIPPING_ZONES.map(zone => (
            <div key={zone.key} className="flex items-center gap-3">
              <label htmlFor={`pallet_rate_${zone.key}`} className="flex-1 text-sm text-gray-700">{zone.label}</label>
              <div className="relative w-32">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <span className="text-gray-500 sm:text-sm">$</span>
                </div>
                <input
                  id={`pallet_rate_${zone.key}`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={value.shipping_rates[zone.key]}
                  onChange={e => updateRate(zone.key, e.target.value)}
                  className={`${inputClass} pl-7 pr-3`}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-gray-500">
          Zones are checked in order: Hawaii and Alaska, Salt Lake County (by ZIP), distance from Salt Lake County,
          Utah, Florida, then which side of the Mississippi River the address is on.
        </p>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
