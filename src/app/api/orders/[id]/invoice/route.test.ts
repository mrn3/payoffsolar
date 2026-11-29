// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import type { Invoice, OrderWithItems, Payment } from '@/lib/models';
import { generateInvoiceHTML } from './route';

vi.mock('@/lib/models', () => ({
  OrderModel: {},
  InvoiceModel: {},
  SiteSettingsModel: {},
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
      expect(html).toContain('Pay with a credit card');
      expect(html).toContain('Balance: $2290.00 + Fee (3%): $68.70');
      expect(html).toContain('Card payment total: <strong>$2358.70</strong>');
      expect(html).not.toContain('<td>Fee</td>');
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
      expect(html).not.toContain('Pay with a credit card');
    });

    it('does not offer card payment on cancelled invoices or orders', () => {
      expect(render({}, 'cancelled')).not.toContain('Pay with a credit card');
      expect(render({ status: 'Cancelled' })).not.toContain('Pay with a credit card');
    });

    it('does not add a fee to non-card payments', () => {
      const html = render({ payments: [payment('2790.00')] });

      expect(html).not.toContain('<td>Fee</td>');
      expect(html).not.toContain('Pay with a credit card');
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
