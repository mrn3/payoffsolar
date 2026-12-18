# ware.solar drop-ship fulfillment

Plug-in microinverters and smart meters (APsystems EZ1 and smart meter, EcoFlow
Stream, NEP BDM-1200-LV and BDNZ-WiFi-2, Hoymiles 360) ship straight from
ware.solar to the customer. The app builds the ware.solar checkout for you and
sends the customer a direct carrier tracking link instead of the Shop app.

## Placing the order

1. Open the order, click **Fulfill Order**, and choose **ware.solar**.
2. **What to order:** kits are expanded into their components, and products
   bought from ware.solar show their promo code. Products sold elsewhere (panels,
   shipping lines) are skipped. To buy a new product from ware.solar, click
   **Buy from ware.solar** and paste its ware.solar link and promo code. The
   mapping is saved for future orders. Links without `?variant=` are resolved
   automatically for single-option products.
3. **Ship to:** the customer's address from their contact. Edit it if needed.
4. **Open ware.solar checkout** opens a Shopify cart link with the cart, every
   promo code, matt@payoffsolar.com as the email, and the shipping address
   already filled in. Paste the phone number if checkout asks for it.
   - Check that "Ship to" shows the customer. If you're signed in to Shop it can
     swap in your own saved address.
   - Pay with Apple Pay in **Safari** (Touch ID, no phone scan) or with a card
     your browser or password manager fills in. Cards are never stored in this app.
5. Enter the ware.solar **order number**, **total paid** and the **shipping** part
   of it, then **Save ware.solar order**. The items go on *Max Pia Materials* and
   the shipping on *Shipping* (replacing the checkout estimates on the first
   shipment, adding to them after that), and *Matt Profit* is rebalanced.
6. Optionally let the customer know it's ordered: **Text from my phone** opens
   Messages with the text written, and **Email** sends it from the app.

## Sending tracking

When ware.solar emails the shipping confirmation, paste the tracking number (or
the whole email) into the order's **Tracking** card. UPS (`1Z…`) and USPS numbers
are recognized automatically. Save, then use **Text from my phone** or **Email
tracking**. Both include the direct UPS/USPS tracking link.

Texts open in your Messages app and send from your own number, because texts
sent through AWS from the app don't reach customers.

## Setup

Checkout links use Shopify's documented
[cart permalinks](https://shopify.dev/docs/apps/build/checkout/create-cart-permalinks),
so no scraping or browser automation is involved. The `supplier_products` table
maps catalog products to ware.solar variants and promo codes. Seed the initial
mappings once per database (safe to rerun; existing mappings are kept):

```bash
node src/lib/mysql/migrations/seed_ware_solar_products.js
```

Tests:

```bash
npm test -- src/lib/fulfillment src/lib/services/fulfillment
```
