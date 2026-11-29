// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentModel } from '../index';

const { execute, transaction } = vi.hoisted(() => ({
  execute: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('../../mysql/connection', () => ({
  getOne: vi.fn(), executeSingle: vi.fn(), executeQuery: vi.fn(),
  withTransaction: transaction,
}));

const data = {
  orderId: 'order-1', invoiceId: 'invoice-1', paymentIntentId: 'pi_invoice',
  amountCents: 77250, feeCents: 2250, stripeFeeCents: 2270, paymentDate: '2026-11-19',
};

function mockDb({
  status = 'Scheduled', price = '1000.00', payments = [{ amount: '250.00', processing_fee: '0.00' }],
  category = [{ id: 'stripe-fee' }] as Array<{ id: string }>, existingFee = [] as Array<{ id: string }>,
} = {}) {
  execute.mockImplementation(async (sql: string) => {
    if (sql.startsWith('SELECT id, status FROM orders')) return [[{ id: 'order-1', status }]];
    if (sql.startsWith('SELECT id FROM payments')) return [[]];
    if (sql.startsWith('SELECT id FROM invoices')) return [[{ id: 'invoice-1' }]];
    if (sql.startsWith('SELECT price, quantity')) return [[{ price, quantity: 1 }]];
    if (sql.startsWith('SELECT * FROM payments')) return [payments];
    if (sql.startsWith('SELECT id FROM cost_categories')) return [category];
    if (sql === 'SELECT UUID() AS id') return [[{ id: 'new-category' }]];
    if (sql.startsWith('SELECT id FROM cost_items')) return [existingFee];
    return [{}];
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation(async (callback) => callback({ execute }));
});

describe('recording invoice card payments', () => {
  it('persists payment, fee, Paid status, Stripe Fee cost and invoice totals in one transaction', async () => {
    mockDb();

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(transaction).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO payments'),
      ['order-1', '2026-11-19', 772.5, 22.5, 'pi_invoice', 'Invoice card payment - Payment ID: pi_invoice']
    );
    expect(execute).toHaveBeenCalledWith("UPDATE orders SET total = ?, status = 'Paid' WHERE id = ?", [1022.5, 'order-1']);
    expect(execute).toHaveBeenCalledWith(
      'INSERT INTO cost_items (order_id, category_id, amount) VALUES (?, ?, ?)', ['order-1', 'stripe-fee', 22.7]
    );
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoices SET amount'),
      [1022.5, 102250, 102250, 'order-1']
    );
  });

  it('creates the Stripe Fee category when missing and adds to an existing fee cost', async () => {
    mockDb({ category: [] });
    await PaymentModel.recordInvoiceCardPayment(data);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cost_categories'), ['new-category']);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cost_items'), ['order-1', 'new-category', 22.7]);

    execute.mockReset();
    mockDb({ existingFee: [{ id: 'fee-row' }] });
    await PaymentModel.recordInvoiceCardPayment(data);
    expect(execute).toHaveBeenCalledWith('UPDATE cost_items SET amount = amount + ? WHERE id = ?', [22.7, 'fee-row']);
    expect(execute).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cost_items'), expect.anything());
  });

  it.each(['Complete', 'Paid'])('does not change an order already marked %s', async (status) => {
    mockDb({ status });
    await PaymentModel.recordInvoiceCardPayment(data);
    expect(execute).toHaveBeenCalledWith('UPDATE orders SET total = ? WHERE id = ?', [1022.5, 'order-1']);
  });

  it('does not add a second payment, fee, or cost on webhook retry', async () => {
    execute
      .mockResolvedValueOnce([[{ id: 'order-1', status: 'Paid' }]])
      .mockResolvedValueOnce([[{ id: 'existing-payment' }]]);

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('keeps the order status when a balance remains after the order changed since checkout', async () => {
    mockDb({ price: '1500.00', payments: [{ amount: '257.50', processing_fee: '7.50' }] });

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(execute).toHaveBeenCalledWith('UPDATE orders SET total = ? WHERE id = ?', [1530, 'order-1']);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('UPDATE invoices SET amount'), [1530, 103000, 153000, 'order-1']);
  });

  it('propagates a persistence failure rather than acknowledging the webhook', async () => {
    execute.mockRejectedValue(new Error('Database unavailable'));
    await expect(PaymentModel.recordInvoiceCardPayment(data)).rejects.toThrow('Database unavailable');
  });
});
