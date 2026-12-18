// Order cost-breakdown updates shared by the fulfillment providers.
import { CostCategoryModel, CostItemModel, OrderModel } from '@/lib/models';

export const PROFIT_COST_CATEGORY = 'Matt Profit';

export class FulfillmentInputError extends Error {}

/**
 * Put an amount on the order's cost line for a category, creating the category if needed.
 * 'replace' overwrites an existing line (e.g. an estimate); 'add' adds to it.
 */
export async function applyCost(orderId: string, categoryName: string, description: string, amount: number, mode: 'add' | 'replace'): Promise<void> {
  let category = await CostCategoryModel.getByName(categoryName);
  if (!category) {
    const id = await CostCategoryModel.create({ name: categoryName, description, is_active: true });
    category = await CostCategoryModel.getById(id);
  }
  if (!category) throw new Error(`Could not find or create the ${categoryName} cost category`);

  const existing = (await CostItemModel.getByOrderId(orderId)).find(item => item.category_id === category!.id);
  if (existing) {
    const newAmount = mode === 'add' ? Number(existing.amount) + amount : amount;
    await CostItemModel.update(existing.id, { amount: newAmount });
  } else {
    await CostItemModel.create({ order_id: orderId, category_id: category.id, amount });
  }
}

/**
 * Set the "Matt Profit" cost line to whatever is left of the order total after every other
 * cost, so the internal cost breakdown adds up to the order total. Returns the new profit, or
 * null when the profit category doesn't exist.
 */
export async function balanceProfit(orderId: string): Promise<number | null> {
  const order = await OrderModel.getById(orderId);
  if (!order) throw new FulfillmentInputError('Order not found');
  const category = await CostCategoryModel.getByName(PROFIT_COST_CATEGORY);
  if (!category) return null;

  const items = await CostItemModel.getByOrderId(orderId);
  const otherCosts = items.filter(item => item.category_id !== category.id).reduce((sum, item) => sum + Number(item.amount), 0);
  const profit = Math.round((Number(order.total) - otherCosts) * 100) / 100;

  const profitItems = items.filter(item => item.category_id === category.id);
  if (profitItems.length === 0) {
    await CostItemModel.create({ order_id: orderId, category_id: category.id, amount: profit });
  } else {
    await CostItemModel.update(profitItems[0].id, { amount: profit });
    // Duplicate profit lines would throw the balance off
    for (const extra of profitItems.slice(1)) await CostItemModel.delete(extra.id);
  }
  return profit;
}
