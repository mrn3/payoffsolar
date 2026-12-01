// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getProduct, getCategory, getWarehouse, geocodeAddress } = vi.hoisted(() => ({
  getProduct: vi.fn(),
  getCategory: vi.fn(),
  getWarehouse: vi.fn(),
  geocodeAddress: vi.fn(),
}));

vi.mock('@/lib/models', () => ({
  ProductModel: { getById: getProduct },
  ProductCategoryModel: { getById: getCategory },
  WarehouseModel: { getById: getWarehouse },
}));
vi.mock('@/lib/geocode', () => ({ geocodeAddress }));

import { ShippingService, ShippingInputError } from '../shipping';

const pickup = { type: 'local_pickup', name: 'Warehouse Pickup', warehouse_ids: ['w1'] };
const standard = { type: 'fixed', name: 'Standard Shipping', cost: 10 };
const products: Record<string, object> = {
  panel: {
    id: 'panel', name: 'Solar Panel', price: 70, category_id: 'solar', pallet_quantity: 31,
    pallet_pricing: null, shipping_methods: [standard, pickup],
  },
  battery: {
    id: 'battery', name: 'Battery', price: 500, category_id: 'batteries',
    shipping_methods: [standard, { ...pickup, name: 'Other Pickup' }],
  },
};
const categories: Record<string, object> = {
  solar: { id: 'solar', name: 'Solar Panels', slug: 'solar-panels' },
  batteries: { id: 'batteries', name: 'Batteries', slug: 'batteries' },
};
const address = (state: string, zip: string) => ({ address: '1 Main St', city: 'Town', state, zip });

beforeEach(() => {
  vi.clearAllMocks();
  getProduct.mockImplementation(async (id: string) => products[id] || null);
  getCategory.mockImplementation(async (id: string) => categories[id] || null);
  getWarehouse.mockResolvedValue({ id: 'w1', name: 'South Jordan' });
  geocodeAddress.mockResolvedValue(null);
});

describe('cart shipping with full pallets', () => {
  it('offers pallet freight (additional pallets discounted) and pickup for a pallet-only cart', async () => {
    const result = await ShippingService.calculateCartShipping(
      [{ productId: 'panel', quantity: 62, isPallet: true }],
      address('UT', '84101')
    );

    expect(result.palletShipping).toMatchObject({ zone: 'salt_lake_county', totalCost: 255 });
    expect(result.methods).toEqual([
      expect.objectContaining({ name: 'Warehouse Pickup', cost: 0 }),
      expect.objectContaining({ name: 'Pallet Freight Delivery', cost: 255, palletShippingCost: 255 }),
    ]);
    expect(geocodeAddress).not.toHaveBeenCalled();
  });

  it('adds pallet freight to delivery methods for the other items and drops unshared pickups', async () => {
    const result = await ShippingService.calculateCartShipping(
      [
        { productId: 'battery', quantity: 2 },
        { productId: 'panel', quantity: 31, isPallet: true },
      ],
      address('FL', '33602')
    );

    expect(result.methods).toEqual([
      expect.objectContaining({ name: 'Standard Shipping', cost: 800, palletShippingCost: 780 }),
    ]);
  });

  it('only offers pickup when pallet delivery is unavailable', async () => {
    const result = await ShippingService.calculateCartShipping(
      [{ productId: 'panel', quantity: 31, isPallet: true }],
      address('PR', '00901')
    );

    expect(result.palletShipping?.error).toMatch(/not available/);
    expect(result.methods.map(m => m.name)).toEqual(['Warehouse Pickup']);
  });

  it('rejects pallet purchases of products outside the solar panels category', async () => {
    await expect(ShippingService.calculateCartShipping(
      [{ productId: 'battery', quantity: 2, isPallet: true }],
      address('UT', '84101')
    )).rejects.toBeInstanceOf(ShippingInputError);
  });
});

describe('cart solar panel detection', () => {
  it.each([
    ['individual solar panels', [{ productId: 'panel', quantity: 4 }], true],
    ['a full pallet of solar panels', [{ productId: 'panel', quantity: 31, isPallet: true }], true],
    ['only non-panel products', [{ productId: 'battery', quantity: 2 }], false],
  ])('flags carts containing %s', async (_label, items, expected) => {
    const result = await ShippingService.calculateCartShipping(items, address('UT', '84101'));

    expect(result.containsSolarPanels).toBe(expected);
  });
});
