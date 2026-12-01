import { describe, expect, it } from 'vitest';
import {
  buildDispatchRequest,
  buildQuoteRequest,
  DEFAULT_INXPRESS_NOTIFICATIONS,
  getDefaultPickupDate,
  matchPackageType,
  normalizeQuoteResponse,
  freightLinesForPanels,
  parseDispatchResponse,
  pickCityOption,
  type InxpressAddress,
  type InxpressBookingRequest,
  type InxpressQuoteOption,
} from '../inxpress';

const sender: InxpressAddress = {
  companyName: 'American Warehouse Services',
  contactName: 'Fabi',
  address1: '906 S 4400 W',
  address2: '',
  address3: '',
  city: 'SALT LAKE CITY',
  stateCode: 'UT',
  postalCode: '84104',
  countryCode: 'US',
  phone: '8018102900',
  email: 'matt@payoffsolar.com',
};

const quote: InxpressQuoteOption = {
  id: '15406009',
  carrierName: 'ABF Freight.',
  carrierSCAC: 'ABFS',
  carrierLogo: null,
  serviceType: 'LTL',
  serviceDescription: 'Standard',
  serviceLevelCode: 'STND',
  serviceGuaranteedTime: '',
  transitTime: '3',
  price: 639.96,
  charges: [
    { code: 'RES', description: 'Residential delivery', chargeAmount: '0.0', displayChargeAmount: '0.00' },
    { code: 'LNH', description: 'Base Rate', chargeAmount: '639.96', displayChargeAmount: '639.96' },
  ],
  providerId: 2,
  providerQuoteId: 'provider-quote',
  providerQuoteItemId: 'LYVWSN3336',
  tariffId: 128,
  tariffDescription: 'tariff',
  insuranceTermsAndConditionsDocument: null,
  quoteUuid: 'quote-uuid',
};

const booking: InxpressBookingRequest = {
  shipment: {
    destination: { city: 'CHICAGO', stateCode: 'IL', postalCode: '60638' },
    lines: [{
      packageTypeId: 2291,
      packageTypeName: '37 SunPlus 445 W Solar Panels',
      commodity: '37 SunPlus 445 W Solar Panels',
      length: 69, width: 46, height: 49, weight: 2050,
      classCode: '85', nmfcCode: '177010-08',
      pallets: 2,
    }],
    accessorials: ['LIFTGATE_DELIVERY', 'RESIDENTIAL'],
    pickupDate: '2026-11-30',
  },
  quote,
  receiver: { ...sender, companyName: 'Justin Ulloa', contactName: 'Justin Ulloa', address1: '5713 South Central Avenue', city: 'CHICAGO', stateCode: 'IL', postalCode: '60638' },
  readyTime: '11:00',
  closeTime: '16:00',
  reference: 'Order #4a0d3b6c',
  specialInstructions: '',
  notifications: DEFAULT_INXPRESS_NOTIFICATIONS,
};

describe('getDefaultPickupDate', () => {
  it('uses today for a weekday before 3 pm Mountain time', () => {
    // Mon Nov 30 2026, 2:30 pm MST
    expect(getDefaultPickupDate(new Date('2026-11-30T21:30:00Z'))).toBe('2026-11-30');
  });

  it('moves to the next weekday at or after 3 pm', () => {
    expect(getDefaultPickupDate(new Date('2026-11-30T22:00:00Z'))).toBe('2026-12-01');
    // Fri Dec 4 2026, 4 pm MST -> Monday
    expect(getDefaultPickupDate(new Date('2026-12-04T23:00:00Z'))).toBe('2026-12-07');
  });

  it('skips weekends regardless of the time', () => {
    // Sun Nov 29 2026, 8:42 am MST
    expect(getDefaultPickupDate(new Date('2026-11-29T15:42:00Z'))).toBe('2026-11-30');
  });

  it('uses the warehouse date, not UTC, late in the evening', () => {
    // Tue Dec 1 2026 01:00 UTC is still Mon Nov 30, 6 pm MST
    expect(getDefaultPickupDate(new Date('2026-12-01T01:00:00Z'))).toBe('2026-12-01');
  });
});

describe('matchPackageType', () => {
  const packageTypes = [
    { name: '33 Boviet 615 W Solar Panels' },
    { name: '32 Longi 55G W Solar Panels ' },
    { name: '37 SunPlus 445 W Solar Panels' },
    { name: '36 DMEGC 460 W Solar Panels' },
  ];

  it('matches on brand and wattage', () => {
    expect(matchPackageType('SunPlus 445 Watt Bifacial Solar Panel', packageTypes)?.name).toBe('37 SunPlus 445 W Solar Panels');
    expect(matchPackageType('DMEGC 460 Watt Bifacial Solar Panels', packageTypes)?.name).toBe('36 DMEGC 460 W Solar Panels');
  });

  it('does not guess when the wattage differs', () => {
    expect(matchPackageType('Boviet 570 Watt Bifacial Solar Panel', packageTypes)).toBeNull();
    expect(matchPackageType('Longi 550 Watt Solar Panel', packageTypes)).toBeNull();
  });
});

describe('freightLinesForPanels', () => {
  const pkg = {
    id: 2291, name: '37 SunPlus 445 W Solar Panels', commodity: '37 SunPlus 445 W Solar Panels',
    length: 69, width: 46, height: 49, weight: 2050, classCode: '85', nmfcCode: '177010-08', panelsPerPallet: 37,
  };

  it('scales a partial pallet from the full one, keeping the wood pallet fixed and rounding up', () => {
    // (2050 - 70) / 37 * 4 + 70 = 284.05 -> 285 lb; (49 - 6) / 37 * 4 + 6 = 10.65 -> 11 in
    expect(freightLinesForPanels(pkg, { panels: 4 })).toEqual([expect.objectContaining({
      pallets: 1, partial: true, panels: 4, weight: 285, height: 11, length: 69, width: 46,
      commodity: '4 SunPlus 445 W Solar Panels', classCode: '85', nmfcCode: '177010-08',
    })]);
  });

  it('ships full pallets plus one partial pallet for the remainder', () => {
    const lines = freightLinesForPanels(pkg, { panels: 77 });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ pallets: 2, partial: false, weight: 2050, height: 49, commodity: pkg.commodity });
    expect(lines[1]).toMatchObject({ pallets: 1, partial: true, panels: 3, weight: 235, height: 10, commodity: '3 SunPlus 445 W Solar Panels' });
    expect(freightLinesForPanels(pkg, { panels: 74 })).toEqual([expect.objectContaining({ pallets: 2, partial: false })]);
  });

  it('falls back to full pallets when the pallet size is unknown', () => {
    expect(freightLinesForPanels({ ...pkg, panelsPerPallet: null }, { panels: 4, pallets: 3 })).toEqual([
      expect.objectContaining({ pallets: 3, partial: false, weight: 2050 }),
    ]);
  });
});

describe('pickCityOption', () => {
  it("prefers the contact's city when a ZIP covers several", () => {
    const options = [
      { city: 'BEDFORD PARK', stateCode: 'IL', postalCode: '60638' },
      { city: 'CHICAGO', stateCode: 'IL', postalCode: '60638' },
    ];
    expect(pickCityOption(options, 'Chicago', 'IL')?.city).toBe('CHICAGO');
    expect(pickCityOption(options, 'Somewhere Else', 'IL')?.city).toBe('BEDFORD PARK');
  });
});

describe('payload builders', () => {
  it('quotes pallets as plain "Pallet" package types with per-pallet weight', () => {
    const body = buildQuoteRequest(sender, booking.shipment);
    expect(body).toMatchObject({
      originAddressCode: '84104',
      destinationAddressCode: '60638',
      destinationCity: 'CHICAGO',
      pickupDate: '2026-11-30T12:00:00',
      accessorials: ['LIFTGATE_DELIVERY', 'RESIDENTIAL'],
    });
    expect(body.items[0]).toMatchObject({ packageType: 'Pallet', weight: '2050', numberOfUnits: 2, classCode: '85', nmfcCode: '177010-08' });
  });

  it('dispatches with the pickup window, notifications and the draft id', () => {
    const body = buildDispatchRequest(7006489, sender, booking, new Date('2026-11-29T15:57:38Z'));
    expect(body).toMatchObject({
      id: 7006489,
      transactionTime: '2026-11-29 15:57:38',
      pickupDate: '2026-11-30 00:00:00',
      pickupReadyTime: '2026-11-30 11:00:00',
      pickupCloseTime: '2026-11-30 16:00:00',
      price: 639.96,
      providerQuoteItemId: 'LYVWSN3336',
      sendBolToSender: true,
      sendLabelToSender: true,
      sendBolToReceiver: false,
      referenceNumbers: ['Order #4a0d3b6c'],
    });
    expect(body.consigneeAddress).toMatchObject({ companyName: 'Justin Ulloa', address1: '5713 South Central Avenue', residential: false });
    expect(body.freightItems[0].packageType).toBe('Pallet');
    expect(body.accessorialList[0].code).toBe('LNH');
    expect(body.notificationSettings).toContainEqual(
      { shipmentId: 7006489, status: 'DELIVERED', senderEnabled: true, receiverEnabled: true, emails: '' }
    );
  });
});

describe('normalizeQuoteResponse', () => {
  it('keeps priced freight results, cheapest first', () => {
    const options = normalizeQuoteResponse({
      uuid: 'abc',
      items: [
        { id: 1, carrierName: 'SAIA.', price: 800.27, freightResult: true, markupToApply: { freightPricingId: 128 } },
        { id: 2, carrierName: 'ABF Freight.', price: 639.96, freightResult: true },
        { id: 3, carrierName: 'No price', price: 0, freightResult: true },
        { id: 4, carrierName: 'Parcel', price: 10, freightResult: false },
      ],
    });
    expect(options.map(o => o.carrierName)).toEqual(['ABF Freight.', 'SAIA.']);
    expect(options[1]).toMatchObject({ tariffId: 128, quoteUuid: 'abc' });
  });
});

describe('parseDispatchResponse', () => {
  it('reads BOL, PRO and pickup numbers from direct or wrapped responses', () => {
    const issuedBoL = { customerBolNumber: 'BOL1', proNumber: 'PRO1', pickupNumber: 'PU1' };
    expect(parseDispatchResponse({ id: 55, issuedBoL }, 1)).toEqual({ shipmentId: '55', bolNumber: 'BOL1', proNumber: 'PRO1', pickupNumber: 'PU1' });
    expect(parseDispatchResponse({ data: { issuedBoL } }, 9)).toMatchObject({ shipmentId: '9', bolNumber: 'BOL1' });
  });
});
