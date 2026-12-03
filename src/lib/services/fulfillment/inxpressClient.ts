import {
  buildAddressUpdate,
  buildDispatchRequest,
  buildDraftShipment,
  buildQuoteRequest,
  buildReviewUpdate,
  buildShipmentDetailsUpdate,
  normalizeQuoteResponse,
  panelsPerPalletFromName,
  parseDispatchResponse,
  type InxpressAddress,
  type InxpressBookingRequest,
  type InxpressCharge,
  type InxpressCityOption,
  type InxpressDispatchResult,
  type InxpressPackageType,
  type InxpressQuoteOption,
  type InxpressSenderOption,
  type InxpressShipmentRequest,
  type RawDispatchResponse,
  type RawQuoteResponse,
} from '@/lib/fulfillment/inxpress';

const DEFAULT_BASE_URL = 'https://uswebship.inxpress.com';
const WEBSHIPX_URL = 'https://uswebshipx.inxpress.com/quote';
// Refresh the JWT a little before it expires so long-running bookings don't fail mid-way
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

export class InxpressError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'InxpressError';
  }
}

export class InxpressConfigError extends InxpressError {}

type CachedToken = { jwt: string; expiresAt: number };
let cachedToken: CachedToken | null = null;

function getConfig() {
  const username = process.env.INXPRESS_USERNAME;
  const password = process.env.INXPRESS_PASSWORD;
  if (!username || !password) {
    throw new InxpressConfigError('InXpress is not configured. Set INXPRESS_USERNAME and INXPRESS_PASSWORD.');
  }
  return { username, password, baseUrl: (process.env.INXPRESS_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '') };
}

function jwtExpiry(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    if (typeof payload.exp === 'number') return payload.exp * 1000;
  } catch {
    // fall through to a conservative default
  }
  return Date.now() + 60 * 60 * 1000;
}

/**
 * WebshipX has no public API: log in through the legacy form (which redirects with a
 * session token), then exchange that token for the JWT the WebshipX app uses.
 */
async function login(): Promise<CachedToken> {
  const { username, password, baseUrl } = getConfig();
  const form = new URLSearchParams({ 'shipperMo[userName]': username, 'shipperMo[password]': password });
  const loginRes = await fetch(`${baseUrl}/imcs_us/login?url=${encodeURIComponent(WEBSHIPX_URL)}`, {
    method: 'POST',
    body: form,
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    cache: 'no-store',
  });
  const location = loginRes.headers.get('location') || '';
  let sessionToken: string | null = null;
  try {
    sessionToken = location ? new URL(location, baseUrl).searchParams.get('token') : null;
  } catch {
    sessionToken = null;
  }
  if (!sessionToken) {
    throw new InxpressError('InXpress login failed. Check INXPRESS_USERNAME and INXPRESS_PASSWORD.', loginRes.status);
  }

  const jwtRes = await fetch(`${baseUrl}/api/v1/jwt-token?lang=en`, {
    headers: { authorization: `Bearer ${encodeURIComponent(sessionToken)}`, accept: 'application/json' },
    cache: 'no-store',
  });
  const jwt = (await jwtRes.text()).trim().replace(/^"|"$/g, '');
  if (!jwtRes.ok || jwt.split('.').length !== 3) {
    throw new InxpressError('InXpress login failed: could not obtain an API token.', jwtRes.status);
  }
  return { jwt, expiresAt: jwtExpiry(jwt) };
}

async function getToken(forceRefresh = false): Promise<string> {
  if (forceRefresh || !cachedToken || cachedToken.expiresAt - TOKEN_REFRESH_MARGIN_MS < Date.now()) {
    cachedToken = await login();
  }
  return cachedToken.jwt;
}

interface ErrorBody {
  success?: boolean;
  errors?: Array<{ message?: string } | string> | null;
  errorMessage?: string[] | null;
  message?: string | null;
  error?: string | null;
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (!body) return fallback;
  // Gateway errors (e.g. 502 Bad Gateway) come back as HTML pages
  if (typeof body === 'string') return /^\s*</.test(body) ? fallback : body.slice(0, 500) || fallback;
  const b = body as ErrorBody;
  const fromErrors = Array.isArray(b.errors)
    ? b.errors.map(e => (typeof e === 'string' ? e : e?.message)).filter(Boolean).join('; ')
    : '';
  const fromErrorMessage = Array.isArray(b.errorMessage) ? b.errorMessage.filter(Boolean).join('; ') : '';
  return fromErrors || fromErrorMessage || b.message || b.error || fallback;
}

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const { baseUrl } = getConfig();
  const jwt = await getToken();
  const url = `${baseUrl}${path}${path.includes('?') ? '&' : '?'}lang=en`;
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });

  if (res.status === 401 && !retried) {
    cachedToken = null;
    return request<T>(method, path, body, true);
  }

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const fallback = res.status >= 500
      ? `InXpress is temporarily unavailable (${[res.status, res.statusText].filter(Boolean).join(' ')}).`
      : `InXpress request failed (${res.status})`;
    throw new InxpressError(extractErrorMessage(parsed, fallback), res.status);
  }
  // v1 endpoints wrap responses and report failures in the body
  if (parsed && typeof parsed === 'object' && (parsed as ErrorBody).success === false) {
    throw new InxpressError(extractErrorMessage(parsed, 'InXpress request failed'), res.status);
  }
  return parsed as T;
}

interface RawAddress {
  companyName?: string;
  contactName?: string;
  address1?: string;
  address2?: string;
  address3?: string;
  city?: string;
  stateCode?: string;
  postalCode?: string;
  countryCode?: string;
  phone?: string;
  email?: string;
}

interface RawPackageType {
  id: number;
  name?: string;
  type?: string;
  commodity?: string;
  length?: number;
  width?: number;
  height?: number;
  weight?: number;
}

interface RawCommodity {
  description?: string;
  classCode?: string;
  nmfcCode?: string;
}

interface Paged<T> {
  content?: T[];
}

interface RawCharge {
  code?: string;
  description?: string;
  chargeAmount?: string | number;
  displayChargeAmount?: string | number;
}

interface RawPostcode {
  cityName: string;
  stateCode: string;
  postalCode: string;
}

function toAddress(raw: RawAddress | null | undefined): InxpressAddress {
  return {
    companyName: raw?.companyName || '',
    contactName: raw?.contactName || '',
    address1: raw?.address1 || '',
    address2: raw?.address2 || '',
    address3: raw?.address3 || '',
    city: raw?.city || '',
    stateCode: raw?.stateCode || '',
    postalCode: raw?.postalCode || '',
    countryCode: raw?.countryCode || 'US',
    phone: raw?.phone || '',
    email: raw?.email || '',
  };
}

export const InxpressClient = {
  /** The account's default sender (the warehouse). */
  async getDefaultSender(): Promise<InxpressAddress> {
    const res = await request<{ defaultOriginAddress?: RawAddress } | null>('GET', '/api/v3/customer/default-addresses');
    if (!res?.defaultOriginAddress) {
      throw new InxpressError('No default sender address is configured in InXpress.');
    }
    return toAddress(res.defaultOriginAddress);
  },

  /** Every address in the WebshipX address book, default sender first. */
  async getAddressBook(): Promise<InxpressSenderOption[]> {
    const res = await request<Paged<RawAddress & { addressBookAddressId?: number; defaultSender?: boolean }> | null>(
      'GET',
      '/api/v3/customer/address?size=10000'
    );
    return (res?.content || [])
      .filter(a => a.addressBookAddressId && a.address1 && (a.countryCode || 'US') === 'US')
      .map(a => ({ id: Number(a.addressBookAddressId), isDefault: !!a.defaultSender, address: toAddress(a) }))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.address.companyName.localeCompare(b.address.companyName));
  },

  /** Custom pallet package types (e.g. "37 SunPlus 445 W Solar Panels") with their class/NMFC. */
  async getPackageTypes(): Promise<InxpressPackageType[]> {
    const [packages, commodities] = await Promise.all([
      request<Paged<RawPackageType> | null>('GET', '/api/v3/customer/package-types?size=10000'),
      request<Paged<RawCommodity> | RawCommodity[] | null>('GET', '/api/v3/customer/commodities?size=10000'),
    ]);
    const commodityList: RawCommodity[] = Array.isArray(commodities) ? commodities : commodities?.content || [];
    const findCommodity = (description: string) =>
      commodityList.find(c => String(c.description || '').trim().toLowerCase() === description.trim().toLowerCase());

    return (packages?.content || [])
      .filter(p => p.type === 'custom' && Number(p.length) > 0 && Number(p.weight) > 0)
      .map(p => {
        const name = String(p.name || '').trim();
        const commodityName = String(p.commodity || p.name || '').trim();
        const commodity = findCommodity(commodityName);
        return {
          id: Number(p.id),
          name,
          commodity: commodityName,
          length: Number(p.length),
          width: Number(p.width),
          height: Number(p.height),
          weight: Number(p.weight),
          classCode: commodity?.classCode || '85',
          nmfcCode: commodity?.nmfcCode || '177010-08',
          panelsPerPallet: panelsPerPalletFromName(name),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  async lookupPostalCode(postalCode: string): Promise<InxpressCityOption[]> {
    const res = await request<{ data?: RawPostcode[] } | null>(
      'GET',
      `/api/v1/postcodelookup?country_code=US&postal_code=${encodeURIComponent(postalCode)}&pagesize=10000`
    );
    return (res?.data || []).map(d => ({
      city: d.cityName,
      stateCode: d.stateCode,
      postalCode: d.postalCode,
    }));
  },

  async getQuotes(sender: InxpressAddress, shipment: InxpressShipmentRequest): Promise<InxpressQuoteOption[]> {
    const res = await request<RawQuoteResponse | null>('POST', '/api/v3/quote/', buildQuoteRequest(sender, shipment));
    if (res?.valid === false) {
      throw new InxpressError(extractErrorMessage(res, 'InXpress could not quote this shipment.'));
    }
    return normalizeQuoteResponse(res);
  },

  /** Same data as the "Tracking" action on the WebshipX History page. */
  async getTracking(shipmentId: string | number): Promise<{ proNumber: string; status: string }> {
    const res = await request<{ proNumber?: string | null; statusEnumName?: string | null } | null>(
      'GET',
      `/api/v3/shipment/${encodeURIComponent(String(shipmentId))}/tracking`
    );
    return {
      proNumber: String(res?.proNumber || '').trim(),
      status: String(res?.statusEnumName || '').trim(),
    };
  },

  /**
   * What InXpress will charge for a shipment (the "Price & Breakout Details" in WebshipX). This can
   * differ from the quote: InXpress sometimes re-prices at dispatch.
   */
  async getShipmentPricing(shipmentId: string | number): Promise<{ price: number; charges: InxpressCharge[] }> {
    const res = await request<{ price?: number | string; accessorialList?: RawCharge[] | null } | null>(
      'GET',
      `/api/v3/shipment/${encodeURIComponent(String(shipmentId))}/pricing`
    );
    const price = Number(res?.price);
    if (!Number.isFinite(price)) throw new InxpressError(`InXpress returned no price for shipment ${shipmentId}.`);
    return {
      price,
      charges: (res?.accessorialList || []).map(c => ({
        code: String(c.code || ''),
        description: String(c.description || ''),
        chargeAmount: String(c.chargeAmount ?? '0.0'),
        displayChargeAmount: String(c.displayChargeAmount ?? '0.00'),
      })),
    };
  },

  /**
   * Walks the same steps as the WebshipX wizard: create the draft shipment, save address,
   * shipment and review details, then dispatch (which books the carrier pickup).
   */
  async bookShipment(sender: InxpressAddress, booking: InxpressBookingRequest): Promise<InxpressDispatchResult> {
    let draft: { id?: number; data?: { id?: number } } | null;
    try {
      draft = await request('POST', '/api/v1/freight-shipment', buildDraftShipment(sender, booking));
    } catch (error) {
      if (error instanceof InxpressError) {
        throw new InxpressError(`${error.message} Nothing was booked, so it is safe to try again.`, error.status);
      }
      throw error;
    }
    const shipmentId = Number(draft?.data?.id ?? draft?.id);
    if (!shipmentId) {
      throw new InxpressError('InXpress did not return a shipment id for the draft shipment.');
    }

    let dispatching = false;
    try {
      await request('PUT', `/api/v1/freight-shipment/${shipmentId}`, buildAddressUpdate(sender, booking.receiver));
      await request('PUT', `/api/v1/freight-shipment/${shipmentId}`, buildShipmentDetailsUpdate(booking));
      await request('PUT', `/api/v1/freight-shipment/${shipmentId}`, buildReviewUpdate(shipmentId, booking));
      dispatching = true;
      const dispatched = await request<RawDispatchResponse | null>(
        'POST',
        '/api/v3/shipment/dispatch',
        buildDispatchRequest(shipmentId, sender, booking)
      );
      return parseDispatchResponse(dispatched, shipmentId);
    } catch (error) {
      if (error instanceof InxpressError) {
        // A server error on dispatch doesn't mean the pickup wasn't booked
        const suffix = dispatching && (error.status ?? 0) >= 500
          ? `InXpress may still have booked shipment ${shipmentId}. Check WebshipX History before booking again.`
          : `(draft shipment ${shipmentId} was left pending in InXpress)`;
        throw new InxpressError(`${error.message} ${suffix}`, error.status);
      }
      throw error;
    }
  },
};

// Exposed for tests
export function __resetInxpressTokenCache() {
  cachedToken = null;
}
