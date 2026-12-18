// Client-safe helpers for drop-shipping orders through ware.solar (a Shopify store).
// Checkout uses Shopify cart permalinks: a documented URL format that fills the cart, applies
// discount codes and prefills the shipping address, so no scraping or browser automation is needed.
// https://shopify.dev/docs/apps/build/checkout/create-cart-permalinks

export const WARE_SOLAR_STORE_URL = 'https://ware.solar';
// ware.solar's order and shipping emails go here, so customers never receive Shopify emails.
export const WARE_SOLAR_CHECKOUT_EMAIL = 'matt@payoffsolar.com';
export const WARE_SOLAR_COST_CATEGORY = 'Max Pia Materials';

export interface WareSolarProductMapping {
  product_id: string;
  variant_id: string;
  product_url: string;
  discount_code: string | null;
}

export interface WareSolarShippingAddress {
  firstName: string;
  lastName: string;
  address1: string;
  address2: string;
  city: string;
  province: string;
  zip: string;
  country: string;
  phone: string;
}

export interface WareSolarOrderItem {
  product_id: string;
  product_name: string;
  product_sku?: string | null;
  quantity: number;
  is_bundle?: boolean | number | null;
  components?: Array<{ product_id: string; product_name: string; product_sku?: string | null; quantity: number }>;
}

export interface WareSolarPlanLine {
  product_id: string;
  product_name: string;
  quantity: number;
  /** Bundle this line came from, when it's a kit component. */
  from_bundle: string | null;
  mapping: WareSolarProductMapping | null;
}

export interface WareSolarPlan {
  lines: WareSolarPlanLine[];
  cart: Array<{ variant_id: string; quantity: number }>;
  discountCodes: string[];
}

// Order line items that aren't goods (they never ship from a supplier).
const SERVICE_SKUS = new Set(['fee', 'refund', 'shipping', 'installation']);

export function parseWareSolarProductUrl(url: string): { handle: string; variantId: string | null } | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)ware\.solar$/i.test(parsed.hostname)) return null;
  const match = parsed.pathname.match(/\/products\/([a-z0-9-]+)/i);
  if (!match) return null;
  const variant = parsed.searchParams.get('variant');
  return { handle: match[1].toLowerCase(), variantId: variant && /^\d+$/.test(variant) ? variant : null };
}

export function normalizeDiscountCode(code?: string | null): string | null {
  const value = (code || '').trim().toUpperCase();
  return value || null;
}

/**
 * Expands kits into their components and matches each line to its ware.solar product.
 * Lines without a mapping ship from somewhere else (e.g. panels from the warehouse).
 */
export function buildWareSolarPlan(
  items: WareSolarOrderItem[],
  mappings: WareSolarProductMapping[]
): WareSolarPlan {
  const byProduct = new Map(mappings.map(m => [m.product_id, m]));
  const lines: WareSolarPlanLine[] = [];

  for (const item of items) {
    if (SERVICE_SKUS.has((item.product_sku || '').trim().toLowerCase())) continue;
    const quantity = Number(item.quantity) || 0;
    if (quantity <= 0) continue;

    const directMapping = byProduct.get(item.product_id) || null;
    if (Number(item.is_bundle) && item.components?.length && !directMapping) {
      for (const component of item.components) {
        lines.push({
          product_id: component.product_id,
          product_name: component.product_name,
          quantity: quantity * (Number(component.quantity) || 0),
          from_bundle: item.product_name,
          mapping: byProduct.get(component.product_id) || null,
        });
      }
      continue;
    }

    lines.push({ product_id: item.product_id, product_name: item.product_name, quantity, from_bundle: null, mapping: directMapping });
  }

  const cartQuantities = new Map<string, number>();
  const discountCodes: string[] = [];
  for (const line of lines) {
    if (!line.mapping || line.quantity <= 0) continue;
    cartQuantities.set(line.mapping.variant_id, (cartQuantities.get(line.mapping.variant_id) || 0) + line.quantity);
    const code = normalizeDiscountCode(line.mapping.discount_code);
    if (code && !discountCodes.includes(code)) discountCodes.push(code);
  }

  return {
    lines,
    cart: [...cartQuantities].map(([variant_id, quantity]) => ({ variant_id, quantity })),
    discountCodes,
  };
}

/** Splits "Matthew Millar" into first and last name for the checkout form. */
export function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: '', lastName: parts[0] || '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

export function buildWareSolarCheckoutUrl(
  cart: WareSolarPlan['cart'],
  discountCodes: string[],
  address: WareSolarShippingAddress,
  email: string = WARE_SOLAR_CHECKOUT_EMAIL
): string {
  if (!cart.length) throw new Error('Nothing in the cart to order from ware.solar');
  // Shopify splits the discount parameter on commas.
  const codes = discountCodes.filter(code => code && !code.includes(','));

  const params: Array<[string, string]> = [['checkout[email]', email]];
  const fields: Array<[keyof WareSolarShippingAddress, string]> = [
    ['firstName', 'first_name'],
    ['lastName', 'last_name'],
    ['address1', 'address1'],
    ['address2', 'address2'],
    ['city', 'city'],
    ['province', 'province'],
    ['zip', 'zip'],
    ['country', 'country'],
  ];
  for (const [key, field] of fields) {
    const value = address[key].trim();
    if (value) params.push([`checkout[shipping_address][${field}]`, value]);
  }

  const query = [
    // Codes are separated by a literal comma, as Shopify documents.
    ...(codes.length ? [`discount=${codes.map(encodeURIComponent).join(',')}`] : []),
    ...params.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`),
  ].join('&');
  const items = cart.map(line => `${line.variant_id}:${line.quantity}`).join(',');
  return `${WARE_SOLAR_STORE_URL}/cart/${items}?${query}`;
}
