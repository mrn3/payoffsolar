// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CostCategoryModel, CostItemModel, OrderFulfillmentModel, OrderModel } from '@/lib/models';
import { recordWareSolarOrder, resolveWareSolarProduct } from '../wareSolarFulfillment';

vi.mock('@/lib/models', () => ({
  OrderModel: { getById: vi.fn(), getWithItems: vi.fn() },
  OrderFulfillmentModel: { getByOrderId: vi.fn(), create: vi.fn() },
  CostCategoryModel: { getByName: vi.fn(), getById: vi.fn(), create: vi.fn() },
  CostItemModel: { getByOrderId: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn() },
  ProductBundleItemModel: { getByBundleId: vi.fn() },
  ProductModel: { getById: vi.fn() },
  SupplierProductModel: { getByProvider: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
}));

type CostRow = { id: string; category_id: string; amount: number };
let costRows: CostRow[] = [];
const categories: Record<string, string> = { 'Max Pia Materials': 'max-pia', Shipping: 'shipping', 'Matt Profit': 'profit' };
const amountOf = (categoryId: string) => costRows.find(r => r.category_id === categoryId)?.amount;

// Mirrors the Matthew Millar order: estimates made at checkout, then the real ware.solar purchase.
function useCostStore(rows: CostRow[], orderTotal: number) {
  costRows = rows.map(r => ({ ...r }));
  vi.mocked(OrderModel.getById).mockResolvedValue({ id: 'order-1', total: orderTotal.toFixed(2) } as never);
  vi.mocked(CostCategoryModel.getByName).mockImplementation(async name =>
    categories[name] ? ({ id: categories[name], name } as never) : null
  );
  vi.mocked(CostItemModel.getByOrderId).mockImplementation(async () => costRows.map(r => ({ ...r })) as never);
  vi.mocked(CostItemModel.update).mockImplementation(async (id, data) => {
    costRows = costRows.map(r => (r.id === id ? { ...r, amount: Number(data.amount) } : r));
  });
  vi.mocked(CostItemModel.create).mockImplementation(async data => {
    costRows.push({ id: `new-${costRows.length}`, category_id: data.category_id, amount: Number(data.amount) });
    return `new-${costRows.length}`;
  });
}

const purchase = {
  orderNumber: '#3349',
  totalPaid: 345.23,
  shippingPaid: 16.84,
  cart: [{ variant_id: '47034258522369', quantity: 1 }],
  discountCodes: ['BDMMATT', 'BDNZMATT'],
};

describe('recordWareSolarOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useCostStore(
      [
        { id: 'materials', category_id: 'max-pia', amount: 345 },
        { id: 'ship', category_id: 'shipping', amount: 51.54 },
        { id: 'stripe', category_id: 'stripe', amount: 13.05 },
        { id: 'profit', category_id: 'profit', amount: 29.95 },
      ],
      439.54
    );
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
  });

  it('replaces the checkout estimates with what was paid and rebalances profit', async () => {
    const result = await recordWareSolarOrder('order-1', purchase);

    expect(OrderFulfillmentModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'ware_solar', external_id: '3349', price: 345.23, status: 'ordered' })
    );
    expect(amountOf('max-pia')).toBe(328.39);
    expect(amountOf('shipping')).toBe(16.84);
    expect(result.profit).toBe(81.26);
  });

  it('adds to the costs when the order already has a shipment', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([
      { id: 'f1', order_id: 'order-1', provider: 'ware_solar', status: 'ordered', external_id: '3300', created_at: '', updated_at: '' },
    ]);

    await recordWareSolarOrder('order-1', { ...purchase, totalPaid: 100, shippingPaid: 10 });

    expect(amountOf('max-pia')).toBe(435);
    expect(amountOf('shipping')).toBe(61.54);
  });

  it('refuses to record the same ware.solar order twice', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([
      { id: 'f1', order_id: 'order-1', provider: 'ware_solar', status: 'ordered', external_id: '3349', created_at: '', updated_at: '' },
    ]);

    await expect(recordWareSolarOrder('order-1', purchase)).rejects.toThrow('already recorded');
    expect(OrderFulfillmentModel.create).not.toHaveBeenCalled();
  });

  it('rejects shipping larger than the total', async () => {
    await expect(recordWareSolarOrder('order-1', { ...purchase, shippingPaid: 400 })).rejects.toThrow('Shipping must be');
  });
});

describe('resolveWareSolarProduct', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the variant in the link without looking it up', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    expect(await resolveWareSolarProduct('https://ware.solar/products/hoymiles-360?variant=51512981618945')).toEqual({
      variantId: '51512981618945',
      productUrl: 'https://ware.solar/products/hoymiles-360?variant=51512981618945',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('looks up single-option products and asks for the option on multi-option products', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('nep-bdm')
              ? { handle: 'nep-bdm', variants: [{ id: 47034258522369, title: 'Default Title' }] }
              : { handle: 'kit', variants: [{ id: 1, title: 'Black' }, { id: 2, title: 'Silver' }] }
          ),
          { status: 200 }
        )
      )
    );

    expect((await resolveWareSolarProduct('https://ware.solar/products/nep-bdm?_pos=1')).variantId).toBe('47034258522369');
    await expect(resolveWareSolarProduct('https://ware.solar/products/kit')).rejects.toThrow('several options');
  });
});
