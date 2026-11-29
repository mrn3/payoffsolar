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

1. **Shipment** – the destination ZIP comes from the order's contact. When a ZIP covers several
   cities, the contact's city is preselected. Each solar panel line is matched to an InXpress
   custom package type by brand and wattage (e.g. "SunPlus 445 Watt…" → "37 SunPlus 445 W Solar
   Panels") and quoted as full pallets (`ceil(panels / panels-per-pallet)`). Pickup defaults to
   today, or the next weekday after 3 pm Mountain time. Liftgate and residential delivery are on
   by default.
2. **Quotes** – carriers are listed cheapest first.
3. **Review & Book** – sender (the InXpress default sender), editable receiver details,
   ready/close times (11 AM–4 PM), reference, notifications and charges. Booking requires an
   explicit confirmation.
4. **Booked** – the BOL, PRO and pickup numbers are shown and saved to the order's **Shipments**
   card. The freight price, rounded to the dollar, is written to the order's **Shipping** cost
   item (the first shipment replaces any estimate; later shipments add to it).

Under the hood the app calls the same WebshipX API the InXpress website uses: log in, quote,
create a draft shipment, save each wizard step, then dispatch. If a step fails before dispatch,
nothing is booked and the draft is left as "Pending Dispatch" in InXpress.

## Setup

1. Add the InXpress WebshipX login to the server's environment (`.env` / `.env.local`):

   ```
   INXPRESS_USERNAME=your-username
   INXPRESS_PASSWORD=your-password
   ```

2. Run the migration:

   ```
   mysql -u <user> -p <database> < migrations/add_order_fulfillments_table.sql
   ```

Package types, commodities (class/NMFC) and the default sender are managed in InXpress itself.
To support a new panel, add a custom package type named `<panels per pallet> <Brand> <Watts> W
Solar Panels` with its pallet dimensions and weight, plus a matching commodity.
