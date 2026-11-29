import { NextRequest, NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { fulfillmentErrorResponse, getInxpressQuotes } from '@/lib/services/fulfillment/inxpressFulfillment';
import { formatZodError, shipmentInputSchema } from '@/lib/services/fulfillment/schemas';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const parsed = shipmentInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
  }

  try {
    const quotes = await getInxpressQuotes(parsed.data);
    return NextResponse.json({ quotes });
  } catch (error) {
    console.error('Error fetching InXpress quotes:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
