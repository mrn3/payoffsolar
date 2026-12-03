// @vitest-environment node

import type Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOnlineOrder, getCheckoutDetails } from '../online-orders';

const { retrieve, getOne, transaction, execute, breakdowns } = vi.hoisted(() => ({
  retrieve: vi.fn(), getOne: vi.fn(), transaction: vi.fn(), execute: vi.fn(), breakdowns: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({ default: { paymentIntents: { retrieve } } }));
vi.mock('@/lib/mysql/connection', () => ({ getOne, withTransaction: transaction }));
vi.mock('@/lib/models', () => ({ ProductCostBreakdownModel: { getByProductId: breakdowns } }));

function payment(overrides: Partial<Stripe.PaymentIntent> = {}): Stripe.PaymentIntent {
  return {
    id: 'pi_checkout', object: 'payment_intent', amount: 489800, amount_received: 489800,
    currency: 'usd', status: 'succeeded', created: 1795853049,
    metadata: {
      customer_email: 'buyer@example.test', customer_name: 'Solar Buyer',
      subtotal: '4440', discounted_subtotal: '4218', shipping: '680', tax: '0',
      shipping_method: 'pallet-freight-delivery',
      items_data: JSON.stringify([{ product_id: 'panel-1', quantity: 37, price: 120 }]),
    },
    ...overrides,
  } as Stripe.PaymentIntent;
}

beforeEach(() => {
  vi.resetAllMocks();
  getOne.mockResolvedValue(null);
  transaction.mockImplementation(callback => callback({ execute }));
  retrieve.mockResolvedValue({
    latest_charge: { created: 1795853049, balance_transaction: { currency: 'usd', fee: 14234 } },
  });
  breakdowns.mockResolvedValue([
    { category_id: 'materials', category_name: 'SunPlus Materials', calculation_type: 'fixed_amount', value: 84 },
    { category_id: 'profit', category_name: 'Matt Profit', calculation_type: 'fixed_amount', value: 39 },
    { category_id: 'delivery', category_name: 'Joseph Yokshas', calculation_type: 'fixed_amount', value: 4 },
    { category_id: 'warehouse', category_name: 'American Warehouse', calculation_type: 'fixed_amount', value: 3 },
  ]);
  execute.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql === 'SELECT UUID() AS id') return [[{ id: 'order-1' }]];
    if (sql.startsWith('SELECT id FROM contacts')) return [[{ id: 'contact-1' }]];
    if (sql.startsWith('SELECT id FROM products')) return [[{ id: params[0] }]];
    if (sql.startsWith('SELECT id FROM cost_categories')) return [[{ id: params[0] }]];
    if (sql.startsWith('SELECT i.warehouse_id')) {
      return [params[0] === 'tax' ? [] : [{ warehouse_id: 'american-warehouse' }]];
    }
    return [{}];
  });
});

describe('checkout price snapshot', () => {
  it('applies the legacy discount to the panel unit price and reconciles totals', () => {
    expect(getCheckoutDetails(payment())).toEqual({
      items: [{ product_id: 'panel-1', quantity: 37, price: 114 }],
      subtotalCents: 421800, shippingCents: 68000, taxCents: 0, totalCents: 489800,
    });
  });

  it('does not apply a discount twice to new snapshots', () => {
    const intent = payment();
    intent.metadata.items_pricing = 'discounted';
    intent.metadata.items_data = JSON.stringify([{ product_id: 'panel-1', quantity: 37, price: 114 }]);
    expect(getCheckoutDetails(intent).items).toEqual([{ product_id: 'panel-1', quantity: 37, price: 114 }]);
  });

  it('allocates fractional-cent unit discounts without losing pennies or quantities', () => {
    const intent = payment({ amount: 100, amount_received: 100 });
    intent.metadata = {
      subtotal: '3', discounted_subtotal: '1', shipping: '0', tax: '0',
      items_data: JSON.stringify([{ product_id: 'panel-1', quantity: 3, price: 1 }]),
    };
    expect(getCheckoutDetails(intent).items).toEqual([
      { product_id: 'panel-1', quantity: 2, price: 0.33 },
      { product_id: 'panel-1', quantity: 1, price: 0.34 },
    ]);
  });

  it.each([
    { amount_received: 0 }, { currency: 'eur' }, { amount: 489900, amount_received: 489900 },
    { metadata: { items_data: 'not-json' } },
  ])('rejects incomplete or inconsistent payment data (%j)', overrides => {
    expect(() => getCheckoutDetails(payment(overrides))).toThrow();
  });
});

describe('persisting online checkout orders', () => {
  it('records discounted panels, shipping, exact Stripe fees and a fully paid balance atomically', async () => {
    expect(await createOnlineOrder(payment())).toBe('order-1');
    expect(transaction).toHaveBeenCalledOnce();
    expect(retrieve).toHaveBeenCalledWith('pi_checkout', { expand: ['latest_charge.balance_transaction'] });
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO orders'),
      ['order-1', 'contact-1', 4898, '2026-11-28', 'Online order - Payment ID: pi_checkout', null]);
    const lines = execute.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO order_items')).map(([, values]) => values);
    expect(lines).toEqual([
      ['order-1', 'panel-1', 37, 114, 'american-warehouse'],
      ['order-1', 'shipping', 1, 680, 'american-warehouse'],
    ]);
    expect(lines.reduce((sum, row) => sum + row[2] * row[3], 0)).toBe(4898);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO payments'),
      ['order-1', '2026-11-28', 4898, 'pi_checkout', 'Online payment - Payment ID: pi_checkout']);
    const costs = execute.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO cost_items')).map(([, values]) => values);
    expect(costs).toEqual([
      ['order-1', 'materials', 3108], ['order-1', 'warehouse', 111],
      ['order-1', 'Shipping', 680], ['order-1', 'Stripe Fee', 142.34],
      ['order-1', 'Matt Profit', 856.66],
    ]);
    expect(costs.reduce((sum, row) => sum + row[2], 0)).toBe(4898);
  });

  it('defaults lines to American Warehouse only where it stocks the product', async () => {
    const intent = payment({ amount: 490000, amount_received: 490000 });
    intent.metadata.tax = '2';
    await createOnlineOrder(intent);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('SELECT i.warehouse_id'), ['panel-1', 'American Warehouse%']);
    const lines = execute.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO order_items')).map(([, values]) => values);
    expect(lines.map(row => [row[1], row[4]])).toEqual([
      ['panel-1', 'american-warehouse'], ['shipping', 'american-warehouse'], ['tax', null],
    ]);
  });

  it('stores the delivery option chosen at checkout on the order', async () => {
    const intent = payment();
    intent.metadata.delivery_option = 'liftgate_residential';

    await createOnlineOrder(intent);

    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO orders'),
      expect.arrayContaining(['liftgate_residential']));
  });

  it('keeps pickup defaults and does not add a shipping line', async () => {
    const intent = payment({ amount: 421800, amount_received: 421800 });
    intent.metadata.shipping = '0';
    intent.metadata.shipping_method = 'local-pickup';
    await createOnlineOrder(intent);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cost_items'), ['order-1', 'delivery', 148]);
    expect(execute).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO products'), expect.anything());
  });

  it('returns the existing order on retry without creating more payments or costs', async () => {
    getOne.mockResolvedValue({ order_id: 'existing-order' });
    expect(await createOnlineOrder(payment())).toBe('existing-order');
    expect(transaction).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('leaves manually corrected legacy orders unchanged on a late webhook retry', async () => {
    getOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'legacy-order' });
    expect(await createOnlineOrder(payment())).toBe('legacy-order');
    expect(transaction).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('returns the committed winner after a concurrent duplicate payment rolls back', async () => {
    getOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce({ order_id: 'winning-order' });
    transaction.mockRejectedValue(Object.assign(new Error('Duplicate Stripe ID'), { code: 'ER_DUP_ENTRY' }));
    expect(await createOnlineOrder(payment())).toBe('winning-order');
  });

  it('fails explicitly when Stripe has not supplied an actual processing fee', async () => {
    retrieve.mockResolvedValue({ latest_charge: { balance_transaction: null } });
    await expect(createOnlineOrder(payment())).rejects.toThrow('processing fee is not available');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('propagates database failures so the webhook retries instead of leaving a partial order', async () => {
    execute.mockRejectedValue(new Error('Database unavailable'));
    await expect(createOnlineOrder(payment())).rejects.toThrow('Database unavailable');
  });
});
