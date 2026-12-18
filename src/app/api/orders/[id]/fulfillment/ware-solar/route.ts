import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, isAdmin } from '@/lib/auth';
import {
  getWareSolarSetup,
  recordWareSolarOrder,
  wareSolarErrorResponse,
} from '@/lib/services/fulfillment/wareSolarFulfillment';

const recordSchema = z.object({
  orderNumber: z.string().trim().min(1, 'Enter the ware.solar order number').max(50),
  totalPaid: z.coerce.number().positive('Enter the total you paid ware.solar'),
  shippingPaid: z.coerce.number().min(0).default(0),
  cart: z.array(z.object({ variant_id: z.string().regex(/^\d+$/), quantity: z.number().int().positive() })).max(50),
  discountCodes: z.array(z.string().trim().max(100)).max(20).default([]),
});

async function authorize() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!isAdmin(session.profile.role)) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  return null;
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await authorize();
  if (denied) return denied;

  try {
    const { id } = await params;
    return NextResponse.json(await getWareSolarSetup(id));
  } catch (error) {
    console.error('Error preparing ware.solar fulfillment:', error);
    const { message, status } = wareSolarErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await authorize();
  if (denied) return denied;

  const parsed = recordSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => i.message).join('; ') }, { status: 400 });
  }

  try {
    const { id } = await params;
    return NextResponse.json(await recordWareSolarOrder(id, parsed.data));
  } catch (error) {
    console.error('Error recording ware.solar order:', error);
    const { message, status } = wareSolarErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
