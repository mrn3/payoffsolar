import {
  ContactModel,
  CostCategoryModel,
  CostItemModel,
  OrderFulfillmentModel,
  OrderModel,
  type OrderFulfillment,
  type OrderWithItems,
} from '@/lib/models';
import {
  DEFAULT_INXPRESS_ACCESSORIALS,
  DEFAULT_PICKUP_CLOSE_TIME,
  DEFAULT_PICKUP_READY_TIME,
  freightLinesForPanels,
  getDefaultPickupDate,
  matchPackageType,
  partialPalletHandlingCost,
  normalizeZip,
  pickCityOption,
  type InxpressAccessorial,
  type InxpressAddress,
  type InxpressBookingRequest,
  type InxpressCityOption,
  type InxpressDispatchResult,
  type InxpressFreightLine,
  type InxpressNotificationSettings,
  type InxpressPackageType,
  type InxpressQuoteOption,
  type InxpressSenderOption,
  type InxpressShipmentRequest,
} from '@/lib/fulfillment/inxpress';
import { normalizeCarrierName } from '@/lib/fulfillment/carrierTracking';
import { InxpressClient, InxpressConfigError, InxpressError } from './inxpressClient';

export const SHIPPING_COST_CATEGORY = 'Shipping';
export const PROFIT_COST_CATEGORY = 'Matt Profit';
export const WAREHOUSE_COST_CATEGORY = 'American Warehouse';
// Local delivery by Joseph doesn't happen when the order ships by freight
export const LOCAL_DELIVERY_COST_CATEGORY = 'Joseph Yokshas';

const isCategory = (item: { category_name?: string }, name: string) =>
  (item.category_name || '').trim().toLowerCase() === name.toLowerCase();

/** Drop the local delivery cost from an order that's shipping by freight. Returns the amount removed. */
async function removeLocalDeliveryCost(orderId: string): Promise<number> {
  const items = (await CostItemModel.getByOrderId(orderId)).filter(item => isCategory(item, LOCAL_DELIVERY_COST_CATEGORY));
  for (const item of items) await CostItemModel.delete(item.id);
  return items.reduce((sum, item) => sum + Number(item.amount), 0);
}
const PACKAGE_TYPES_TTL_MS = 10 * 60 * 1000;

let packageTypesCache: { data: InxpressPackageType[]; at: number } | null = null;

async function getPackageTypes(): Promise<InxpressPackageType[]> {
  if (!packageTypesCache || Date.now() - packageTypesCache.at > PACKAGE_TYPES_TTL_MS) {
    packageTypesCache = { data: await InxpressClient.getPackageTypes(), at: Date.now() };
  }
  return packageTypesCache.data;
}

/** Re-read package types from InXpress, e.g. right after adding one in WebshipX. */
export async function refreshPackageTypes(): Promise<InxpressPackageType[]> {
  packageTypesCache = { data: await InxpressClient.getPackageTypes(), at: Date.now() };
  return packageTypesCache.data;
}

let sendersCache: { data: InxpressSenderOption[]; at: number } | null = null;

async function getSenders(): Promise<InxpressSenderOption[]> {
  if (!sendersCache || Date.now() - sendersCache.at > PACKAGE_TYPES_TTL_MS) {
    sendersCache = { data: await InxpressClient.getAddressBook(), at: Date.now() };
  }
  return sendersCache.data;
}

/** Re-read the WebshipX address book, e.g. right after adding or editing a location there. */
export async function refreshSenders(): Promise<InxpressSenderOption[]> {
  sendersCache = { data: await InxpressClient.getAddressBook(), at: Date.now() };
  return sendersCache.data;
}

export class FulfillmentInputError extends Error {}

/** The ship-from address for a shipment: the chosen address book entry, or the account's default sender. */
async function resolveSender(senderId?: number | null): Promise<{ address: InxpressAddress; isDefault: boolean }> {
  if (!senderId) return { address: await InxpressClient.getDefaultSender(), isDefault: true };
  let option = (await getSenders()).find(s => s.id === senderId);
  // The cached list may predate an address added in WebshipX
  if (!option) option = (await refreshSenders()).find(s => s.id === senderId);
  if (!option) throw new FulfillmentInputError('That ship-from address is no longer in your WebshipX address book. Refresh the list and choose again.');
  return { address: option.address, isDefault: option.isDefault };
}

export interface FreightLineInput {
  packageTypeId: number;
  // Panels to ship; split into full pallets plus a partial one when the package type's pallet size is known
  panels?: number | null;
  // Full pallets, for package types without a known pallet size
  pallets?: number | null;
  label?: string;
}

export interface ShipmentInput {
  destination: InxpressCityOption;
  lines: FreightLineInput[];
  accessorials: InxpressAccessorial[];
  pickupDate: string;
  // WebshipX address book id of the ship-from address; the default sender when omitted
  senderId?: number | null;
}

export interface SuggestedFreightLine {
  key: string;
  label: string;
  quantity: number;
  packageTypeId: number | null;
  panels: number;
  pallets: number;
}

export interface InxpressFulfillmentSetup {
  order: { id: string; shortId: string; status: string; total: number; contactName: string };
  sender: InxpressAddress;
  senders: InxpressSenderOption[];
  receiver: InxpressAddress;
  destinationZip: string;
  cityOptions: InxpressCityOption[];
  destination: InxpressCityOption | null;
  packageTypes: InxpressPackageType[];
  lines: SuggestedFreightLine[];
  otherItems: Array<{ label: string; quantity: number }>;
  accessorials: InxpressAccessorial[];
  pickupDate: string;
  readyTime: string;
  closeTime: string;
  reference: string;
  fulfillments: OrderFulfillment[];
  localDeliveryCost: number;
}

/** "(708) 705-7221" / "+17087057221" -> "708-705-7221" */
export function formatPhoneForInxpress(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return local.length === 10 ? `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}` : (phone || '').trim();
}

const looksLikeSolarPanel = (name: string) => /solar\s+panels?/i.test(name);

async function loadOrder(orderId: string): Promise<OrderWithItems> {
  const order = await OrderModel.getWithItems(orderId);
  if (!order) throw new FulfillmentInputError('Order not found');
  return order;
}

export async function getInxpressFulfillmentSetup(orderId: string): Promise<InxpressFulfillmentSetup> {
  const order = await loadOrder(orderId);
  const contact = order.contact_id ? await ContactModel.getById(order.contact_id) : null;
  const [sender, senders, packageTypes, fulfillments, costItems] = await Promise.all([
    InxpressClient.getDefaultSender(),
    // The dropdown is optional: without the address book the order still ships from the default sender
    getSenders().catch(error => {
      console.error('Failed to load the InXpress address book:', error);
      return [] as InxpressSenderOption[];
    }),
    getPackageTypes(),
    OrderFulfillmentModel.getByOrderId(orderId),
    CostItemModel.getByOrderId(orderId),
  ]);
  const localDeliveryCost = costItems
    .filter(item => isCategory(item, LOCAL_DELIVERY_COST_CATEGORY))
    .reduce((sum, item) => sum + Number(item.amount), 0);

  const destinationZip = normalizeZip(contact?.zip || order.contact_zip);
  const cityOptions = destinationZip ? await InxpressClient.lookupPostalCode(destinationZip) : [];
  const destination = pickCityOption(cityOptions, contact?.city || order.contact_city, contact?.state || order.contact_state);

  const lines: SuggestedFreightLine[] = [];
  const otherItems: Array<{ label: string; quantity: number }> = [];
  // The "Shipping" pseudo-product is what the customer was charged, not something to put on a pallet
  const isShippingCharge = (label: string) => /^shipping$/i.test(label.trim());
  for (const item of order.items || []) {
    const label = item.product_name || 'Unknown product';
    const pkg = matchPackageType(label, packageTypes);
    if (pkg || looksLikeSolarPanel(label)) {
      lines.push({
        key: item.id,
        label,
        quantity: item.quantity,
        packageTypeId: pkg?.id ?? null,
        panels: item.quantity,
        pallets: 1,
      });
    } else if (!isShippingCharge(label)) {
      otherItems.push({ label, quantity: item.quantity });
    }
  }

  const name = contact?.name || order.contact_name || '';
  const receiver: InxpressAddress = {
    companyName: name,
    contactName: name,
    address1: contact?.address || order.contact_address || '',
    address2: '',
    address3: '',
    city: destination?.city || (contact?.city || '').toUpperCase(),
    stateCode: destination?.stateCode || contact?.state || '',
    postalCode: destination?.postalCode || destinationZip,
    countryCode: 'US',
    phone: formatPhoneForInxpress(contact?.phone || order.contact_phone),
    email: contact?.email || order.contact_email || '',
  };

  return {
    order: {
      id: order.id,
      shortId: order.id.substring(0, 8),
      status: order.status,
      total: Number(order.total),
      contactName: name,
    },
    sender,
    senders,
    receiver,
    destinationZip,
    cityOptions,
    destination,
    packageTypes,
    lines,
    otherItems,
    accessorials: DEFAULT_INXPRESS_ACCESSORIALS,
    pickupDate: getDefaultPickupDate(),
    readyTime: DEFAULT_PICKUP_READY_TIME,
    closeTime: DEFAULT_PICKUP_CLOSE_TIME,
    reference: `Order #${order.id.substring(0, 8)}`,
    fulfillments,
    localDeliveryCost,
  };
}

/** Resolve client-selected package types into full freight lines using InXpress's own data. */
export async function resolveShipment(input: ShipmentInput): Promise<InxpressShipmentRequest> {
  if (!input.lines?.length) throw new FulfillmentInputError('Add at least one pallet to ship');
  const packageTypes = await getPackageTypes();
  const lines: InxpressFreightLine[] = input.lines.flatMap(line => {
    const pkg = packageTypes.find(p => p.id === Number(line.packageTypeId));
    if (!pkg) throw new FulfillmentInputError(`Choose an InXpress package type for ${line.label || 'each line'}`);
    if (pkg.panelsPerPallet) {
      const panels = Math.floor(Number(line.panels));
      if (!Number.isFinite(panels) || panels < 1) throw new FulfillmentInputError(`Panel count for ${line.label || pkg.name} must be at least 1`);
      return freightLinesForPanels(pkg, { panels });
    }
    const pallets = Math.floor(Number(line.pallets));
    if (!Number.isFinite(pallets) || pallets < 1) throw new FulfillmentInputError('Pallet count must be at least 1');
    return freightLinesForPanels(pkg, { pallets });
  });
  return {
    destination: input.destination,
    lines,
    accessorials: input.accessorials,
    pickupDate: input.pickupDate,
  };
}

export async function getInxpressQuotes(input: ShipmentInput): Promise<InxpressQuoteOption[]> {
  const shipment = await resolveShipment(input);
  const { address } = await resolveSender(input.senderId);
  return InxpressClient.getQuotes(address, shipment);
}

export interface BookingInput {
  shipment: ShipmentInput;
  quote: InxpressQuoteOption;
  receiver: InxpressAddress;
  readyTime: string;
  closeTime: string;
  reference: string;
  specialInstructions: string;
  notifications: InxpressNotificationSettings;
}

export interface BookingResult extends InxpressDispatchResult {
  carrierName: string;
  shippingCost: number;
  warnings: string[];
}

/**
 * Put the freight cost on the order's "Shipping" cost line, rounded to the dollar. The first
 * shipment for an order replaces whatever estimate was there; later shipments add to it.
 */
async function applyShippingCost(orderId: string, amount: number, hadPreviousShipments: boolean): Promise<void> {
  await applyCost(orderId, SHIPPING_COST_CATEGORY, 'Freight and delivery costs', amount, hadPreviousShipments ? 'add' : 'replace');
}

async function applyCost(orderId: string, categoryName: string, description: string, amount: number, mode: 'add' | 'replace'): Promise<void> {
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

export async function bookInxpressShipment(orderId: string, input: BookingInput): Promise<BookingResult> {
  await loadOrder(orderId);
  const shipment = await resolveShipment(input.shipment);
  const receiver = input.receiver;
  for (const [field, label] of [
    ['address1', 'Receiver address'],
    ['contactName', 'Receiver contact name'],
    ['phone', 'Receiver phone'],
    ['email', 'Receiver email'],
  ] as const) {
    if (!String(receiver[field] || '').trim()) throw new FulfillmentInputError(`${label} is required`);
  }

  const booking: InxpressBookingRequest = {
    shipment,
    quote: input.quote,
    receiver: {
      ...receiver,
      city: shipment.destination.city,
      stateCode: shipment.destination.stateCode,
      postalCode: shipment.destination.postalCode,
      countryCode: 'US',
    },
    readyTime: input.readyTime || DEFAULT_PICKUP_READY_TIME,
    closeTime: input.closeTime || DEFAULT_PICKUP_CLOSE_TIME,
    reference: input.reference || '',
    specialInstructions: input.specialInstructions || '',
    notifications: input.notifications,
  };

  const previous = await OrderFulfillmentModel.getByOrderId(orderId);
  const { address: sender, isDefault: shipsFromWarehouse } = await resolveSender(input.shipment.senderId);
  const dispatched = await InxpressClient.bookShipment(sender, booking);

  // The carrier is booked at this point, so record it even if bookkeeping below fails
  const warnings: string[] = [];
  const tracking = await fetchTrackingAfterBooking(dispatched.shipmentId);
  const result = { ...dispatched, proNumber: tracking?.proNumber || dispatched.proNumber };
  const carrierName = normalizeCarrierName(input.quote.carrierName);

  // InXpress sometimes re-prices a shipment at dispatch (e.g. an ABF quote ending up with another
  // carrier's charges), so record what it will actually charge rather than the quote
  const bookedPrice = await fetchBookedPrice(dispatched.shipmentId);
  const price = bookedPrice ?? input.quote.price;
  const repriced = bookedPrice !== null && Math.abs(bookedPrice - input.quote.price) >= 0.01;
  const shippingCost = Math.round(price);
  if (repriced) {
    warnings.push(
      `InXpress priced this shipment at ${formatUsd(bookedPrice)} after booking, not the ${formatUsd(input.quote.price)} quote. ` +
        `$${shippingCost} was recorded as the Shipping cost. Ask your InXpress rep to honor the quote for shipment #${result.shipmentId}, ` +
        `or cancel the pickup in InXpress.`
    );
  } else if (bookedPrice === null) {
    warnings.push(`Could not confirm the booked price with InXpress. Check shipment #${result.shipmentId} in InXpress matches the ${formatUsd(input.quote.price)} quote.`);
  }

  try {
    await OrderFulfillmentModel.create({
      order_id: orderId,
      provider: 'inxpress',
      status: tracking?.status || 'booked',
      carrier_name: carrierName,
      carrier_scac: input.quote.carrierSCAC,
      service_description: input.quote.serviceDescription,
      price,
      external_id: result.shipmentId,
      bol_number: result.bolNumber || null,
      pro_number: result.proNumber || null,
      pickup_number: result.pickupNumber || null,
      pickup_date: shipment.pickupDate,
      details: {
        sender: { companyName: sender.companyName, address1: sender.address1, city: sender.city, stateCode: sender.stateCode, postalCode: sender.postalCode },
        destination: shipment.destination,
        lines: shipment.lines.map(l => ({
          packageType: l.packageTypeName,
          pallets: l.pallets,
          partial: !!l.partial,
          panels: l.panels ?? null,
          weight: l.weight,
          height: l.height,
        })),
        accessorials: shipment.accessorials,
        readyTime: booking.readyTime,
        closeTime: booking.closeTime,
        transitTime: input.quote.transitTime,
        reference: booking.reference,
        quotedPrice: input.quote.price,
      },
    });
  } catch (error) {
    console.error('Failed to record InXpress fulfillment:', error);
    warnings.push(`Shipment booked (InXpress #${result.shipmentId}) but it could not be saved to the order.`);
  }

  try {
    await applyShippingCost(orderId, shippingCost, previous.length > 0);
  } catch (error) {
    console.error('Failed to update shipping cost:', error);
    warnings.push(`Shipment booked but the $${shippingCost} shipping cost could not be recorded on the order.`);
  }

  // Hand-packing partial pallets is billed by the default warehouse, so it doesn't apply to other locations
  const handlingCost = shipsFromWarehouse ? partialPalletHandlingCost(shipment.lines) : 0;
  if (handlingCost > 0) {
    try {
      await applyCost(orderId, WAREHOUSE_COST_CATEGORY, 'Warehouse handling', handlingCost, 'add');
    } catch (error) {
      console.error('Failed to add partial pallet handling cost:', error);
      warnings.push(`Shipment booked but the $${handlingCost} partial pallet handling could not be added to ${WAREHOUSE_COST_CATEGORY}.`);
    }
  }

  try {
    await removeLocalDeliveryCost(orderId);
  } catch (error) {
    console.error('Failed to remove local delivery cost:', error);
    warnings.push(`Shipment booked but the ${LOCAL_DELIVERY_COST_CATEGORY} cost could not be removed from the order.`);
  }

  try {
    const profit = await balanceProfit(orderId);
    if (profit !== null && profit < 0) {
      warnings.push(`${PROFIT_COST_CATEGORY} is now -$${Math.abs(profit).toFixed(2)}: costs exceed the order total.`);
    }
  } catch (error) {
    console.error('Failed to rebalance profit:', error);
    warnings.push(`Shipment booked but ${PROFIT_COST_CATEGORY} could not be rebalanced on the order.`);
  }

  try {
    // The newest shipment is the one worth tracking from the order page
    await OrderModel.updateTracking(orderId, { carrier_name: carrierName, pro_number: result.proNumber || null });
  } catch (error) {
    console.error('Failed to save tracking on order:', error);
    warnings.push('Shipment booked but the carrier and PRO number could not be saved to the order.');
  }
  if (!result.proNumber) {
    warnings.push('InXpress has not assigned a PRO number yet. Use "Get PRO from InXpress" on the order later.');
  }

  return { ...result, carrierName, shippingCost, warnings };
}

const TRACKING_RETRY_DELAYS_MS = [0, 2000, 4000];

const formatUsd = (amount: number) => `$${amount.toFixed(2)}`;

async function fetchBookedPrice(shipmentId: string): Promise<number | null> {
  try {
    return (await InxpressClient.getShipmentPricing(shipmentId)).price;
  } catch (error) {
    console.error(`Failed to fetch booked price for InXpress shipment ${shipmentId}:`, error);
    return null;
  }
}

/** The PRO shows up on the shipment's tracking record shortly after dispatch. */
async function fetchTrackingAfterBooking(shipmentId: string): Promise<{ proNumber: string; status: string } | null> {
  let last: { proNumber: string; status: string } | null = null;
  for (const delay of TRACKING_RETRY_DELAYS_MS) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    try {
      last = await InxpressClient.getTracking(shipmentId);
      if (last.proNumber) return last;
    } catch (error) {
      console.error(`Failed to fetch tracking for InXpress shipment ${shipmentId}:`, error);
    }
  }
  return last;
}

export interface TrackingRefreshResult {
  carrierName: string | null;
  proNumber: string | null;
  updated: number;
}

/** Re-check InXpress for PRO numbers on this order's booked shipments (e.g. if one wasn't assigned at booking). */
export async function refreshInxpressTracking(orderId: string): Promise<TrackingRefreshResult> {
  const order = await loadOrder(orderId);
  const fulfillments = (await OrderFulfillmentModel.getByOrderId(orderId)).filter(f => f.provider === 'inxpress' && f.external_id);
  if (fulfillments.length === 0) {
    throw new FulfillmentInputError('This order has no InXpress shipments to look up.');
  }

  let updated = 0;
  let latestPro: { carrierName: string | null; proNumber: string } | null = null;
  // Newest first, so the first PRO found is the one to show on the order
  for (const fulfillment of fulfillments) {
    const tracking = await InxpressClient.getTracking(fulfillment.external_id!);
    if (tracking.proNumber !== (fulfillment.pro_number || '') || (tracking.status && tracking.status !== fulfillment.status)) {
      await OrderFulfillmentModel.updateTracking(fulfillment.id, {
        pro_number: tracking.proNumber || null,
        status: tracking.status || fulfillment.status,
      });
      updated++;
    }
    const pro = tracking.proNumber || fulfillment.pro_number || '';
    if (!latestPro && pro) latestPro = { carrierName: fulfillment.carrier_name || null, proNumber: pro };
  }

  if (latestPro && latestPro.proNumber !== (order.pro_number || '')) {
    const carrierName = latestPro.carrierName ? normalizeCarrierName(latestPro.carrierName) : order.carrier_name || null;
    await OrderModel.updateTracking(orderId, { carrier_name: carrierName, pro_number: latestPro.proNumber });
    return { carrierName, proNumber: latestPro.proNumber, updated: updated + 1 };
  }
  return { carrierName: order.carrier_name || null, proNumber: order.pro_number || null, updated };
}

export function fulfillmentErrorResponse(error: unknown): { message: string; status: number } {
  if (error instanceof FulfillmentInputError) return { message: error.message, status: 400 };
  if (error instanceof InxpressConfigError) return { message: error.message, status: 503 };
  if (error instanceof InxpressError) return { message: error.message, status: 502 };
  return { message: 'Unexpected fulfillment error', status: 500 };
}
