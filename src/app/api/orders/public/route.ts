import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {OrderModel, OrderItemModel, ContactModel} from '@/lib/models';
import stripe from '@/lib/stripe';

const paymentItemsSchema = z.array(z.object({
  product_id: z.string().min(1),
  quantity: z.number().int().positive().safe(),
  price: z.number().finite().nonnegative(),
})).nonempty();

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { paymentIntentId, customerInfo, items, shipping } = body;

    // Validate required fields
    if (!paymentIntentId || !customerInfo || !items || !Array.isArray(items)) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    // Verify payment intent with Stripe
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (paymentIntent.status !== 'succeeded') {
      return NextResponse.json(
        { error: 'Payment not completed' },
        { status: 400 }
      );
    }

    const itemsData = paymentIntent.metadata.items_data;
    if (!itemsData) {
      return NextResponse.json(
        { error: 'Payment item details are missing' },
        { status: 400 }
      );
    }
    const paymentItems = paymentItemsSchema.safeParse(JSON.parse(itemsData));
    if (!paymentItems.success) {
      return NextResponse.json(
        { error: 'Payment item details are invalid' },
        { status: 400 }
      );
    }

    // Create or find contact
    let contact = await ContactModel.getByEmail(customerInfo.email);
    
    if (!contact) {
      // Create new contact
      const fullName = `${customerInfo.firstName} ${customerInfo.lastName}`.trim();
      const contactId = await ContactModel.create({
        name: fullName,
        email: customerInfo.email,
        phone: customerInfo.phone || '',
        address: customerInfo.address || '',
        city: customerInfo.city || '',
        state: customerInfo.state || '',
        zip: customerInfo.zip || '',
        notes: 'Created from online order',
      });
      
      contact = await ContactModel.getById(contactId);
    }

    if (!contact) {
      return NextResponse.json(
        { error: 'Failed to create contact' },
        { status: 500 }
      );
    }

    const total = paymentIntent.amount / 100;

    // Create order
    const orderId = await OrderModel.create({
      contact_id: contact.id,
      status: 'confirmed',
      total: total,
      notes: `Online order - Payment ID: ${paymentIntentId}${shipping ? `, Shipping: ${shipping.method}` : ''}`,
    });

    // Create order items
    for (const item of paymentItems.data) {
      await OrderItemModel.create({
        order_id: orderId,
        product_id: item.product_id,
        quantity: item.quantity,
        price: item.price,
      });
    }

    // Get the complete order with items
    const newOrder = await OrderModel.getWithItems(orderId);

    return NextResponse.json({
      success: true,
      order: newOrder,
      message: 'Order created successfully'
    }, { status: 201 });
  } catch (error) {
    console.error('Error creating order:', error);
    return NextResponse.json(
      { error: 'Failed to create order' },
      { status: 500 }
    );
  }
}
