import {
  OrderFulfillmentModel,
  OrderModel,
  ProductBundleItemModel,
  ProductModel,
  SupplierProductModel,
  type OrderFulfillment,
} from '@/lib/models';
import {
  WARE_SOLAR_COST_CATEGORY,
  WARE_SOLAR_STORE_URL,
  normalizeDiscountCode,
  parseWareSolarProductUrl,
  type WareSolarOrderItem,
  type WareSolarProductMapping,
} from '@/lib/fulfillment/wareSolar';
import { applyCost, balanceProfit, FulfillmentInputError } from './orderCosts';

export const WARE_SOLAR_PROVIDER = 'ware_solar';
const SHIPPING_COST_CATEGORY = 'Shipping';

export interface WareSolarSetup {
  order: { id: string; total: number };
  contact: {
    name: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    zip: string;
  };
  items: WareSolarOrderItem[];
  mappings: WareSolarProductMapping[];
  previousOrders: Array<{ orderNumber: string | null; price: number | null; created_at: string }>;
}

export async function getWareSolarSetup(orderId: string): Promise<WareSolarSetup> {
  const order = await OrderModel.getWithItems(orderId);
  if (!order) throw new FulfillmentInputError('Order not found');

  const items: WareSolarOrderItem[] = [];
  for (const item of order.items || []) {
    const components = await ProductBundleItemModel.getByBundleId(item.product_id);
    items.push({
      product_id: item.product_id,
      product_name: item.product_name || 'Unknown product',
      product_sku: item.product_sku || null,
      quantity: Number(item.quantity),
      is_bundle: components.length > 0,
      components: components.map(c => ({
        product_id: c.component_product_id,
        product_name: c.component_product_name || 'Component',
        product_sku: c.component_product_sku || null,
        quantity: Number(c.quantity),
      })),
    });
  }

  const [mappings, fulfillments] = await Promise.all([
    SupplierProductModel.getByProvider(WARE_SOLAR_PROVIDER),
    OrderFulfillmentModel.getByOrderId(orderId),
  ]);

  return {
    order: { id: order.id, total: Number(order.total) },
    contact: {
      name: order.contact_name || '',
      email: order.contact_email || '',
      phone: order.contact_phone || '',
      address: order.contact_address || '',
      city: order.contact_city || '',
      state: order.contact_state || '',
      zip: order.contact_zip || '',
    },
    items,
    mappings: mappings.map(m => ({
      product_id: m.product_id,
      variant_id: m.variant_id,
      product_url: m.product_url,
      discount_code: m.discount_code,
    })),
    previousOrders: fulfillments
      .filter(f => f.provider === WARE_SOLAR_PROVIDER)
      .map(f => ({ orderNumber: f.external_id || null, price: f.price == null ? null : Number(f.price), created_at: f.created_at })),
  };
}

interface ShopifyProductJson {
  handle: string;
  variants: Array<{ id: number; title: string }>;
}

/**
 * Turns a ware.solar product link into a variant ID. Links with ?variant= need no lookup;
 * otherwise the store's public product JSON says which variant to use.
 */
export async function resolveWareSolarProduct(url: string): Promise<{ variantId: string; productUrl: string }> {
  const parsed = parseWareSolarProductUrl(url);
  if (!parsed) throw new FulfillmentInputError('Paste a ware.solar product link, like https://ware.solar/products/…');

  let variantId = parsed.variantId;
  if (!variantId) {
    let product: ShopifyProductJson;
    try {
      const response = await fetch(`${WARE_SOLAR_STORE_URL}/products/${parsed.handle}.js`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404) throw new FulfillmentInputError('ware.solar has no product at that link');
      if (!response.ok) throw new Error(`ware.solar returned ${response.status}`);
      product = await response.json();
    } catch (error) {
      if (error instanceof FulfillmentInputError) throw error;
      throw new FulfillmentInputError(
        'Could not look up that product on ware.solar. Open it there and paste the link with ?variant=… in it.'
      );
    }
    if (product.variants?.length !== 1) {
      throw new FulfillmentInputError(
        'That product has several options. Pick the option on ware.solar and paste the link with ?variant=… in it.'
      );
    }
    variantId = String(product.variants[0].id);
  }

  return { variantId, productUrl: `${WARE_SOLAR_STORE_URL}/products/${parsed.handle}?variant=${variantId}` };
}

export async function saveWareSolarMapping(input: { productId: string; productUrl: string; discountCode?: string | null }): Promise<WareSolarProductMapping> {
  const product = await ProductModel.getById(input.productId);
  if (!product) throw new FulfillmentInputError('Product not found');
  const discountCode = normalizeDiscountCode(input.discountCode);
  if (discountCode?.includes(',')) throw new FulfillmentInputError('Promo codes cannot contain commas');

  const { variantId, productUrl } = await resolveWareSolarProduct(input.productUrl);
  const mapping = { product_id: product.id, variant_id: variantId, product_url: productUrl, discount_code: discountCode };
  await SupplierProductModel.upsert({ provider: WARE_SOLAR_PROVIDER, ...mapping });
  return mapping;
}

export async function deleteWareSolarMapping(productId: string): Promise<void> {
  await SupplierProductModel.delete(WARE_SOLAR_PROVIDER, productId);
}

export interface RecordWareSolarOrderInput {
  orderNumber: string;
  totalPaid: number;
  shippingPaid: number;
  cart: Array<{ variant_id: string; quantity: number }>;
  discountCodes: string[];
}

/**
 * Saves a ware.solar purchase on the order and puts what was paid on the cost breakdown:
 * the items on the ware.solar cost category and the shipping on Shipping. The first shipment
 * for an order replaces the estimates made at checkout; later shipments add to them.
 */
export async function recordWareSolarOrder(orderId: string, input: RecordWareSolarOrderInput): Promise<{ profit: number | null }> {
  const order = await OrderModel.getById(orderId);
  if (!order) throw new FulfillmentInputError('Order not found');

  const orderNumber = input.orderNumber.trim().replace(/^#/, '');
  if (!orderNumber) throw new FulfillmentInputError('Enter the ware.solar order number');
  const total = Math.round(Number(input.totalPaid) * 100) / 100;
  const shipping = Math.round(Number(input.shippingPaid || 0) * 100) / 100;
  if (!Number.isFinite(total) || total <= 0) throw new FulfillmentInputError('Enter the total you paid ware.solar');
  if (!Number.isFinite(shipping) || shipping < 0 || shipping > total) {
    throw new FulfillmentInputError('Shipping must be between $0 and the total paid');
  }

  const previous: OrderFulfillment[] = await OrderFulfillmentModel.getByOrderId(orderId);
  if (previous.some(f => f.provider === WARE_SOLAR_PROVIDER && f.external_id === orderNumber)) {
    throw new FulfillmentInputError(`ware.solar order #${orderNumber} is already recorded on this order`);
  }
  const mode = previous.length > 0 ? 'add' : 'replace';

  await OrderFulfillmentModel.create({
    order_id: orderId,
    provider: WARE_SOLAR_PROVIDER,
    status: 'ordered',
    service_description: `ware.solar order #${orderNumber}`,
    price: total,
    external_id: orderNumber,
    details: { cart: input.cart, discountCodes: input.discountCodes, shipping },
  });

  await applyCost(orderId, WARE_SOLAR_COST_CATEGORY, 'Materials bought from ware.solar', Math.round((total - shipping) * 100) / 100, mode);
  await applyCost(orderId, SHIPPING_COST_CATEGORY, 'Freight and delivery costs', shipping, mode);
  return { profit: await balanceProfit(orderId) };
}

export function wareSolarErrorResponse(error: unknown): { message: string; status: number } {
  if (error instanceof FulfillmentInputError) return { message: error.message, status: 400 };
  return { message: 'Unexpected ware.solar fulfillment error', status: 500 };
}
