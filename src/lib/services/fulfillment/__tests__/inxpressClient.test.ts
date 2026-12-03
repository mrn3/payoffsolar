// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InxpressClient, InxpressError, __resetInxpressTokenCache } from '../inxpressClient';
import { DEFAULT_INXPRESS_NOTIFICATIONS, type InxpressAddress, type InxpressBookingRequest } from '@/lib/fulfillment/inxpress';

const address: InxpressAddress = {
  companyName: 'A', contactName: 'A', address1: '1 Main', address2: '', address3: '',
  city: 'CHICAGO', stateCode: 'IL', postalCode: '60638', countryCode: 'US', phone: '7087057221', email: 'a@example.test',
};

const booking: InxpressBookingRequest = {
  shipment: {
    destination: { city: 'CHICAGO', stateCode: 'IL', postalCode: '60638' },
    lines: [{ packageTypeId: 1, packageTypeName: 'P', commodity: 'P', length: 1, width: 1, height: 1, weight: 1, classCode: '85', nmfcCode: 'x', pallets: 1 }],
    accessorials: [],
    pickupDate: '2026-11-30',
  },
  quote: {
    id: '1', carrierName: 'ABF', carrierSCAC: 'ABFS', carrierLogo: null, serviceType: 'LTL', serviceDescription: 'Standard',
    serviceLevelCode: 'STND', serviceGuaranteedTime: '', transitTime: '3', price: 100, charges: [], providerId: 2,
    providerQuoteId: 'q', providerQuoteItemId: 'qi', tariffId: 128, tariffDescription: '-', insuranceTermsAndConditionsDocument: null, quoteUuid: 'u',
  },
  receiver: address,
  readyTime: '11:00',
  closeTime: '16:00',
  reference: '',
  specialInstructions: '',
  notifications: DEFAULT_INXPRESS_NOTIFICATIONS,
};

// exp far in the future so the cached token is reused
const jwt = `h.${Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url')}.s`;

type Call = { method: string; url: string; body?: string };

function mockInxpress(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body instanceof URLSearchParams ? init.body.toString() : typeof init.body === 'string' ? init.body : undefined;
    const call = { method: init.method || 'GET', url: String(url), body };
    calls.push(call);
    if (call.url.includes('/imcs_us/login')) {
      return new Response(null, { status: 302, headers: { location: 'https://uswebshipx.inxpress.com/quote?token=abc%2B1' } });
    }
    if (call.url.includes('/api/v1/jwt-token')) return new Response(jwt);
    const key = `${call.method} ${new URL(call.url).pathname}`;
    const handler = Object.entries(handlers)
      .sort(([a], [b]) => b.length - a.length)
      .find(([pattern]) => key.startsWith(pattern))?.[1];
    if (!handler) throw new Error(`Unexpected request ${key}`);
    return handler(call);
  }));
  return calls;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const path = (call: Call) => `${call.method} ${new URL(call.url).pathname}`;

describe('InxpressClient.bookShipment', () => {
  beforeEach(() => {
    process.env.INXPRESS_USERNAME = 'user';
    process.env.INXPRESS_PASSWORD = 'pass';
    __resetInxpressTokenCache();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('logs in, walks the wizard steps on the draft, then dispatches', async () => {
    const calls = mockInxpress({
      'POST /api/v1/freight-shipment': () => json({ success: true, data: { id: 7006489 } }),
      'PUT /api/v1/freight-shipment/7006489': () => json({ success: true, data: { id: 7006489 } }),
      'POST /api/v3/shipment/dispatch': () => json({ id: 7006489, issuedBoL: { customerBolNumber: 'BOL1', proNumber: 'PRO1', pickupNumber: 'PU1' } }),
    });

    const result = await InxpressClient.bookShipment(address, booking);

    expect(result).toEqual({ shipmentId: '7006489', bolNumber: 'BOL1', proNumber: 'PRO1', pickupNumber: 'PU1' });
    expect(calls[0].body).toBe('shipperMo%5BuserName%5D=user&shipperMo%5Bpassword%5D=pass');
    expect(calls.slice(2).map(path)).toEqual([
      'POST /api/v1/freight-shipment',
      'PUT /api/v1/freight-shipment/7006489',
      'PUT /api/v1/freight-shipment/7006489',
      'PUT /api/v1/freight-shipment/7006489',
      'POST /api/v3/shipment/dispatch',
    ]);
    expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ id: 7006489, pickupReadyTime: '2026-11-30 11:00:00' });
  });

  it('never dispatches when an earlier step fails', async () => {
    const calls = mockInxpress({
      'POST /api/v1/freight-shipment': () => json({ success: true, data: { id: 42 } }),
      'PUT /api/v1/freight-shipment/42': () => json({ success: false, errors: [{ message: 'Invalid address' }] }),
      'POST /api/v3/shipment/dispatch': () => json({}),
    });

    const error = await InxpressClient.bookShipment(address, booking).catch(e => e);
    expect(error).toBeInstanceOf(InxpressError);
    expect(error.message).toMatch(/Invalid address.*draft shipment 42/);
    expect(calls.some(c => c.url.includes('/shipment/dispatch'))).toBe(false);
  });

  it('reports a gateway error page on the draft step as a readable, nothing-booked error', async () => {
    const calls = mockInxpress({
      'POST /api/v1/freight-shipment': () => new Response(
        '<html> <head><title>502 Bad Gateway</title></head> <body></body> </html>',
        { status: 502, statusText: 'Bad Gateway' }
      ),
    });

    const error = await InxpressClient.bookShipment(address, booking).catch(e => e);
    expect(error.message).toBe('InXpress is temporarily unavailable (502 Bad Gateway). Nothing was booked, so it is safe to try again.');
    expect(calls.some(c => c.url.includes('/shipment/dispatch'))).toBe(false);
  });

  it('warns that the pickup may be booked when dispatch itself hits a server error', async () => {
    mockInxpress({
      'POST /api/v1/freight-shipment': () => json({ success: true, data: { id: 42 } }),
      'PUT /api/v1/freight-shipment/42': () => json({ success: true }),
      'POST /api/v3/shipment/dispatch': () => new Response('<html>504 Gateway Time-out</html>', { status: 504 }),
    });

    const error = await InxpressClient.bookShipment(address, booking).catch(e => e);
    expect(error.message).toBe(
      'InXpress is temporarily unavailable (504). ' +
      'InXpress may still have booked shipment 42. Check WebshipX History before booking again.'
    );
  });
});

describe('InxpressClient.getAddressBook', () => {
  beforeEach(() => __resetInxpressTokenCache());
  afterEach(() => vi.unstubAllGlobals());

  it('lists address book entries with the default sender first', async () => {
    const entry = (id: number, companyName: string, defaultSender: boolean, extra = {}) =>
      ({ addressBookAddressId: id, companyName, address1: '1 Main', city: 'SALT LAKE CITY', stateCode: 'UT', postalCode: '84104', countryCode: 'US', defaultSender, ...extra });
    mockInxpress({
      'GET /api/v3/customer/address': () =>
        json({ content: [entry(1, 'Solar Wholesale', false), entry(2, 'American Warehouse Services', true), entry(3, 'No Street', false, { address1: '' })] }),
    });

    const book = await InxpressClient.getAddressBook();

    expect(book.map(b => [b.id, b.isDefault, b.address.companyName])).toEqual([
      [2, true, 'American Warehouse Services'],
      [1, false, 'Solar Wholesale'],
    ]);
  });
});
