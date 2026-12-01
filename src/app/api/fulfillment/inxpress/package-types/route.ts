import { NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import { fulfillmentErrorResponse, refreshPackageTypes } from '@/lib/services/fulfillment/inxpressFulfillment';

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isAdmin(session.profile.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const packageTypes = await refreshPackageTypes();
    return NextResponse.json({ packageTypes });
  } catch (error) {
    console.error('Error refreshing InXpress package types:', error);
    const { message, status } = fulfillmentErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
