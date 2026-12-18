# Repository guide

## Run and verify

- Install dependencies on Windows: `py -m pip install -r requirements.txt`
- Start the development server: `py -m uvicorn app:app --reload`
- Start on the LAN for kiosk/phone testing: `py -m uvicorn app:app --host 0.0.0.0`
- Create or reset an admin account: `py create_admin.py`
- FastAPI interactive API docs are available at `http://127.0.0.1:8000/docs` while the server is running.
- There is currently no automated test suite, test runner, linter, formatter, or package/build script. Do not invent `npm test` or Python test commands; verify backend changes by starting Uvicorn and exercising the affected routes through `/docs` or `curl`, and verify customer/admin UI changes in the browser.
- A few manual smoke targets:
  - Customer: `http://127.0.0.1:8000`
  - Walk-in kiosk: `http://127.0.0.1:8000/kiosk`
  - Admin: `http://127.0.0.1:8000/admin`
  - Public menu API: `http://127.0.0.1:8000/api/menu`
  - Slots API: `http://127.0.0.1:8000/api/slots`

## Architecture

- This is a monolithic FastAPI application backed by SQLite, with plain HTML/CSS/vanilla JavaScript under `static/`.
- `app.py` owns application startup, stall settings, database initialization, public APIs, slot capacity, cart pricing, order creation, check-in, and queue numbering.
- `admin_api.py` defines the `/api/admin` router for login, dashboard data, order actions, queue calls, and menu/category/product management. `app.py` imports and mounts this router after mounting `/static`.
- `schema.sql` is the database schema. `trinas.db` is the runtime data file. Set `TRINAS_DB` to use an alternate SQLite database path.
- `init_db()` executes `schema.sql`; menu rows are seeded from `menu.json` only when the `product` table is empty. Delete the SQLite database (and restart) to re-seed menu data. Do not silently assume edits to `menu.json` update an existing database.
- `static/index.html` is the pre-order flow, `static/kiosk.html` is the walk-in flow, and `static/admin.html` is the admin dashboard. `static/app.js` serves both customer pages and selects kiosk behavior from `document.body.dataset.kiosk`.
- The data model separates customers, queues, orders, order items, payments, categories/products, and combo contents. `order_item` includes `option` in its primary key, and `orders.payment_choice`/`orders.access_token` are application-specific additions.

## Backend conventions

- Stall constants and timezone behavior live in `app.py`. Use `now()` and `stamp()` for Philippine-time values instead of adding direct naive `datetime.now()` calls.
- Use `db()` for read transactions and `db(write=True)` for writes. The context manager enables foreign keys, begins/commits transactions, and rolls back on exceptions.
- Keep prices and option validity server-authoritative: `price_cart()` re-reads products, availability, and options from SQLite and rejects duplicate cart lines. Do not add a client-provided price path.
- Menu options are stored in SQLite as JSON arrays such as `[["1 rice",75],["2 rice",85]]`; conversion is done explicitly with `json.loads(...)`/`json.dumps(...)`.
- Scheduled pickup/dine-in slots are generated at `SLOT_MINS` intervals within the configured opening hours and are capped by `MAX_ORDERS_PER_SLOT`.
- Queue records progress through hold/waiting/called/done/cancelled states. Completed or cancelled orders are locked; a completed order cannot be changed unless payment exists.
- Customer pass access uses `access_token` and the `X-Order-Token` header. Preserve `secrets.compare_digest` checks when touching order lookup.
- Admin sessions are in-memory `SESSIONS` entries and are lost on server restart. Login cookies use `trinas_admin`; production HTTPS requires `secure=True` on the login cookie in `admin_api.py`.
- Password hashing uses PBKDF2-SHA256 with a per-account salt; changes should preserve the `$salt$digest` format.
- Payment is simulated. VAT is computed as `round(total * 12 / 112, 2)` and menu prices are treated as VAT-inclusive. There is no real payment gateway or verified reference check.
- Upload endpoints accept only PNG, JPG, or WEBP bodies up to 2 MB and store files under `static/uploads/`.

## Frontend conventions

- Frontend API errors use FastAPI's `detail` field; keep JSON parsing and user-visible error handling compatible with the existing `api()` helpers.
- Use `esc()` before inserting dynamic strings into `innerHTML`. Product images are distinguished by `/static/uploads/` URLs from emoji/icon values.
- `app.js` keeps the in-progress flow state in module variables/cart, saves only the customer's pass in `localStorage` under `trinasPass`, and renders screens by replacing `#app` HTML.
- `admin.js` keeps page/filter state in module variables and reloads `/api/admin/data` every 10 seconds for Dashboard and Orders. Menu mutations use the existing `act()` helper so data is reloaded after success.
- Uploaded images and menu availability should be used as data returned by `/api/menu` and `/api/admin/data`; avoid duplicating menu state in frontend constants.
