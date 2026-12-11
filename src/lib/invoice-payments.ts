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

export const DEPOSIT_PERCENTS = [5, 10, 20] as const;
export type DepositPercent = (typeof DEPOSIT_PERCENTS)[number];

export function isDepositPercent(value: unknown): value is DepositPercent {
  return DEPOSIT_PERCENTS.some((percent) => String(percent) === String(value));
}

/**
 * Deposit is a percentage of the invoice subtotal (excluding card fees). Returns null
 * when the deposit would not be less than the remaining balance (pay in full instead).
 */
export function getDepositCents(subtotalCents: number, balanceCents: number, percent: DepositPercent): number | null {
  const depositCents = Math.round(subtotalCents * percent / 100);
  return depositCents > 0 && depositCents < balanceCents ? depositCents : null;
}

export function getInvoiceBaseUrl(requestUrl: string): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL;
  return (configured || new URL(requestUrl).origin).replace(/\/$/, '');
}
