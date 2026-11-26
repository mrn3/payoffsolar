import { describe, expect, it } from 'vitest';
import {
  calculatePalletShipping,
  determinePalletShippingZone,
  getPalletQuantity,
  getPalletUnitPrice,
  resolvePalletPricing,
  DEFAULT_PALLET_PRICING,
} from '../pallet';

const solarPanels = { name: 'Solar Panels', slug: 'solar-panels' };

describe('pallet shipping zones', () => {
  it.each([
    ['Salt Lake City ZIP', { state: 'UT', zip: '84101' }, null, 'salt_lake_county'],
    ['South Jordan ZIP', { state: 'Utah', zip: '84095' }, null, 'salt_lake_county'],
    ['Ogden (~21 mi north)', { state: 'UT', zip: '84401' }, { lat: 41.223, lon: -111.974 }, 'within_50_miles'],
    ['Logan (~56 mi north)', { state: 'UT', zip: '84321' }, { lat: 41.737, lon: -111.834 }, 'within_100_miles'],
    ['St. George', { state: 'UT', zip: '84770' }, { lat: 37.096, lon: -113.568 }, 'utah'],
    ['Utah without coordinates', { state: 'UT', zip: '84770' }, null, 'utah'],
    ['Evanston, WY near the county', { state: 'WY', zip: '82930' }, { lat: 41.268, lon: -110.963 }, 'within_50_miles'],
    ['Boise, ID', { state: 'ID', zip: '83702' }, { lat: 43.615, lon: -116.2 }, 'west_of_mississippi'],
    ['Florida', { state: 'FL', zip: '33602' }, null, 'florida'],
    ['Georgia', { state: 'GA', zip: '30303' }, null, 'east_of_mississippi'],
    ['Texas', { state: 'tx', zip: '75201' }, null, 'west_of_mississippi'],
    ['St. Paul, MN (east bank)', { state: 'MN', zip: '55101' }, { lat: 44.954, lon: -93.09 }, 'east_of_mississippi'],
    ['Minneapolis, MN (west bank)', { state: 'MN', zip: '55401' }, { lat: 44.98, lon: -93.265 }, 'west_of_mississippi'],
    ['Slidell, LA', { state: 'LA', zip: '70458' }, { lat: 30.275, lon: -89.781 }, 'east_of_mississippi'],
    ['Shreveport, LA', { state: 'LA', zip: '71101' }, { lat: 32.525, lon: -93.75 }, 'west_of_mississippi'],
    ['Hawaii', { state: 'HI', zip: '96813' }, null, 'hawaii'],
    ['Alaska', { state: 'Alaska', zip: '99501' }, null, 'alaska'],
    ['ZIP only (Salt Lake City)', { zip: '84101' }, null, 'salt_lake_county'],
    ['ZIP only (Tampa)', { zip: '33602' }, null, 'florida'],
    ['ZIP only (Honolulu)', { zip: '96813' }, null, 'hawaii'],
    ['ZIP only (Anchorage)', { zip: '99501-1234' }, null, 'alaska'],
  ] as const)('%s', (_label, address, coords, zone) => {
    expect(determinePalletShippingZone(address, coords)).toBe(zone);
  });

  it.each([
    [{ state: 'PR', zip: '00901' }],
    [{ zip: '00901' }],
    [{ state: 'XX', zip: '' }],
    [{ state: '', zip: '123' }],
  ])('does not offer pallet delivery to %j', (address) => {
    expect(determinePalletShippingZone(address, null)).toBeNull();
  });
});

describe('pallet pricing', () => {
  it('ships additional pallets at the configured percentage of the first pallet', () => {
    expect(calculatePalletShipping('salt_lake_county', 3, DEFAULT_PALLET_PRICING)).toEqual({
      firstPalletCost: 150, additionalPalletCost: 105, total: 360,
    });
    const custom = resolvePalletPricing({ additional_pallet_percentage: 50, shipping_rates: { florida: 900 } });
    expect(calculatePalletShipping('florida', 2, custom).total).toBe(1350);
    expect(custom.shipping_rates.utah).toBe(480);
  });

  it('discounts the per-panel price without going below zero', () => {
    expect(getPalletUnitPrice('70.00', DEFAULT_PALLET_PRICING)).toBe(60);
    expect(getPalletUnitPrice(5, DEFAULT_PALLET_PRICING)).toBe(0);
    expect(getPalletUnitPrice(100, resolvePalletPricing({ discount_per_unit: 12.5 }))).toBe(87.5);
  });

  it('only offers pallets for solar panels with a pallet quantity', () => {
    expect(getPalletQuantity({ pallet_quantity: 31 }, solarPanels)).toBe(31);
    expect(getPalletQuantity({ pallet_quantity: 31 }, { name: 'Batteries', slug: 'batteries' })).toBeNull();
    expect(getPalletQuantity({ pallet_quantity: null }, solarPanels)).toBeNull();
    expect(getPalletQuantity({ pallet_quantity: 31 }, null)).toBeNull();
  });
});
