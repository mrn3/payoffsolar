import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, isAdmin } from '@/lib/auth';
import { OrderModel } from '@/lib/models';
import { getCarrierTrackingUrl, normalizeProNumber } from '@/lib/fulfillment/carrierTracking';

const trackingSchema = z.object({
  carrier_name: z.string().trim().max(100).nullable().optional(),
  pro_number: z.string().trim().max(100).nullable().optional(),
});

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

  const parsed = trackingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => i.message).join('; ') }, { status: 400 });
  }

  try {
    const { id } = await params;
    const order = await OrderModel.getById(id);
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const carrierName = parsed.data.carrier_name?.trim() || null;
    const proNumber = normalizeProNumber(parsed.data.pro_number) || null;
    await OrderModel.updateTracking(id, { carrier_name: carrierName, pro_number: proNumber });

    return NextResponse.json({
      carrier_name: carrierName,
      pro_number: proNumber,
      tracking_url: getCarrierTrackingUrl(carrierName, proNumber),
    });
  } catch (error) {
    console.error('Error updating order tracking:', error);
    return NextResponse.json({ error: 'Failed to update tracking' }, { status: 500 });
  }
}
