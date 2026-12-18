import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAdmin } from '@/lib/auth';
import { ProductListingModel, ProductModel } from '@/lib/models';
import { isServiceProduct } from '@/lib/marketing/catalog';
import { LISTING_CHANNELS, type ListingChannel } from '@/lib/marketing/listingCopy';

export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth();
    if (!isAdmin(session.profile.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const productId = request.nextUrl.searchParams.get('productId') || undefined;
    const platformIds = await ProductListingModel.getPlatformIds(LISTING_CHANNELS);
    const channelByPlatform = new Map([...platformIds].map(([channel, id]) => [id, channel as ListingChannel]));
    const rows = await ProductListingModel.getQueueProducts([...platformIds.values()], productId);

    const products = rows
      .filter(row => !isServiceProduct(row))
      .map(({ listings, ...row }) => ({
        ...row,
        price: Number(row.price),
        is_active: Boolean(Number(row.is_active)),
        stock_quantity: Number(row.stock_quantity),
        revenue_180d: Number(row.revenue_180d),
        listings: listings.map(({ platform_id, ...listing }) => ({
          ...listing,
          price: listing.price === null ? null : Number(listing.price),
          channel: channelByPlatform.get(platform_id),
        })),
      }));

    return NextResponse.json({
      products,
      siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || 'https://payoffsolar.com').replace(/\/+$/, ''),
    });
  } catch (error) {
    console.error('Error loading listings:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireAuth();
    if (!isAdmin(session.profile.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const data = await request.json();
    const channel = data.channel as ListingChannel;
    if (!data.productId || !LISTING_CHANNELS.includes(channel)) {
      return NextResponse.json({ error: 'productId and a valid channel are required' }, { status: 400 });
    }
    if (data.status !== 'active' && data.status !== 'ended') {
      return NextResponse.json({ error: 'status must be active or ended' }, { status: 400 });
    }
    if (data.listingUrl && !/^https:\/\//i.test(String(data.listingUrl))) {
      return NextResponse.json({ error: 'Listing URL must start with https://' }, { status: 400 });
    }

    const [platformIds, product] = await Promise.all([
      ProductListingModel.getPlatformIds([channel]),
      ProductModel.getById(data.productId),
    ]);
    const platformId = platformIds.get(channel);
    if (!platformId || !product) {
      return NextResponse.json({ error: 'Product or platform not found' }, { status: 404 });
    }

    const optionalText = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    const price = Number(data.price);
    await ProductListingModel.record({
      product_id: product.id,
      platform_id: platformId,
      status: data.status,
      listing_url: optionalText(data.listingUrl),
      title: optionalText(data.title),
      description: optionalText(data.description),
      price: Number.isFinite(price) && price > 0 ? price : undefined,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error recording listing:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
