import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, isAdmin } from '@/lib/auth';
import { OrderModel } from '@/lib/models';
import { sendEmail } from '@/lib/email';
import { trackOutboundEmail } from '@/lib/communication/tracking';
import { buildShipmentNotice } from '@/lib/fulfillment/shipmentNotice';

const bodySchema = z.object({ kind: z.enum(['placed', 'shipped']) });

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Emails the customer that their order was placed or has shipped (with the carrier's tracking link). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!isAdmin(session.profile.role)) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'kind must be placed or shipped' }, { status: 400 });

  try {
    const { id } = await params;
    const order = await OrderModel.getWithItems(id);
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    const to = (order.contact_email || '').trim();
    if (!to || !to.includes('@')) {
      return NextResponse.json({ error: 'This customer has no email address' }, { status: 400 });
    }
    if (parsed.data.kind === 'shipped' && !order.pro_number) {
      return NextResponse.json({ error: 'Save a tracking number first' }, { status: 400 });
    }

    const notice = buildShipmentNotice({
      kind: parsed.data.kind,
      customerName: order.contact_name,
      carrier: order.carrier_name,
      trackingNumber: order.pro_number,
    });
    const html = `<p>${escapeHtml(notice.text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`;

    const sent = await sendEmail({ to, subject: notice.subject, html, text: notice.text });
    if (!sent) return NextResponse.json({ error: 'The email could not be sent' }, { status: 502 });

    await trackOutboundEmail({
      contactId: order.contact_id,
      toEmail: to,
      fromEmail: process.env.SES_FROM_EMAIL || 'noreply@payoffsolar.com',
      subject: notice.subject,
      bodyText: notice.text,
      bodyHtml: html,
    }).catch(error => console.error('Failed to log shipment email:', error));

    return NextResponse.json({ sentTo: to });
  } catch (error) {
    console.error('Error sending shipment notice:', error);
    return NextResponse.json({ error: 'Failed to send the email' }, { status: 500 });
  }
}
