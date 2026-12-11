import { NextRequest, NextResponse } from 'next/server';
import { InvoiceModel, OrderModel } from '@/lib/models';
import {
  getCardPaymentAmounts, getDepositCents, getInvoiceBaseUrl, getInvoiceTotals, isDepositPercent,
  type DepositPercent,
} from '@/lib/invoice-payments';
import stripe from '@/lib/stripe';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const order = await OrderModel.getWithItems(id);
    const invoice = await InvoiceModel.getByOrderId(id);
    if (!order || !invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }
    if (invoice.status === 'cancelled' || ['cancelled', 'canceled'].includes(order.status.toLowerCase())) {
      return NextResponse.json({ error: 'This invoice has been cancelled' }, { status: 409 });
    }

    const { balanceCents, subtotalCents } = getInvoiceTotals(order);
    if (balanceCents <= 0) {
      return NextResponse.json({ error: 'This invoice has no balance due' }, { status: 409 });
    }

    const depositParam = request.nextUrl.searchParams.get('deposit');
    if (depositParam !== null && !isDepositPercent(depositParam)) {
      return NextResponse.json({ error: 'Invalid deposit amount' }, { status: 400 });
    }
    // A deposit that would cover the rest of the invoice falls back to the remaining balance.
    const requestedDeposit = depositParam !== null ? Number(depositParam) as DepositPercent : null;
    const depositCents = requestedDeposit ? getDepositCents(subtotalCents, balanceCents, requestedDeposit) : null;
    const depositPercent = depositCents ? requestedDeposit : null;
    const chargeCents = depositCents ?? balanceCents;

    const { feeCents, amountCents } = getCardPaymentAmounts(chargeCents);
    if (amountCents < 50) {
      return NextResponse.json({ error: 'The minimum card payment is $0.50. Please use another payment method.' }, { status: 400 });
    }

    const invoiceUrl = `${getInvoiceBaseUrl(request.url)}/api/orders/${encodeURIComponent(id)}/invoice`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      client_reference_id: id,
      customer_email: order.contact_email || undefined,
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: depositPercent
                ? `Invoice ${invoice.invoice_number} - ${depositPercent}% Deposit`
                : `Invoice ${invoice.invoice_number} - Balance Due`,
            },
            unit_amount: chargeCents,
          },
          quantity: 1,
        },
        ...(feeCents > 0 ? [{
          price_data: {
            currency: 'usd',
            product_data: { name: 'Fee', description: '3% card processing fee' },
            unit_amount: feeCents,
          },
          quantity: 1,
        }] : []),
      ],
      payment_intent_data: {
        metadata: {
          payment_type: 'invoice',
          order_id: id,
          invoice_id: invoice.id,
          // Amount applied to the invoice (before the card fee); the webhook validates against it.
          invoice_balance_cents: String(chargeCents),
          processing_fee_cents: String(feeCents),
          ...(depositPercent ? { deposit_percent: String(depositPercent) } : {}),
        },
      },
      success_url: `${invoiceUrl}?payment=processing`,
      cancel_url: invoiceUrl,
    });
    if (!session.url) throw new Error('Stripe did not return a checkout URL');

    return NextResponse.redirect(session.url, {
      status: 303,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Error starting invoice card payment:', error);
    return NextResponse.json({ error: 'Unable to start card payment. Please try again or use another payment method.' }, { status: 500 });
  }
}
