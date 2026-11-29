// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CostCategoryModel, CostItemModel, OrderFulfillmentModel, OrderModel, type OrderFulfillment } from '@/lib/models';
import { InxpressClient } from '../inxpressClient';
import { bookInxpressShipment, type BookingInput } from '../inxpressFulfillment';
import { DEFAULT_INXPRESS_NOTIFICATIONS } from '@/lib/fulfillment/inxpress';

vi.mock('@/lib/models', () => ({
  ContactModel: { getById: vi.fn() },
  OrderModel: { getWithItems: vi.fn(), updateTracking: vi.fn() },
  OrderFulfillmentModel: { getByOrderId: vi.fn(), create: vi.fn(), updateTracking: vi.fn() },
  CostCategoryModel: { getByName: vi.fn(), getById: vi.fn(), create: vi.fn() },
  CostItemModel: { getByOrderId: vi.fn(), update: vi.fn(), create: vi.fn() },
}));
vi.mock('../inxpressClient', () => ({
  InxpressClient: { getDefaultSender: vi.fn(), getPackageTypes: vi.fn(), bookShipment: vi.fn(), getTracking: vi.fn() },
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
    lines: [{ packageTypeId: 2291, pallets: 1 }],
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
    vi.mocked(CostCategoryModel.getByName).mockResolvedValue({ id: 'shipping-cat', name: 'Shipping' } as never);
    vi.mocked(CostItemModel.getByOrderId).mockResolvedValue([
      { id: 'cost-1', order_id: 'order-1', category_id: 'shipping-cat', amount: '500.00' } as never,
    ]);
  });

  it('replaces the shipping estimate with the rounded freight cost on the first shipment', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([]);

    const result = await bookInxpressShipment('order-1', input);

    expect(result).toMatchObject({ bolNumber: 'BOL1', proNumber: '121913741600', carrierName: 'ABF', shippingCost: 640, warnings: [] });
    expect(InxpressClient.getTracking).toHaveBeenCalledWith('7006489');
    expect(OrderModel.updateTracking).toHaveBeenCalledWith('order-1', { carrier_name: 'ABF', pro_number: '121913741600' });
    expect(CostItemModel.update).toHaveBeenCalledWith('cost-1', { amount: 640 });
    expect(OrderFulfillmentModel.create).toHaveBeenCalledWith(expect.objectContaining({
      order_id: 'order-1', provider: 'inxpress', bol_number: 'BOL1', pro_number: '121913741600', status: 'CONFIRMED', price: 639.96, pickup_date: '2026-11-30',
    }));
  });

  it('adds to the shipping cost when the order already has a shipment', async () => {
    vi.mocked(OrderFulfillmentModel.getByOrderId).mockResolvedValue([{ id: 'f1' } as OrderFulfillment]);

    await bookInxpressShipment('order-1', input);

    expect(CostItemModel.update).toHaveBeenCalledWith('cost-1', { amount: 1140 });
  });
});
