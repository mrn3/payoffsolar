// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const { retrieve, createOnlineOrder, getOrder } = vi.hoisted(() => ({
  retrieve: vi.fn(), createOnlineOrder: vi.fn(), getOrder: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({ default: { paymentIntents: { retrieve } } }));
vi.mock('@/lib/online-orders', () => ({ createOnlineOrder }));
vi.mock('@/lib/models', () => ({ OrderModel: { getWithItems: getOrder } }));

const payment = { id: 'pi_checkout', status: 'succeeded', metadata: {} };
const request = () => new NextRequest('http://localhost/api/orders/public', {
  method: 'POST',
  body: JSON.stringify({
    paymentIntentId: payment.id,
    customerInfo: { email: 'untrusted@example.test' },
    items: [{ product_id: 'other-product', price: 1, quantity: 1 }],
    shipping: { cost: 0 },
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  retrieve.mockResolvedValue(payment);
  createOnlineOrder.mockResolvedValue('order-1');
  getOrder.mockResolvedValue({ id: 'order-1', total: 4898, total_paid: 4898, balance_owed: 0 });
});
afterEach(() => vi.restoreAllMocks());

describe('online order backup endpoint', () => {
  it('uses the shared flow and verified Stripe metadata, not client prices or customer details', async () => {
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(createOnlineOrder).toHaveBeenCalledWith(payment);
    expect(getOrder).toHaveBeenCalledWith('order-1');
    expect((await response.json()).order).toMatchObject({ total: 4898, total_paid: 4898, balance_owed: 0 });
  });

  it.each([
    { ...payment, status: 'requires_payment_method' },
    { ...payment, metadata: { payment_type: 'invoice' } },
  ])('rejects unpaid or invoice payments', async intent => {
    retrieve.mockResolvedValue(intent);
    expect((await POST(request())).status).toBe(400);
    expect(createOnlineOrder).not.toHaveBeenCalled();
  });

  it('reports creation failures rather than returning success', async () => {
    createOnlineOrder.mockRejectedValue(new Error('Stripe fee not available'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await POST(request())).status).toBe(500);
    expect(log).toHaveBeenCalled();
    expect(getOrder).not.toHaveBeenCalled();
  });
});
