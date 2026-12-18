import { describe, expect, it } from 'vitest';
import {
  buildWareSolarCheckoutUrl,
  buildWareSolarPlan,
  parseWareSolarProductUrl,
  splitName,
  type WareSolarProductMapping,
} from '../wareSolar';
import { buildShipmentNotice, buildSmsHref } from '../shipmentNotice';

const mappings: WareSolarProductMapping[] = [
  { product_id: 'bdm', variant_id: '47034258522369', product_url: 'https://ware.solar/products/bdm', discount_code: 'BDMMATT' },
  { product_id: 'bdnz', variant_id: '48262903267585', product_url: 'https://ware.solar/products/bdnz', discount_code: 'bdnzmatt' },
  { product_id: 'stream', variant_id: '47056894099713', product_url: 'https://ware.solar/products/stream', discount_code: 'STREAMMATT' },
];

const address = {
  firstName: 'Matthew',
  lastName: 'Millar',
  address1: '1590 University Terrace',
  address2: '',
  city: 'Reno',
  province: 'NV',
  zip: '89503',
  country: 'US',
  phone: '(916) 849-5243',
};

describe('buildWareSolarPlan', () => {
  it('orders the ware.solar items with each promo code once and skips shipping lines', () => {
    const plan = buildWareSolarPlan(
      [
        { product_id: 'bdm', product_name: 'NEP BDM-1200-LV', quantity: 1 },
        { product_id: 'bdnz', product_name: 'NEP BDNZ-WiFi-2', quantity: 1 },
        { product_id: 'ship', product_name: 'Shipping', product_sku: 'shipping', quantity: 1 },
      ],
      mappings
    );

    expect(plan.cart).toEqual([
      { variant_id: '47034258522369', quantity: 1 },
      { variant_id: '48262903267585', quantity: 1 },
    ]);
    expect(plan.discountCodes).toEqual(['BDMMATT', 'BDNZMATT']);
    expect(plan.lines.map(l => l.product_name)).toEqual(['NEP BDM-1200-LV', 'NEP BDNZ-WiFi-2']);
  });

  it('expands kits so only the ware.solar components are ordered, combining quantities', () => {
    const plan = buildWareSolarPlan(
      [
        {
          product_id: 'kit',
          product_name: 'Utah HB 340 Kit',
          quantity: 2,
          is_bundle: true,
          components: [
            { product_id: 'stream', product_name: 'EcoFlow STREAM', quantity: 1 },
            { product_id: 'panel', product_name: 'Imperial Star 400W', quantity: 4 },
          ],
        },
        { product_id: 'stream', product_name: 'EcoFlow STREAM', quantity: 1 },
      ],
      mappings
    );

    expect(plan.cart).toEqual([{ variant_id: '47056894099713', quantity: 3 }]);
    expect(plan.discountCodes).toEqual(['STREAMMATT']);
    expect(plan.lines.find(l => l.product_id === 'panel')).toMatchObject({ quantity: 8, from_bundle: 'Utah HB 340 Kit', mapping: null });
  });
});

describe('buildWareSolarCheckoutUrl', () => {
  it('builds a Shopify cart permalink with promo codes, your email and the customer address', () => {
    const url = new URL(
      buildWareSolarCheckoutUrl(
        [
          { variant_id: '47034258522369', quantity: 1 },
          { variant_id: '48262903267585', quantity: 2 },
        ],
        ['BDMMATT', 'BDNZMATT'],
        address
      )
    );

    expect(url.origin + url.pathname).toBe('https://ware.solar/cart/47034258522369:1,48262903267585:2');
    expect(url.searchParams.get('discount')).toBe('BDMMATT,BDNZMATT');
    expect(url.searchParams.get('checkout[email]')).toBe('matt@payoffsolar.com');
    expect(url.searchParams.get('checkout[shipping_address][first_name]')).toBe('Matthew');
    expect(url.searchParams.get('checkout[shipping_address][address1]')).toBe('1590 University Terrace');
    expect(url.searchParams.get('checkout[shipping_address][province]')).toBe('NV');
    expect(url.searchParams.has('checkout[shipping_address][address2]')).toBe(false);
  });

  it('refuses an empty cart', () => {
    expect(() => buildWareSolarCheckoutUrl([], [], address)).toThrow();
  });
});

describe('ware.solar links and names', () => {
  it('reads the product handle and variant from a ware.solar link', () => {
    expect(parseWareSolarProductUrl('https://ware.solar/products/hoymiles-360?variant=51512981618945')).toEqual({
      handle: 'hoymiles-360',
      variantId: '51512981618945',
    });
    expect(parseWareSolarProductUrl('https://ware.solar/products/nep-bdm-1200-lv?_pos=1&_ss=e')).toEqual({
      handle: 'nep-bdm-1200-lv',
      variantId: null,
    });
    expect(parseWareSolarProductUrl('https://example.com/products/x')).toBeNull();
  });

  it('splits a contact name into first and last name', () => {
    expect(splitName('Matthew Millar')).toEqual({ firstName: 'Matthew', lastName: 'Millar' });
    expect(splitName('Mary Jo Van Dyke')).toEqual({ firstName: 'Mary Jo Van', lastName: 'Dyke' });
    expect(splitName('Cher')).toEqual({ firstName: '', lastName: 'Cher' });
  });
});

describe('shipment notices', () => {
  it('sends a direct UPS link instead of the Shop app', () => {
    const notice = buildShipmentNotice({
      kind: 'shipped',
      customerName: 'Matthew Millar',
      carrier: 'UPS',
      trackingNumber: '1Z2E1G730301807987',
    });

    expect(notice.subject).toBe('Your Payoff Solar order has shipped (UPS)');
    expect(notice.text).toBe(
      'Hi Matthew, your Payoff Solar order has shipped! UPS tracking number: 1Z2E1G730301807987. ' +
        'Track it here: https://www.ups.com/track?tracknum=1Z2E1G730301807987 - Matt, Payoff Solar'
    );
  });

  it('opens Messages with the text filled in for the customer phone number', () => {
    expect(buildSmsHref('(916) 849-5243', 'Hi & bye', true)).toBe('sms:+19168495243&body=Hi%20%26%20bye');
    expect(buildSmsHref('+1 916 849 5243', 'Hi', false)).toBe('sms:+19168495243?body=Hi');
  });
});
