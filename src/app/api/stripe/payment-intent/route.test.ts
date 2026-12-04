// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { AffiliateCode, Product } from '@/lib/models';
import { POST } from './route';

const { createPaymentIntent, getProduct, getCategory, validateCode } = vi.hoisted(() => ({
  createPaymentIntent: vi.fn(),
  getProduct: vi.fn(),
  getCategory: vi.fn(),
  validateCode: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({
  default: { paymentIntents: { create: createPaymentIntent } },
  formatAmountForStripe: (amount: number) => Math.round(amount * 100),
}));
vi.mock('@/lib/models', () => ({
  ProductModel: { getById: getProduct },
  ProductCategoryModel: { getById: getCategory },
  AffiliateCodeModel: { validateCode },
}));

const product: Product = {
  id: 'panel-1', name: 'Solar Panel', description: '', price: 100, sku: 'PANEL',
  tax_percentage: 7.5, is_bundle: false, bundle_pricing_type: 'fixed',
  bundle_discount_percentage: 0, is_active: true, created_at: '', updated_at: '',
};
const affiliateCode: AffiliateCode = {
  id: 'affiliate-1', code: 'SOLAR', discount_type: 'percentage', discount_value: 10,
  is_active: true, usage_count: 0, created_at: '', updated_at: '',
};
const savedItem = {
  product_id: product.id, product_name: product.name, product_sku: product.sku,
  product_price: 80, product_tax_percentage: 0, quantity: 2,
};
const request = (items: unknown = [savedItem], extra: Record<string, unknown> = {}) => (
  new NextRequest('http://localhost/api/stripe/payment-intent', {
    method: 'POST',
    body: JSON.stringify({
      items,
      shipping: { method: 'standard', cost: 10 },
      customerInfo: { email: 'customer@example.test', firstName: 'Solar', lastName: 'Buyer', phone: '(801) 555-0123' },
      ...extra,
    }),
  })
);

beforeEach(() => {
  vi.clearAllMocks();
  getProduct.mockResolvedValue(product);
  validateCode.mockResolvedValue({ valid: true, affiliateCode });
  createPaymentIntent.mockResolvedValue({ id: 'pi_current', client_secret: 'secret_current' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('checkout payment pricing', () => {
  it.each([undefined, '', '555-0123'])('rejects a missing or invalid phone number (%j)', async (phone) => {
    const response = await POST(request(undefined, {
      customerInfo: { email: 'customer@example.test', firstName: 'Solar', lastName: 'Buyer', phone },
    }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/phone/i);
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });
  it.each([150, 60])('uses the current price of %s instead of a saved cart price', async (price) => {
    getProduct.mockResolvedValue({ ...product, price });

    const response = await POST(request());
    const result = await response.json();
    const total = price * 2 * 1.075 + 10;

    expect(response.status).toBe(200);
    expect(getProduct).toHaveBeenCalledWith(product.id);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
      amount: Math.round(total * 100),
      metadata: expect.objectContaining({
        items_data: JSON.stringify([{ product_id: product.id, quantity: 2, price }]),
      }),
    }));
    expect(result.amount).toBeCloseTo(total);
    expect(result.items).toEqual([expect.objectContaining({
      product_id: product.id, product_price: price, product_tax_percentage: 7.5, quantity: 2,
    })]);
  });

  describe('full pallets', () => {
    const palletProduct = { ...product, category_id: 'solar', pallet_quantity: 31, tax_percentage: 0 };
    const palletItem = { ...savedItem, product_price: 1, quantity: 62, is_pallet: true };

    beforeEach(() => {
      getProduct.mockResolvedValue(palletProduct);
      getCategory.mockResolvedValue({ id: 'solar', name: 'Solar Panels', slug: 'solar-panels' });
    });

    it('charges the configured pallet price per panel regardless of the saved cart price', async () => {
      getProduct.mockResolvedValue({ ...palletProduct, pallet_pricing: { discount_per_unit: 15 } });

      const response = await POST(request([palletItem]));

      expect(response.status).toBe(200);
      expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
        amount: (85 * 62 + 10) * 100,
        metadata: expect.objectContaining({
          items_data: JSON.stringify([{ product_id: product.id, quantity: 62, price: 85 }]),
        }),
      }));
      expect((await response.json()).items[0]).toMatchObject({
        product_price: 85, product_regular_price: 100, is_pallet: true, pallet_quantity: 31,
      });
    });

    it.each([
      ['a partial pallet', { quantity: 40 }, {}, { id: 'solar', name: 'Solar Panels', slug: 'solar-panels' }],
      ['a product without a pallet quantity', {}, { pallet_quantity: null }, { id: 'solar', name: 'Solar Panels', slug: 'solar-panels' }],
      ['a product outside solar panels', {}, {}, { id: 'batteries', name: 'Batteries', slug: 'batteries' }],
    ])('rejects %s', async (_label, itemOverrides, productOverrides, category) => {
      getProduct.mockResolvedValue({ ...palletProduct, ...productOverrides });
      getCategory.mockResolvedValue(category);

      const response = await POST(request([{ ...palletItem, ...itemOverrides }]));

      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/pallet/i);
      expect(createPaymentIntent).not.toHaveBeenCalled();
    });
  });

  describe('delivery options', () => {
    it('records the chosen delivery option with its surcharge included in shipping', async () => {
      const response = await POST(request(undefined, {
        shipping: { method: 'standard', cost: 160, deliveryOption: 'liftgate_residential' },
      }));

      expect(response.status).toBe(200);
      expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
        amount: Math.round((200 * 1.075 + 160) * 100),
        metadata: expect.objectContaining({
          shipping: '160', delivery_option: 'liftgate_residential', delivery_surcharge: '150',
        }),
      }));
    });

    it.each([
      ['an unknown delivery option', { cost: 160, deliveryOption: 'drone' }],
      ['a shipping cost missing the surcharge', { cost: 10, deliveryOption: 'liftgate_commercial' }],
    ])('rejects %s', async (_label, shipping) => {
      const response = await POST(request(undefined, { shipping: { method: 'standard', ...shipping } }));

      expect(response.status).toBe(400);
      expect(createPaymentIntent).not.toHaveBeenCalled();
    });
  });

  it('uses current tax rates rather than the tax saved in the cart', async () => {
    const response = await POST(request([{ ...savedItem, product_price: 100 }]));

    expect(response.status).toBe(200);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
      amount: 22500,
      metadata: expect.objectContaining({ subtotal: '200', tax: '15', shipping: '10' }),
    }));
  });

  it('prices every product and retains the requested quantities', async () => {
    const secondProduct = { ...product, id: 'battery-1', price: 200, tax_percentage: 8 };
    getProduct.mockImplementation(async (id: string) => (
      id === product.id ? { ...product, price: 20, tax_percentage: 5 } : secondProduct
    ));

    const response = await POST(request([
      { ...savedItem, quantity: 3 },
      { ...savedItem, product_id: secondProduct.id, quantity: 2 },
    ]));

    expect(response.status).toBe(200);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
      amount: 50500,
      metadata: expect.objectContaining({
        subtotal: '460', tax: '35',
        items_data: JSON.stringify([
          { product_id: product.id, quantity: 3, price: 20 },
          { product_id: secondProduct.id, quantity: 2, price: 200 },
        ]),
      }),
    }));
  });

  it('normalizes database decimal strings before calculating totals', async () => {
    getProduct.mockResolvedValue({ ...product, price: '125.50', tax_percentage: '6.25' });

    const response = await POST(request([{ ...savedItem, quantity: 1 }], { shipping: { cost: 0 } }));

    expect(response.status).toBe(200);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amount: 13334 }));
    expect((await response.json()).items[0]).toMatchObject({
      product_price: 125.5, product_tax_percentage: 6.25,
    });
  });

  it('applies the current validated affiliate discount to current product prices', async () => {
    const response = await POST(request(undefined, {
      affiliateCode: { ...affiliateCode, discount_value: 50, id: 'outdated-affiliate' },
    }));

    expect(response.status).toBe(200);
    expect(validateCode).toHaveBeenCalledWith('SOLAR');
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({
      amount: 20350,
      metadata: expect.objectContaining({
        discount: '20', tax: '13.5', affiliate_code_id: affiliateCode.id,
        items_pricing: 'discounted',
        items_data: JSON.stringify([{ product_id: product.id, quantity: 2, price: 90 }]),
      }),
    }));
    expect((await response.json()).affiliateCode).toEqual(affiliateCode);
  });

  it.each([0, -1, 1.5, '2', null])('rejects invalid quantities (%s) before creating a payment', async (quantity) => {
    const response = await POST(request([{ ...savedItem, quantity }]));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBeTruthy();
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it.each([null, { ...product, is_active: false }])('rejects products no longer available', async (currentProduct) => {
    getProduct.mockResolvedValue(currentProduct);

    const response = await POST(request());

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/no longer available/i);
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it('reports catalog failures rather than charging the saved price', async () => {
    const error = new Error('Catalog unavailable');
    getProduct.mockRejectedValue(error);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBeTruthy();
    expect(log).toHaveBeenCalledWith('Error creating payment intent:', error);
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it.each([null, -1, 'invalid'])('rejects invalid catalog prices (%s) instead of charging the saved price', async (price) => {
    getProduct.mockResolvedValue({ ...product, price });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBeTruthy();
    expect(log).toHaveBeenCalled();
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it('rejects invalid affiliate codes without creating a payment', async () => {
    validateCode.mockResolvedValue({ valid: false, reason: 'Affiliate code has expired' });

    const response = await POST(request(undefined, { affiliateCode }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Affiliate code has expired');
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it.each([[], null])('rejects missing cart items with a client-visible error', async (items) => {
    const response = await POST(request(items));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBeTruthy();
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });
});
