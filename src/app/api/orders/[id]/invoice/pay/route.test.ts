// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const { getOrder, getInvoice, createCheckout } = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getInvoice: vi.fn(),
  createCheckout: vi.fn(),
}));

vi.mock('@/lib/models', () => ({
  OrderModel: { getWithItems: getOrder },
  InvoiceModel: { getByOrderId: getInvoice },
}));
vi.mock('@/lib/stripe', () => ({
  default: { checkout: { sessions: { create: createCheckout } } },
}));

const order = {
  id: 'order-1', status: 'Complete', contact_email: 'buyer@example.test',
  items: [{ price: '1000.00', quantity: 1 }],
  payments: [{ amount: '250.00' }],
};
const invoice = { id: 'invoice-1', invoice_number: 'INV-1', status: 'sent' };
const pay = (query = '?amount=1&fee=0') => GET(
  new NextRequest(`https://shop.example.test/api/orders/order-1/invoice/pay${query}`),
  { params: Promise.resolve({ id: 'order-1' }) }
);

beforeEach(() => {
  vi.resetAllMocks();
  getOrder.mockResolvedValue(order);
  getInvoice.mockResolvedValue(invoice);
  createCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com/test-session' });
});

describe('invoice card checkout', () => {
  it('charges only the server-calculated balance plus a separate 3% Fee', async () => {
    const response = await pay();

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://checkout.stripe.com/test-session');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(createCheckout).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [
        { price_data: { currency: 'usd', product_data: { name: 'Invoice INV-1 - Balance Due' }, unit_amount: 75000 }, quantity: 1 },
        { price_data: { currency: 'usd', product_data: { name: 'Fee', description: '3% card processing fee' }, unit_amount: 2250 }, quantity: 1 },
      ],
      payment_intent_data: {
        metadata: {
          payment_type: 'invoice', order_id: 'order-1', invoice_id: 'invoice-1',
          invoice_balance_cents: '75000', processing_fee_cents: '2250',
        },
      },
      success_url: expect.stringContaining('/api/orders/order-1/invoice?payment=processing'),
      cancel_url: expect.stringMatching(/\/api\/orders\/order-1\/invoice$/),
    }));
  });

  it('charges a percentage deposit of the invoice total plus a separate 3% Fee', async () => {
    expect((await pay('?deposit=10')).status).toBe(303);
    expect(createCheckout.mock.calls[0][0]).toMatchObject({
      line_items: [
        { price_data: { product_data: { name: 'Invoice INV-1 - 10% Deposit' }, unit_amount: 10000 } },
        { price_data: { product_data: { name: 'Fee' }, unit_amount: 300 } },
      ],
      payment_intent_data: {
        metadata: { invoice_balance_cents: '10000', processing_fee_cents: '300', deposit_percent: '10' },
      },
    });
  });

  it('charges only the remaining balance when a deposit would exceed it', async () => {
    getOrder.mockResolvedValue({ ...order, payments: [{ amount: '950.00' }] });

    expect((await pay('?deposit=20')).status).toBe(303);
    const checkout = createCheckout.mock.calls[0][0];
    expect(checkout.line_items[0].price_data).toMatchObject({
      product_data: { name: 'Invoice INV-1 - Balance Due' }, unit_amount: 5000,
    });
    expect(checkout.payment_intent_data.metadata).not.toHaveProperty('deposit_percent');
  });

  it.each(['?deposit=50', '?deposit=10.0', '?deposit='])('rejects unsupported deposit %s', async (query) => {
    expect((await pay(query)).status).toBe(400);
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('rounds the fee to cents and accounts for previously recorded fees and payments', async () => {
    getOrder.mockResolvedValue({
      ...order,
      items: [{ price: '100.50', quantity: 1 }],
      payments: [{ amount: '51.50', processing_fee: '1.50' }],
    });

    expect((await pay()).status).toBe(303);
    expect(createCheckout.mock.calls[0][0]).toMatchObject({
      line_items: [
        { price_data: { unit_amount: 5050 } },
        { price_data: { unit_amount: 152 } },
      ],
    });
  });

  it.each([null, { ...order, status: 'Cancelled' }, { ...order, payments: [{ amount: '1000.00' }] }])(
    'does not create checkout for a missing, cancelled, or paid order',
    async (savedOrder) => {
      getOrder.mockResolvedValue(savedOrder);
      expect((await pay()).status).toBe(savedOrder ? 409 : 404);
      expect(createCheckout).not.toHaveBeenCalled();
    }
  );

  it.each([null, { ...invoice, status: 'cancelled' }])('does not collect a missing or cancelled invoice', async (savedInvoice) => {
    getInvoice.mockResolvedValue(savedInvoice);
    expect((await pay()).status).toBe(savedInvoice ? 409 : 404);
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('reports the Stripe minimum without attempting an invalid charge', async () => {
    getOrder.mockResolvedValue({ ...order, items: [{ price: '0.10', quantity: 1 }], payments: [] });
    expect((await pay()).status).toBe(400);
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('reports a checkout failure without recording payment or adding a fee', async () => {
    createCheckout.mockRejectedValue(new Error('Stripe unavailable'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await pay()).status).toBe(500);
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
