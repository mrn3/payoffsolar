import { NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { fulfillmentErrorResponse, refreshSenders } from '@/lib/services/fulfillment/inxpressFulfillment';

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const senders = await refreshSenders();
    return NextResponse.json({ senders });
  } catch (error) {
    console.error('Error refreshing InXpress address book:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
