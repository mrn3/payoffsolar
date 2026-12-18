// Client-safe customer notifications about an order's shipment. The same wording is used for
// the email the app sends and for the text message opened in the Messages app.
import { getCarrierTrackingUrl } from '@/lib/fulfillment/carrierTracking';

export type ShipmentNoticeKind = 'placed' | 'shipped';

export interface ShipmentNoticeInput {
  kind: ShipmentNoticeKind;
  customerName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
}

export interface ShipmentNotice {
  subject: string;
  text: string;
}

const SIGNATURE = 'Matt, Payoff Solar';

function firstName(name?: string | null): string {
  return (name || '').trim().split(/\s+/)[0] || '';
}

export function buildShipmentNotice(input: ShipmentNoticeInput): ShipmentNotice {
  const greeting = firstName(input.customerName) ? `Hi ${firstName(input.customerName)},` : 'Hi,';

  if (input.kind === 'placed') {
    return {
      subject: 'Your Payoff Solar order has been placed',
      text: `${greeting} your Payoff Solar order has been placed and is being prepared to ship. I'll send your tracking number as soon as it ships. - ${SIGNATURE}`,
    };
  }

  const trackingNumber = (input.trackingNumber || '').trim();
  if (!trackingNumber) throw new Error('A tracking number is required to send shipping details');
  const carrier = (input.carrier || '').trim();
  const url = getCarrierTrackingUrl(carrier, trackingNumber);
  const carrierText = carrier ? `${carrier} ` : '';
  return {
    subject: `Your Payoff Solar order has shipped${carrier ? ` (${carrier})` : ''}`,
    text: `${greeting} your Payoff Solar order has shipped! ${carrierText}tracking number: ${trackingNumber}.${
      url ? ` Track it here: ${url}` : ''
    } - ${SIGNATURE}`,
  };
}

/**
 * Link that opens the Messages app with the text filled in, so it sends from your own phone
 * number. Apple devices separate the body with "&", other platforms with "?".
 */
export function buildSmsHref(phone: string, body: string, apple: boolean): string {
  const digits = phone.replace(/[^\d+]/g, '');
  const number = digits.startsWith('+') ? digits : digits.length === 10 ? `+1${digits}` : digits;
  return `sms:${number}${apple ? '&' : '?'}body=${encodeURIComponent(body)}`;
}
