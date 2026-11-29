import { NextRequest, NextResponse } from 'next/server';
import { OrderModel } from '@/lib/models';
import stripe from '@/lib/stripe';
import { createOnlineOrder } from '@/lib/online-orders';

export async function POST(request: NextRequest) {
  try {
    const { paymentIntentId } = await request.json();
    if (typeof paymentIntentId !== 'string' || !paymentIntentId) {
      return NextResponse.json({ error: 'Payment intent ID is required' }, { status: 400 });
    }
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (paymentIntent.status !== 'succeeded' || paymentIntent.metadata.payment_type === 'invoice') {
      return NextResponse.json({ error: 'Payment is not a completed checkout payment' }, { status: 400 });
    }
    const orderId = await createOnlineOrder(paymentIntent);
    const order = await OrderModel.getWithItems(orderId);
    if (!order) throw new Error('Created order could not be loaded');
    return NextResponse.json({ success: true, order, message: 'Order created successfully' }, { status: 201 });
  } catch (error) {
    console.error('Error creating online order:', error);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
