import { ProductModel, ProductCategoryModel, WarehouseModel, Product, Warehouse } from '@/lib/models';
import {
  getShippingQuote,
  getShippingAddressCoordinates,
  ShippingCalculationRequest,
  ShippingQuote,
  DEFAULT_SHIPPING_METHODS
} from '@/lib/utils/shipping';
import {
  calculatePalletShipping,
  determinePalletShippingZone,
  getPalletQuantity,
  getPalletZoneLabel,
  isSolarPanelCategory,
  palletZoneNeedsCoordinates,
  resolvePalletPricing,
  PALLET_SHIPPING_METHOD_NAME,
  type PalletShippingZone,
} from '@/lib/utils/pallet';

type ShippingAddressInput = {
  address: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
};

export type CartShippingItem = {
  productId: string;
  quantity: number; // Units (panels), also for pallet lines
  isPallet?: boolean;
};

export type CartShippingMethod = {
  name: string;
  cost: number;
  type?: string;
  estimatedDays?: number;
  warehouses?: any[];
  palletShippingCost?: number; // Portion of `cost` that is pallet freight
};

export type PalletShippingLine = {
  productId: string;
  productName: string;
  pallets: number;
  palletQuantity: number;
  firstPalletCost: number;
  additionalPalletCost: number;
  cost: number;
};

export type PalletShippingSummary = {
  zone: PalletShippingZone | null;
  zoneLabel?: string;
  deliveryAvailable: boolean;
  totalCost: number;
  lines: PalletShippingLine[];
  error?: string;
};

// Invalid cart input (e.g. a product that can't be bought by the pallet); surfaced as a 400
export class ShippingInputError extends Error {}

export class ShippingService {
  /**
   * Calculate shipping costs for a single product
   */
  static async calculateProductShipping(
    productId: string,
    quantity: number,
    shippingAddress: {
      address: string;
      city: string;
      state: string;
      zip: string;
      country?: string;
    }
  ): Promise<ShippingQuote> {
    const product = await ProductModel.getById(productId);
    if (!product) {
      throw new Error('Product not found');
    }

    const request: ShippingCalculationRequest = {
      productId,
      quantity,
      shippingAddress: {
        ...shippingAddress,
        country: shippingAddress.country || 'US'
      }
    };

    // Get warehouse if needed for distance-based shipping
    let warehouse: Warehouse | undefined;
    if (product.shipping_methods?.some(method => method.type === 'calculated_distance' || method.type === 'freight')) {
      const distanceMethod = product.shipping_methods.find(method => method.type === 'calculated_distance' || method.type === 'freight');
      if (distanceMethod?.warehouse_id) {
        const warehouseData = await WarehouseModel.getById(distanceMethod.warehouse_id);
        if (warehouseData) {
          warehouse = warehouseData;
        }
      }
    }

    return getShippingQuote(product.shipping_methods || [], request, warehouse);
  }

  /**
   * Calculate shipping costs for multiple products (cart). Lines bought as full
   * pallets ship by pallet freight, which is added on top of the shipping method
   * chosen for the other items (or offered as its own method for pallet-only carts).
   */
  static async calculateCartShipping(
    items: CartShippingItem[],
    shippingAddress: ShippingAddressInput | null
  ): Promise<{
    totalCost: number;
    methods: CartShippingMethod[];
    breakdown: Array<{
      productId: string;
      productName: string;
      quote: ShippingQuote;
    }>;
    palletShipping?: PalletShippingSummary;
    containsSolarPanels: boolean;
  }> {
    const regularItems = items.filter(item => !item.isPallet);
    const palletItems = items.filter(item => item.isPallet);

    const standard = regularItems.length > 0
      ? await this.calculateStandardCartShipping(regularItems, shippingAddress)
      : { methods: [] as CartShippingMethod[], breakdown: [] };
    // Pallet lines are always solar panels (enforced in calculatePalletCartShipping)
    const containsSolarPanels = palletItems.length > 0 || await this.cartContainsSolarPanels(regularItems);

    if (palletItems.length === 0) {
      return {
        totalCost: standard.methods.length > 0 ? standard.methods[0].cost : 0,
        methods: standard.methods,
        breakdown: standard.breakdown,
        containsSolarPanels,
      };
    }

    const { summary: palletShipping, pickupMethods } = await this.calculatePalletCartShipping(palletItems, shippingAddress);

    const methods: CartShippingMethod[] = [];
    const mergePickup = (method: CartShippingMethod) => {
      const palletPickup = pickupMethods.get(method.name);
      if (!palletPickup) return null;
      const warehouses = method.warehouses && palletPickup.warehouses
        ? method.warehouses.filter(w1 => palletPickup.warehouses!.some(w2 => w1.id === w2.id))
        : (method.warehouses || palletPickup.warehouses);
      return { ...method, warehouses };
    };

    if (regularItems.length === 0) {
      if (palletShipping.deliveryAvailable) {
        methods.push({
          name: PALLET_SHIPPING_METHOD_NAME,
          type: 'pallet_freight',
          cost: palletShipping.totalCost,
          palletShippingCost: palletShipping.totalCost,
        });
      }
      for (const pickup of pickupMethods.values()) {
        methods.push({ ...pickup, cost: 0 });
      }
    } else {
      for (const method of standard.methods) {
        if (method.type === 'local_pickup') {
          const merged = mergePickup(method);
          if (merged) methods.push(merged);
        } else if (palletShipping.deliveryAvailable) {
          methods.push({
            ...method,
            cost: Math.round((method.cost + palletShipping.totalCost) * 100) / 100,
            palletShippingCost: palletShipping.totalCost,
          });
        }
      }
    }

    methods.sort((a, b) => a.cost - b.cost);

    return {
      totalCost: methods.length > 0 ? methods[0].cost : 0,
      methods,
      breakdown: standard.breakdown,
      palletShipping,
      containsSolarPanels,
    };
  }

  static async cartContainsSolarPanels(items: CartShippingItem[]): Promise<boolean> {
    const categoryIds = new Set<string>();
    for (const item of items) {
      const product = await ProductModel.getById(item.productId);
      if (product?.category_id) categoryIds.add(product.category_id);
    }
    for (const categoryId of categoryIds) {
      if (isSolarPanelCategory(await ProductCategoryModel.getById(categoryId))) return true;
    }
    return false;
  }

  /**
   * Pallet freight for the pallet lines of a cart, plus the local pickup methods
   * every pallet product supports.
   */
  static async calculatePalletCartShipping(
    items: CartShippingItem[],
    shippingAddress: ShippingAddressInput | null
  ): Promise<{ summary: PalletShippingSummary; pickupMethods: Map<string, CartShippingMethod> }> {
    let zone: PalletShippingZone | null = null;
    let error: string | undefined;
    if (shippingAddress) {
      const coords = palletZoneNeedsCoordinates(shippingAddress.state, shippingAddress.zip)
        ? await getShippingAddressCoordinates(shippingAddress)
        : null;
      zone = determinePalletShippingZone(shippingAddress, coords);
      if (!zone) {
        error = 'Pallet delivery is not available to this address';
      }
    }

    const lines: PalletShippingLine[] = [];
    let pickupMethods: Map<string, CartShippingMethod> | null = null;

    for (const item of items) {
      const product = await ProductModel.getById(item.productId);
      if (!product) {
        throw new ShippingInputError(`Product not found: ${item.productId}`);
      }
      const category = product.category_id ? await ProductCategoryModel.getById(product.category_id) : null;
      const palletQuantity = getPalletQuantity(product, category);
      if (!palletQuantity) {
        throw new ShippingInputError(`${product.name} is not available by the pallet`);
      }

      const pallets = Math.ceil(item.quantity / palletQuantity);
      const config = resolvePalletPricing(product.pallet_pricing);
      if (zone) {
        const cost = calculatePalletShipping(zone, pallets, config);
        lines.push({
          productId: product.id,
          productName: product.name,
          pallets,
          palletQuantity,
          firstPalletCost: cost.firstPalletCost,
          additionalPalletCost: cost.additionalPalletCost,
          cost: cost.total,
        });
      }

      const productPickups = new Map<string, CartShippingMethod>();
      for (const method of (product.shipping_methods || []).filter(m => m.type === 'local_pickup')) {
        productPickups.set(method.name, {
          name: method.name,
          type: 'local_pickup',
          cost: 0,
          estimatedDays: 0,
          warehouses: method.warehouse_ids?.length ? await this.loadWarehouses(method.warehouse_ids) : undefined,
        });
      }

      if (pickupMethods === null) {
        pickupMethods = productPickups;
      } else {
        for (const [name, method] of pickupMethods) {
          const other = productPickups.get(name);
          if (!other) {
            pickupMethods.delete(name);
          } else if (method.warehouses && other.warehouses) {
            method.warehouses = method.warehouses.filter(w1 => other.warehouses!.some(w2 => w1.id === w2.id));
          }
        }
      }
    }

    const totalCost = Math.round(lines.reduce((sum, line) => sum + line.cost, 0) * 100) / 100;
    return {
      summary: {
        zone,
        zoneLabel: zone ? getPalletZoneLabel(zone) : undefined,
        deliveryAvailable: zone !== null,
        totalCost,
        lines,
        error,
      },
      pickupMethods: pickupMethods || new Map(),
    };
  }

  private static async loadWarehouses(warehouseIds: string[]): Promise<Warehouse[]> {
    const warehouses = await Promise.all(warehouseIds.map(async (warehouseId) => {
      try {
        return await WarehouseModel.getById(warehouseId);
      } catch (error) {
        console.error(`Error loading warehouse ${warehouseId}:`, error);
        return null;
      }
    }));
    return warehouses.filter(Boolean) as Warehouse[];
  }

  /**
   * Shipping for items sold individually: only methods every product supports are offered
   */
  static async calculateStandardCartShipping(
    items: CartShippingItem[],
    shippingAddress: ShippingAddressInput | null
  ): Promise<{
    methods: CartShippingMethod[];
    breakdown: Array<{
      productId: string;
      productName: string;
      quote: ShippingQuote;
    }>;
  }> {
    type MethodData = { cost: number; orderCost?: number; estimatedDays?: number; warehouses?: any[]; type?: string };
    const breakdown = [];
    const productMethodsMap = new Map<string, Map<string, MethodData>>();

    // Calculate shipping for each product
    for (const item of items) {
      let quote: ShippingQuote;

      if (shippingAddress) {
        quote = await this.calculateProductShipping(
          item.productId,
          item.quantity,
          shippingAddress
        );
      } else {
        // No shipping address provided - only return local pickup methods
        const product = await ProductModel.getById(item.productId);
        if (!product) {
          throw new Error(`Product not found: ${item.productId}`);
        }

        const shippingMethods = product.shipping_methods || DEFAULT_SHIPPING_METHODS;
        const localPickupMethods = shippingMethods.filter(method => method.type === 'local_pickup');

        if (localPickupMethods.length === 0) {
          // No local pickup available for this product
          quote = {
            methods: [],
            totalCost: 0
          };
        } else {
          // Calculate local pickup methods with warehouse information
          const methods = await Promise.all(localPickupMethods.map(async (method) => {
            let warehouses = [];

            // Get warehouse information for this pickup method
            if (method.warehouse_ids && method.warehouse_ids.length > 0) {
              // Load warehouses for this method
              warehouses = await Promise.all(
                method.warehouse_ids.map(async (warehouseId) => {
                  try {
                    return await WarehouseModel.getById(warehouseId);
                  } catch (error) {
                    console.error(`Error loading warehouse ${warehouseId}:`, error);
                    return null;
                  }
                })
              );
              warehouses = warehouses.filter(Boolean); // Remove null entries
            }

            return {
              method: {
                ...method,
                warehouses // Include warehouse details
              },
              cost: 0,
              estimatedDays: 0
            };
          }));

          quote = {
            methods,
            defaultMethod: methods[0],
            totalCost: 0
          };
        }
      }

      const product = await ProductModel.getById(item.productId);
      breakdown.push({
        productId: item.productId,
        productName: product?.name || 'Unknown Product',
        quote
      });

      // Track which shipping methods this product supports
      const productMethods = new Map<string, MethodData>();
      for (const method of quote.methods) {
        const key = method.method.name;
        productMethods.set(key, {
          cost: method.cost,
          orderCost: method.orderCost,
          estimatedDays: method.estimatedDays,
          warehouses: method.warehouses,
          type: method.method.type
        });
      }
      productMethodsMap.set(item.productId, productMethods);
    }

    // Find shipping methods that ALL products support
    const commonMethods = new Map<string, { cost: number; estimatedDays?: number; warehouses?: any[]; type?: string }>();

    if (items.length > 0) {
      // Start with methods from the first product
      const firstProductMethods = productMethodsMap.get(items[0].productId);
      if (firstProductMethods) {
        for (const [methodName, methodData] of firstProductMethods) {
          // Check if ALL other products also support this method
          let allProductsSupport = true;
          let totalCost = methodData.cost;
          // Order-level charges (e.g. freight base + mileage) are applied once per order
          let orderCost = methodData.orderCost || 0;
          let maxEstimatedDays = methodData.estimatedDays;
          let combinedWarehouses = methodData.warehouses;

          for (let i = 1; i < items.length; i++) {
            const productMethods = productMethodsMap.get(items[i].productId);
            if (!productMethods || !productMethods.has(methodName)) {
              allProductsSupport = false;
              break;
            }

            const otherMethodData = productMethods.get(methodName)!;
            totalCost += otherMethodData.cost;
            orderCost = Math.max(orderCost, otherMethodData.orderCost || 0);

            if (otherMethodData.estimatedDays && maxEstimatedDays) {
              maxEstimatedDays = Math.max(maxEstimatedDays, otherMethodData.estimatedDays);
            }

            // For local pickup, combine warehouses (intersection of available warehouses)
            if (otherMethodData.warehouses && combinedWarehouses) {
              // Find common warehouses
              combinedWarehouses = combinedWarehouses.filter(w1 =>
                otherMethodData.warehouses!.some(w2 => w1.id === w2.id)
              );
            }
          }

          if (allProductsSupport) {
            commonMethods.set(methodName, {
              cost: Math.round((totalCost + orderCost) * 100) / 100,
              estimatedDays: maxEstimatedDays,
              warehouses: combinedWarehouses,
              type: methodData.type
            });
          }
        }
      }
    }

    // Convert common methods to array
    const methods: CartShippingMethod[] = Array.from(commonMethods.entries()).map(([name, data]) => ({
      name,
      cost: data.cost,
      type: data.type,
      estimatedDays: data.estimatedDays,
      warehouses: data.warehouses
    }));

    // Sort by cost
    methods.sort((a, b) => a.cost - b.cost);

    return {
      methods,
      breakdown
    };
  }

  /**
   * Get available shipping methods for a product
   */
  static async getProductShippingMethods(productId: string): Promise<{
    product: Product;
    hasCustomMethods: boolean;
    methods: Array<{
      type: string;
      name: string;
      description?: string;
      requiresCalculation: boolean;
    }>;
  }> {
    const product = await ProductModel.getById(productId);
    if (!product) {
      throw new Error('Product not found');
    }

    const hasCustomMethods = product.shipping_methods && product.shipping_methods.length > 0;
    const shippingMethods = hasCustomMethods ? product.shipping_methods! : DEFAULT_SHIPPING_METHODS;

    const methods = shippingMethods.map(method => ({
      type: method.type,
      name: method.name,
      description: method.description,
      requiresCalculation: method.type === 'calculated_distance' || method.type === 'freight' || method.type === 'api_calculated'
    }));

    return {
      product,
      hasCustomMethods: hasCustomMethods || false,
      methods
    };
  }

  /**
   * Validate shipping address
   */
  static validateShippingAddress(address: {
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
    country?: string;
  }): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!address.address?.trim()) {
      errors.push('Street address is required');
    }

    if (!address.city?.trim()) {
      errors.push('City is required');
    }

    if (!address.state?.trim()) {
      errors.push('State is required');
    }

    if (!address.zip?.trim()) {
      errors.push('ZIP code is required');
    } else {
      // Basic US ZIP code validation
      const zipRegex = /^\d{5}(-\d{4})?$/;
      if (!zipRegex.test(address.zip.trim())) {
        errors.push('Invalid ZIP code format');
      }
    }

    return {
      isValid: errors.length === 0,
      errors
    };
  }

  /**
   * Get shipping cost estimate without full calculation
   */
  static getShippingEstimate(
    productShippingMethods: Array<{ type: string; cost?: number }>,
    quantity: number = 1
  ): { minCost: number; maxCost: number; hasVariableCost: boolean } {
    if (!productShippingMethods.length) {
      // Use default methods
      const costs = DEFAULT_SHIPPING_METHODS
        .filter(method => method.cost !== undefined)
        .map(method => method.cost! * quantity);
      
      return {
        minCost: Math.min(0, ...costs), // Include free shipping
        maxCost: Math.max(...costs),
        hasVariableCost: false
      };
    }

    const fixedCosts = productShippingMethods
      .filter(method => method.type === 'fixed' && method.cost !== undefined)
      .map(method => method.cost! * quantity);

    const hasFreeShipping = productShippingMethods.some(method => method.type === 'free');
    const hasVariableCost = productShippingMethods.some(
      method => method.type === 'calculated_distance' || method.type === 'freight' || method.type === 'api_calculated'
    );

    const minFixedCost = fixedCosts.length > 0 ? Math.min(...fixedCosts) : Infinity;
    const maxFixedCost = fixedCosts.length > 0 ? Math.max(...fixedCosts) : 0;

    let minCost = hasFreeShipping ? 0 : minFixedCost;
    let maxCost = maxFixedCost;

    if (hasVariableCost) {
      // Add estimated range for variable costs
      minCost = Math.min(minCost, 5.00 * quantity); // Minimum estimated shipping
      maxCost = Math.max(maxCost, 50.00 * quantity); // Maximum estimated shipping
    }

    return {
      minCost: minCost === Infinity ? 0 : minCost,
      maxCost,
      hasVariableCost
    };
  }
}
