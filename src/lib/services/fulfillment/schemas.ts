import { z } from 'zod';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const timeString = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm');

export const shipmentInputSchema = z.object({
  destination: z.object({
    city: z.string().min(1),
    stateCode: z.string().min(2),
    postalCode: z.string().regex(/^\d{5}$/, 'Enter a 5-digit ZIP code'),
  }),
  lines: z
    .array(
      z.object({
        packageTypeId: z.coerce.number().int().positive(),
        panels: z.coerce.number().int().min(0).max(1500).optional(),
        pallets: z.coerce.number().int().min(1).max(30).optional(),
        label: z.string().optional(),
      })
    )
    .min(1, 'Add at least one pallet to ship'),
  accessorials: z.array(z.enum(['LIFTGATE_DELIVERY', 'RESIDENTIAL', 'LIFTGATE_PICKUP'])).default([]),
  pickupDate: dateString,
  senderId: z.coerce.number().int().positive().optional(),
});

const addressSchema = z.object({
  companyName: z.string().default(''),
  contactName: z.string().min(1, 'Receiver contact name is required'),
  address1: z.string().min(1, 'Receiver address is required'),
  address2: z.string().default(''),
  address3: z.string().default(''),
  city: z.string().default(''),
  stateCode: z.string().default(''),
  postalCode: z.string().default(''),
  countryCode: z.string().default('US'),
  phone: z.string().min(7, 'Receiver phone is required'),
  email: z.string().email('Receiver email is invalid'),
});

const chargeSchema = z.object({
  code: z.string(),
  description: z.string(),
  chargeAmount: z.string(),
  displayChargeAmount: z.string(),
});

const quoteSchema = z.object({
  id: z.string(),
  carrierName: z.string().min(1),
  carrierSCAC: z.string(),
  carrierLogo: z.string().nullable(),
  serviceType: z.string(),
  serviceDescription: z.string(),
  serviceLevelCode: z.string(),
  serviceGuaranteedTime: z.string(),
  transitTime: z.string(),
  price: z.number().positive(),
  charges: z.array(chargeSchema),
  providerId: z.number(),
  providerQuoteId: z.string().min(1),
  providerQuoteItemId: z.string().min(1),
  tariffId: z.number(),
  tariffDescription: z.string(),
  insuranceTermsAndConditionsDocument: z.string().nullable(),
  quoteUuid: z.string(),
});

const notifyPair = z.object({ sender: z.boolean(), receiver: z.boolean() });

export const bookingInputSchema = z.object({
  shipment: shipmentInputSchema,
  quote: quoteSchema,
  receiver: addressSchema,
  readyTime: timeString,
  closeTime: timeString,
  reference: z.string().max(100).default(''),
  specialInstructions: z.string().max(500).default(''),
  notifications: z.object({
    pickedUp: notifyPair,
    inTransit: notifyPair,
    delivered: notifyPair,
    emailDocumentsToSender: z.boolean(),
    emailDocumentsToReceiver: z.boolean(),
  }),
});

export function formatZodError(error: z.ZodError): string {
  return error.issues.map(issue => issue.message).join('; ');
}
