import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAdmin } from '@/lib/auth';
import { ProductBundleItemModel, ProductImageModel, ProductModel } from '@/lib/models';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth();
    if (!isAdmin(session.profile.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { id } = await params;
    const product = await ProductModel.getById(id);
    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const [images, bundleItems] = await Promise.all([
      ProductImageModel.getByProductId(id),
      product.is_bundle ? ProductBundleItemModel.getByBundleId(id) : Promise.resolve([]),
    ]);

    return NextResponse.json({
      description: product.description || '',
      images: images.map(image => image.image_url),
      components: bundleItems.map(item => ({
        name: item.component_product_name || 'Component',
        quantity: item.quantity,
      })),
    });
  } catch (error) {
    console.error('Error loading listing product details:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
