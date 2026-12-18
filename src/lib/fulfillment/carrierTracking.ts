// Client-safe carrier tracking links, so the order page can update the link as the PRO or
// parcel tracking number is typed.

export interface FreightCarrier {
  name: string;
  match: RegExp;
  trackingUrl: (pro: string) => string;
}

export const FREIGHT_CARRIERS: FreightCarrier[] = [
  { name: 'ABF', match: /\babf\b|\barcb\b/i, trackingUrl: pro => `https://view.arcb.com/nlo/tools/tracking/${pro}` },
  { name: 'XPO', match: /\bxpo\b/i, trackingUrl: pro => `https://ext-web.ltl-xpo.com/public-app/shipments?referenceNumber=${pro}` },
  { name: 'TForce', match: /\bt\s*-?\s*force\b/i, trackingUrl: pro => `https://www.tforcefreight.com/ltl/apps/Tracking?proNumbers=${pro}` },
  { name: 'FedEx', match: /\bfed\s*ex\b/i, trackingUrl: pro => `https://www.fedexfreight.com/fedextrack/?trknbr=${pro}` },
  { name: 'North Park Transportation', match: /\bnorth\s*park\b|\bnopk\b/i, trackingUrl: pro => `https://nopk.com/portal/account/shipments?query=${pro}` },
  { name: 'Forward Air', match: /\bforward\s*air\b/i, trackingUrl: pro => `https://www.forwardair.com/tracking?numbers=${pro}` },
  { name: 'Cross Country Freight Service', match: /\bcross\s*country\b|\bccfs\b/i, trackingUrl: pro => `https://auth.ccfs.com/track/detail/${pro}` },
  { name: 'R&L', match: /\br\s*(&|\+|and)\s*l\b|\brl\s*carriers\b|^rl$/i, trackingUrl: pro => `https://www2.rlcarriers.com/freight/shipping/shipment-tracing?docType=PRO&source=web&pro=${pro}` },
  { name: 'AAA Cooper', match: /\baaa\s*cooper\b/i, trackingUrl: pro => `https://www.aaacooper.com/pwb/Transit/ProTrackResults.aspx?AllAccounts=true&ProNum=${pro}` },
  { name: 'Central Transport', match: /\bcentral\s*transport\b/i, trackingUrl: pro => `https://www.centraltransport.com/tools/shipment-status?pro=${pro}` },
  // Total Transportation's tracker doesn't take the PRO in the URL
  { name: 'Total Transport', match: /\btotal\s*transport/i, trackingUrl: () => 'https://www.total-transportation.com/trackandtrace' },
  { name: 'Saia', match: /\bsaia\b/i, trackingUrl: pro => `https://saia.com/track/details;pro=${pro}` },
  { name: 'Averitt', match: /\baveritt\b/i, trackingUrl: pro => `https://tools.averitt.com/tracking/trackLTLById?trackPro=${pro}` },
  { name: 'Old Dominion', match: /\bold\s*dominion\b|\bodfl\b/i, trackingUrl: pro => `https://www.odfl.com/us/en/tools/trace-track-ltl-freight.html?proNumbers=${pro}` },
  { name: 'WARP', match: /\b(we\s*are\s*)?warp\b/i, trackingUrl: pro => `https://tracking.wearewarp.com/${pro}` },
  // Parcel carriers (drop-shipped orders such as ware.solar)
  { name: 'UPS', match: /\bups\b/i, trackingUrl: num => `https://www.ups.com/track?tracknum=${num}` },
  { name: 'USPS', match: /\busps\b|\bpostal\s*service\b/i, trackingUrl: num => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${num}` },
];

// Parcel tracking numbers whose format identifies the carrier.
const TRACKING_NUMBER_PATTERNS: Array<{ carrier: string; pattern: RegExp }> = [
  { carrier: 'UPS', pattern: /\b1Z[0-9A-Z]{16}\b/i },
  { carrier: 'USPS', pattern: /\b9[1-5]\d{18,20}\b/ },
];

/** Carrier implied by a parcel tracking number (e.g. "1Z…" is UPS), or null when it can't be told. */
export function detectCarrierFromTrackingNumber(trackingNumber?: string | null): string | null {
  const value = (trackingNumber || '').replace(/\s+/g, '').toUpperCase();
  const found = extractTrackingNumber(value);
  return found && found.trackingNumber === value ? found.carrier : null;
}

/**
 * Pulls a parcel tracking number out of pasted text, such as a shipping confirmation email.
 * Returns null when the text has no recognizable tracking number.
 */
export function extractTrackingNumber(text?: string | null): { carrier: string; trackingNumber: string } | null {
  const value = text || '';
  for (const { carrier, pattern } of TRACKING_NUMBER_PATTERNS) {
    const match = value.match(pattern);
    if (match) return { carrier, trackingNumber: match[0].toUpperCase() };
  }
  return null;
}

export function findFreightCarrier(name?: string | null): FreightCarrier | null {
  const value = (name || '').trim();
  if (!value) return null;
  return FREIGHT_CARRIERS.find(c => c.match.test(value)) || null;
}

/** Carrier names from InXpress look like "SAIA." or "Tforce Freight "; store the canonical name when known. */
export function normalizeCarrierName(name?: string | null): string {
  const value = (name || '').trim();
  return findFreightCarrier(value)?.name || value.replace(/\.+$/, '').trim();
}

export function normalizeProNumber(pro?: string | null): string {
  return (pro || '').trim();
}

export function getCarrierTrackingUrl(carrier?: string | null, pro?: string | null): string | null {
  const proNumber = normalizeProNumber(pro);
  const match = findFreightCarrier(carrier);
  if (!match || !proNumber) return null;
  return match.trackingUrl(encodeURIComponent(proNumber));
}
