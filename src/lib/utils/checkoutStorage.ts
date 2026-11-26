// Browser storage for the product-page shipping estimate and the in-progress checkout form

export interface ShippingLocation {
  city: string;
  state: string;
  zip: string;
}

export interface SavedCheckoutForm<T> {
  data: T;
  updatedAt: number;
}

// The estimate location is low-sensitivity, so it's remembered across visits like the cart
const SHIPPING_LOCATION_KEY = 'payoffsolar-shipping-location';
// Contact details stay in the current tab only and are cleared after payment
const CHECKOUT_FORM_KEY = 'payoffsolar-checkout-form';

function read<T>(storage: () => Storage, key: string): T | null {
  try {
    const raw = storage().getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: unknown) {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode, quota); persistence is best-effort
  }
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

export function loadShippingLocation(): (ShippingLocation & { updatedAt: number }) | null {
  if (typeof window === 'undefined') return null;
  const saved = read<ShippingLocation & { updatedAt: number }>(local, SHIPPING_LOCATION_KEY);
  if (!saved || typeof saved !== 'object') return null;
  return {
    city: String(saved.city || ''),
    state: String(saved.state || ''),
    zip: String(saved.zip || ''),
    updatedAt: Number(saved.updatedAt) || 0,
  };
}

export function saveShippingLocation(location: ShippingLocation) {
  if (typeof window === 'undefined') return;
  write(local, SHIPPING_LOCATION_KEY, { ...location, updatedAt: Date.now() });
}

export function loadCheckoutForm<T extends object>(): SavedCheckoutForm<T> | null {
  if (typeof window === 'undefined') return null;
  const saved = read<SavedCheckoutForm<T>>(session, CHECKOUT_FORM_KEY);
  return saved && typeof saved.data === 'object' && saved.data ? saved : null;
}

export function saveCheckoutForm<T extends object>(data: T) {
  if (typeof window === 'undefined') return;
  write(session, CHECKOUT_FORM_KEY, { data, updatedAt: Date.now() });
}

export function clearCheckoutForm() {
  if (typeof window === 'undefined') return;
  try {
    session().removeItem(CHECKOUT_FORM_KEY);
  } catch {
    // ignore
  }
}

/**
 * Initial checkout form values: the saved form for this tab, with the city/state/ZIP
 * from a newer product-page shipping estimate applied on top.
 */
export function restoreCheckoutForm<T extends ShippingLocation>(defaults: T): T {
  const saved = loadCheckoutForm<Partial<T>>();
  const location = loadShippingLocation();
  let data: T = saved ? { ...defaults, ...saved.data } : defaults;
  if (location && (!saved || location.updatedAt > saved.updatedAt)) {
    data = {
      ...data,
      ...(location.city && { city: location.city }),
      ...(location.state && { state: location.state }),
      ...(location.zip && { zip: location.zip }),
    };
  }
  return data;
}
