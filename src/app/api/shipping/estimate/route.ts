import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ShippingService, ShippingInputError } from '@/lib/services/shipping';
import { resolveDestinationState } from '@/lib/utils/pallet';

const estimateSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().positive().max(100000),
  isPallet: z.boolean().optional(),
  location: z.object({
    city: z.string().max(100).optional().default(''),
    state: z.string().max(50).optional().default(''),
    zip: z.string().max(10).optional().default(''),
  }),
});

/**
 * Shipping estimate for a single product from just a city, state and/or ZIP code,
 * used on the product page before the customer has a full address.
 */
export async function POST(request: NextRequest) {
  try {
    const parsed = estimateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'A product, quantity and location are required' }, { status: 400 });
    }

    const { productId, quantity, isPallet, location } = parsed.data;
    const city = location.city.trim();
    const zip = location.zip.trim();
    const state = resolveDestinationState({ state: location.state, zip });
    if (!state) {
      return NextResponse.json({ error: 'Enter a state or a valid 5-digit ZIP code' }, { status: 400 });
    }

    const result = await ShippingService.calculateCartShipping(
      [{ productId, quantity, isPallet: isPallet === true }],
      { address: '', city, state, zip, country: 'US' }
    );

    return NextResponse.json({
      methods: result.methods,
      palletShipping: result.palletShipping,
      location: { city, state, zip },
    });
  } catch (error) {
    if (error instanceof ShippingInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error estimating shipping:', error);
    return NextResponse.json({ error: 'Unable to estimate shipping right now' }, { status: 500 });
  }
}
