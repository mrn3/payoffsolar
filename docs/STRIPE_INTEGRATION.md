# Stripe Payment Integration

## Overview

The Stripe payment integration has been implemented for the checkout process. This document explains how to configure and test the payment system.

## Implementation Details

### Components Added

1. **PaymentForm Component** (`src/components/checkout/PaymentForm.tsx`)
   - Handles Stripe Elements integration
   - Processes payment confirmation
   - Validates customer information
   - Creates orders upon successful payment

2. **Updated Checkout Page** (`src/app/(public)/checkout/page.tsx`)
   - Integrated Stripe Elements provider
   - Added form validation with error display
   - Removed placeholder payment section

### Features Implemented

- **Stripe Elements Integration**: Secure card input using Stripe's hosted elements
- **Payment Intent Creation**: Server-side payment intent creation with proper metadata
- **Current Checkout Prices**: Checkout refreshes saved cart prices and tax rates from the catalog. The server independently reloads current product prices, tax rates, and validated affiliate discounts before creating a payment intent; saved cart prices are not price guarantees.
- **Form Validation**: Client-side validation with error display for required fields
- **Order Creation**: Automatic order creation upon successful payment
- **Google Analytics Tracking**: Purchase tracking integration
- **Affiliate Code Support**: Discount application during payment
- **Error Handling**: Comprehensive error handling for payment failures

## Configuration

### 1. Stripe API Keys

Update your `.env.local` file with your actual Stripe keys:

```bash
# Stripe Test Keys (for development)
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_your_actual_test_key_here
STRIPE_SECRET_KEY=sk_test_your_actual_test_key_here
STRIPE_WEBHOOK_SECRET=whsec_your_actual_webhook_secret_here
```

### 2. Getting Stripe Keys

1. Sign up for a Stripe account at https://stripe.com
2. Go to Developers > API keys in your Stripe dashboard
3. Copy your test keys (they start with `pk_test_` and `sk_test_`)
4. For webhooks, create an endpoint and copy the webhook secret

### 3. Test Cards

Use these test card numbers for testing:

- **Successful payment**: `4242 4242 4242 4242`
- **Declined payment**: `4000 0000 0000 0002`
- **Requires authentication**: `4000 0025 0000 3155`
- **Insufficient funds**: `4000 0000 0000 9995`

Use any future expiry date, any 3-digit CVC, and any ZIP code.

## Testing the Integration

1. **Start the development server**:
   ```bash
   yarn dev
   ```

2. **Add products to cart**:
   - Go to `/products`
   - Add items to your cart

3. **Go through checkout**:
   - Navigate to `/checkout`
   - Fill in customer information
   - Enter test card details
   - Complete the payment

4. **Verify success**:
   - Check the success page
   - Verify order creation in admin panel
   - Check Stripe dashboard for payment

## API Endpoints

### Payment Intent Creation
- **Endpoint**: `POST /api/stripe/payment-intent`
- **Purpose**: Creates a payment intent with order details
- **Includes**: Tax calculation, shipping, affiliate discounts
- **Pricing**: Product IDs and quantities identify the purchase. Prices and tax rates are loaded from the database, and the response includes the current items, affiliate discount, and total. If pricing changes after checkout loads, the payment form updates the cart and requires the customer to review the new total and submit again before confirming payment.

### Webhook Handler
- **Endpoint**: `POST /api/stripe/webhook`
- **Purpose**: Handles Stripe webhook events
- **Events**: Payment success, failure, etc.

### Order Creation
- **Endpoint**: `POST /api/orders/public`
- **Purpose**: Creates order record after successful payment
- **Includes**: Customer info, items, payment details
- **Order Prices**: Both this endpoint and the webhook use the same atomic order-creation flow. Order lines use discounted payment-time prices; shipping and tax are separate line items. Older pre-discount snapshots are allocated to the discounted subtotal in cents, splitting a product line if necessary to preserve the exact amount.
- **Internal Costs**: Shipped orders omit the Joseph Yokshas delivery default and record Shipping and the actual Stripe balance-transaction fee. Material and warehouse defaults are preserved; Matt Profit is the remainder after all other costs. Pickup orders retain their non-shipping defaults.
- **Payments**: A Stripe payment records the full amount charged on the payment date, leaving a zero balance. Checkout processing fees are internal costs, not invoice surcharges.
- **Retries**: Order, items, costs, payment, and affiliate usage are committed together. The unique Stripe payment ID prevents duplicate orders when the webhook and backup endpoint race. Missing actual Stripe fee data or database failures return an error so Stripe retries; no estimated fee is substituted.
- **Database prerequisite**: Existing databases must have the payment Stripe ID and its unique index from `migrations/add_invoice_card_payments.sql` (already included in the current schema). Existing manually corrected orders are not changed automatically.

### Invoice Card Payments
- **Endpoint**: `GET /api/orders/[id]/invoice/pay` starts a Stripe Checkout for the balance plus a 3% customer Fee. `?deposit=5|10|20` charges that percentage of the invoice total (plus the 3% Fee) instead, capped at the remaining balance; other values are rejected.
- **Webhook**: Records the payment and Fee line, adds Stripe's actual processing fee to the order's `Stripe Fee` cost item, and sets the order to `Paid` once the balance is covered (orders already `Complete` keep their status). Everything is committed in one transaction; if Stripe hasn't reported the fee yet, the webhook returns an error so Stripe retries.
- **Payment app links**: The invoice links Venmo and Cash App with the remaining balance prefilled (no card fee), PayPal to its Send page (an email address can't be prefilled), and Apple Cash via Messages. Zelle has no web payment link, so its email and phone are unchanged.

### Testing Saved Carts

1. Add a product to the cart, then change its price in the admin panel.
2. Open checkout and verify that the order summary and payment button show the new price, with quantities preserved.
3. Change the price again while checkout remains open, then submit payment. Verify that the cart updates and asks for review without confirming a charge.
4. Submit again and verify that Stripe, the order lines, and the order confirmation use the updated prices.
5. Repeat with a price decrease, an affiliate discount, and a product that becomes inactive.

## Security Features

- **PCI Compliance**: Stripe handles all card data
- **Server-side Validation**: Payment verification on server
- **Secure Metadata**: Order details stored in payment intent metadata
- **Error Handling**: Graceful error handling for failed payments

## Troubleshooting

### Common Issues

1. **"Stripe has not loaded yet"**
   - Check that publishable key is set correctly
   - Verify internet connection

2. **"Payment intent creation failed"**
   - Check server logs for detailed error
   - Verify secret key is correct

3. **"Invalid card number"**
   - Use test card numbers listed above
   - Check card number format

### Debug Steps

1. Check browser console for JavaScript errors
2. Check server logs for API errors
3. Verify Stripe dashboard for payment attempts
4. Test with different browsers/devices

## Next Steps

1. **Production Setup**:
   - Replace test keys with live keys
   - Set up webhook endpoints
   - Configure domain verification

2. **Enhanced Features**:
   - Add saved payment methods
   - Implement subscription billing
   - Add refund functionality

3. **Testing**:
   - Comprehensive payment testing
   - Error scenario testing
   - Mobile device testing
