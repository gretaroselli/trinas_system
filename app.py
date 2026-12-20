"""PUP Trinas Food Service: pre-order and walk-in kiosk backend (FastAPI + SQLite)."""
import json, os, re, secrets, sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).parent
DB = Path(os.getenv("TRINAS_DB", BASE / "trinas.db"))
PH = timezone(timedelta(hours=8))          # Philippine time

# Stall settings: change to match the real stall
OPEN, CLOSE = "07:00", "19:00"
SLOT_MINS, LEAD_MINS, DAYS_AHEAD = 15, 15, 7
MAX_ORDERS_PER_SLOT = 8
WAIT_PER_PARTY = 5                          # minutes


def now():
    return datetime.now(PH)


def stamp():
    return now().isoformat(timespec="seconds")


@contextmanager
def db(write=False):
    con = sqlite3.connect(DB, timeout=10, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        con.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield con
        con.execute("COMMIT")
    except BaseException:
        if con.in_transaction:
            con.execute("ROLLBACK")
        raise
    finally:
        con.close()


def init_db():
    con = sqlite3.connect(DB)
    con.executescript((BASE / "schema.sql").read_text(encoding="utf-8"))
    menu = json.loads((BASE / "menu.json").read_text(encoding="utf-8"))
    if not con.execute("SELECT 1 FROM product").fetchone():
        t = stamp()
        # placeholder owner for the menu rows; '!' means this account cannot log in
        con.execute("INSERT OR IGNORE INTO admin VALUES (1,'Stall Admin','owner','admin@example.com','!',?,?)", (t, t))
        for cat in menu:
            cid = con.execute("INSERT INTO category(category_name,admin_id,created_at,updated_at) VALUES (?,1,?,?)",
                              (cat["category"], t, t)).lastrowid
            for item in cat["items"]:
                options = item.get("options", cat.get("options", []))
                price = item.get("price", cat.get("price"))
                if price is None and options:
                    price = options[0][1]
                avail = item.get("available", cat.get("available", price is not None))
                con.execute("""INSERT INTO product(product_name,unit_price,options,image_url,is_available,
                               category_id,admin_id,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)""",
                            (item["name"], price or 0, json.dumps(options), item.get("image", cat["icon"]),
                             int(bool(avail)), cid, t, t))
    else:
        # Sync item "image" paths from menu.json into existing DB rows (without overwriting admin uploads)
        t = stamp()
        for cat in menu:
            for item in cat["items"]:
                if item.get("image"):
                    con.execute("""UPDATE product SET image_url=?, updated_at=?
                                   WHERE product_name=? AND image_url NOT LIKE '/static/uploads/%'
                                     AND image_url!=?""",
                                (item["image"], t, item["name"], item["image"]))
    con.commit()
    con.close()


def slots_for(day: date):
    start = datetime.combine(day, datetime.strptime(OPEN, "%H:%M").time(), PH)
    end = datetime.combine(day, datetime.strptime(CLOSE, "%H:%M").time(), PH)
    earliest = now() + timedelta(minutes=LEAD_MINS)
    while start <= end:
        if start >= earliest:
            yield start.strftime("%H:%M")
        start += timedelta(minutes=SLOT_MINS)


def open_slots(con, day: date):
    if not 0 <= (day - now().date()).days < DAYS_AHEAD:
        return []
    full = {r[0] for r in con.execute(
        """SELECT substr(scheduled_time,12,5) FROM orders
           WHERE substr(scheduled_time,1,10)=? AND status!='cancelled'
           GROUP BY scheduled_time HAVING COUNT(*)>=?""", (day.isoformat(), MAX_ORDERS_PER_SLOT))}
    return [s for s in slots_for(day) if s not in full]


class Line(BaseModel):
    product_id: int
    option: str = ""
    quantity: int = Field(ge=1, le=20)


class NewOrder(BaseModel):
    mode: Literal["pickup", "dinein"]
    date: date
    time: str
    name: str = Field(min_length=2, max_length=60)
    phone: str
    party_size: int = Field(1, ge=1, le=12)
    join_queue: bool = False
    notes: str = Field("", max_length=200)
    payment: Literal["online", "counter"]
    reference: str = Field("", max_length=30)
    items: list[Line] = Field(min_length=1, max_length=30)


app = FastAPI(title="PUP Trinas Pre-Order")
init_db()


@app.get("/")
def home():
    return RedirectResponse("/static/index.html")


@app.get("/kiosk")
def kiosk():
    return RedirectResponse("/static/kiosk.html")


@app.get("/admin")
def admin_page():
    return RedirectResponse("/static/admin.html")


@app.get("/api/menu")
def menu():
    with db() as con:
        cats = [dict(r) for r in con.execute("SELECT category_id id, category_name name FROM category ORDER BY category_id")]
        products = [dict(r) | {"options": json.loads(r["options"])} for r in con.execute(
            """SELECT product_id id, product_name name, unit_price price, options,
                      image_url icon, is_available available, category_id FROM product ORDER BY product_id""")]
        for p in products:
            p["contents"] = [f"{r['quantity']}x {r['product_name']}" for r in con.execute(
                """SELECT c.quantity, x.product_name FROM combo_item c
                   JOIN product x ON x.product_id=c.item_id WHERE c.combo_id=?""", (p["id"],))]
    return {"categories": cats, "products": products}


@app.get("/api/slots")
def slots(day: date | None = None):
    today = now().date()
    with db() as con:
        days = [today + timedelta(days=i) for i in range(DAYS_AHEAD)]
        days = [d for d in days if open_slots(con, d)]
        day = day or (days[0] if days else today)
        return {"today": today.isoformat(), "days": [d.isoformat() for d in days],
                "day": day.isoformat(), "slots": open_slots(con, day)}


def price_cart(con, items):
    """Prices always come from the database, never from the browser."""
    lines, seen, total = [], set(), 0.0
    for it in items:
        p = con.execute("SELECT * FROM product WHERE product_id=?", (it.product_id,)).fetchone()
        if not p or not p["is_available"]:
            raise HTTPException(409, "An item in your cart is sold out. Please remove it.")
        options = dict(json.loads(p["options"]))
        if (options and it.option not in options) or (not options and it.option):
            raise HTTPException(422, f"Choose a valid option for {p['product_name']}.")
        if (it.product_id, it.option) in seen:
            raise HTTPException(422, "Duplicate cart line.")
        seen.add((it.product_id, it.option))
        price = options.get(it.option, p["unit_price"])
        total += price * it.quantity
        lines.append((it.product_id, it.option, price, it.quantity))
    return lines, total


def join_line(con, queue_id):
    """Give a queue entry the next number for today."""
    day = now().date().isoformat()
    number = con.execute("SELECT COALESCE(MAX(queue_number),0)+1 FROM queue WHERE substr(joined_at,1,10)=?",
                         (day,)).fetchone()[0]
    ahead = con.execute("SELECT COUNT(*) FROM queue WHERE queue_status='waiting' AND substr(joined_at,1,10)=?",
                        (day,)).fetchone()[0]
    wait = (ahead + 1) * WAIT_PER_PARTY
    con.execute("""UPDATE queue SET queue_status='waiting', queue_number=?, estimated_wait_mins=?,
                   joined_at=? WHERE queue_id=?""", (number, wait, stamp(), queue_id))
    return number, wait


@app.post("/api/orders", status_code=201)
def create_order(o: NewOrder):
    name = o.name.strip()
    phone = re.sub(r"[\s-]", "", o.phone)
    if len(name) < 2:
        raise HTTPException(422, "Please enter your name.")
    if not re.fullmatch(r"(09|\+639)\d{9}", phone):
        raise HTTPException(422, "Enter a valid PH mobile number, like 09171234567.")
    phone = "0" + phone[-10:]
    ref = o.reference.strip()
    if o.payment == "online" and not re.fullmatch(r"[A-Za-z0-9]{6,30}", ref):
        raise HTTPException(422, "Enter the payment reference number (6 to 30 letters or digits).")

    with db(write=True) as con:
        if o.time not in open_slots(con, o.date):
            raise HTTPException(409, "That time slot is no longer available. Please pick another.")

        lines, total = price_cart(con, o.items)

        t, token = stamp(), secrets.token_urlsafe(16)
        row = con.execute("SELECT customer_id FROM customer WHERE contact_number=? AND customer_name=?",
                          (phone, name)).fetchone()
        cid = row[0] if row else con.execute(
            "INSERT INTO customer(customer_name,contact_number,created_at,updated_at) VALUES (?,?,?,?)",
            (name, phone, t, t)).lastrowid

        queue_id = None
        if o.mode == "dinein" or o.join_queue:
            # held until the customer taps "I've Arrived"
            queue_id = con.execute("INSERT INTO queue(customer_id,party_size,queue_status) VALUES (?,?,'hold')",
                                   (cid, o.party_size if o.mode == "dinein" else 1)).lastrowid

        oid = con.execute("""INSERT INTO orders(customer_id,queue_id,order_date,order_time,order_mode,
                             scheduled_time,status,notes,total_price,payment_choice,access_token,created_at,updated_at)
                             VALUES (?,?,?,?,?,?,'scheduled',?,?,?,?,?,?)""",
                          (cid, queue_id, t[:10], t[11:19], o.mode, f"{o.date.isoformat()}T{o.time}",
                           o.notes.strip(), total, o.payment, token, t, t)).lastrowid
        con.executemany("INSERT INTO order_item VALUES (?,?,?,?,?,?,?)",
                        [(oid, pid, opt, price, qty, t, t) for pid, opt, price, qty in lines])

        if o.payment == "online":          # simulated: no real payment gateway
            record_payment(con, oid, "online", ref, total)
    return {"id": oid, "token": token}


class KioskOrder(BaseModel):
    mode: Literal["dinein", "takeout"]
    payment: Literal["online", "counter"]
    reference: str = Field("", max_length=30)
    notes: str = Field("", max_length=200)
    items: list[Line] = Field(min_length=1, max_length=30)


@app.post("/api/kiosk/orders", status_code=201)
def kiosk_order(o: KioskOrder):
    """Walk-in: no reservation, the queue number is given right away."""
    ref = o.reference.strip()
    if o.payment == "online" and not re.fullmatch(r"[A-Za-z0-9]{6,30}", ref):
        raise HTTPException(422, "Enter the payment reference number (6 to 30 letters or digits).")
    with db(write=True) as con:
        lines, total = price_cart(con, o.items)
        t = stamp()
        row = con.execute("SELECT customer_id FROM customer WHERE customer_name='Walk-in' AND contact_number IS NULL").fetchone()
        cid = row[0] if row else con.execute(
            "INSERT INTO customer(customer_name,created_at,updated_at) VALUES ('Walk-in',?,?)", (t, t)).lastrowid
        queue_id = con.execute("INSERT INTO queue(customer_id,party_size,queue_status) VALUES (?,1,'waiting')",
                               (cid,)).lastrowid
        number, wait = join_line(con, queue_id)
        oid = con.execute("""INSERT INTO orders(customer_id,queue_id,order_date,order_time,order_mode,
                             status,notes,total_price,payment_choice,access_token,created_at,updated_at)
                             VALUES (?,?,?,?,?,'scheduled',?,?,?,?,?,?)""",
                          (cid, queue_id, t[:10], t[11:19], o.mode, o.notes.strip(), total, o.payment,
                           secrets.token_urlsafe(16), t, t)).lastrowid
        con.executemany("INSERT INTO order_item VALUES (?,?,?,?,?,?,?)",
                        [(oid, pid, opt, price, qty, t, t) for pid, opt, price, qty in lines])
        if o.payment == "online":
            record_payment(con, oid, "online", ref, total)
    return {"order": oid, "number": number, "wait": wait, "total": total}


def record_payment(con, order_id, method, reference, total):
    t = stamp()
    vat = round(total * 12 / 112, 2)       # menu prices are treated as VAT-inclusive
    con.execute("""INSERT INTO payment(order_id,payment_method,transaction_reference_number,amount_paid,
                   discount,vat,payment_date,created_at,updated_at) VALUES (?,?,?,?,0,?,?,?,?)""",
                (order_id, method, reference, total, vat, t, t, t))


def find_order(con, order_id, token):
    row = con.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
    if not row or not secrets.compare_digest(row["access_token"].encode(), token.encode()):
        raise HTTPException(404, "Order not found.")
    return row


def order_view(con, o):
    q = con.execute("SELECT * FROM queue WHERE queue_id=?", (o["queue_id"],)).fetchone()
    items = [dict(r) for r in con.execute(
        """SELECT p.product_name name, i.option, i.unit_price price, i.quantity
           FROM order_item i JOIN product p USING(product_id) WHERE order_id=?""", (o["order_id"],))]
    queue = None
    if q:
        queue = {"status": q["queue_status"], "number": q["queue_number"], "wait": q["estimated_wait_mins"]}
    return {"pass": f"PRE-{o['order_id']}", "mode": o["order_mode"], "scheduled": o["scheduled_time"],
            "status": o["status"], "total": o["total_price"], "payment": o["payment_choice"],
            "paid": bool(con.execute("SELECT 1 FROM payment WHERE order_id=?", (o["order_id"],)).fetchone()),
            "items": items, "queue": queue, "today": now().date().isoformat()}


@app.get("/api/orders/{order_id}")
def get_order(order_id: int, x_order_token: str = Header("")):
    with db() as con:
        return order_view(con, find_order(con, order_id, x_order_token))


@app.patch("/api/queue/checkin/{order_id}")
def check_in(order_id: int, x_order_token: str = Header("")):
    with db(write=True) as con:
        o = find_order(con, order_id, x_order_token)
        if o["scheduled_time"][:10] != now().date().isoformat():
            raise HTTPException(409, "You can only check in on the day of your order.")
        q = con.execute("SELECT * FROM queue WHERE queue_id=?", (o["queue_id"],)).fetchone()
        if not q or o["status"] in ("completed", "cancelled"):
            raise HTTPException(409, "This order has no queue to join.")
        if q["queue_status"] == "hold":
            join_line(con, q["queue_id"])
        return order_view(con, o)


app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")

from admin_api import router as admin_router   # imported last: it uses the helpers above
app.include_router(admin_router)
