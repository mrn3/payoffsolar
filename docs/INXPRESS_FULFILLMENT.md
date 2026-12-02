# Order Fulfillment (InXpress LTL Freight)

Admins can fulfill an order from its detail page with the **Fulfill Order** button. The wizard
suggests a method based on the order's items:

| Method | Status |
| --- | --- |
| LTL Freight – InXpress (solar panel pallets) | Quote and book in the app |
| LTL Freight – TQL | Coming soon (links to trax.tql.com) |
| ware.solar (EZ1, AP smart meter, EcoFlow Stream) | Coming soon (links to ware.solar) |
| BigBattery / Signature Solar (EG4) | Coming soon (links to their sites) |

## InXpress flow

1. **Shipment** – **Ship from** is a dropdown of every location in the WebshipX address book, defaulting
   to the account's default sender (American Warehouse Services). The list is cached for 10 minutes;
   click **Refresh addresses** after adding or editing a location in WebshipX. Changing it clears any
   quotes already fetched. The $100 partial pallet handling fee (below) only applies when shipping from
   the default warehouse. The destination ZIP comes from the order's contact. When a ZIP covers several
   cities, the contact's city is preselected. Each solar panel line is matched to an InXpress
   custom package type by brand and wattage (e.g. "SunPlus 445 Watt…" → "37 SunPlus 445 W Solar
   Panels"). Each line ships the order's panel count (editable): as many full pallets as fit, plus
   one **partial pallet** for any remainder. Pickup defaults to today, or the next weekday after 3 pm
   Mountain time. Liftgate and residential delivery are on by default.

   A partial pallet keeps the full pallet's length, width, class and NMFC, and scales its weight
   and height by panel count with the wood pallet (70 lb, 6 in) held fixed. Weight rounds up to the
   next 5 lb and height up to the next inch. Its commodity is renamed to the panel count. For
   example, 4 panels of "37 SunPlus 445 W Solar Panels" (2050 lb, 69×46×49 in) ship as
   "4 SunPlus 445 W Solar Panels" at `(2050 − 70) / 37 × 4 + 70 = 284.05 → 285 lb` and
   `(49 − 6) / 37 × 4 + 6 = 10.65 → 11 in`. 41 panels ship as one full pallet plus that partial
   pallet. Package types whose name doesn't start with a panel count are entered as full pallets.
   Each partial pallet adds $100 to the order's **American Warehouse** cost item for hand-packing
   it (applied at booking, before Matt Profit is rebalanced).
2. **Quotes** – carriers are listed cheapest first.
3. **Review & Book** – sender (the InXpress default sender), editable receiver details,
   ready/close times (11 AM–4 PM), reference, notifications and charges. Booking requires an
   explicit confirmation.
4. **Booked** – the PRO number is read from the shipment's InXpress tracking record (the same
   data as the History page's "Tracking" action, retried briefly while the carrier assigns it).
   The BOL, PRO and pickup numbers are shown and saved to the order's **Shipments** card, and the
   carrier and PRO are saved to the order's **Tracking** card. The freight price, rounded to the
   dollar, is written to the order's **Shipping** cost item (the first shipment replaces any
   estimate; later shipments add to it). The **Joseph Yokshas** local delivery cost is removed, since
   the order is shipping by freight (matching how online orders that ship leave it off). **Matt Profit** is then set to the order total minus
   every other cost item, so the cost breakdown adds up to the order total; the wizard warns if
   that makes profit negative.

   The freight price is the one InXpress shows for the booked shipment ("Price & Breakout
   Details"), not the quote. InXpress sometimes re-prices at dispatch. For example, an ABF
   all-in quote with $0 fuel and accessorials was booked with AAA Cooper's charges ($599.97 quoted,
   $818.51 booked). The draft still shows the quoted price right up to dispatch, so this can't be
   caught beforehand. When it happens, the wizard warns, the booked price is recorded, and the
   quote is kept in the shipment's details (`quotedPrice`). Ask the InXpress rep to honor the
   quote, or cancel the pickup in InXpress.

## Tracking

Every order has an editable **Carrier** and **PRO number** (Tracking card on the order page), so
PROs can be added to older orders by hand. The carrier tracking link updates as you type, using
the rules in `src/lib/fulfillment/carrierTracking.ts` (ABF, XPO, TForce, FedEx, North Park,
Forward Air, Cross Country, R&L, AAA Cooper, Central Transport, Total Transport, Saia, Averitt).
Other carriers can be saved but get no link. For orders booked through InXpress, **Get PRO from
InXpress** re-checks InXpress if the PRO wasn't assigned at booking time. Customers viewing their
own order see a read-only "Track shipment" link.

Under the hood the app calls the same WebshipX API the InXpress website uses: log in, quote,
create a draft shipment, save each wizard step, then dispatch. If a step fails before dispatch,
nothing is booked and the draft is left as "Pending Dispatch" in InXpress.

## Setup

1. Add the InXpress WebshipX login to the server's environment (`.env` / `.env.local`):

   ```
   INXPRESS_USERNAME=your-username
   INXPRESS_PASSWORD=your-password
   ```

2. Run the migrations:

   ```
   mysql -u <user> -p <database> < migrations/add_order_fulfillments_table.sql
   mysql -u <user> -p <database> < migrations/add_order_tracking_fields.sql
   ```

Package types, commodities (class/NMFC), the address book and the default sender are managed in InXpress itself.
To support a new panel, add a custom package type named `<panels per pallet> <Brand> <Watts> W
Solar Panels` with its pallet dimensions and weight, plus a matching commodity.

The app keeps the package-type list for 10 minutes. To use a package type you've just added, click
**Refresh package types** in the wizard's Pallets section. It reloads the list from InXpress and
picks the matching package for any line that doesn't have one yet.
