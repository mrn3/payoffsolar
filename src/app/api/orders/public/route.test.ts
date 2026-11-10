// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const { retrievePaymentIntent, createOrder, createItem, getContact, getOrder } = vi.hoisted(() => ({
  retrievePaymentIntent: vi.fn(),
  createOrder: vi.fn(),
  createItem: vi.fn(),
  getContact: vi.fn(),
  getOrder: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({
  default: { paymentIntents: { retrieve: retrievePaymentIntent } },
}));
vi.mock('@/lib/models', () => ({
  OrderModel: { create: createOrder, getWithItems: getOrder },
  OrderItemModel: { create: createItem },
  ContactModel: { getByEmail: getContact },
}));

const paymentIntent = {
  id: 'pi_current', status: 'succeeded', amount: 27500,
  metadata: {
    total: '275',
    items_data: JSON.stringify([{ product_id: 'panel-1', quantity: 2, price: 125 }]),
  },
};
const request = () => new NextRequest('http://localhost/api/orders/public', {
  method: 'POST',
  body: JSON.stringify({
    paymentIntentId: paymentIntent.id,
    customerInfo: { email: 'customer@example.test' },
    items: [{ product_id: 'panel-1', quantity: 2, product_price: 80 }],
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  retrievePaymentIntent.mockResolvedValue(paymentIntent);
  getContact.mockResolvedValue({ id: 'contact-1' });
  createOrder.mockResolvedValue('order-1');
  getOrder.mockResolvedValue({ id: 'order-1' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('paid order pricing', () => {
  it('uses the payment price snapshot instead of stale cart prices', async () => {
    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(createItem).toHaveBeenCalledOnce();
    expect(createItem).toHaveBeenCalledWith({
      order_id: 'order-1', product_id: 'panel-1', quantity: 2, price: 125,
    });
  });

  it('records the amount actually charged rather than a client or metadata total', async () => {
    retrievePaymentIntent.mockResolvedValue({
      ...paymentIntent, metadata: { ...paymentIntent.metadata, total: '0' },
    });

    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ total: 275 }));
  });

  it('does not fall back to cart prices when payment items are missing', async () => {
    retrievePaymentIntent.mockResolvedValue({ ...paymentIntent, metadata: { total: '275' } });

    const response = await POST(request());

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBeTruthy();
    expect(createOrder).not.toHaveBeenCalled();
    expect(createItem).not.toHaveBeenCalled();
  });

  it('rejects invalid payment items before creating an order', async () => {
    retrievePaymentIntent.mockResolvedValue({
      ...paymentIntent,
      metadata: { ...paymentIntent.metadata, items_data: JSON.stringify([{ product_id: 'panel-1', quantity: 2 }]) },
    });

    const response = await POST(request());

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBeTruthy();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('still rejects payments that have not completed', async () => {
    retrievePaymentIntent.mockResolvedValue({ ...paymentIntent, status: 'requires_payment_method' });

    const response = await POST(request());

    expect(response.status).toBe(400);
    expect(createOrder).not.toHaveBeenCalled();
  });
});
