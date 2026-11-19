import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isContact } from '@/lib/auth';
import { PaymentModel } from '@/lib/models';

// GET /api/payments/[id] - Get a specific payment
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth();
    const { id } = await params;

    const payment = await PaymentModel.getById(id);
    
    if (!payment) {
      return NextResponse.json(
        { error: 'Payment not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(payment);
  } catch (error) {
    console.error('Error fetching payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH /api/payments/[id] - Update a payment
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth();
    
    // Only admin users can update payments
    if (isContact(session.profile.role)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await request.json();

    // Check if payment exists
    const existingPayment = await PaymentModel.getById(id);
    if (!existingPayment) {
      return NextResponse.json(
        { error: 'Payment not found' },
        { status: 404 }
      );
    }

    if (existingPayment.stripe_payment_intent_id) {
      return NextResponse.json({ error: 'Card payments are managed by Stripe and cannot be edited manually' }, { status: 409 });
    }

    // Validate amount if provided
    if (body.amount !== undefined) {
      if (isNaN(Number(body.amount))) {
        return NextResponse.json(
          { error: 'Amount must be a valid number' },
          { status: 400 }
        );
      }
      body.amount = Number(body.amount);
    }

    await PaymentModel.update(id, body);
    const updatedPayment = await PaymentModel.getById(id);
    
    return NextResponse.json(updatedPayment);
  } catch (error) {
    console.error('Error updating payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/payments/[id] - Delete a payment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth();
    
    // Only admin users can delete payments
    if (isContact(session.profile.role)) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 403 }
      );
    }

    const { id } = await params;

    // Check if payment exists
    const existingPayment = await PaymentModel.getById(id);
    if (!existingPayment) {
      return NextResponse.json(
        { error: 'Payment not found' },
        { status: 404 }
      );
    }

    if (existingPayment.stripe_payment_intent_id) {
      return NextResponse.json({ error: 'Card payments are managed by Stripe and cannot be deleted manually' }, { status: 409 });
    }

    await PaymentModel.delete(id);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

