import type Stripe from 'stripe';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import stripe from '@/lib/stripe';
import { ProductCostBreakdownModel } from '@/lib/models';
import { getOne, withTransaction } from '@/lib/mysql/connection';
import { getDeliveryOption } from '@/lib/utils/deliveryOptions';

const DEFAULT_WAREHOUSE_NAME = 'American Warehouse';

const itemsSchema = z.array(z.object({
  product_id: z.string().min(1),
  quantity: z.number().int().positive().safe(),
  price: z.number().finite().nonnegative(),
})).nonempty();

function metadataCents(value: string | undefined, field: string): number {
  const amount = Number(value ?? '0');
  const cents = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(cents)) {
    throw new Error(`Invalid checkout ${field}`);
  }
  return cents;
}

export function getCheckoutDetails(payment: Stripe.PaymentIntent) {
  if (payment.metadata.payment_type === 'invoice' || payment.status !== 'succeeded' ||
      payment.currency !== 'usd' || payment.amount_received !== payment.amount) {
    throw new Error('Payment is not a completed USD checkout payment');
  }
  const snapshot = itemsSchema.parse(JSON.parse(payment.metadata.items_data || 'null'));
  const originalAmount = snapshot.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const originalCents = Math.round(originalAmount * 100);
  if (!Number.isSafeInteger(originalCents)) throw new Error('Invalid checkout item total');
  const subtotalCents = metadataCents(
    payment.metadata.discounted_subtotal ?? payment.metadata.subtotal, 'subtotal'
  );
  const shippingCents = metadataCents(payment.metadata.shipping, 'shipping');
  const quotedTaxCents = metadataCents(payment.metadata.tax, 'tax');
  // Reconcile independent subtotal/tax rounding against the amount actually charged.
  const taxCents = payment.amount - subtotalCents - shippingCents;
  if (taxCents < 0 || Math.abs(taxCents - quotedTaxCents) > 1 ||
      subtotalCents > originalCents ||
      (payment.metadata.items_pricing === 'discounted' && subtotalCents !== originalCents)) {
    throw new Error('Checkout line totals do not match the Stripe charge');
  }

  // Older payment intents snapshot pre-discount prices. Allocate their discount in cents.
  let allocatedCents = 0;
  let cumulativeAmount = 0;
  const items: Array<z.infer<typeof itemsSchema>[number]> = [];
  for (const item of snapshot) {
    cumulativeAmount += item.price * item.quantity;
    const nextCents = originalAmount ? Math.round(subtotalCents * cumulativeAmount / originalAmount) : 0;
    const lineCents = nextCents - allocatedCents;
    allocatedCents = nextCents;
    const unitCents = Math.floor(lineCents / item.quantity);
    const remainder = lineCents % item.quantity;
    if (item.quantity > remainder) {
      items.push({ ...item, quantity: item.quantity - remainder, price: unitCents / 100 });
    }
    if (remainder) {
      items.push({ ...item, quantity: remainder, price: (unitCents + 1) / 100 });
    }
  }
  return { items, subtotalCents, shippingCents, taxCents, totalCents: payment.amount };
}

/** Returns the actual fee Stripe deducted for a payment intent's charge. */
export async function getStripeCharge(paymentIntentId: string): Promise<{ feeCents: number; created: number }> {
  const expanded = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ['latest_charge.balance_transaction'],
  });
  const charge = expanded.latest_charge;
  if (!charge || typeof charge === 'string') {
    throw new Error(`Stripe charge is not available yet for ${paymentIntentId}`);
  }
  const balance = charge.balance_transaction;
  if (!balance || typeof balance === 'string' || balance.currency !== 'usd' ||
      !Number.isSafeInteger(balance.fee) || balance.fee < 0) {
    throw new Error(`Stripe processing fee is not available yet for ${paymentIntentId}`);
  }
  return { feeCents: balance.fee, created: charge.created };
}

export async function createOnlineOrder(payment: Stripe.PaymentIntent): Promise<string> {
  const details = getCheckoutDetails(payment);
  const metadata = payment.metadata;
  if (!metadata.customer_email || !metadata.customer_name) {
    throw new Error('Missing checkout customer information');
  }
  const existing = await getOne<{ order_id: string }>(
    'SELECT order_id FROM payments WHERE stripe_payment_intent_id = ?', [payment.id]
  );
  if (existing) return existing.order_id;
  const legacy = await getOne<{ id: string }>(
    'SELECT id FROM orders WHERE notes = ? LIMIT 1', [`Online order - Payment ID: ${payment.id}`]
  );
  if (legacy) return legacy.id;

  const charge = await getStripeCharge(payment.id);

  const costs = new Map<string, { name: string; cents: number }>();
  const isShipped = !/pickup/.test(metadata.shipping_method || '') &&
    Boolean(details.shippingCents || metadata.shipping_method);
  const productTotals = new Map<string, { quantity: number; amount: number }>();
  for (const item of details.items) {
    const previous = productTotals.get(item.product_id);
    productTotals.set(item.product_id, {
      quantity: (previous?.quantity || 0) + item.quantity,
      amount: (previous?.amount || 0) + item.quantity * item.price,
    });
  }
  for (const [productId, total] of productTotals) {
    const breakdowns = await ProductCostBreakdownModel.getByProductId(productId);
    for (const breakdown of breakdowns) {
      const name = breakdown.category_name?.trim() || '';
      if (name.toLowerCase() === 'matt profit' || name.toLowerCase() === 'stripe fee' ||
          (isShipped && ['joseph yokshas', 'shipping'].includes(name.toLowerCase()))) {
        continue;
      }
      const value = Number(breakdown.value);
      if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid cost default for ${productId}`);
      const cents = Math.round((breakdown.calculation_type === 'percentage'
        ? total.amount * value / 100
        : value * total.quantity) * 100);
      const previous = costs.get(breakdown.category_id);
      costs.set(breakdown.category_id, { name, cents: (previous?.cents || 0) + cents });
    }
  }

  try {
    return await withTransaction(async connection => {
      const [contacts] = await connection.execute<(RowDataPacket & { id: string })[]>(
        'SELECT id FROM contacts WHERE email = ? LIMIT 1', [metadata.customer_email]
      );
      let contactId = contacts[0]?.id;
      if (!contactId) {
        const [ids] = await connection.execute<(RowDataPacket & { id: string })[]>('SELECT UUID() AS id');
        contactId = ids[0].id;
        await connection.execute(
          `INSERT INTO contacts (id, name, email, phone, address, city, state, zip, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Created from online order')`,
          [contactId, metadata.customer_name, metadata.customer_email, metadata.customer_phone || '',
            metadata.customer_address || '', metadata.customer_city || '', metadata.customer_state || '',
            metadata.customer_zip || '']
        );
      } else {
        await connection.execute(
          `UPDATE contacts SET
           phone = IF(COALESCE(TRIM(phone), '') = '', ?, phone),
           address = IF(COALESCE(TRIM(address), '') = '', ?, address),
           city = IF(COALESCE(TRIM(city), '') = '', ?, city),
           state = IF(COALESCE(TRIM(state), '') = '', ?, state),
           zip = IF(COALESCE(TRIM(zip), '') = '', ?, zip) WHERE id = ?`,
          [metadata.customer_phone || '', metadata.customer_address || '', metadata.customer_city || '',
            metadata.customer_state || '', metadata.customer_zip || '', contactId]
        );
      }
      const [ids] = await connection.execute<(RowDataPacket & { id: string })[]>('SELECT UUID() AS id');
      const orderId = ids[0].id;
      const paymentDate = new Date(charge.created * 1000).toISOString().split('T')[0];
      await connection.execute(
        `INSERT INTO orders (id, contact_id, status, total, order_date, notes, delivery_option)
         VALUES (?, ?, 'Paid', ?, ?, ?, ?)`,
        [orderId, contactId, details.totalCents / 100, paymentDate,
          `Online order - Payment ID: ${payment.id}`, getDeliveryOption(metadata.delivery_option)?.id ?? null]
      );
      // The unique Stripe ID arbitrates concurrent webhook/backup requests; a loser rolls back.
      // Checkout fees are internal costs, not customer-facing processing_fee surcharges.
      await connection.execute(
        `INSERT INTO payments (order_id, payment_date, payment_type, amount, stripe_payment_intent_id, notes)
         VALUES (?, ?, 'Stripe', ?, ?, ?)`,
        [orderId, paymentDate, details.totalCents / 100, payment.id, `Online payment - Payment ID: ${payment.id}`]
      );
      // Default each line to American Warehouse Services when it stocks the product,
      // matching the options offered by the order editor's warehouse dropdown.
      const insertItem = async (productId: string, quantity: number, price: number) => {
        const [warehouses] = await connection.execute<(RowDataPacket & { warehouse_id: string })[]>(
          `SELECT i.warehouse_id FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
           WHERE i.product_id = ? AND i.quantity > 0 AND w.name LIKE ? ORDER BY i.quantity DESC LIMIT 1`,
          [productId, `${DEFAULT_WAREHOUSE_NAME}%`]
        );
        await connection.execute(
          'INSERT INTO order_items (order_id, product_id, quantity, price, warehouse_id) VALUES (?, ?, ?, ?, ?)',
          [orderId, productId, quantity, price, warehouses[0]?.warehouse_id ?? null]
        );
      };
      for (const item of details.items) {
        await insertItem(item.product_id, item.quantity, item.price);
      }
      for (const [name, sku, cents] of [
        ['Shipping', 'shipping', details.shippingCents],
        ['Tax', 'tax', details.taxCents],
      ] as const) {
        if (!cents) continue;
        await connection.execute(
          `INSERT INTO products (name, sku, price, is_active) VALUES (?, ?, 0, FALSE)
           ON DUPLICATE KEY UPDATE id = id`, [name, sku]
        );
        const [products] = await connection.execute<(RowDataPacket & { id: string })[]>(
          'SELECT id FROM products WHERE sku = ?', [sku]
        );
        await insertItem(products[0].id, 1, cents / 100);
      }
      const findCategory = async (name: string): Promise<string> => {
        const [categories] = await connection.execute<(RowDataPacket & { id: string })[]>(
          'SELECT id FROM cost_categories WHERE LOWER(name) = LOWER(?) ORDER BY is_active DESC, created_at ASC LIMIT 1',
          [name]
        );
        if (categories.length) return categories[0].id;
        const [ids] = await connection.execute<(RowDataPacket & { id: string })[]>('SELECT UUID() AS id');
        await connection.execute(
          'INSERT INTO cost_categories (id, name, is_active) VALUES (?, ?, TRUE)', [ids[0].id, name]
        );
        return ids[0].id;
      };
      if (isShipped && details.shippingCents) {
        costs.set(await findCategory('Shipping'), { name: 'Shipping', cents: details.shippingCents });
      }
      costs.set(await findCategory('Stripe Fee'), { name: 'Stripe Fee', cents: charge.feeCents });
      if (details.taxCents) {
        costs.set(await findCategory('Tax'), { name: 'Tax', cents: details.taxCents });
      }
      const internalCents = [...costs.values()].reduce((sum, cost) => sum + cost.cents, 0);
      costs.set(await findCategory('Matt Profit'), { name: 'Matt Profit', cents: details.totalCents - internalCents });
      for (const [categoryId, cost] of costs) {
        await connection.execute(
          'INSERT INTO cost_items (order_id, category_id, amount) VALUES (?, ?, ?)',
          [orderId, categoryId, cost.cents / 100]
        );
      }
      if (metadata.affiliate_code_id) {
        await connection.execute('UPDATE orders SET affiliate_code_id = ? WHERE id = ?',
          [metadata.affiliate_code_id, orderId]);
        await connection.execute(
          'UPDATE affiliate_codes SET usage_count = usage_count + 1 WHERE id = ?', [metadata.affiliate_code_id]
        );
      }
      return orderId;
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      const winner = await getOne<{ order_id: string }>(
        'SELECT order_id FROM payments WHERE stripe_payment_intent_id = ?', [payment.id]
      );
      if (winner) return winner.order_id;
    }
    throw error;
  }
}
