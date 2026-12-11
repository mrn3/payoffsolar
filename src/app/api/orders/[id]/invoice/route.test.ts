// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Invoice, OrderWithItems, Payment } from '@/lib/models';
import { generateInvoiceHTML, PATCH } from './route';

const { getSession, getOrderById, getInvoiceByOrderId, createInvoiceFromOrder, updateInvoice } = vi.hoisted(() => ({
  getSession: vi.fn(),
  getOrderById: vi.fn(),
  getInvoiceByOrderId: vi.fn(),
  createInvoiceFromOrder: vi.fn(),
  updateInvoice: vi.fn(),
}));

vi.mock('@/lib/models', () => ({
  OrderModel: { getById: getOrderById },
  InvoiceModel: { getByOrderId: getInvoiceByOrderId, createFromOrder: createInvoiceFromOrder, update: updateInvoice },
  SiteSettingsModel: {},
}));
vi.mock('@/lib/auth', () => ({
  getSession,
  isAdmin: (role: string) => role === 'admin',
}));

const date = '2026-10-13';
const invoice: Invoice = {
  id: 'invoice-1',
  order_id: 'order-1',
  invoice_number: 'INV-1',
  amount: '500.00',
  status: 'paid',
  due_date: date,
  created_at: date,
  updated_at: date,
};

const payment = (amount: Payment['amount']): Payment => ({
  id: 'payment-1',
  order_id: 'order-1',
  payment_date: date,
  payment_type: 'Venmo',
  amount,
  created_at: date,
  updated_at: date,
});

const order: OrderWithItems = {
  id: 'order-1',
  contact_id: 'contact-1',
  status: 'Paid',
  total: '500.00',
  order_date: date,
  created_at: date,
  updated_at: date,
  items: [{
    id: 'item-1',
    order_id: 'order-1',
    product_id: 'product-1',
    quantity: 31,
    price: '90.00',
    created_at: date,
  }],
};

const render = (overrides: Partial<OrderWithItems> = {}, status: Invoice['status'] = 'paid') =>
  generateInvoiceHTML({ ...order, ...overrides }, { ...invoice, status }, 'Business address', '555-1234');

describe('invoice payment status', () => {
  it('shows partially paid when a saved paid invoice still has a balance', () => {
    const html = render({ payments: [payment('500.00')] });

    expect(html).toContain('status-badge status-partial">Partially Paid</span>');
    expect(html).not.toContain('Paid In Full');
    expect(html).toContain('$2790.00');
    expect(html).toContain('$500.00');
    expect(html).toContain('$2290.00');
  });

  describe('invoice card payments', () => {
    it('links to card checkout and discloses the fee on the remaining balance', () => {
      const html = render({ payments: [payment('500.00')] });

      expect(html).toContain('href="https://payoffsolar.com/api/orders/order-1/invoice/pay"');
      expect(html).toContain('Pay full remaining balance ($2358.70)');
      expect(html).toContain('Balance: $2290.00 + Fee (3%): $68.70');
      expect(html).toContain('Card payment total: <strong>$2358.70</strong>');
      expect(html).not.toContain('<td>Fee</td>');
    });

    it('offers 5%, 10%, and 20% deposits of the invoice total with the card fee', () => {
      const html = render({ payments: [payment('500.00')] });

      expect(html).toContain('href="https://payoffsolar.com/api/orders/order-1/invoice/pay?deposit=5"');
      expect(html).toContain('Pay 5% deposit');
      expect(html).toContain('$139.50 + $4.19 fee = $143.69');
      expect(html).toContain('href="https://payoffsolar.com/api/orders/order-1/invoice/pay?deposit=10"');
      expect(html).toContain('$279.00 + $8.37 fee = $287.37');
      expect(html).toContain('href="https://payoffsolar.com/api/orders/order-1/invoice/pay?deposit=20"');
      expect(html).toContain('$558.00 + $16.74 fee = $574.74');
    });

    it('hides deposits that would not be less than the remaining balance', () => {
      const html = render({ payments: [payment('2600.00')] });

      expect(html).toContain('?deposit=5"');
      expect(html).not.toContain('?deposit=10"');
      expect(html).not.toContain('?deposit=20"');
      expect(html).toContain('Pay full remaining balance');
    });

    it('uses the public site URL for payment links in emailed PDFs', () => {
      const html = generateInvoiceHTML(order, invoice, 'Business address', '555-1234', 'https://invoices.example.test');

      expect(html).toContain('href="https://invoices.example.test/api/orders/order-1/invoice/pay"');
    });

    it('links payment apps directly, prefilled with the balance and no card fee', () => {
      const html = render({ payments: [payment('500.00')] });

      expect(html).toContain('href="https://venmo.com/mattrnewman?txn=pay&amount=2290.00&note=Invoice%20INV-1"');
      expect(html).toContain('href="https://cash.app/$mattrnewman/2290.00"');
      expect(html).toContain('href="https://www.paypal.com/myaccount/transfer/homepage/pay"');
      expect(html).toContain('lisafunknewman@gmail.com');
      expect(html).toContain('href="sms:+18014486396"');
    });

    it('does not prefill an amount when nothing is owed', () => {
      const html = render({ payments: [payment('2790.00')] });

      expect(html).toContain('href="https://venmo.com/mattrnewman?txn=pay"');
      expect(html).toContain('href="https://cash.app/$mattrnewman"');
    });

    it('includes the confirmed fee in the invoice total without charging it again', () => {
      const html = render({
        payments: [
          payment('500.00'),
          { ...payment('2358.70'), payment_type: 'Stripe', processing_fee: '68.70', stripe_payment_intent_id: 'pi_invoice' },
        ],
      });

      expect(html).toContain('<td>Fee</td>');
      expect(html).toContain('$68.70');
      expect(html).toContain('$2858.70');
      expect(html).toContain('$0.00');
      expect(html).toContain('Paid In Full');
      expect(html).not.toContain('/invoice/pay');
    });

    it('does not offer card payment on cancelled invoices or orders', () => {
      expect(render({}, 'cancelled')).not.toContain('/invoice/pay');
      expect(render({ status: 'Cancelled' })).not.toContain('/invoice/pay');
    });

    it('does not add a fee to non-card payments', () => {
      const html = render({ payments: [payment('2790.00')] });

      expect(html).not.toContain('<td>Fee</td>');
      expect(html).not.toContain('/invoice/pay');
      expect(html).toContain('$2790.00');
    });
  });

  it.each([undefined, []])('shows pending when payments are %j', (payments) => {
    const html = render({ payments });

    expect(html).toContain('status-badge status-pending">pending</span>');
    expect(html).not.toContain('Paid In Full');
  });

  it('does not consider a zero-dollar payment paid in full', () => {
    expect(render({ payments: [payment(0)] })).not.toContain('Paid In Full');
  });

  it.each([2790, 2800])('keeps paid in full when payments cover the total (%s)', (amount) => {
    expect(render({ payments: [payment(amount)] }))
      .toContain('status-badge status-paid">Paid In Full</span>');
  });

  it('sums multiple payments before deciding whether the invoice is paid', () => {
    expect(render({ payments: [payment('500.00'), payment('2290.00')] }))
      .toContain('status-badge status-paid">Paid In Full</span>');
  });

  it('does not mark an invoice paid while even one cent remains', () => {
    const html = render({ payments: [payment('2789.99')] });

    expect(html).not.toContain('Paid In Full');
    expect(html).toContain('$0.01');
  });

  it('ignores floating-point residue smaller than the displayed currency precision', () => {
    const html = render({
      items: [{ ...order.items![0], quantity: 3, price: '0.10' }],
      payments: [payment('0.30')],
    });

    expect(html).toContain('status-badge status-paid">Paid In Full</span>');
    expect(html).toContain('$0.00');
  });

  it.each(['pending', 'sent', 'overdue', 'cancelled'] as const)('preserves the %s workflow status', (status) => {
    expect(render({ payments: [payment(500)] }, status))
      .toContain(`status-badge status-${status}">${status}</span>`);
  });
});

describe('invoice dates', () => {
  const admin = { profile: { role: 'admin' } };
  const patch = (body: unknown) => PATCH(
    new NextRequest('https://shop.example.test/api/orders/order-1/invoice', { method: 'PATCH', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: 'order-1' }) }
  );

  beforeEach(() => {
    vi.resetAllMocks();
    getSession.mockResolvedValue(admin);
    getOrderById.mockResolvedValue(order);
    getInvoiceByOrderId.mockResolvedValue(invoice);
  });

  it('shows the edited invoice date instead of the creation date', () => {
    const html = generateInvoiceHTML(order, { ...invoice, invoice_date: '2026-09-01T12:00:00', due_date: '2026-09-15T12:00:00' },
      'Business address', '555-1234');

    expect(html).toContain('<strong>Invoice Date:</strong> September 1, 2026');
    expect(html).toContain('<strong>Due Date:</strong> September 15, 2026');
  });

  it('lets an admin change the invoice and due dates', async () => {
    const response = await patch({ invoice_date: '2026-09-01', due_date: '2026-09-15' });

    expect(response.status).toBe(200);
    expect(updateInvoice).toHaveBeenCalledWith('invoice-1', { invoice_date: '2026-09-01', due_date: '2026-09-15' });
  });

  it('creates the invoice first when the order does not have one yet', async () => {
    getInvoiceByOrderId.mockResolvedValue(null);
    createInvoiceFromOrder.mockResolvedValue('new-invoice');

    expect((await patch({ invoice_date: '2026-09-01', due_date: '2026-09-01' })).status).toBe(200);
    expect(updateInvoice).toHaveBeenCalledWith('new-invoice', { invoice_date: '2026-09-01', due_date: '2026-09-01' });
  });

  it.each([
    { invoice_date: '2026-09-15', due_date: '2026-09-01' },
    { invoice_date: '2026-02-30', due_date: '2026-03-01' },
    { invoice_date: 'September 1', due_date: '2026-09-15' },
    { due_date: '2026-09-15' },
  ])('rejects invalid dates %j', async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(updateInvoice).not.toHaveBeenCalled();
  });

  it.each([[null, 401], [{ profile: { role: 'contact' } }, 403]])('requires an admin session', async (session, status) => {
    getSession.mockResolvedValue(session);
    expect((await patch({ invoice_date: '2026-09-01', due_date: '2026-09-15' })).status).toBe(status);
    expect(updateInvoice).not.toHaveBeenCalled();
  });
});
