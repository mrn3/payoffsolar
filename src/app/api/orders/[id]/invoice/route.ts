import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, isAdmin } from '@/lib/auth';
import { OrderModel, InvoiceModel, SiteSettingsModel } from '@/lib/models';
import type { OrderWithItems, Invoice } from '@/lib/models';
import { format } from 'date-fns';
import { DEPOSIT_PERCENTS, getCardPaymentAmounts, getDepositCents, getInvoiceBaseUrl, getInvoiceTotals } from '@/lib/invoice-payments';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Public invoice endpoint (no authentication required)
    const { id } = await params;

    const order = await OrderModel.getWithItems(id);

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Get or create invoice for this order
    let invoice = await InvoiceModel.getByOrderId(id);
    if (!invoice) {
      // Create invoice if it doesn't exist
      const invoiceId = await InvoiceModel.createFromOrder(id);
      invoice = await InvoiceModel.getById(invoiceId);
    }

    if (!invoice) {
      return NextResponse.json({ error: 'Failed to create invoice' }, { status: 500 });
    }

    // Fetch business address and phone number from settings
    const businessAddress = await SiteSettingsModel.getValue('business_address') || '11483 S Wexford Way, South Jordan, UT 84009';
    const businessPhone = await SiteSettingsModel.getValue('business_phone') || '(801) 448-6396';

    // Generate simple HTML for the invoice
    const html = generateInvoiceHTML(order, invoice, businessAddress, businessPhone,
      getInvoiceBaseUrl(request.url), request.nextUrl.searchParams.get('payment') === 'processing');

    // Return HTML for viewing
    return new NextResponse(html, {
      headers: {
        'Content-Type': 'text/html',
        'Cache-Control': 'no-store',
        'Content-Disposition': `inline; filename="invoice-${invoice.invoice_number}.html"`
      }
    });
  } catch (error) {
    console.error('Error generating invoice:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD').refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Invalid date');
const invoiceDatesSchema = z.object({ invoice_date: isoDate, due_date: isoDate })
  .refine((data) => data.due_date >= data.invoice_date, 'Due date cannot be before the invoice date');

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const parsed = invoiceDatesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => i.message).join('; ') }, { status: 400 });
  }

  try {
    const { id } = await params;
    if (!await OrderModel.getById(id)) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    const invoice = await InvoiceModel.getByOrderId(id);
    const invoiceId = invoice?.id ?? await InvoiceModel.createFromOrder(id);
    await InvoiceModel.update(invoiceId, parsed.data);
    return NextResponse.json(parsed.data);
  } catch (error) {
    console.error('Error updating invoice dates:', error);
    return NextResponse.json({ error: 'Failed to update invoice dates' }, { status: 500 });
  }
}

export function generateInvoiceHTML(
  order: OrderWithItems, invoice: Invoice, businessAddress: string, businessPhone: string,
  baseUrl = getInvoiceBaseUrl('https://payoffsolar.com'), paymentPending = false
): string {
  const orderDate = format(new Date(order.order_date), 'MMMM d, yyyy');
  const invoiceDate = format(new Date(invoice.invoice_date || invoice.created_at), 'MMMM d, yyyy');
  const dueDate = format(new Date(invoice.due_date), 'MMMM d, yyyy');
  const contactName = order.contact_name;
  const { subtotalCents, totalCents, paidCents, feeCents, balanceCents } = getInvoiceTotals(order);
  const calculatedTotal = totalCents / 100;
  const totalPaid = paidCents / 100;
  const balanceOwed = balanceCents / 100;
  const canPayByCard = balanceCents > 0 && invoice.status !== 'cancelled' &&
    !['cancelled', 'canceled'].includes(order.status.toLowerCase());
  const cardAmounts = canPayByCard ? getCardPaymentAmounts(balanceCents) : null;
  const depositOptions = canPayByCard ? DEPOSIT_PERCENTS.flatMap((percent) => {
    const depositCents = getDepositCents(subtotalCents, balanceCents, percent);
    if (!depositCents) return [];
    const amounts = getCardPaymentAmounts(depositCents);
    // Stripe's minimum charge is $0.50.
    return amounts.amountCents >= 50 ? [{ percent, depositCents, ...amounts }] : [];
  }) : [];
  const paymentUrl = `${baseUrl}/api/orders/${encodeURIComponent(order.id)}/invoice/pay`;
  // Prefill app payments with the balance (no card fee) when one is due.
  const appAmount = canPayByCard ? balanceOwed.toFixed(2) : null;
  const venmoUrl = `https://venmo.com/mattrnewman?txn=pay${appAmount
    ? `&amount=${appAmount}&note=${encodeURIComponent(`Invoice ${invoice.invoice_number}`)}` : ''}`;
  const cashAppUrl = `https://cash.app/$mattrnewman${appAmount ? `/${appAmount}` : ''}`;
  const invoiceStatus = invoice.status.toLowerCase() === 'paid' && balanceOwed > 0
    ? (totalPaid > 0 ? 'partial' : 'pending')
    : invoice.status;
  const invoiceStatusLabel = invoiceStatus.toLowerCase() === 'paid'
    ? 'Paid In Full'
    : invoiceStatus === 'partial' ? 'Partially Paid' : invoiceStatus;

  // Format customer address
  const formatCustomerAddress = () => {
    const parts = [];
    if (order.contact_address) parts.push(order.contact_address);

    const cityStateZip = [order.contact_city, order.contact_state, order.contact_zip].filter(Boolean).join(', ');
    if (cityStateZip) parts.push(cityStateZip);

    return parts.length > 0 ? parts.join('<br>') : null;
  };

  const formattedAddress = formatCustomerAddress();

  return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Invoice ${invoice.invoice_number}</title>
    <style>
        body {
            font-family: Arial, sans-serif;
            max-width: 800px;
            margin: 0 auto;
            padding: 20px;
            line-height: 1.6;
            color: #333;
        }
        .header {
            text-align: center;
            border-bottom: 2px solid #16a34a;
            padding-bottom: 20px;
            margin-bottom: 30px;
        }
        .company-name {
            font-size: 2em;
            font-weight: bold;
            color: #16a34a;
            margin-bottom: 5px;
        }
        .invoice-title {
            font-size: 1.5em;
            color: #666;
            margin-top: 10px;
        }
        .invoice-info {
            display: flex;
            justify-content: space-between;
            margin-bottom: 30px;
            flex-wrap: wrap;
        }
        .info-section {
            flex: 1;
            min-width: 250px;
            margin-bottom: 20px;
        }
        .info-section h3 {
            color: #374151;
            margin-bottom: 10px;
            font-size: 1.1em;
        }
        .info-section p {
            margin: 5px 0;
            color: #6b7280;
        }
        .items-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 30px;
        }
        .items-table th,
        .items-table td {
            border: 1px solid #e5e7eb;
            padding: 12px;
            text-align: left;
        }
        .items-table th {
            background-color: #f9fafb;
            font-weight: 600;
            color: #374151;
        }
        .items-table .price {
            text-align: right;
        }
        .total-section {
            text-align: right;
            margin-bottom: 30px;
        }
        .total-row {
            display: flex;
            justify-content: flex-end;
            margin-bottom: 10px;
            font-size: 1.1em;
        }
        .total-label {
            margin-right: 20px;
            font-weight: 600;
        }
        .total-amount {
            font-weight: bold;
            color: #16a34a;
            min-width: 100px;
        }
        .status-badge {
            display: inline-block;
            padding: 4px 12px;
            border-radius: 20px;
            font-size: 0.875em;
            font-weight: 500;
            text-transform: capitalize;
        }
        .status-pending { background-color: #fef3c7; color: #92400e; }
        .status-partial { background-color: #fef3c7; color: #92400e; }
        .status-sent { background-color: #dbeafe; color: #1e40af; }
        .status-paid { background-color: #d1fae5; color: #065f46; }
        .status-overdue { background-color: #fee2e2; color: #991b1b; }
        .status-cancelled { background-color: #f3f4f6; color: #6b7280; }
        .footer {
            text-align: center;
            color: #6b7280;
            font-size: 0.9em;
            border-top: 1px solid #e5e7eb;
            padding-top: 20px;
        }
        .invoice-details {
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 20px;
            margin-bottom: 30px;
        }
        .invoice-details h3 {
            margin-top: 0;
            color: #1e293b;
        }
        .invoice-meta {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
        }
        .product-link {
            color: #16a34a;
            text-decoration: none;
            font-weight: 500;
        }
        .product-link:hover {
            text-decoration: underline;
            color: #15803d;
        }
        @media (max-width: 600px) {
            .invoice-info {
                flex-direction: column;
            }
            .invoice-meta {
                grid-template-columns: 1fr;
            }
        }
    </style>
</head>
<body>
    <div class="header">
        <div class="company-name">Payoff Solar</div>
        <div class="invoice-title">INVOICE</div>
    </div>

    ${paymentPending && balanceCents > 0 ? `
    <p role="status">Your card payment is being confirmed. <a href="${baseUrl}/api/orders/${encodeURIComponent(order.id)}/invoice">Refresh the invoice</a> in a moment to see the payment and Fee line item.</p>
    ` : ''}

    <div class="info-section" style="text-align: center; margin-bottom: 30px; padding: 20px; background-color: #f9fafb; border-radius: 8px;">
        <h3 style="margin-bottom: 10px; color: #374151;">Business Information</h3>
        <p style="margin: 5px 0; color: #6b7280;"><strong>Address:</strong> ${businessAddress}</p>
        <p style="margin: 5px 0; color: #6b7280;"><strong>Phone:</strong> ${businessPhone}</p>
    </div>

    <div class="invoice-details">
        <h3>Invoice Details</h3>
        <div class="invoice-meta">
            <div>
                <p><strong>Invoice Number:</strong> ${invoice.invoice_number}</p>
                <p><strong>Invoice Date:</strong> ${invoiceDate}</p>
                <p><strong>Due Date:</strong> ${dueDate}</p>
	                <p><strong>Status:</strong> <span class="status-badge status-${invoiceStatus}">${invoiceStatusLabel}</span></p>
            </div>
            <div>
                <p><strong>Order ID:</strong> #${order.id.substring(0, 8)}</p>
                <p><strong>Order Date:</strong> ${orderDate}</p>
                <p><strong>Order Status:</strong> ${order.status}</p>
            </div>
        </div>
    </div>

    <div class="invoice-info">
        <div class="info-section">
            <h3>Bill To</h3>
            <p><strong>Name:</strong> ${contactName || 'N/A'}</p>
            ${order.contact_email ? `<p><strong>Email:</strong> ${order.contact_email}</p>` : ''}
            ${order.contact_phone ? `<p><strong>Phone:</strong> ${order.contact_phone}</p>` : ''}
            ${formattedAddress ? `<p><strong>Address:</strong><br>${formattedAddress}</p>` : ''}
        </div>
    </div>

    ${order.notes ? `
    <div class="info-section">
        <h3>Order Notes</h3>
        <p>${order.notes}</p>
    </div>
    ` : ''}

    <h3>Invoice Items</h3>
    <table class="items-table">
        <thead>
            <tr>
                <th>Product</th>
                <th>SKU</th>
                <th>Quantity</th>
                <th>Unit Price</th>
                <th>Total</th>
            </tr>
        </thead>
        <tbody>
            ${order.items?.map((item) => {
                const productName = item.product_name || 'Unknown Product';
                const productUrl = item.product_slug ? `/product/${item.product_slug}` : `/products/${item.product_id}`;
                return `
                <tr>
                    <td><a href="${productUrl}" class="product-link" target="_blank">${productName}</a></td>
                    <td>${item.product_sku || 'N/A'}</td>
                    <td>${item.quantity}</td>
                    <td class="price">$${Number(item.price).toFixed(2)}</td>
                    <td class="price">$${(Number(item.price) * item.quantity).toFixed(2)}</td>
                </tr>
                `;
            }).join('') || '<tr><td colspan="5">No items found</td></tr>'}
            ${feeCents > 0 ? `
            <tr>
                <td>Fee</td>
                <td>3% card processing</td>
                <td>1</td>
                <td class="price">$${(feeCents / 100).toFixed(2)}</td>
                <td class="price">$${(feeCents / 100).toFixed(2)}</td>
            </tr>
            ` : ''}
        </tbody>
    </table>

    ${order.payments && order.payments.length > 0 ? `
    <h3 style="margin-top: 30px;">Payment History</h3>
    <table class="items-table">
        <thead>
            <tr>
                <th>Date</th>
                <th>Payment Type</th>
                <th>Amount</th>
                <th>Notes</th>
            </tr>
        </thead>
        <tbody>
            ${order.payments.map((payment) => `
                <tr>
                    <td>${format(new Date(payment.payment_date), 'MMM d, yyyy')}</td>
                    <td>${payment.payment_type}</td>
                    <td class="price">$${Number(payment.amount).toFixed(2)}</td>
                    <td>${payment.notes || '-'}</td>
                </tr>
            `).join('')}
        </tbody>
    </table>
    ` : ''}

    <div class="total-section">
        <div class="total-row">
            <div class="total-label">Invoice Total:</div>
            <div class="total-amount">$${calculatedTotal.toFixed(2)}</div>
        </div>
        ${order.payments && order.payments.length > 0 ? `
        <div class="total-row">
            <div class="total-label">Total Paid:</div>
            <div class="total-amount" style="color: #16a34a;">$${totalPaid.toFixed(2)}</div>
        </div>
        <div class="total-row" style="border-top: 2px solid #16a34a; padding-top: 10px; margin-top: 10px;">
            <div class="total-label" style="font-size: 1.2em;">Balance Owed:</div>
            <div class="total-amount" style="font-size: 1.2em; color: ${balanceOwed > 0 ? '#dc2626' : '#16a34a'};">
                $${balanceOwed.toFixed(2)}
            </div>
        </div>
        ` : ''}
    </div>

    <div class="info-section" style="background-color: #ecfeff; border: 1px solid #a5f3fc; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
        <h3 style="margin-top: 0; color: #0f766e;">Payment Apps / Digital Wallets (Most Preferred)</h3>
        <p style="margin: 5px 0; color: #0f766e;">Be sure to select the "Family and Friends" option and DO NOT check the "Goods and Services" or "Turn on for purchases"box indicating that it is a purchase as this will incur a 3% processing fee.</p>
        <ul style="margin: 0; padding-left: 20px; color: #334155;">
            <li><strong>Venmo:</strong> <a href="${venmoUrl}" target="_blank" rel="noopener noreferrer">venmo.com/u/mattrnewman</a></li>
            <li><strong>PayPal:</strong> <a href="https://www.paypal.com/myaccount/transfer/homepage/pay" target="_blank" rel="noopener noreferrer">Send to lisafunknewman@gmail.com</a></li>
            <li><strong>Cash App:</strong> <a href="${cashAppUrl}" target="_blank" rel="noopener noreferrer">cash.app/$mattrnewman</a></li>
            <li><strong>Apple Pay:</strong> <a href="sms:+18014486396">(801) 448-6396</a> (send with Apple Cash in Messages)</li>
            <li><strong>Zelle:</strong> <a href="mailto:mattrobertnewman@gmail.com">mattrobertnewman@gmail.com</a> or (801) 448-6396</li>
        </ul>
    </div>

    <div class="info-section" style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
        <h3 style="margin-top: 0; color: #166534;">Bank Transfer / ACH / Direct Deposit / Electronic Payment (Less Preferred)</h3>
        <p style="margin: 5px 0; color: #14532d;"><strong>Wells Fargo Checking Account:</strong></p>
        <ul style="margin: 0; padding-left: 20px; color: #14532d;">
            <li><strong>Routing Number:</strong> 124002971</li>
            <li><strong>Account Number:</strong> 8904437012</li>
        </ul>
        <p style="margin: 5px 0; color: #14532d;"><strong>America First Checking Account</strong></p>
        <ul style="margin: 0; padding-left: 20px; color: #14532d;">
            <li><strong>Routing Number:</strong> 324377516</li>
            <li><strong>Account Number:</strong> 6782882</li>
        </ul>
        <p style="margin: 5px 0; color: #475569; font-size: 0.9em;">Please include the invoice number ${invoice.invoice_number} in the memo.</p>
    </div>

    <div class="info-section" style="background-color: #fff7ed; border: 1px solid #fdba74; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
        <h3 style="margin-top: 0; color: #92400e;">Wiring Instructions (Less Preferred)</h3>
        <p style="margin: 5px 0; color: #7c2d12;"><strong>Bank:</strong> Wells Fargo</p>
        <p style="margin: 5px 0; color: #7c2d12;"><strong>Account Name:</strong> Payoff Solar</p>
        <p style="margin: 5px 0; color: #7c2d12;"><strong>Routing Number:</strong> 121000248</p>
        <p style="margin: 5px 0; color: #7c2d12;"><strong>Account Number:</strong> 8904437012</p>
        <p style="margin: 5px 0; color: #7c2d12;"><strong>Address:</strong> 11483 S Wexford Way, South Jordan, UT 84009</p>
    </div>

    <div class="info-section" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
        <h3 style="margin-top: 0; color: #334155;">In-Person Options (Less Preferred)</h3>
        <p style="margin: 5px 0; color: #475569;"><strong>Cash:</strong> requires in-person coordination at 11483 S Wexford Way, South Jordan, UT 84009</p>
        <p style="margin: 5px 0; color: #475569;"><strong>Check or Cashier's Check:</strong> requires in-person coordination at 11483 S Wexford Way, South Jordan, UT 84009</p>
    </div>

    <div class="info-section" style="background-color: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
        <h3 style="margin-top: 0; color: #9f1239;">Credit Card / Debit Card (least preferred)</h3>
        <p style="margin: 5px 0; color: #be123c;">Card payments automatically include an additional 3% processing fee on the amount you pay. After payment, it will appear as a Fee line item on this invoice. Other payment methods do not add this card fee.</p>
        ${cardAmounts ? `
        ${depositOptions.length > 0 ? `
        <p style="margin: 10px 0 5px;"><strong>Pay a deposit:</strong></p>
        <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            ${depositOptions.map(({ percent, depositCents, feeCents: depositFeeCents, amountCents }) => `
            <a href="${paymentUrl}?deposit=${percent}" style="display: inline-block; background-color: #fff; color: #166534; border: 2px solid #16a34a; padding: 8px 14px; border-radius: 6px; text-decoration: none; text-align: center;">
                <strong>Pay ${percent}% deposit</strong><br>
                <span style="font-size: 0.85em;">$${(depositCents / 100).toFixed(2)} + $${(depositFeeCents / 100).toFixed(2)} fee = $${(amountCents / 100).toFixed(2)}</span>
            </a>
            `).join('')}
        </div>
        ` : ''}
        <p style="margin: 10px 0 5px;"><strong>Pay the full remaining balance:</strong></p>
        <p style="margin: 5px 0;">Balance: $${balanceOwed.toFixed(2)} + Fee (3%): $${(cardAmounts.feeCents / 100).toFixed(2)} = Card payment total: <strong>$${(cardAmounts.amountCents / 100).toFixed(2)}</strong></p>
        <p><a href="${paymentUrl}" style="display: inline-block; background-color: #16a34a; color: #fff; padding: 10px 18px; border-radius: 6px; text-decoration: none;">Pay full remaining balance ($${(cardAmounts.amountCents / 100).toFixed(2)})</a></p>
        ` : ''}
    </div>


    <div class="footer">
        <p>Thank you for your business!</p>
        <p>Payoff Solar - Powering Your Future with Clean Energy</p>
        <p>Generated on ${format(new Date(), 'MMMM d, yyyy \'at\' h:mm a')}</p>
        ${invoice.status === 'pending' || invoice.status === 'sent' ? `<p style="margin-top: 15px; font-weight: bold; color: #dc2626;">Payment Due: ${dueDate}</p>` : ''}
    </div>
</body>
</html>
  `.trim();
}
