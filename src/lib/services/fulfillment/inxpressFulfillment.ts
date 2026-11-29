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
  getDefaultPickupDate,
  matchPackageType,
  normalizeZip,
  palletsForQuantity,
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
  type InxpressShipmentRequest,
} from '@/lib/fulfillment/inxpress';
import { InxpressClient, InxpressConfigError, InxpressError } from './inxpressClient';

export const SHIPPING_COST_CATEGORY = 'Shipping';
const PACKAGE_TYPES_TTL_MS = 10 * 60 * 1000;

let packageTypesCache: { data: InxpressPackageType[]; at: number } | null = null;

async function getPackageTypes(): Promise<InxpressPackageType[]> {
  if (!packageTypesCache || Date.now() - packageTypesCache.at > PACKAGE_TYPES_TTL_MS) {
    packageTypesCache = { data: await InxpressClient.getPackageTypes(), at: Date.now() };
  }
  return packageTypesCache.data;
}

export class FulfillmentInputError extends Error {}

export interface FreightLineInput {
  packageTypeId: number;
  pallets: number;
  label?: string;
}

export interface ShipmentInput {
  destination: InxpressCityOption;
  lines: FreightLineInput[];
  accessorials: InxpressAccessorial[];
  pickupDate: string;
}

export interface SuggestedFreightLine {
  key: string;
  label: string;
  quantity: number;
  packageTypeId: number | null;
  pallets: number;
}

export interface InxpressFulfillmentSetup {
  order: { id: string; shortId: string; status: string; total: number; contactName: string };
  sender: InxpressAddress;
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
  const [sender, packageTypes, fulfillments] = await Promise.all([
    InxpressClient.getDefaultSender(),
    getPackageTypes(),
    OrderFulfillmentModel.getByOrderId(orderId),
  ]);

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
        pallets: palletsForQuantity(item.quantity, pkg?.panelsPerPallet ?? null),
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
  };
}

/** Resolve client-selected package types into full freight lines using InXpress's own data. */
export async function resolveShipment(input: ShipmentInput): Promise<InxpressShipmentRequest> {
  if (!input.lines?.length) throw new FulfillmentInputError('Add at least one pallet to ship');
  const packageTypes = await getPackageTypes();
  const lines: InxpressFreightLine[] = input.lines.map(line => {
    const pkg = packageTypes.find(p => p.id === Number(line.packageTypeId));
    if (!pkg) throw new FulfillmentInputError(`Choose an InXpress package type for ${line.label || 'each line'}`);
    const pallets = Math.floor(Number(line.pallets));
    if (!Number.isFinite(pallets) || pallets < 1) throw new FulfillmentInputError('Pallet count must be at least 1');
    return {
      packageTypeId: pkg.id,
      packageTypeName: pkg.name,
      commodity: pkg.commodity,
      length: pkg.length,
      width: pkg.width,
      height: pkg.height,
      weight: pkg.weight,
      classCode: pkg.classCode,
      nmfcCode: pkg.nmfcCode,
      pallets,
    };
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
  const sender = await InxpressClient.getDefaultSender();
  return InxpressClient.getQuotes(sender, shipment);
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
  shippingCost: number;
  warnings: string[];
}

/**
 * Put the freight cost on the order's "Shipping" cost line, rounded to the dollar. The first
 * shipment for an order replaces whatever estimate was there; later shipments add to it.
 */
async function applyShippingCost(orderId: string, amount: number, hadPreviousShipments: boolean): Promise<void> {
  let category = await CostCategoryModel.getByName(SHIPPING_COST_CATEGORY);
  if (!category) {
    const id = await CostCategoryModel.create({ name: SHIPPING_COST_CATEGORY, description: 'Freight and delivery costs', is_active: true });
    category = await CostCategoryModel.getById(id);
  }
  if (!category) throw new Error('Could not find or create the Shipping cost category');

  const existing = (await CostItemModel.getByOrderId(orderId)).find(item => item.category_id === category!.id);
  if (existing) {
    const newAmount = hadPreviousShipments ? Number(existing.amount) + amount : amount;
    await CostItemModel.update(existing.id, { amount: newAmount });
  } else {
    await CostItemModel.create({ order_id: orderId, category_id: category.id, amount });
  }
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
  const sender = await InxpressClient.getDefaultSender();
  const result = await InxpressClient.bookShipment(sender, booking);
  const shippingCost = Math.round(input.quote.price);

  // The carrier is booked at this point, so record it even if bookkeeping below fails
  const warnings: string[] = [];
  try {
    await OrderFulfillmentModel.create({
      order_id: orderId,
      provider: 'inxpress',
      status: 'booked',
      carrier_name: input.quote.carrierName,
      carrier_scac: input.quote.carrierSCAC,
      service_description: input.quote.serviceDescription,
      price: input.quote.price,
      external_id: result.shipmentId,
      bol_number: result.bolNumber || null,
      pro_number: result.proNumber || null,
      pickup_number: result.pickupNumber || null,
      pickup_date: shipment.pickupDate,
      details: {
        destination: shipment.destination,
        lines: shipment.lines.map(l => ({ packageType: l.packageTypeName, pallets: l.pallets })),
        accessorials: shipment.accessorials,
        readyTime: booking.readyTime,
        closeTime: booking.closeTime,
        transitTime: input.quote.transitTime,
        reference: booking.reference,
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
    warnings.push(`Shipment booked but the $${shippingCost} shipping cost could not be added to the order.`);
  }

  return { ...result, shippingCost, warnings };
}

export function fulfillmentErrorResponse(error: unknown): { message: string; status: number } {
  if (error instanceof FulfillmentInputError) return { message: error.message, status: 400 };
  if (error instanceof InxpressConfigError) return { message: error.message, status: 503 };
  if (error instanceof InxpressError) return { message: error.message, status: 502 };
  return { message: 'Unexpected fulfillment error', status: 500 };
}
