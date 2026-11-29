import { NextRequest, NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { InxpressClient } from '@/lib/services/fulfillment/inxpressClient';
import { fulfillmentErrorResponse } from '@/lib/services/fulfillment/inxpressFulfillment';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const zip = request.nextUrl.searchParams.get('zip') || '';
  if (!/^\d{5}$/.test(zip)) {
    return NextResponse.json({ error: 'Enter a 5-digit ZIP code' }, { status: 400 });
  }

  try {
    const options = await InxpressClient.lookupPostalCode(zip);
    return NextResponse.json({ options });
  } catch (error) {
    console.error('Error looking up postal code:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
