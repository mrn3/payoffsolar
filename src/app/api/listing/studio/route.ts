import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAdmin } from '@/lib/auth';
import { ListingPlatformModel, ProductListingModel, ProductModel } from '@/lib/models';
import { isServiceProduct } from '@/lib/marketing/catalog';
import type { ListingChannel } from '@/lib/marketing/listingCopy';

const STUDIO_CHANNELS: ListingChannel[] = ['facebook_marketplace', 'ksl'];

async function getChannelPlatforms() {
  const platforms = await Promise.all(STUDIO_CHANNELS.map(name => ListingPlatformModel.getByName(name)));
  return STUDIO_CHANNELS.flatMap((channel, i) => (platforms[i] ? [{ channel, id: platforms[i]!.id }] : []));
}

export async function GET() {
  try {
    const session = await requireAuth();
    if (!isAdmin(session.profile.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const platforms = await getChannelPlatforms();
    const channelByPlatform = new Map(platforms.map(p => [p.id, p.channel]));
    const rows = await ProductListingModel.getStudioProducts(platforms.map(p => p.id));

    const products = rows
      .filter(row => !isServiceProduct(row))
      .map(({ listings, ...row }) => ({
        ...row,
        price: Number(row.price),
        stock_quantity: Number(row.stock_quantity),
        revenue_180d: Number(row.revenue_180d),
        listings: listings.map(l => ({ ...l, channel: channelByPlatform.get(l.platform_id) })),
      }));

    return NextResponse.json({
      products,
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://payoffsolar.com',
    });
  } catch (error) {
    console.error('Error loading listing studio products:', error);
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
    if (!data.productId || !STUDIO_CHANNELS.includes(channel)) {
      return NextResponse.json({ error: 'productId and a valid channel are required' }, { status: 400 });
    }
    if (data.status !== 'active' && data.status !== 'ended') {
      return NextResponse.json({ error: 'status must be active or ended' }, { status: 400 });
    }
    if (data.listingUrl && !/^https:\/\//i.test(String(data.listingUrl))) {
      return NextResponse.json({ error: 'Listing URL must start with https://' }, { status: 400 });
    }

    const [platform, product] = await Promise.all([
      ListingPlatformModel.getByName(channel),
      ProductModel.getById(data.productId),
    ]);
    if (!platform || !product) {
      return NextResponse.json({ error: 'Product or platform not found' }, { status: 404 });
    }

    const optionalText = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    const price = Number(data.price);
    const id = await ProductListingModel.recordManualListing({
      product_id: product.id,
      platform_id: platform.id,
      status: data.status,
      listing_url: optionalText(data.listingUrl),
      title: optionalText(data.title),
      description: optionalText(data.description),
      price: Number.isFinite(price) && price > 0 ? price : undefined,
    });

    return NextResponse.json({ id });
  } catch (error) {
    console.error('Error recording listing:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
