// How a shipped (pallet freight) solar panel order will be received at the delivery address.
// Offered at checkout whenever the cart contains solar panels and a delivery method is chosen.

export type DeliveryOptionId =
  | 'loading_dock'
  | 'own_equipment'
  | 'terminal_pickup'
  | 'liftgate_commercial'
  | 'liftgate_residential';

export interface DeliveryOption {
  id: DeliveryOptionId;
  /** Short label for order notes, emails, and Stripe metadata (500 char limit). */
  label: string;
  /** Full wording shown to the customer at checkout. */
  description: string;
  surcharge: number;
}

export const DELIVERY_OPTIONS: readonly DeliveryOption[] = [
  {
    id: 'loading_dock',
    label: 'Commercial address with loading dock',
    description: 'The delivery address I have provided is a commercial address with a loading dock.',
    surcharge: 0,
  },
  {
    id: 'own_equipment',
    label: 'Customer will unload with forklift/tractor/skid steer/telehandler',
    description: 'The delivery address I have provided is a commercial or rural address, and I have a forklift, tractor, skid steer, or telehandler that can lift at least 2,500 lbs, so I can lower the pallet off of the box truck (the driver will scoot the pallets to the back of the truck with a pallet jack).',
    surcharge: 0,
  },
  {
    id: 'terminal_pickup',
    label: 'Customer will pick up at shipping terminal',
    description: 'I would like to pick up at a shipping terminal near my home (usually within a 20-50 minute drive of the address I have provided). I can drive a truck or trailer there and they will load the pallet with a forklift, or I will hand load into my vehicle (e.g., truck, SUV, van, etc.). The address of the shipping terminal will be provided once the order is placed.',
    surcharge: 0,
  },
  {
    id: 'liftgate_commercial',
    label: 'Liftgate delivery - commercial area',
    description: 'The delivery address I have provided is in a commercial area and I require delivery with a liftgate to lower the pallet onto my driveway or onto the street.',
    surcharge: 100,
  },
  {
    id: 'liftgate_residential',
    label: 'Liftgate delivery - residential area',
    description: 'The delivery address I have provided is in a residential or limited access area and I require delivery with a liftgate to lower the pallet onto my driveway or onto the street in front of my house.',
    surcharge: 150,
  },
];

export function getDeliveryOption(id: unknown): DeliveryOption | undefined {
  return DELIVERY_OPTIONS.find(option => option.id === id);
}

/** True for methods that ship to the customer's address (as opposed to local pickup). */
export function isDeliveryMethod(method?: { type?: string; warehouses?: unknown[] } | null): boolean {
  if (!method) return false;
  return method.type !== 'local_pickup' && !(method.warehouses && method.warehouses.length > 0);
}
