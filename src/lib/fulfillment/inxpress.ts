// Client-safe InXpress (WebshipX) types and pure helpers. The payload builders mirror the
// requests the WebshipX web app sends for its Quick Quote -> Ship wizard.

export interface InxpressAddress {
  companyName: string;
  contactName: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  stateCode: string;
  postalCode: string;
  countryCode: string;
  phone: string;
  email: string;
}

/** An entry in the WebshipX address book that can be used as the ship-from address. */
export interface InxpressSenderOption {
  id: number;
  // The account's default sender (American Warehouse Services)
  isDefault: boolean;
  address: InxpressAddress;
}

export const formatSenderLabel = (a: InxpressAddress) =>
  [a.companyName, a.address1, a.city, `${a.stateCode} ${a.postalCode}`.trim()].filter(Boolean).join(', ');

export interface InxpressPackageType {
  id: number;
  name: string;
  commodity: string;
  length: number;
  width: number;
  height: number;
  weight: number;
  classCode: string;
  nmfcCode: string;
  panelsPerPallet: number | null;
}

export interface InxpressCityOption {
  city: string;
  stateCode: string;
  postalCode: string;
}

export type InxpressAccessorial = 'LIFTGATE_DELIVERY' | 'RESIDENTIAL' | 'LIFTGATE_PICKUP';

export const INXPRESS_ACCESSORIALS: Array<{ code: InxpressAccessorial; label: string }> = [
  { code: 'LIFTGATE_DELIVERY', label: 'Liftgate Delivery' },
  { code: 'RESIDENTIAL', label: 'Residential Delivery' },
  { code: 'LIFTGATE_PICKUP', label: 'Liftgate Pickup' },
];

export const DEFAULT_INXPRESS_ACCESSORIALS: InxpressAccessorial[] = ['LIFTGATE_DELIVERY', 'RESIDENTIAL'];

// One row in the shipment: N identical pallets of a single package type
export interface InxpressFreightLine {
  packageTypeId: number;
  packageTypeName: string;
  commodity: string;
  length: number;
  width: number;
  height: number; // Per pallet
  weight: number; // Per pallet
  classCode: string;
  nmfcCode: string;
  pallets: number;
  panels?: number | null; // Panels on each pallet, when known
  partial?: boolean;
}

export interface InxpressShipmentRequest {
  destination: InxpressCityOption;
  lines: InxpressFreightLine[];
  accessorials: InxpressAccessorial[];
  pickupDate: string; // YYYY-MM-DD
}

export interface InxpressCharge {
  code: string;
  description: string;
  chargeAmount: string;
  displayChargeAmount: string;
}

export interface InxpressQuoteOption {
  id: string;
  carrierName: string;
  carrierSCAC: string;
  carrierLogo: string | null;
  serviceType: string;
  serviceDescription: string;
  serviceLevelCode: string;
  serviceGuaranteedTime: string;
  transitTime: string;
  price: number;
  charges: InxpressCharge[];
  providerId: number;
  providerQuoteId: string;
  providerQuoteItemId: string;
  tariffId: number;
  tariffDescription: string;
  insuranceTermsAndConditionsDocument: string | null;
  quoteUuid: string;
}

export interface InxpressNotificationSettings {
  pickedUp: { sender: boolean; receiver: boolean };
  inTransit: { sender: boolean; receiver: boolean };
  delivered: { sender: boolean; receiver: boolean };
  emailDocumentsToSender: boolean;
  emailDocumentsToReceiver: boolean;
}

export const DEFAULT_INXPRESS_NOTIFICATIONS: InxpressNotificationSettings = {
  pickedUp: { sender: true, receiver: true },
  inTransit: { sender: true, receiver: true },
  delivered: { sender: true, receiver: true },
  emailDocumentsToSender: true,
  emailDocumentsToReceiver: false,
};

export const DEFAULT_PICKUP_READY_TIME = '11:00';
export const DEFAULT_PICKUP_CLOSE_TIME = '16:00';

export interface InxpressBookingRequest {
  shipment: InxpressShipmentRequest;
  quote: InxpressQuoteOption;
  receiver: InxpressAddress;
  readyTime: string; // HH:mm
  closeTime: string; // HH:mm
  reference: string;
  specialInstructions: string;
  notifications: InxpressNotificationSettings;
}

// The warehouse ships from Salt Lake City, so pickup cutoffs are in Mountain time
export const PICKUP_TIME_ZONE = 'America/Denver';
export const SAME_DAY_PICKUP_CUTOFF_HOUR = 15;

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Today if it's a weekday before the 3 pm cutoff (warehouse time), otherwise the next weekday.
 */
export function getDefaultPickupDate(
  now: Date = new Date(),
  timeZone: string = PICKUP_TIME_ZONE,
  cutoffHour: number = SAME_DAY_PICKUP_CUTOFF_HOUR
): string {
  const { year, month, day, hour } = zonedParts(now, timeZone);
  // Calendar arithmetic in UTC avoids DST/local-time surprises
  const date = new Date(Date.UTC(year, month - 1, day));
  const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

  if (isWeekend(date) || hour >= cutoffHour) {
    do {
      date.setUTCDate(date.getUTCDate() + 1);
    } while (isWeekend(date));
  }
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function formatUtcTimestamp(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** "37 SunPlus 445 W Solar Panels" -> 37 */
export function panelsPerPalletFromName(name: string): number | null {
  const match = name.trim().match(/^(\d+)\s/);
  return match ? Number(match[1]) : null;
}

function brandAndWatts(name: string, skipLeadingCount: boolean): { brand: string; watts: number | null } | null {
  const tokens = name.trim().split(/\s+/);
  if (skipLeadingCount && /^\d+$/.test(tokens[0] || '')) tokens.shift();
  const brand = (tokens[0] || '').toLowerCase();
  if (!brand) return null;
  const wattMatch = name.match(/(\d{3,4})\s*(?:w\b|watts?\b)/i);
  return { brand, watts: wattMatch ? Number(wattMatch[1]) : null };
}

/**
 * Find the InXpress package type for a product by brand + wattage, e.g.
 * "SunPlus 445 Watt Bifacial Solar Panel" -> "37 SunPlus 445 W Solar Panels".
 */
export function matchPackageType<T extends { name: string }>(productName: string, packageTypes: T[]): T | null {
  const product = brandAndWatts(productName, false);
  if (!product || product.watts === null) return null;
  return packageTypes.find(pkg => {
    const candidate = brandAndWatts(pkg.name, true);
    return candidate?.brand === product.brand && candidate.watts === product.watts;
  }) || null;
}

// The empty wood pallet's share of a package type's weight and height
export const PALLET_TARE_WEIGHT_LB = 70;
export const PALLET_TARE_HEIGHT_IN = 6;

// Float noise (e.g. 10.000000001) shouldn't bump a value up another step
const ceilTo = (value: number, step: number) => Math.ceil(value / step - 1e-9) * step;

/** "37 SunPlus 445 W Solar Panels" -> "4 SunPlus 445 W Solar Panels" */
export function commodityForPanels(commodity: string, panels: number): string {
  return /^\d+\s/.test(commodity.trim()) ? commodity.trim().replace(/^\d+/, String(panels)) : `${panels} ${commodity.trim()}`;
}

/**
 * Scale a full pallet's weight and height down to `panels` panels, keeping the wood pallet's
 * own weight/height fixed. Weight rounds up to the next 5 lb, height up to the next inch.
 */
export function partialPalletSize(
  pkg: { weight: number; height: number; panelsPerPallet: number | null },
  panels: number
): { weight: number; height: number } {
  const perPallet = pkg.panelsPerPallet && pkg.panelsPerPallet > 0 ? pkg.panelsPerPallet : panels;
  const scale = (full: number, tare: number) => (Math.max(0, full - tare) / perPallet) * panels + tare;
  return {
    weight: ceilTo(scale(pkg.weight, PALLET_TARE_WEIGHT_LB), 5),
    height: ceilTo(scale(pkg.height, PALLET_TARE_HEIGHT_IN), 1),
  };
}

type PackageTypeForLines = Pick<
  InxpressPackageType,
  'id' | 'name' | 'commodity' | 'length' | 'width' | 'height' | 'weight' | 'classCode' | 'nmfcCode' | 'panelsPerPallet'
>;

/**
 * Freight lines for shipping `panels` panels of a package type: as many full pallets as fit, plus
 * one partial pallet for the remainder. Package types without a known panels-per-pallet count
 * ship `pallets` full pallets instead.
 */
export function freightLinesForPanels(
  pkg: PackageTypeForLines,
  { panels, pallets }: { panels?: number | null; pallets?: number | null }
): InxpressFreightLine[] {
  const perPallet = pkg.panelsPerPallet && pkg.panelsPerPallet > 0 ? pkg.panelsPerPallet : null;
  const base = {
    packageTypeId: pkg.id,
    packageTypeName: pkg.name,
    commodity: pkg.commodity,
    length: pkg.length,
    width: pkg.width,
    height: pkg.height,
    weight: pkg.weight,
    classCode: pkg.classCode,
    nmfcCode: pkg.nmfcCode,
    panels: perPallet,
    partial: false,
  };
  const panelCount = Math.floor(Number(panels) || 0);
  if (!perPallet || panelCount < 1) {
    return [{ ...base, pallets: Math.max(1, Math.floor(Number(pallets) || 1)) }];
  }

  const lines: InxpressFreightLine[] = [];
  const fullPallets = Math.floor(panelCount / perPallet);
  const remainder = panelCount % perPallet;
  if (fullPallets > 0) lines.push({ ...base, pallets: fullPallets });
  if (remainder > 0) {
    lines.push({
      ...base,
      ...partialPalletSize(pkg, remainder),
      commodity: commodityForPanels(pkg.commodity, remainder),
      panels: remainder,
      partial: true,
      pallets: 1,
    });
  }
  return lines;
}

// The warehouse charges this per partial pallet for hand-packing it
export const PARTIAL_PALLET_HANDLING_FEE = 100;

export function partialPalletHandlingCost(lines: InxpressFreightLine[]): number {
  return lines.filter(l => l.partial).reduce((sum, l) => sum + l.pallets, 0) * PARTIAL_PALLET_HANDLING_FEE;
}

/** Postal codes can map to several cities; prefer the contact's own city. */
export function pickCityOption(
  options: InxpressCityOption[],
  city?: string | null,
  stateCode?: string | null
): InxpressCityOption | null {
  if (options.length === 0) return null;
  const norm = (s?: string | null) => (s || '').trim().toUpperCase();
  return (
    options.find(o => norm(o.city) === norm(city) && (!stateCode || norm(o.stateCode) === norm(stateCode))) ||
    options.find(o => norm(o.city) === norm(city)) ||
    options[0]
  );
}

export function normalizeZip(zip?: string | null): string {
  const match = (zip || '').match(/\d{5}/);
  return match ? match[0] : '';
}

function freightItem(line: InxpressFreightLine) {
  return {
    dimensions: { length: String(line.length), width: String(line.width), height: String(line.height) },
    weight: String(line.weight),
    measurementType: 'IMPERIAL',
    commodityDescription: line.commodity,
    classCode: line.classCode,
    nmfcCode: line.nmfcCode,
    // Custom package types are rejected at booking, so they always ship as plain pallets
    packageType: 'Pallet',
    packingGroup: '',
    numberOfUnits: line.pallets,
  };
}

export function buildQuoteRequest(sender: InxpressAddress, shipment: InxpressShipmentRequest) {
  return {
    originName: sender.companyName,
    originContactName: sender.contactName,
    originEmail: sender.email,
    originPhone: sender.phone,
    originAddress1: sender.address1,
    originAddress2: sender.address2,
    originAddress3: sender.address3,
    originAddressCode: sender.postalCode,
    originCity: sender.city,
    originCountry: sender.countryCode,
    originState: sender.stateCode,
    destinationName: '',
    destinationContactName: '',
    destinationEmail: '',
    destinationPhone: '',
    destinationAddress1: '',
    destinationAddress2: '',
    destinationAddress3: '',
    destinationAddressCode: shipment.destination.postalCode,
    destinationCity: shipment.destination.city,
    destinationCountry: 'US',
    destinationState: shipment.destination.stateCode,
    serviceTypes: ['LTL'],
    isQuoteRequest: true,
    stackType: 'SINGLE',
    pickupDate: `${shipment.pickupDate}T12:00:00`,
    accessorials: shipment.accessorials,
    shipmentMode: 'FREIGHT',
    items: shipment.lines.map(line => ({
      ...freightItem(line),
      unCode: null,
      hazmat: false,
      insuranceValue: 0,
      stackable: false,
      save: false,
    })),
    acceptCubicFeetAndPCF: null,
    acceptLtl: null,
    acceptVolume: null,
    serviceCodes: [],
    warrantyValue: 0,
  };
}

function toNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

interface RawCharge {
  code?: string;
  description?: string;
  chargeAmount?: string | number;
  displayChargeAmount?: string | number;
}

interface RawQuoteItem {
  id?: string | number;
  providerQuoteItemId?: string;
  quoteNumber?: string;
  carrierName?: string;
  carrierSCAC?: string;
  carrierCode?: string;
  carrierLogo?: string | null;
  serviceType?: string;
  serviceDescription?: string;
  serviceLevelCode?: string;
  serviceGuaranteedTime?: string;
  transitTime?: string | number | null;
  price?: string | number;
  accessorials?: RawCharge[];
  providerId?: string | number;
  providerQuoteId?: string;
  markupToApply?: { freightPricingId?: number } | null;
  tariffDescription?: string;
  freightResult?: boolean;
}

export interface RawQuoteResponse {
  uuid?: string;
  valid?: boolean;
  errorMessage?: string[];
  items?: RawQuoteItem[];
  insuranceTermsAndConditionsDocument?: string | null;
}

/** Turn a raw /api/v3/quote response into bookable options, cheapest first. */
export function normalizeQuoteResponse(response: RawQuoteResponse | null | undefined): InxpressQuoteOption[] {
  const items = Array.isArray(response?.items) ? response.items : [];
  return items
    .filter(item => item && item.freightResult !== false && toNumber(item.price, NaN) > 0)
    .map(item => ({
      id: String(item.id ?? item.providerQuoteItemId),
      carrierName: String(item.carrierName || '').trim(),
      carrierSCAC: item.carrierSCAC || item.carrierCode || '',
      carrierLogo: item.carrierLogo || null,
      serviceType: item.serviceType || 'LTL',
      serviceDescription: item.serviceDescription || 'Standard',
      serviceLevelCode: item.serviceLevelCode || '',
      serviceGuaranteedTime: item.serviceGuaranteedTime || '',
      transitTime: item.transitTime != null ? String(item.transitTime) : '',
      price: toNumber(item.price),
      charges: (Array.isArray(item.accessorials) ? item.accessorials : []).map(c => ({
        code: String(c.code || ''),
        description: String(c.description || ''),
        chargeAmount: String(c.chargeAmount ?? '0.0'),
        displayChargeAmount: String(c.displayChargeAmount ?? '0.00'),
      })),
      providerId: toNumber(item.providerId),
      providerQuoteId: item.providerQuoteId || '',
      providerQuoteItemId: item.providerQuoteItemId || item.quoteNumber || '',
      tariffId: toNumber(item.markupToApply?.freightPricingId, 114),
      tariffDescription: item.tariffDescription || '-',
      insuranceTermsAndConditionsDocument: response?.insuranceTermsAndConditionsDocument || null,
      quoteUuid: response?.uuid || '',
    }))
    .sort((a, b) => a.price - b.price);
}

// WebshipX lists the base rate first, followed by accessorial and fuel charges
function orderedCharges(charges: InxpressCharge[]): InxpressCharge[] {
  return [...charges].sort((a, b) => Number(b.code === 'LNH') - Number(a.code === 'LNH'));
}

const dayStart = (date: string) => `${date} 00:00:00`;
const atTime = (date: string, time: string) => `${date} ${time}:00`;

function addressPayload(address: InxpressAddress) {
  return {
    contactName: address.contactName,
    companyName: address.companyName,
    address1: address.address1,
    address2: address.address2,
    address3: address.address3,
    city: address.city,
    stateCode: address.stateCode,
    postalCode: address.postalCode,
    countryCode: address.countryCode,
    phone: address.phone,
    email: address.email,
  };
}

function quoteFields(quote: InxpressQuoteOption, accessorials: InxpressAccessorial[]) {
  return {
    price: quote.price,
    insuranceTermsConditions: false,
    shipmentProtectionEnabled: false,
    uuid: quote.quoteUuid,
    billingTypeId: 12,
    tariffId: quote.tariffId,
    tariffDescription: quote.tariffDescription,
    accessorials,
    accessorialList: orderedCharges(quote.charges),
    transitTime: quote.transitTime,
    dutyTypeId: 13,
    providerQuoteItemId: quote.providerQuoteItemId,
    providerQuoteId: quote.providerQuoteId,
    carrierSCAC: quote.carrierSCAC,
    carrierName: quote.carrierName,
    serviceType: quote.serviceType || 'LTL',
    providerId: quote.providerId,
    saveWithBol: false,
    serviceDescription: quote.serviceDescription,
    serviceGuaranteedTime: quote.serviceGuaranteedTime,
    serviceLevelCode: quote.serviceLevelCode,
  };
}

/** Step 0 – selecting a quote creates a draft ("Pending Dispatch") shipment. */
export function buildDraftShipment(
  sender: InxpressAddress,
  booking: InxpressBookingRequest,
  now: Date = new Date()
) {
  const { shipment, quote } = booking;
  return {
    shipperAddress: addressPayload(sender),
    saveShipperAddress: false,
    consigneeAddress: addressPayload(booking.receiver),
    saveConsigneeAddress: false,
    freightItems: shipment.lines.map(line => ({
      ...freightItem(line),
      unCode: '',
      hazmat: false,
      insuranceValue: 0,
      stackable: '',
    })),
    contentDescription: '',
    transactionTime: formatUtcTimestamp(now),
    pickupDate: dayStart(shipment.pickupDate),
    sendBolToSender: false,
    sendBolToReceiver: false,
    sendLabelToSender: false,
    sendLabelToReceiver: false,
    referenceNumbers: [booking.reference || ''],
    ...quoteFields(quote, shipment.accessorials),
    insuranceTermsAndConditionsDocument: quote.insuranceTermsAndConditionsDocument,
    warrantyValue: 0,
    shipmentMode: 'FREIGHT',
    contentTypeMode: 'PACKAGE',
  };
}

/** Wizard step 1 – address details. */
export function buildAddressUpdate(sender: InxpressAddress, receiver: InxpressAddress) {
  return {
    shipperAddress: addressPayload(sender),
    consigneeAddress: addressPayload(receiver),
  };
}

const EMPTY_HAZMAT = {
  hazmatPackageGroup: '',
  hazmatPackageType: '',
  hazmatUN: '',
  hazmatClass: '',
  hazmatType: '',
  hazmatEmergencyContactName: '',
  hazmatEmergencyContactPhone: '',
};

/** Wizard step 2 – shipment details and pickup window. */
export function buildShipmentDetailsUpdate(booking: InxpressBookingRequest) {
  const { shipment } = booking;
  return {
    referenceNumbers: [booking.reference || ''],
    specialInstructions: booking.specialInstructions || '',
    pickupDate: dayStart(shipment.pickupDate),
    pickupReadyTime: atTime(shipment.pickupDate, booking.readyTime),
    pickupCloseTime: atTime(shipment.pickupDate, booking.closeTime),
    ...EMPTY_HAZMAT,
    contentDescription: '',
    freightItems: shipment.lines.map(line => ({
      ...freightItem(line),
      unCode: '',
      hazmat: false,
      stackable: '',
      save: false,
    })),
  };
}

export function buildNotificationSettings(shipmentId: number, settings: InxpressNotificationSettings) {
  return [
    { shipmentId, status: 'PICKED_UP', senderEnabled: settings.pickedUp.sender, receiverEnabled: settings.pickedUp.receiver, emails: '' },
    { shipmentId, status: 'IN_TRANSIT', senderEnabled: settings.inTransit.sender, receiverEnabled: settings.inTransit.receiver, emails: '' },
    { shipmentId, status: 'DELIVERED', senderEnabled: settings.delivered.sender, receiverEnabled: settings.delivered.receiver, emails: '' },
    { shipmentId, status: 'PENDING_PICKUP', senderEnabled: settings.emailDocumentsToSender, receiverEnabled: settings.emailDocumentsToReceiver },
  ];
}

/** Wizard step 3 – review: charges and notification settings. */
export function buildReviewUpdate(shipmentId: number, booking: InxpressBookingRequest) {
  return {
    accessorialList: orderedCharges(booking.quote.charges),
    notificationSettings: buildNotificationSettings(shipmentId, booking.notifications),
    warrantyValue: '',
  };
}

/** "Complete" – dispatches the draft to the carrier and issues the BOL. */
export function buildDispatchRequest(
  shipmentId: number,
  sender: InxpressAddress,
  booking: InxpressBookingRequest,
  now: Date = new Date()
) {
  const { shipment, quote, notifications } = booking;
  return {
    freightResult: true,
    poNumber: '',
    shipperNumber: '',
    shipperAddress: { ...addressPayload(sender), residential: false },
    saveShipperAddress: false,
    consigneeReferenceCode: '',
    consigneeAddress: { ...addressPayload(booking.receiver), residential: false },
    saveConsigneeAddress: false,
    freightItems: shipment.lines.map(line => ({
      ...freightItem(line),
      insuranceValue: 0,
      stackable: '',
      unCode: '',
      hazmat: false,
    })),
    contentDescription: '',
    transactionTime: formatUtcTimestamp(now),
    pickupDate: dayStart(shipment.pickupDate),
    pickupReadyTime: atTime(shipment.pickupDate, booking.readyTime),
    pickupCloseTime: atTime(shipment.pickupDate, booking.closeTime),
    releaseValue: '',
    sendBolToSender: notifications.emailDocumentsToSender,
    sendBolToReceiver: notifications.emailDocumentsToReceiver,
    sendLabelToSender: notifications.emailDocumentsToSender,
    sendLabelToReceiver: notifications.emailDocumentsToReceiver,
    specialInstructions: booking.specialInstructions || '',
    referenceNumbers: [booking.reference || ''],
    ...EMPTY_HAZMAT,
    id: shipmentId,
    franchiseCost: '',
    ...quoteFields(quote, shipment.accessorials),
    notificationSettings: buildNotificationSettings(shipmentId, notifications),
    warrantyValue: '0',
    shipmentMode: 'FREIGHT',
    contentTypeMode: 'PACKAGE',
  };
}

export interface InxpressDispatchResult {
  shipmentId: string;
  bolNumber: string;
  proNumber: string;
  pickupNumber: string;
}

interface RawDispatchData {
  id?: unknown;
  pickupNumber?: unknown;
  issuedBoL?: {
    customerBolNumber?: unknown;
    providerBolNumber?: unknown;
    proNumber?: unknown;
    pickupNumber?: unknown;
  } | null;
}

export type RawDispatchResponse = RawDispatchData & { data?: RawDispatchData | null };

export function parseDispatchResponse(
  response: RawDispatchResponse | null | undefined,
  fallbackShipmentId: number
): InxpressDispatchResult {
  // Legacy endpoints wrap the shipment in `data`; WebshipX returns it directly
  const data: RawDispatchData | null | undefined =
    response?.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : response;
  const bol = data?.issuedBoL || {};
  const str = (v: unknown) => (v != null && String(v).trim() !== '' ? String(v).trim() : '');
  return {
    shipmentId: str(data?.id) || String(fallbackShipmentId),
    bolNumber: str(bol.customerBolNumber) || str(bol.providerBolNumber),
    proNumber: str(bol.proNumber),
    pickupNumber: str(bol.pickupNumber) || str(data?.pickupNumber),
  };
}
