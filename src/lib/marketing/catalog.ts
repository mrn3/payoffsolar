// Client-safe helpers for presenting catalog products in marketing channels
// (shopping feeds, marketplace listings, ads).

export const HOUSE_BRAND = 'Payoff Solar';

// Placeholder products used as order line items rather than sellable goods.
const SERVICE_PRODUCT_SKUS = new Set(['fee', 'refund', 'shipping', 'installation']);

export function isServiceProduct(product: { sku?: string | null }): boolean {
  return SERVICE_PRODUCT_SKUS.has((product.sku || '').trim().toLowerCase());
}

// Longest names first so "Canadian Solar" wins over a shorter prefix.
const KNOWN_BRANDS = [
  'Power-One / ABB',
  'Canadian Solar',
  'Imperial Star',
  'Square D',
  'EZ Solar',
  'JA Solar',
  'APsystems',
  'BigBattery',
  'SnapNrack',
  'Hoymiles',
  'Growatt',
  'Heliene',
  'Sol-Ark',
  'EcoFlow',
  'SunPlus',
  'SunPower',
  'Runergy',
  'Boviet',
  'UniRac',
  'Waaree',
  'DMEGC',
  'NUUKO',
  'Alexus',
  'Tesla',
  'Longi',
  'APTOS',
  'VSUN',
  'AIKO',
  'Tigo',
  'EG4',
  'SEG',
  'SMA',
  'NEP',
  'DAH',
  'LG',
].sort((a, b) => b.length - a.length);

// Product lines whose names omit the manufacturer.
const PRODUCT_LINE_BRANDS: Record<string, string> = {
  gridboss: 'EG4',
};

/**
 * Infer the manufacturer brand from a product name, falling back to the house
 * brand for kits and mixed/used lots that Payoff Solar assembles itself.
 */
export function inferBrand(productName: string): string {
  const name = productName.trim().toLowerCase();
  const match = KNOWN_BRANDS.find(brand => {
    const b = brand.toLowerCase();
    return name === b || name.startsWith(`${b} `) || name.startsWith(`${b}-`);
  });
  if (match) return match;
  const firstWord = name.split(/\s+/)[0];
  return PRODUCT_LINE_BRANDS[firstWord] || HOUSE_BRAND;
}

/** Rated watts parsed from names like "SunPlus 445 Watt" or "Boviet 540W". */
export function parseWatts(productName: string): number | null {
  const match = productName.match(/(\d{2,4})\s*-?\s*(?:watts?|w)\b/i);
  if (!match) return null;
  const watts = Number(match[1]);
  return watts >= 50 && watts <= 1000 ? watts : null;
}
