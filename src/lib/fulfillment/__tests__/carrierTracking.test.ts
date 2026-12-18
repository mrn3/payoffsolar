import { describe, expect, it } from 'vitest';
import { getCarrierTrackingUrl, normalizeCarrierName, detectCarrierFromTrackingNumber, extractTrackingNumber } from '../carrierTracking';

describe('getCarrierTrackingUrl', () => {
  it.each([
    ['ABF Freight.', '123', 'https://view.arcb.com/nlo/tools/tracking/123'],
    ['XPO.', '147458010', 'https://ext-web.ltl-xpo.com/public-app/shipments?referenceNumber=147458010'],
    ['Tforce Freight ', '371708256', 'https://www.tforcefreight.com/ltl/apps/Tracking?proNumbers=371708256'],
    ['FedEx Freight Economy', '9', 'https://www.fedexfreight.com/fedextrack/?trknbr=9'],
    ['North Park Transportation', '9', 'https://nopk.com/portal/account/shipments?query=9'],
    ['Forward Air-', '9', 'https://www.forwardair.com/tracking?numbers=9'],
    ['Cross Country Freight Solutions', '9', 'https://auth.ccfs.com/track/detail/9'],
    ['R & L.', '9', 'https://www2.rlcarriers.com/freight/shipping/shipment-tracing?docType=PRO&source=web&pro=9'],
    ['AAA Cooper.', '411310444', 'https://www.aaacooper.com/pwb/Transit/ProTrackResults.aspx?AllAccounts=true&ProNum=411310444'],
    ['Central Transport', '9', 'https://www.centraltransport.com/tools/shipment-status?pro=9'],
    ['Total Transportation', '9', 'https://www.total-transportation.com/trackandtrace'],
    ['SAIA.', '121913741600', 'https://saia.com/track/details;pro=121913741600'],
    ['Averitt Express', '9', 'https://tools.averitt.com/tracking/trackLTLById?trackPro=9'],
    ['Old Dominion Freight Line.', '59749398042', 'https://www.odfl.com/us/en/tools/trace-track-ltl-freight.html?proNumbers=59749398042'],
    ['ODFL', '9', 'https://www.odfl.com/us/en/tools/trace-track-ltl-freight.html?proNumbers=9'],
    ['WARP', 'S-123456', 'https://tracking.wearewarp.com/S-123456'],
    ['We Are Warp.', '9', 'https://tracking.wearewarp.com/9'],
  ])('%s', (carrier, pro, url) => {
    expect(getCarrierTrackingUrl(carrier, pro)).toBe(url);
  });

  it('needs both a known carrier and a PRO number', () => {
    expect(getCarrierTrackingUrl('Unknown Freight Co.', '123')).toBeNull();
    expect(getCarrierTrackingUrl('Saia', '  ')).toBeNull();
    expect(getCarrierTrackingUrl('', '123')).toBeNull();
  });

  it('trims and URL-encodes the PRO number', () => {
    expect(getCarrierTrackingUrl('XPO', ' 12 34 ')).toBe('https://ext-web.ltl-xpo.com/public-app/shipments?referenceNumber=12%2034');
  });
});

describe('normalizeCarrierName', () => {
  it('maps InXpress carrier names to the canonical name, or strips trailing dots', () => {
    expect(normalizeCarrierName('SAIA.')).toBe('Saia');
    expect(normalizeCarrierName('Tforce Freight ')).toBe('TForce');
    expect(normalizeCarrierName('Old Dominion Freight Line.')).toBe('Old Dominion');
    expect(normalizeCarrierName('Unknown Freight Co.')).toBe('Unknown Freight Co');
  });
});

describe('parcel tracking numbers', () => {
  it('links UPS and USPS tracking numbers to the carrier site', () => {
    expect(getCarrierTrackingUrl('UPS', '1Z2E1G730301807987')).toBe('https://www.ups.com/track?tracknum=1Z2E1G730301807987');
    expect(getCarrierTrackingUrl('USPS', '9400111899223197428490')).toBe(
      'https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899223197428490'
    );
  });

  it('recognizes the carrier from the tracking number format', () => {
    expect(detectCarrierFromTrackingNumber(' 1z2e1g730301807987 ')).toBe('UPS');
    expect(detectCarrierFromTrackingNumber('9400111899223197428490')).toBe('USPS');
    expect(detectCarrierFromTrackingNumber('121913741600')).toBeNull();
  });

  it('pulls the tracking number out of a pasted shipping email', () => {
    const email = 'Your order #3349 is on the way!\nUPS tracking number: 1Z2E1G730301807987\nArrives Dec 22';
    expect(extractTrackingNumber(email)).toEqual({ carrier: 'UPS', trackingNumber: '1Z2E1G730301807987' });
    expect(extractTrackingNumber('Saia PRO 121913741600')).toBeNull();
  });
});
