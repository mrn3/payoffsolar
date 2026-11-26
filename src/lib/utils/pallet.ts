// Client-safe pallet pricing helpers shared by the storefront, checkout and server.
import { getStateCode, getStateName } from '@/lib/utils/states';

export type PalletShippingZone =
  | 'salt_lake_county'
  | 'within_50_miles'
  | 'within_100_miles'
  | 'utah'
  | 'west_of_mississippi'
  | 'east_of_mississippi'
  | 'florida'
  | 'hawaii'
  | 'alaska';

export type PalletShippingRates = Record<PalletShippingZone, number>;

export interface PalletPricingConfig {
  discount_per_unit: number; // Dollars off the regular per-panel price when buying a full pallet
  additional_pallet_percentage: number; // Each pallet after the first ships at this % of the first pallet rate
  shipping_rates: PalletShippingRates; // Shipping for the first pallet, by destination zone
}

export const DEFAULT_PALLET_PRICING: PalletPricingConfig = {
  discount_per_unit: 10,
  additional_pallet_percentage: 70,
  shipping_rates: {
    salt_lake_county: 150,
    within_50_miles: 200,
    within_100_miles: 300,
    utah: 480,
    west_of_mississippi: 580,
    east_of_mississippi: 680,
    florida: 780,
    hawaii: 1480,
    alaska: 1580,
  },
};

// Display order for rate tables and the admin editor
export const PALLET_SHIPPING_ZONES: Array<{ key: PalletShippingZone; label: string }> = [
  { key: 'salt_lake_county', label: 'Salt Lake County' },
  { key: 'within_50_miles', label: 'Within 50 miles of Salt Lake County' },
  { key: 'within_100_miles', label: 'Within 100 miles of Salt Lake County' },
  { key: 'utah', label: 'Elsewhere in Utah' },
  { key: 'west_of_mississippi', label: 'West of the Mississippi' },
  { key: 'east_of_mississippi', label: 'East of the Mississippi' },
  { key: 'florida', label: 'Florida' },
  { key: 'hawaii', label: 'Hawaii' },
  { key: 'alaska', label: 'Alaska' },
];

export const PALLET_SHIPPING_METHOD_NAME = 'Pallet Freight Delivery';

export function getPalletZoneLabel(zone: PalletShippingZone): string {
  return PALLET_SHIPPING_ZONES.find(z => z.key === zone)?.label || zone;
}

export function isSolarPanelCategory(category?: { name?: string | null; slug?: string | null } | null): boolean {
  if (!category) return false;
  if (category.slug?.toLowerCase() === 'solar-panels') return true;
  return /^solar\s+panels?$/i.test(category.name?.trim() || '');
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function toNonNegativeNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

/**
 * Merge a stored (possibly partial / JSON-string) pallet config with the defaults.
 */
export function resolvePalletPricing(raw?: unknown): PalletPricingConfig {
  let config: Partial<PalletPricingConfig> & { shipping_rates?: Partial<PalletShippingRates> } = {};
  if (typeof raw === 'string') {
    try {
      config = JSON.parse(raw) || {};
    } catch {
      config = {};
    }
  } else if (raw && typeof raw === 'object') {
    config = raw as typeof config;
  }

  const rates = { ...DEFAULT_PALLET_PRICING.shipping_rates };
  for (const { key } of PALLET_SHIPPING_ZONES) {
    rates[key] = toNonNegativeNumber(config.shipping_rates?.[key], rates[key]);
  }

  return {
    discount_per_unit: toNonNegativeNumber(config.discount_per_unit, DEFAULT_PALLET_PRICING.discount_per_unit),
    additional_pallet_percentage: toNonNegativeNumber(
      config.additional_pallet_percentage,
      DEFAULT_PALLET_PRICING.additional_pallet_percentage
    ),
    shipping_rates: rates,
  };
}

/**
 * Validate admin-supplied pallet settings. Returns a list of error messages.
 */
export function validatePalletSettings(palletQuantity: unknown, pricing: unknown): string[] {
  const errors: string[] = [];
  if (palletQuantity !== null && palletQuantity !== undefined && palletQuantity !== '') {
    const qty = Number(palletQuantity);
    if (!Number.isInteger(qty) || qty < 1) {
      errors.push('Pallet quantity must be a whole number of at least 1');
    }
  }

  if (pricing !== null && pricing !== undefined) {
    if (typeof pricing !== 'object' || Array.isArray(pricing)) {
      errors.push('Pallet pricing must be an object');
      return errors;
    }
    const p = pricing as Record<string, unknown>;
    const isInvalid = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Number.isFinite(Number(v)) && Number(v) >= 0);
    if (isInvalid(p.discount_per_unit)) errors.push('Pallet discount per panel must be a non-negative number');
    if (isInvalid(p.additional_pallet_percentage) || Number(p.additional_pallet_percentage) > 100) {
      errors.push('Additional pallet percentage must be between 0 and 100');
    }
    const rates = p.shipping_rates as Record<string, unknown> | undefined;
    if (rates !== undefined && rates !== null) {
      if (typeof rates !== 'object') {
        errors.push('Pallet shipping rates must be an object');
      } else if (PALLET_SHIPPING_ZONES.some(({ key }) => isInvalid(rates[key]))) {
        errors.push('Pallet shipping rates must be non-negative numbers');
      }
    }
  }
  return errors;
}

/**
 * Normalize admin input into the stored shape (numbers, known keys only).
 */
export function normalizePalletPricing(pricing: unknown): PalletPricingConfig | null {
  if (pricing === null || pricing === undefined) return null;
  return resolvePalletPricing(pricing);
}

export interface PalletEligibleProduct {
  price: number | string;
  pallet_quantity?: number | string | null;
  pallet_pricing?: unknown;
}

/**
 * Number of panels in a pallet when the product can be bought by the pallet, otherwise null.
 */
export function getPalletQuantity(
  product: Pick<PalletEligibleProduct, 'pallet_quantity'>,
  category?: { name?: string | null; slug?: string | null } | null
): number | null {
  if (!isSolarPanelCategory(category)) return null;
  const qty = Number(product.pallet_quantity);
  return Number.isInteger(qty) && qty > 0 ? qty : null;
}

/**
 * Per-panel price when buying a full pallet.
 */
export function getPalletUnitPrice(price: number | string, config: PalletPricingConfig): number {
  return round2(Math.max(0, Number(price) - config.discount_per_unit));
}

/**
 * Total pallet shipping for a number of pallets: the first pallet ships at the zone rate,
 * each additional pallet at `additional_pallet_percentage` of that rate.
 */
export function calculatePalletShipping(
  zone: PalletShippingZone,
  pallets: number,
  config: PalletPricingConfig
): { firstPalletCost: number; additionalPalletCost: number; total: number } {
  const firstPalletCost = round2(config.shipping_rates[zone]);
  const additionalPalletCost = round2(firstPalletCost * config.additional_pallet_percentage / 100);
  const count = Math.max(0, Math.ceil(pallets));
  const total = count === 0 ? 0 : round2(firstPalletCost + (count - 1) * additionalPalletCost);
  return { firstPalletCost, additionalPalletCost, total };
}

// ---------------------------------------------------------------------------
// Destination zone detection
// ---------------------------------------------------------------------------

// Salt Lake County ZIP codes outside the 841xx (Salt Lake City) range
const SALT_LAKE_COUNTY_ZIPS = new Set([
  '84006', '84009', '84020', '84044', '84047', '84065', '84070', '84081', '84084',
  '84088', '84090', '84091', '84092', '84093', '84094', '84095', '84096',
]);

// Approximate Salt Lake County bounding box, used for "within N miles" checks
const SALT_LAKE_COUNTY_BOUNDS = { north: 40.92, south: 40.41, west: -112.26, east: -111.55 };

const EAST_OF_MISSISSIPPI_STATES = new Set([
  'AL', 'CT', 'DE', 'DC', 'FL', 'GA', 'IL', 'IN', 'KY', 'ME', 'MD', 'MA', 'MI', 'MS',
  'NH', 'NJ', 'NY', 'NC', 'OH', 'PA', 'RI', 'SC', 'TN', 'VT', 'VA', 'WV', 'WI',
]);

// States the river splits; resolved by comparing the address longitude with the river
const MISSISSIPPI_SPLIT_STATES = new Set(['MN', 'LA']);

// Pallet freight isn't offered to US territories
const PALLET_UNAVAILABLE_STATES = new Set(['PR', 'GU', 'VI', 'AS', 'MP']);

// First three ZIP digits → state, as inclusive [from, to, state] ranges
const ZIP3_STATE_RANGES: Array<[number, number, string]> = [
  [5, 5, 'NY'], [6, 7, 'PR'], [8, 8, 'VI'], [9, 9, 'PR'],
  [10, 27, 'MA'], [28, 29, 'RI'], [30, 38, 'NH'], [39, 49, 'ME'],
  [50, 54, 'VT'], [55, 55, 'MA'], [56, 59, 'VT'], [60, 69, 'CT'],
  [70, 89, 'NJ'], [100, 149, 'NY'], [150, 196, 'PA'], [197, 199, 'DE'],
  [200, 200, 'DC'], [201, 201, 'VA'], [202, 205, 'DC'], [206, 219, 'MD'],
  [220, 246, 'VA'], [247, 268, 'WV'], [270, 289, 'NC'], [290, 299, 'SC'],
  [300, 319, 'GA'], [320, 339, 'FL'], [341, 349, 'FL'], [350, 369, 'AL'],
  [370, 385, 'TN'], [386, 397, 'MS'], [398, 399, 'GA'], [400, 427, 'KY'],
  [430, 459, 'OH'], [460, 479, 'IN'], [480, 499, 'MI'], [500, 528, 'IA'],
  [530, 549, 'WI'], [550, 567, 'MN'], [570, 577, 'SD'], [580, 588, 'ND'],
  [590, 599, 'MT'], [600, 629, 'IL'], [630, 658, 'MO'], [660, 679, 'KS'],
  [680, 693, 'NE'], [700, 714, 'LA'], [716, 729, 'AR'], [730, 732, 'OK'],
  [733, 733, 'TX'], [734, 749, 'OK'], [750, 799, 'TX'], [800, 816, 'CO'],
  [820, 831, 'WY'], [832, 838, 'ID'], [840, 847, 'UT'], [850, 865, 'AZ'],
  [870, 884, 'NM'], [885, 885, 'TX'], [889, 898, 'NV'], [900, 961, 'CA'],
  [967, 968, 'HI'], [969, 969, 'GU'], [970, 979, 'OR'], [980, 994, 'WA'],
  [995, 999, 'AK'],
];

// Approximate river longitude by latitude (south → north)
const MISSISSIPPI_RIVER_POINTS: Array<[number, number]> = [
  [29.0, -89.25],
  [29.95, -90.07],
  [30.45, -91.19],
  [31.0, -91.6],
  [32.3, -90.9],
  [33.0, -91.1],
  [35.15, -90.05],
  [37.0, -89.17],
  [38.63, -90.18],
  [41.5, -90.58],
  [43.8, -91.25],
  [44.95, -93.1],
  [45.56, -94.16],
  [46.36, -94.2],
  [47.3, -94.5],
];

export function normalizeStateCode(state?: string | null): string | null {
  const value = state?.trim();
  if (!value) return null;
  if (/^[A-Za-z]{2}$/.test(value)) return getStateName(value) ? value.toUpperCase() : null;
  return getStateCode(value) || null;
}

export function stateFromZip(zip?: string | null): string | null {
  const zip5 = zip?.trim().slice(0, 5) || '';
  if (!/^\d{5}$/.test(zip5)) return null;
  const prefix = Number(zip5.slice(0, 3));
  return ZIP3_STATE_RANGES.find(([from, to]) => prefix >= from && prefix <= to)?.[2] || null;
}

/**
 * State code for a destination, using the ZIP code when no state was given.
 */
export function resolveDestinationState(address: { state?: string | null; zip?: string | null }): string | null {
  return normalizeStateCode(address.state) || stateFromZip(address.zip);
}

export function isSaltLakeCountyZip(zip?: string | null): boolean {
  const zip5 = zip?.trim().slice(0, 5) || '';
  if (!/^\d{5}$/.test(zip5)) return false;
  return zip5.startsWith('841') || SALT_LAKE_COUNTY_ZIPS.has(zip5);
}

/**
 * Straight-line miles from a point to the (approximate) Salt Lake County boundary; 0 when inside.
 */
export function distanceToSaltLakeCountyMiles(coords: { lat: number; lon: number }): number {
  const { north, south, west, east } = SALT_LAKE_COUNTY_BOUNDS;
  const nearestLat = Math.min(Math.max(coords.lat, south), north);
  const nearestLon = Math.min(Math.max(coords.lon, west), east);
  const R = 3959;
  const toRad = (d: number) => d * Math.PI / 180;
  const dLat = toRad(nearestLat - coords.lat);
  const dLon = toRad(nearestLon - coords.lon);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(coords.lat)) * Math.cos(toRad(nearestLat)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function mississippiLongitudeAt(lat: number): number {
  const points = MISSISSIPPI_RIVER_POINTS;
  if (lat <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [lat2, lon2] = points[i];
    if (lat <= lat2) {
      const [lat1, lon1] = points[i - 1];
      return lon1 + (lon2 - lon1) * (lat - lat1) / (lat2 - lat1);
    }
  }
  return points[points.length - 1][1];
}

/**
 * States where the destination coordinates matter for the zone (proximity to
 * Salt Lake County, or which side of the Mississippi). Others resolve by state alone.
 */
export function palletZoneNeedsCoordinates(state?: string | null, zip?: string | null): boolean {
  const code = resolveDestinationState({ state, zip });
  if (!code) return false;
  if (code === 'UT' && isSaltLakeCountyZip(zip)) return false;
  return ['UT', 'ID', 'WY', 'NV'].includes(code) || MISSISSIPPI_SPLIT_STATES.has(code);
}

/**
 * Determine the pallet shipping zone for a destination. Returns null when pallet
 * delivery isn't available (unknown state, US territories).
 */
export function determinePalletShippingZone(
  address: { state?: string | null; zip?: string | null },
  coords?: { lat: number; lon: number } | null
): PalletShippingZone | null {
  const state = resolveDestinationState(address);
  if (!state || PALLET_UNAVAILABLE_STATES.has(state)) return null;
  if (state === 'HI') return 'hawaii';
  if (state === 'AK') return 'alaska';

  if (state === 'UT' && isSaltLakeCountyZip(address.zip)) return 'salt_lake_county';

  if (coords) {
    const miles = distanceToSaltLakeCountyMiles(coords);
    if (miles <= 50) return 'within_50_miles';
    if (miles <= 100) return 'within_100_miles';
  }

  if (state === 'UT') return 'utah';
  if (state === 'FL') return 'florida';
  if (EAST_OF_MISSISSIPPI_STATES.has(state)) return 'east_of_mississippi';
  if (MISSISSIPPI_SPLIT_STATES.has(state) && coords) {
    return coords.lon > mississippiLongitudeAt(coords.lat) ? 'east_of_mississippi' : 'west_of_mississippi';
  }
  return 'west_of_mississippi';
}

// ---------------------------------------------------------------------------
// Cart helpers
// ---------------------------------------------------------------------------

/**
 * Unique cart line key: the same product can be in the cart both as individual panels and full pallets.
 */
export function getCartItemKey(item: { product_id: string; is_pallet?: boolean }): string {
  return item.is_pallet ? `${item.product_id}::pallet` : item.product_id;
}

/**
 * Quantity step for a cart line: full-pallet lines change a whole pallet at a time.
 */
export function getCartItemStep(item: { is_pallet?: boolean; pallet_quantity?: number }): number {
  return item.is_pallet && item.pallet_quantity && item.pallet_quantity > 0 ? item.pallet_quantity : 1;
}

/**
 * Human-readable pallet summary for a cart line, e.g. "2 pallets · 62 panels"; null for individual lines.
 */
export function describePalletLine(item: { is_pallet?: boolean; pallet_quantity?: number; quantity: number }): string | null {
  if (!item.is_pallet || !item.pallet_quantity) return null;
  const pallets = Math.round(item.quantity / item.pallet_quantity);
  return `${pallets} pallet${pallets === 1 ? '' : 's'} · ${item.quantity} panels`;
}
