import { NextRequest, NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { fulfillmentErrorResponse, refreshInxpressTracking } from '@/lib/services/fulfillment/inxpressFulfillment';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const result = await refreshInxpressTracking(id);
    return NextResponse.json(result);
  } catch (error) {
    console.error('Error refreshing InXpress tracking:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
