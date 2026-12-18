// Client-safe registry of the ways an order can be fulfilled.

export type FulfillmentProviderId =
  | 'inxpress'
  | 'tql'
  | 'ware_solar'
  | 'bigbattery'
  | 'signature_solar';

export interface FulfillmentProvider {
  id: FulfillmentProviderId;
  name: string;
  description: string;
  url: string;
  // Only implemented providers can be booked from the app; the rest link out to their site.
  implemented: boolean;
}

export const FULFILLMENT_PROVIDERS: FulfillmentProvider[] = [
  {
    id: 'inxpress',
    name: 'LTL Freight – InXpress',
    description: 'Quote and book pallet freight for solar panels across LTL carriers.',
    url: 'https://uswebshipx.inxpress.com/quote',
    implemented: true,
  },
  {
    id: 'tql',
    name: 'LTL Freight – TQL',
    description: 'Alternate LTL freight quotes through TQL Trax.',
    url: 'https://trax.tql.com/',
    implemented: false,
  },
  {
    id: 'ware_solar',
    name: 'ware.solar',
    description: 'Drop-ship plug-in microinverters and smart meters (APsystems, EcoFlow, NEP, Hoymiles) with your promo codes.',
    url: 'https://ware.solar/',
    implemented: true,
  },
  {
    id: 'bigbattery',
    name: 'BigBattery',
    description: 'Drop-ship EG4 equipment.',
    url: 'https://bigbattery.com/',
    implemented: false,
  },
  {
    id: 'signature_solar',
    name: 'Signature Solar',
    description: 'Alternate source for EG4 equipment.',
    url: 'https://signaturesolar.com/',
    implemented: false,
  },
];

export function getFulfillmentProvider(id: string): FulfillmentProvider | undefined {
  return FULFILLMENT_PROVIDERS.find(p => p.id === id);
}

export interface FulfillmentItemHint {
  product_name?: string | null;
  category_name?: string | null;
}

const MICROINVERTER_PATTERN = /\b(ez1|apsystems|ap\s*smart|ecoflow|stream|nep|bdm|bdnz|hoymiles)\b/i;
const EG4_PATTERN = /\beg4\b/i;

function isSolarPanel(item: FulfillmentItemHint): boolean {
  if (item.category_name && /solar\s+panels?/i.test(item.category_name)) return true;
  return /solar\s+panels?/i.test(item.product_name || '');
}

/**
 * Best guess at how an order ships, based on what's in it. Solar panels win because
 * they're the freight that needs booking; the user can always pick another method.
 */
export function suggestFulfillmentProvider(items: FulfillmentItemHint[]): FulfillmentProviderId | null {
  if (items.some(isSolarPanel)) return 'inxpress';
  if (items.some(i => EG4_PATTERN.test(i.product_name || ''))) return 'bigbattery';
  if (items.some(i => MICROINVERTER_PATTERN.test(i.product_name || ''))) return 'ware_solar';
  return null;
}
