// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const { constructEvent, recordPayment, createOrder, incrementUsage } = vi.hoisted(() => ({
  constructEvent: vi.fn(), recordPayment: vi.fn(), createOrder: vi.fn(), incrementUsage: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({ default: { webhooks: { constructEvent } } }));
vi.mock('@/lib/models', () => ({
  PaymentModel: { recordInvoiceCardPayment: recordPayment },
  OrderModel: { create: createOrder },
  AffiliateCodeModel: { incrementUsage },
}));
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }));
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('invoice payment webhooks', () => {
  it('records the full charge and fee on the existing order instead of creating a new order', async () => {
    expect((await deliver()).status).toBe(200);
    expect(constructEvent).toHaveBeenCalledWith('{}', 'signature', 'whsec_test');
    expect(recordPayment).toHaveBeenCalledWith({
      orderId: 'order-1', invoiceId: 'invoice-1', paymentIntentId: 'pi_invoice',
      amountCents: 77250, feeCents: 2250,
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
