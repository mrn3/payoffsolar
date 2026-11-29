// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const { constructEvent, recordPayment, createOrder, incrementUsage, checkoutDetails, sendEmail, stripeCharge } = vi.hoisted(() => ({
  constructEvent: vi.fn(), recordPayment: vi.fn(), createOrder: vi.fn(), incrementUsage: vi.fn(),
  checkoutDetails: vi.fn(), sendEmail: vi.fn(), stripeCharge: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({ default: { webhooks: { constructEvent } } }));
vi.mock('@/lib/models', () => ({
  PaymentModel: { recordInvoiceCardPayment: recordPayment },
  OrderModel: { create: createOrder },
  AffiliateCodeModel: { incrementUsage },
  ProductModel: { getById: vi.fn().mockResolvedValue({ name: 'Panel', sku: 'PANEL' }) },
}));
vi.mock('@/lib/online-orders', () => ({
  createOnlineOrder: createOrder, getCheckoutDetails: checkoutDetails, getStripeCharge: stripeCharge,
}));
vi.mock('@/lib/email', () => ({ sendEmail }));
vi.mock('@/lib/communication/tracking', () => ({ trackOutboundEmail: vi.fn() }));

const intent = {
  id: 'pi_invoice', amount: 77250, amount_received: 77250, currency: 'usd',
  metadata: {
    payment_type: 'invoice', order_id: 'order-1', invoice_id: 'invoice-1',
    invoice_balance_cents: '75000', processing_fee_cents: '2250',
  },
};
const event = {
  type: 'payment_intent.succeeded', created: 1795046400, data: { object: intent },
};
const deliver = (signature = 'signature') => POST(new NextRequest('https://shop.example.test/api/stripe/webhook', {
  method: 'POST', headers: signature ? { 'stripe-signature': signature } : {}, body: '{}',
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
  constructEvent.mockReturnValue(event);
  recordPayment.mockResolvedValue(undefined);
  stripeCharge.mockResolvedValue({ feeCents: 2270, created: 1795046400 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('checkout payment webhooks', () => {
  const checkout = {
    id: 'pi_checkout', amount: 489800, currency: 'usd',
    metadata: { customer_email: 'buyer@example.test', shipping_method_label: 'Pallet Freight Delivery' },
  };

  beforeEach(() => {
    constructEvent.mockReturnValue({ ...event, data: { object: checkout } });
    createOrder.mockResolvedValue('order-1');
    checkoutDetails.mockReturnValue({
      items: [{ product_id: 'panel-1', quantity: 37, price: 114 }],
      subtotalCents: 421800, shippingCents: 68000, taxCents: 0, totalCents: 489800,
    });
  });

  it('uses the shared order flow and shows discounted prices in confirmation emails', async () => {
    expect((await deliver()).status).toBe(200);
    expect(createOrder).toHaveBeenCalledWith(checkout);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('$114.00'),
    }));
    const html = sendEmail.mock.calls[0][0].html;
    expect(html).toContain('$4218.00');
    expect(html).toContain('$680.00');
    expect(html).toContain('$4898.00');
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it('returns a retryable error if creation or actual fee lookup fails', async () => {
    createOrder.mockRejectedValue(new Error('Stripe fee unavailable'));
    expect((await deliver()).status).toBe(500);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('invoice payment webhooks', () => {
  it('records the full charge, fee and actual Stripe fee on the existing order instead of creating a new order', async () => {
    expect((await deliver()).status).toBe(200);
    expect(constructEvent).toHaveBeenCalledWith('{}', 'signature', 'whsec_test');
    expect(stripeCharge).toHaveBeenCalledWith('pi_invoice');
    expect(recordPayment).toHaveBeenCalledWith({
      orderId: 'order-1', invoiceId: 'invoice-1', paymentIntentId: 'pi_invoice',
      amountCents: 77250, feeCents: 2250, stripeFeeCents: 2270,
      paymentDate: new Date(event.created * 1000).toISOString().split('T')[0],
    });
    expect(createOrder).not.toHaveBeenCalled();
    expect(incrementUsage).not.toHaveBeenCalled();
  });

  it.each([
    { amount_received: 75000 },
    { currency: 'eur' },
    { metadata: { ...intent.metadata, processing_fee_cents: '0' } },
    { metadata: { ...intent.metadata, invoice_id: '' } },
    { metadata: { ...intent.metadata, invoice_balance_cents: 'invalid' } },
  ])('rejects inconsistent invoice payment details (%j)', async (overrides) => {
    constructEvent.mockReturnValue({ ...event, data: { object: { ...intent, ...overrides } } });

    expect((await deliver()).status).toBe(500);
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it('returns an error so Stripe retries when payment persistence fails', async () => {
    recordPayment.mockRejectedValue(new Error('Database unavailable'));
    expect((await deliver()).status).toBe(500);
  });

  it('returns an error so Stripe retries when the actual Stripe fee is not available yet', async () => {
    stripeCharge.mockRejectedValue(new Error('Stripe processing fee is not available yet'));
    expect((await deliver()).status).toBe(500);
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it('does not record failed payments', async () => {
    constructEvent.mockReturnValue({ ...event, type: 'payment_intent.payment_failed' });
    expect((await deliver()).status).toBe(200);
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it('does not accept an unsigned or invalidly signed notification', async () => {
    expect((await deliver('')).status).toBe(400);
    constructEvent.mockImplementation(() => { throw new Error('Invalid signature'); });
    expect((await deliver()).status).toBe(400);
    expect(recordPayment).not.toHaveBeenCalled();
  });
});
