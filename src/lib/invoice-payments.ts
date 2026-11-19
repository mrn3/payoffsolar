import type { OrderWithItems, Payment } from '@/lib/models';

export function getProcessingFeeCents(payments: Payment[] = []): number {
  return payments.reduce((sum, payment) => sum + Math.round(Number(payment.processing_fee || 0) * 100), 0);
}

export function getInvoiceTotals(order: Pick<OrderWithItems, 'items' | 'payments'>) {
  const subtotalCents = Math.round((order.items || []).reduce(
    (sum, item) => sum + Number(item.price) * item.quantity, 0
  ) * 100);
  const feeCents = getProcessingFeeCents(order.payments);
  const paidCents = (order.payments || []).reduce(
    (sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0
  );
  const totalCents = subtotalCents + feeCents;
  return { subtotalCents, feeCents, totalCents, paidCents, balanceCents: totalCents - paidCents };
}

export function getCardPaymentAmounts(balanceCents: number) {
  if (!Number.isSafeInteger(balanceCents) || balanceCents <= 0) {
    throw new Error('Card payment requires a positive balance in cents');
  }
  const feeCents = Math.round(balanceCents * 3 / 100);
  return { feeCents, amountCents: balanceCents + feeCents };
}

export function getInvoiceBaseUrl(requestUrl: string): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL;
  return (configured || new URL(requestUrl).origin).replace(/\/$/, '');
}
