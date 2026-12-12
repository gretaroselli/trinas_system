# PUP Trinas pre-order and walk-in kiosk

## Run (Windows)
    py -m pip install -r requirements.txt
    py -m uvicorn app:app --reload
- Online pre-order: http://127.0.0.1:8000
- Walk-in kiosk:    http://127.0.0.1:8000/kiosk  (press F11 for full screen)

To try it on a phone on the same Wi-Fi (demo only):
    py -m uvicorn app:app --host 0.0.0.0
then open http://YOUR-PC-IP:8000

## Flow
Pre-order:
Welcome > Pick-Up or Dine-In > Schedule > Menu > Summary > Payment > Pass > "I've Arrived" > Queue number

Walk-in: Welcome > Dine In or Take-Out > Menu > Summary > Payment > Queue number.
The kiosk resets 20 seconds after showing the number, or after 90 seconds idle.
Before putting the server online, restrict /api/kiosk/orders to the stall's network.

## Admin dashboard
Create the first account (developers only; run again to reset a password):

    py create_admin.py

Then open http://127.0.0.1:8000/admin
Pages: Dashboard, Orders (record payment, preparing, ready, complete, cancel, call next number),
Report, Transaction History, Menu Management (categories, items, choices, combos, images, availability).

- An order must be paid before it can be completed. Completed and cancelled orders are locked.
- Items that appear in any order cannot be removed; untick Available instead.
- Before going online, use HTTPS and add `secure=True` to the login cookie in admin_api.py.

## Files
    admin_api.py  admin backend
    app.py        backend and stall settings (hours, slot limit, wait time)
    schema.sql    8 tables + combo_item
    menu.json     menu; loaded only when the database is new (delete trinas.db to reload)
    static/       index.html, kiosk.html, admin.html and their CSS/JS

## Please confirm with the stall
- Hours 7 AM to 7 PM, 15-minute slots, 8 orders per slot: assumed.
- Prices are treated as VAT-inclusive. Discounts are not applied online.
- Snacks and all drinks except Bottled Water have no price in the document, so they show "Not available".
  Add "price": N to the item in menu.json, then delete trinas.db.
- Bottled Water P20 comes from the wireframe.

## Differences from the ERD (update the documentation)
- Order_Item: added `option`, now part of the primary key (1 rice / 2 rice, flavor, dip).
- Product: added `options`.
- Combo_Item: new table for combo contents.
- Order: added `payment_choice` and `access_token`. The table is named `orders`.

## Not included
Real payment gateway. Online payment is simulated and the reference number is not verified.
