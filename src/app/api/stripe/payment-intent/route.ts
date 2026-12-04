import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import stripe, { formatAmountForStripe } from '@/lib/stripe';
import { AffiliateCodeModel, ProductCategoryModel, ProductModel, type AffiliateCode, type CartItem } from '@/lib/models';
import { getPalletQuantity, getPalletUnitPrice, resolvePalletPricing } from '@/lib/utils/pallet';
import { getDeliveryOption } from '@/lib/utils/deliveryOptions';
import { isValidPhoneNumber } from '@/lib/utils/phone';

const cartItemsSchema = z.array(z.object({
  product_id: z.string().min(1),
  quantity: z.number().int().positive().safe(),
  is_pallet: z.boolean().optional(),
})).nonempty();

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { items, shipping, customerInfo, affiliateCode } = body;

    // Validate required fields
    const parsedItems = cartItemsSchema.safeParse(items);
    if (!parsedItems.success) {
      return NextResponse.json(
        { error: 'Cart items with product IDs and positive integer quantities are required' },
        { status: 400 }
      );
    }

    if (!customerInfo || !customerInfo.email) {
      return NextResponse.json(
        { error: 'Customer email is required' },
        { status: 400 }
      );
    }

    if (typeof customerInfo.phone !== 'string' || !isValidPhoneNumber(customerInfo.phone)) {
      return NextResponse.json(
        { error: 'A valid customer phone number is required' },
        { status: 400 }
      );
    }

    const products = await Promise.all(
      parsedItems.data.map(item => ProductModel.getById(item.product_id))
    );
    const currentItems: CartItem[] = [];

    for (const [index, item] of parsedItems.data.entries()) {
      const product = products[index];
      if (!product || !product.is_active) {
        return NextResponse.json(
          { error: 'A product in your cart is no longer available. Please review your cart.' },
          { status: 400 }
        );
      }

      const price = Number(product.price);
      const taxPercentage = Number(product.tax_percentage ?? 0);
      if (product.price === null || !Number.isFinite(price) || price < 0 || !Number.isFinite(taxPercentage) || taxPercentage < 0) {
        throw new Error(`Invalid catalog pricing for product ${product.id}`);
      }

      if (item.is_pallet) {
        const category = product.category_id ? await ProductCategoryModel.getById(product.category_id) : null;
        const palletQuantity = getPalletQuantity(product, category);
        if (!palletQuantity || item.quantity % palletQuantity !== 0) {
          return NextResponse.json(
            { error: `Full pallet pricing for ${product.name} has changed. Please remove it from your cart and add it again.` },
            { status: 400 }
          );
        }
        currentItems.push({
          product_id: product.id,
          product_name: product.name,
          product_sku: product.sku,
          product_price: getPalletUnitPrice(price, resolvePalletPricing(product.pallet_pricing)),
          product_regular_price: price,
          product_tax_percentage: taxPercentage,
          quantity: item.quantity,
          is_pallet: true,
          pallet_quantity: palletQuantity,
        });
        continue;
      }

      currentItems.push({
        product_id: product.id,
        product_name: product.name,
        product_sku: product.sku,
        product_price: price,
        product_tax_percentage: taxPercentage,
        quantity: item.quantity,
      });
    }

    let currentAffiliateCode: AffiliateCode | undefined;
    if (affiliateCode) {
      const validation = await AffiliateCodeModel.validateCode(affiliateCode.code);
      if (!validation.valid || !validation.affiliateCode) {
        return NextResponse.json(
          { error: `Invalid affiliate code: ${validation.reason || 'Code not found'}` },
          { status: 400 }
        );
      }
      currentAffiliateCode = {
        ...validation.affiliateCode,
        discount_value: Number(validation.affiliateCode.discount_value),
      };
      if (!Number.isFinite(currentAffiliateCode.discount_value) || currentAffiliateCode.discount_value < 0) {
        throw new Error(`Invalid discount for affiliate code ${currentAffiliateCode.code}`);
      }
    }

    // Calculate totals with affiliate discount and individual product taxes
    let subtotal = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    const itemsData: Array<{ product_id: string; quantity: number; price: number }> = [];

    for (const item of currentItems) {
      const itemTotal = item.product_price * item.quantity;
      subtotal += itemTotal;

      // Apply affiliate discount if present
      let discountedItemPrice = item.product_price;
      if (currentAffiliateCode) {
        let discount = 0;
        if (currentAffiliateCode.discount_type === 'percentage') {
          discount = Math.min(item.product_price, item.product_price * currentAffiliateCode.discount_value / 100);
        } else {
          discount = Math.min(currentAffiliateCode.discount_value, item.product_price);
        }
        totalDiscount += discount * item.quantity;
        discountedItemPrice = Math.max(0, item.product_price - discount);
      }

      itemsData.push({
        product_id: item.product_id,
        quantity: item.quantity,
        price: discountedItemPrice,
      });
      // Calculate tax for this item based on its individual tax percentage
      if (item.product_tax_percentage > 0) {
        const itemTax = (discountedItemPrice * item.quantity * item.product_tax_percentage) / 100;
        totalTax += itemTax;
      }
    }

    const discountedSubtotal = subtotal - totalDiscount;
    const shippingCost = Number(shipping?.cost ?? 0);
    if (!Number.isFinite(shippingCost) || shippingCost < 0) {
      return NextResponse.json({ error: 'Invalid shipping cost' }, { status: 400 });
    }
    const deliveryOption = shipping?.deliveryOption ? getDeliveryOption(shipping.deliveryOption) : undefined;
    if (shipping?.deliveryOption && !deliveryOption) {
      return NextResponse.json({ error: 'Invalid delivery option' }, { status: 400 });
    }
    // The delivery option's surcharge is included in the shipping cost
    if (deliveryOption && shippingCost < deliveryOption.surcharge) {
      return NextResponse.json({ error: 'Invalid shipping cost' }, { status: 400 });
    }
    const total = Math.round((discountedSubtotal + shippingCost + totalTax) * 100) / 100;

    // Create payment intent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: formatAmountForStripe(total),
      currency: 'usd',
      metadata: {
          items_pricing: 'discounted',
	        subtotal: subtotal.toString(),
	        discount: totalDiscount.toString(),
	        discounted_subtotal: discountedSubtotal.toString(),
	        shipping: shippingCost.toString(),
	        shipping_method: shipping?.method || '',
	        shipping_method_label: shipping?.methodLabel || shipping?.method || '',
	        delivery_option: deliveryOption?.id || '',
	        delivery_surcharge: (deliveryOption?.surcharge ?? 0).toString(),
	        tax: totalTax.toString(),
	        total: total.toString(),
	        customer_email: customerInfo.email,
	        customer_name: `${customerInfo.firstName} ${customerInfo.lastName}`,
	        customer_phone: customerInfo.phone || '',
	        customer_address: customerInfo.address || '',
	        customer_city: customerInfo.city || '',
	        customer_state: customerInfo.state || '',
	        customer_zip: customerInfo.zip || '',
	        items_count: currentItems.length.toString(),
	        affiliate_code: currentAffiliateCode?.code || '',
	        affiliate_code_id: currentAffiliateCode?.id || '',
	        items_data: JSON.stringify(itemsData),
      },
    });

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount: total,
      items: currentItems,
      affiliateCode: currentAffiliateCode,
    });
  } catch (_error) {
    console.error('Error creating payment intent:', _error);
    return NextResponse.json(
      { error: 'Failed to create payment intent' },
      { status: 500 }
    );
  }
}
