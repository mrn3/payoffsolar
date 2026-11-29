import { NextRequest, NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { bookInxpressShipment, fulfillmentErrorResponse } from '@/lib/services/fulfillment/inxpressFulfillment';
import { bookingInputSchema, formatZodError } from '@/lib/services/fulfillment/schemas';

export async function POST(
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

  const parsed = bookingInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }

  try {
    const { id } = await params;
    const result = await bookInxpressShipment(id, parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    console.error('Error booking InXpress shipment:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
