import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, isAdmin } from '@/lib/auth';
import {
  deleteWareSolarMapping,
  saveWareSolarMapping,
  wareSolarErrorResponse,
} from '@/lib/services/fulfillment/wareSolarFulfillment';

const mappingSchema = z.object({
  productId: z.string().trim().min(1, 'productId is required'),
  productUrl: z.string().trim().min(1, 'Paste the ware.solar product link').max(500),
  discountCode: z.string().trim().max(100).nullable().optional(),
});

async function authorize() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!isAdmin(session.profile.role)) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  return null;
}

/** Map a catalog product to its ware.solar product and promo code. */
export async function PUT(request: NextRequest) {
  const denied = await authorize();
  if (denied) return denied;

  const parsed = mappingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => i.message).join('; ') }, { status: 400 });
  }

  try {
    return NextResponse.json({ mapping: await saveWareSolarMapping(parsed.data) });
  } catch (error) {
    console.error('Error saving ware.solar product:', error);
    const { message, status } = wareSolarErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await authorize();
  if (denied) return denied;

  const productId = request.nextUrl.searchParams.get('productId');
  if (!productId) return NextResponse.json({ error: 'productId is required' }, { status: 400 });

  try {
    await deleteWareSolarMapping(productId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error removing ware.solar product:', error);
    const { message, status } = wareSolarErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
