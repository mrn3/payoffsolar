import { describe, expect, it } from 'vitest';
import { inferBrand, isServiceProduct, parseWatts } from '../catalog';
import { CHANNEL_LIMITS, generateListingCopy, htmlToPlainLines, isRenewalDue, suggestAngles } from '../listingCopy';

const panel = {
  name: 'SunPlus 445 Watt Bifacial Solar Panel',
  sku: 'SR4-54HTB-445M',
  slug: 'sunplus-445',
  price: '130.00',
  category_name: 'Solar Panels',
  pallet_quantity: 37,
  pallet_pricing: null,
  description: '<p>N-type TOPCon bifacial module.</p><ul><li>445 W</li><li>25-year warranty</li></ul>',
};

describe('marketing catalog helpers', () => {
  it('excludes order-line placeholder products from marketing feeds', () => {
    expect(isServiceProduct({ sku: 'Shipping' })).toBe(true);
    expect(isServiceProduct({ sku: 'refund' })).toBe(true);
    expect(isServiceProduct({ sku: 'MC4-male-end-100' })).toBe(false);
  });

  it('infers manufacturer brands and falls back to the house brand', () => {
    expect(inferBrand('Canadian Solar 685 Watt Bifacial Solar Panel')).toBe('Canadian Solar');
    expect(inferBrand('Sunpower 435 Watt Solar Panel')).toBe('SunPower');
    expect(inferBrand('EG4 18kPV Hybrid Inverter')).toBe('EG4');
    expect(inferBrand('GridBOSS Breaker Kit - 90A')).toBe('EG4');
    expect(inferBrand('Lightweight Emergency Solar Hub (12V / 15A)')).toBe('Payoff Solar');
    expect(inferBrand('Utah House Bill 340 Plugin Solar Kit - Black Panels')).toBe('Payoff Solar');
  });

  it('parses panel wattage but ignores kit or inverter sizes', () => {
    expect(parseWatts('Boviet 540W Bifacial')).toBe(540);
    expect(parseWatts('SunPlus 445 Watt Bifacial Solar Panel')).toBe(445);
    expect(parseWatts('Tricky 1600 Watt Kit w/ Monitoring')).toBeNull();
  });
});

describe('generateListingCopy', () => {
  it('leads a panel deal listing with the pallet price, totals and $/W', () => {
    const copy = generateListingCopy(panel, { channel: 'facebook_marketplace', angle: 'deal' });

    expect(copy.price).toBe(120);
    expect(copy.title).toBe('SunPlus 445W Bifacial Solar Panel - $120/ea by Pallet');
    expect(copy.description).toContain('($0.27/W)');
    expect(copy.description).toContain('$130 per panel, or $120 per panel by the pallet');
    expect(copy.description).toContain('Full pallet: 37 panels for $4,440 (16.5 kW)');
    expect(copy.description).toContain('• 25-year warranty');
  });

  it('keeps Facebook buyers in Messenger but links KSL buyers to the product page', () => {
    const options = { angle: 'diy' as const, siteUrl: 'https://payoffsolar.com/' };
    const facebook = generateListingCopy(panel, { ...options, channel: 'facebook_marketplace' });
    const ksl = generateListingCopy(panel, { ...options, channel: 'ksl' });

    expect(facebook.description).not.toContain('payoffsolar.com');
    expect(ksl.description).toContain('https://payoffsolar.com/product/sunplus-445');
    expect(facebook.price).toBe(130);
  });

  it('fits long names into the KSL title limit at a word boundary', () => {
    const battery = {
      name: 'EG4 All Weather WallMount Battery | 48V 280Ah | 14.3kWh | Outdoor | Heated UL1973, UL9540A',
      price: 3400,
      category_name: 'Batteries',
    };
    const copy = generateListingCopy(battery, { channel: 'ksl', angle: 'backup' });

    expect(copy.title.length).toBeLessThanOrEqual(CHANNEL_LIMITS.ksl.title);
    expect(copy.title).toBe('EG4 All Weather WallMount Battery 48V 280Ah');
    expect(copy.description.startsWith('14.3 kWh of stored power on your wall.')).toBe(true);
  });

  it('lists bundle components for full kits', () => {
    const kit = {
      name: 'Whole Home Backup Kit',
      price: 12000,
      category_name: 'Kits',
      is_bundle: 1,
      components: [
        { name: 'SunPlus 445 Watt Bifacial Solar Panel', quantity: 37 },
        { name: 'EG4 18kPV Hybrid Inverter', quantity: 1 },
      ],
    };

    expect(suggestAngles(kit)[0]).toBe('backup');
    expect(generateListingCopy(kit, { channel: 'ksl', angle: 'backup' }).description).toContain(
      "What's included:\n• 37 x SunPlus 445 Watt Bifacial Solar Panel\n• 1 x EG4 18kPV Hybrid Inverter"
    );
  });

  it('pitches plug-in kits on bill savings rather than backup', () => {
    expect(suggestAngles({ name: 'Hoymiles Plugin Solar Kit', price: 299, category_name: 'Kits' })).toEqual([
      'savings',
      'diy',
      'deal',
    ]);
  });
});

describe('htmlToPlainLines', () => {
  it('turns paragraphs and list items into separate plain lines', () => {
    expect(htmlToPlainLines('<p>Fast &amp; quiet</p><ul><li>One</li><li>Two</li></ul>')).toEqual([
      'Fast & quiet',
      '• One',
      '• Two',
    ]);
  });
});

describe('isRenewalDue', () => {
  const now = new Date('2026-12-08T12:00:00Z');

  it('flags Marketplace listings after 7 days and KSL after 30', () => {
    expect(isRenewalDue('facebook_marketplace', '2026-12-01T11:00:00Z', now)).toBe(true);
    expect(isRenewalDue('facebook_marketplace', '2026-12-03T12:00:00Z', now)).toBe(false);
    expect(isRenewalDue('ksl', '2026-12-01T11:00:00Z', now)).toBe(false);
    expect(isRenewalDue('ksl', null, now)).toBe(false);
  });
});
