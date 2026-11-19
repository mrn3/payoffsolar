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
  amountCents: 77250, feeCents: 2250, paymentDate: '2026-11-19',
};

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation(async (callback) => callback({ execute }));
});

describe('recording invoice card payments', () => {
  it('persists payment, fee, and matching invoice/order totals in one transaction', async () => {
    execute
      .mockResolvedValueOnce([[{ id: 'order-1' }]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ id: 'invoice-1' }]])
      .mockResolvedValueOnce([[{ price: '1000.00', quantity: 1 }]])
      .mockResolvedValueOnce([[{ amount: '250.00', processing_fee: '0.00' }]])
      .mockResolvedValue([{}]);

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(transaction).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO payments'),
      ['order-1', '2026-11-19', 772.5, 22.5, 'pi_invoice', 'Invoice card payment - Payment ID: pi_invoice']
    );
    expect(execute).toHaveBeenCalledWith('UPDATE orders SET total = ? WHERE id = ?', [1022.5, 'order-1']);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoices SET amount'),
      [1022.5, 102250, 102250, 'order-1']
    );
  });

  it('does not add a second payment or fee on webhook retry', async () => {
    execute
      .mockResolvedValueOnce([[{ id: 'order-1' }]])
      .mockResolvedValueOnce([[{ id: 'existing-payment' }]]);

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('does not lose an existing fee when the order has changed since checkout', async () => {
    execute
      .mockResolvedValueOnce([[{ id: 'order-1' }]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ id: 'invoice-1' }]])
      .mockResolvedValueOnce([[{ price: '1500.00', quantity: 1 }]])
      .mockResolvedValueOnce([[{ amount: '257.50', processing_fee: '7.50' }]])
      .mockResolvedValue([{}]);

    await PaymentModel.recordInvoiceCardPayment(data);

    expect(execute).toHaveBeenCalledWith('UPDATE orders SET total = ? WHERE id = ?', [1530, 'order-1']);
    expect(execute).toHaveBeenCalledWith(expect.stringContaining('UPDATE invoices SET amount'), [1530, 103000, 153000, 'order-1']);
  });

  it('propagates a persistence failure rather than acknowledging the webhook', async () => {
    execute.mockRejectedValue(new Error('Database unavailable'));
    await expect(PaymentModel.recordInvoiceCardPayment(data)).rejects.toThrow('Database unavailable');
  });
});
