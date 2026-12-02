// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CostCategoryModel, CostItemModel, OrderFulfillmentModel, OrderModel, type OrderFulfillment } from '@/lib/models';
import { InxpressClient } from '../inxpressClient';
import { balanceProfit, bookInxpressShipment, getInxpressQuotes, refreshPackageTypes, refreshSenders, resolveShipment, type BookingInput } from '../inxpressFulfillment';
import { DEFAULT_INXPRESS_NOTIFICATIONS } from '@/lib/fulfillment/inxpress';
import { shipmentInputSchema } from '../schemas';

vi.mock('@/lib/models', () => ({
  ContactModel: { getById: vi.fn() },
  OrderModel: { getWithItems: vi.fn(), getById: vi.fn(), updateTracking: vi.fn() },
  OrderFulfillmentModel: { getByOrderId: vi.fn(), create: vi.fn(), updateTracking: vi.fn() },
  CostCategoryModel: { getByName: vi.fn(), getById: vi.fn(), create: vi.fn() },
  CostItemModel: { getByOrderId: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn() },
}));
vi.mock('../inxpressClient', () => ({
  InxpressClient: { getDefaultSender: vi.fn(), getAddressBook: vi.fn(), getPackageTypes: vi.fn(), bookShipment: vi.fn(), getQuotes: vi.fn(), getTracking: vi.fn(), getShipmentPricing: vi.fn() },
  InxpressError: class extends Error {},
  InxpressConfigError: class extends Error {},
}));

const address = {
  companyName: 'Justin Ulloa', contactName: 'Justin Ulloa', address1: '5713 South Central Avenue', address2: '', address3: '',
  city: 'CHICAGO', stateCode: 'IL', postalCode: '60638', countryCode: 'US', phone: '708-705-7221', email: 'j@example.test',
};

const input: BookingInput = {
  shipment: {
    destination: { city: 'CHICAGO', stateCode: 'IL', postalCode: '60638' },
    lines: [{ packageTypeId: 2291, panels: 37 }],
    accessorials: ['RESIDENTIAL'],
    pickupDate: '2026-11-30',
  },
  quote: {
    id: '1', carrierName: 'ABF Freight.', carrierSCAC: 'ABFS', carrierLogo: null, serviceType: 'LTL', serviceDescription: 'Standard',
    serviceLevelCode: 'STND', serviceGuaranteedTime: '', transitTime: '3', price: 639.96, charges: [], providerId: 2,
    providerQuoteId: 'q', providerQuoteItemId: 'qi', tariffId: 128, tariffDescription: '-', insuranceTermsAndConditionsDocument: null, quoteUuid: 'u',
  },
  receiver: address,
  readyTime: '11:00',
  closeTime: '16:00',
  reference: '',
  specialInstructions: '',
  notifications: DEFAULT_INXPRESS_NOTIFICATIONS,
};

type CostRow = { id: string; category_id: string; amount: number };
let costRows: CostRow[] = [];
const categories: Record<string, string> = { Shipping: 'shipping-cat', 'Matt Profit': 'profit-cat', 'American Warehouse': 'warehouse-cat', 'Joseph Yokshas': 'joseph-cat' };

// In-memory cost items, so profit is balanced against the updated shipping cost
function useCostStore(rows: CostRow[], orderTotal: number) {
  costRows = rows.map(r => ({ ...r }));
  vi.mocked(OrderModel.getById).mockResolvedValue({ id: 'order-1', total: orderTotal.toFixed(2) } as never);
  vi.mocked(CostCategoryModel.getByName).mockImplementation(async name =>
    categories[name] ? ({ id: categories[name], name } as never) : null
  );
  vi.mocked(CostItemModel.getByOrderId).mockImplementation(async () =>
    costRows.map(r => ({
      ...r, order_id: 'order-1', amount: r.amount.toFixed(2),
      category_name: Object.keys(categories).find(name => categories[name] === r.category_id),
    })) as never
  );
  vi.mocked(CostItemModel.update).mockImplementation(async (id, data) => {
    const row = costRows.find(r => r.id === id)!;
    if (data.amount !== undefined) row.amount = Number(data.amount);
  });
  vi.mocked(CostItemModel.create).mockImplementation(async data => {
    costRows.push({ id: `new-${costRows.length}`, category_id: data.category_id, amount: Number(data.amount) });
    return '';
  });
  vi.mocked(CostItemModel.delete).mockImplementation(async id => {
    costRows = costRows.filter(r => r.id !== id);
  });
}

const amountOf = (categoryId: string) => costRows.filter(r => r.category_id === categoryId).reduce((s, r) => s + r.amount, 0);
const total = () => costRows.reduce((s, r) => s + r.amount, 0);

describe('bookInxpressShipment shipping cost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(OrderModel.getWithItems).mockResolvedValue({ id: 'order-1' } as never);
    vi.mocked(InxpressClient.getDefaultSender).mockResolvedValue(address);
    vi.mocked(InxpressClient.getPackageTypes).mockResolvedValue([{
      id: 2291, name: '37 SunPlus 445 W Solar Panels', commodity: '37 SunPlus 445 W Solar Panels',
      length: 69, width: 46, height: 49, weight: 2050, classCode: '85', nmfcCode: '177010-08', panelsPerPallet: 37,
    }]);
    vi.mocked(InxpressClient.bookShipment).mockResolvedValue({ shipmentId: '7006489', bolNumber: 'BOL1', proNumber: '', pickupNumber: 'PU1' });
    vi.mocked(InxpressClient.getTracking).mockResolvedValue({ proNumber: '121913741600', status: 'CONFIRMED' });
    vi.mocked(InxpressClient.getShipmentPricing).mockResolvedValue({ price: 639.96, charges: [] });
    useCostStore([
      { id: 'materials', category_id: 'materials-cat', amount: 3108 },
      { id: 'profit', category_id: 'profit-cat', amount: 851 },
      { id: 'shipping', category_id: 'shipping-cat', amount: 500 },
    ], 4898);
  });

  it('replaces the shipping estimate with the rounded freight cost and rebalances profit', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);

    const result = await bookInxpressShipment('order-1', input);

    expect(result).toMatchObject({ bolNumber: 'BOL1', proNumber: '121913741600', carrierName: 'ABF', shippingCost: 640, warnings: [] });
    expect(InxpressClient.getTracking).toHaveBeenCalledWith('7006489');
    expect(OrderModel.updateTracking).toHaveBeenCalledWith('order-1', { carrier_name: 'ABF', pro_number: '121913741600' });
    expect(amountOf('shipping-cat')).toBe(640);
    expect(amountOf('profit-cat')).toBe(4898 - 3108 - 640);
    expect(total()).toBe(4898);
    expect(OrderFulfillmentModel.create).toHaveBeenCalledWith(expect.objectContaining({
      order_id: 'order-1', provider: 'inxpress', bol_number: 'BOL1', pro_number: '121913741600', status: 'CONFIRMED', price: 639.96, pickup_date: '2026-11-30',
    }));
  });

  it('adds to the shipping cost when the order already has a shipment', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([{ id: 'f1' } as OrderFulfillment]);

    await bookInxpressShipment('order-1', input);

    expect(amountOf('shipping-cat')).toBe(1140);
    expect(total()).toBe(4898);
  });

  it('warns when costs exceed the order total', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    useCostStore([{ id: 'materials', category_id: 'materials-cat', amount: 4500 }], 4898);

    const result = await bookInxpressShipment('order-1', input);

    expect(amountOf('profit-cat')).toBe(-242);
    expect(result.warnings).toEqual(['Matt Profit is now -$242.00: costs exceed the order total.']);
  });

  it('records and warns about the price InXpress charges when it re-prices at dispatch', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    vi.mocked(InxpressClient.getShipmentPricing).mockResolvedValue({ price: 818.51, charges: [] });

    const result = await bookInxpressShipment('order-1', input);

    expect(InxpressClient.getShipmentPricing).toHaveBeenCalledWith('7006489');
    expect(result.shippingCost).toBe(819);
    expect(amountOf('shipping-cat')).toBe(819);
    expect(total()).toBe(4898);
    expect(OrderFulfillmentModel.create).toHaveBeenCalledWith(expect.objectContaining({
      price: 818.51, details: expect.objectContaining({ quotedPrice: 639.96 }),
    }));
    expect(result.warnings).toEqual([expect.stringMatching(/priced this shipment at \$818\.51 after booking, not the \$639\.96 quote.*#7006489/)]);
  });

  it('keeps the quoted price but warns when the booked price cannot be confirmed', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    vi.mocked(InxpressClient.getShipmentPricing).mockRejectedValue(new Error('boom'));

    const result = await bookInxpressShipment('order-1', input);

    expect(result.shippingCost).toBe(640);
    expect(result.warnings).toEqual([expect.stringMatching(/Could not confirm the booked price/)]);
  });

  it('books leftover panels as a scaled-down partial pallet and adds warehouse handling', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    useCostStore([
      { id: 'materials', category_id: 'materials-cat', amount: 3108 },
      { id: 'warehouse', category_id: 'warehouse-cat', amount: 13 },
      { id: 'joseph', category_id: 'joseph-cat', amount: 16 },
      { id: 'profit', category_id: 'profit-cat', amount: 851 },
    ], 4898);

    await bookInxpressShipment('order-1', { ...input, shipment: { ...input.shipment, lines: [{ packageTypeId: 2291, panels: 41 }] } });

    const lines = vi.mocked(InxpressClient.bookShipment).mock.calls[0][1].shipment.lines;
    expect(lines).toEqual([
      expect.objectContaining({ pallets: 1, weight: 2050, height: 49, commodity: '37 SunPlus 445 W Solar Panels', partial: false }),
      expect.objectContaining({ pallets: 1, weight: 285, height: 11, commodity: '4 SunPlus 445 W Solar Panels', classCode: '85', nmfcCode: '177010-08', partial: true }),
    ]);
    expect(amountOf('warehouse-cat')).toBe(113);
    expect(costRows.some(r => r.category_id === 'joseph-cat')).toBe(false);
    expect(amountOf('profit-cat')).toBe(4898 - 3108 - 113 - 640);
    expect(total()).toBe(4898);
  });

  it('ships from a chosen address book location without charging warehouse handling', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    const other = { ...address, companyName: 'Solar Wholesale', address1: '6134 West 9790 South' };
    vi.mocked(InxpressClient.getAddressBook).mockResolvedValue([{ id: 99, isDefault: false, address: other }]);
    await refreshSenders();
    useCostStore([
      { id: 'materials', category_id: 'materials-cat', amount: 3108 },
      { id: 'warehouse', category_id: 'warehouse-cat', amount: 13 },
      { id: 'profit', category_id: 'profit-cat', amount: 851 },
    ], 4898);

    await bookInxpressShipment('order-1', { ...input, shipment: { ...input.shipment, senderId: 99, lines: [{ packageTypeId: 2291, panels: 41 }] } });

    expect(vi.mocked(InxpressClient.bookShipment).mock.calls[0][0]).toEqual(other);
    expect(InxpressClient.getDefaultSender).not.toHaveBeenCalled();
    expect(amountOf('warehouse-cat')).toBe(13);
  });

  it('refreshes the address book once, then rejects a sender that is not in it', async () => {
    vi.mocked(InxpressClient.getAddressBook).mockResolvedValue([]);
    vi.mocked(InxpressClient.getQuotes).mockResolvedValue([]);

    await expect(getInxpressQuotes({ ...input.shipment, senderId: 12345 })).rejects.toThrow('no longer in your WebshipX address book');
    expect(InxpressClient.getQuotes).not.toHaveBeenCalled();
  });

  it('adds no warehouse handling for full pallets only, but still drops local delivery', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);
    useCostStore([
      { id: 'warehouse', category_id: 'warehouse-cat', amount: 13 },
      { id: 'joseph', category_id: 'joseph-cat', amount: 16 },
    ], 4898);

    await bookInxpressShipment('order-1', input);

    expect(amountOf('warehouse-cat')).toBe(13);
    expect(amountOf('joseph-cat')).toBe(0);
    expect(total()).toBe(4898);
  });
});

describe('balanceProfit', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sets profit so the cost breakdown adds up to the order total', async () => {
    useCostStore([
      { id: 'materials', category_id: 'materials-cat', amount: 3108 },
      { id: 'profit', category_id: 'profit-cat', amount: 851 },
      { id: 'warehouse', category_id: 'warehouse-cat', amount: 112 },
      { id: 'shipping', category_id: 'shipping-cat', amount: 531 },
      { id: 'stripe', category_id: 'stripe-cat', amount: 147 },
    ], 4898);

    expect(await balanceProfit('order-1')).toBe(1000);
    expect(amountOf('profit-cat')).toBe(1000);
    expect(total()).toBe(4898);
  });

  it('adds a profit line when there is none and folds duplicates into one', async () => {
    useCostStore([{ id: 'materials', category_id: 'materials-cat', amount: 3000 }], 4000);
    await balanceProfit('order-1');
    expect(costRows.filter(r => r.category_id === 'profit-cat')).toHaveLength(1);
    expect(amountOf('profit-cat')).toBe(1000);

    useCostStore([
      { id: 'materials', category_id: 'materials-cat', amount: 3000 },
      { id: 'p1', category_id: 'profit-cat', amount: 400 },
      { id: 'p2', category_id: 'profit-cat', amount: 400 },
    ], 4000);
    await balanceProfit('order-1');
    expect(costRows.filter(r => r.category_id === 'profit-cat')).toEqual([{ id: 'p1', category_id: 'profit-cat', amount: 1000 }]);
  });
});

describe('shipmentInputSchema', () => {
  it('keeps the panel count so partial pallets reach the server', () => {
    const parsed = shipmentInputSchema.parse({ ...input.shipment, lines: [{ packageTypeId: 2291, panels: 4, pallets: 1 }] });
    expect(parsed.lines[0]).toMatchObject({ packageTypeId: 2291, panels: 4, pallets: 1 });
  });
});

describe('refreshPackageTypes', () => {
  const runergy = {
    id: 3001, name: '31 Runergy 590 W Solar Panels', commodity: '31 Runergy 590 W Solar Panels',
    length: 90, width: 44, height: 50, weight: 2300, classCode: '85', nmfcCode: '177010-08', panelsPerPallet: 31,
  };

  it('bypasses the cache so a package type just added in InXpress can be shipped', async () => {
    vi.mocked(InxpressClient.getPackageTypes).mockResolvedValue([]);
    await refreshPackageTypes();
    const shipment = { ...input.shipment, lines: [{ packageTypeId: 3001, panels: 31 }] };
    await expect(resolveShipment(shipment)).rejects.toThrow('Choose an InXpress package type');

    vi.mocked(InxpressClient.getPackageTypes).mockResolvedValue([runergy]);
    expect(await refreshPackageTypes()).toEqual([runergy]);
    await expect(resolveShipment(shipment)).resolves.toMatchObject({ lines: [expect.objectContaining({ packageTypeId: 3001, pallets: 1 })] });
  });
});
