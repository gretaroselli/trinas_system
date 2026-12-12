"""Admin dashboard API. Every route except login needs a signed-in session."""
import hashlib, hmac, json, os, secrets, time

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app import BASE, db, now, record_payment, stamp

UPLOADS = BASE / "static" / "uploads"
SESSIONS = {}              # token -> (admin_id, admin_name, expires)
FAILS = {}                 # name -> [times of wrong passwords]
OPEN_STATUSES = ("scheduled", "preparing", "ready")
router = APIRouter(prefix="/api/admin")


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)
    return f"{salt.hex()}${digest.hex()}"


def password_ok(password, stored):
    salt, sep, _ = stored.partition("$")
    return bool(sep) and hmac.compare_digest(hash_password(password, bytes.fromhex(salt)), stored)


def admin(trinas_admin: str = Cookie("")):
    session = SESSIONS.get(trinas_admin)
    if not session or session[2] < time.time():
        raise HTTPException(401, "Please log in.")
    return {"id": session[0], "name": session[1]}


class Login(BaseModel):
    name: str = Field(max_length=60)
    password: str = Field(max_length=100)


@router.post("/login")
def login(body: Login, response: Response):
    name = body.name.strip()
    recent = [t for t in FAILS.get(name, []) if t > time.time() - 300]
    if len(recent) >= 5:
        raise HTTPException(429, "Too many wrong tries. Wait 5 minutes.")
    with db() as con:
        row = con.execute("SELECT * FROM admin WHERE admin_name=?", (name,)).fetchone()
    if not row or not password_ok(body.password, row["password"]):
        FAILS[name] = recent + [time.time()]
        raise HTTPException(401, "Wrong name or password.")
    FAILS.pop(name, None)
    token = secrets.token_urlsafe(32)
    SESSIONS[token] = (row["admin_id"], name, time.time() + 12 * 3600)
    response.set_cookie("trinas_admin", token, httponly=True, samesite="strict", max_age=12 * 3600)
    return {"name": name}


@router.post("/logout")
def logout(response: Response, trinas_admin: str = Cookie("")):
    SESSIONS.pop(trinas_admin, None)
    response.delete_cookie("trinas_admin")
    return {}


@router.get("/data")
def data(me=Depends(admin)):
    """Everything the dashboard, orders, report, history and menu pages show."""
    with db() as con:
        rows = lambda sql: [dict(r) for r in con.execute(sql)]
        orders = rows("""SELECT o.order_id id, o.order_mode mode, o.status, o.total_price total, o.notes,
                  o.scheduled_time scheduled, o.created_at created, c.customer_name customer,
                  c.contact_number phone, q.queue_number queue, q.queue_status queue_status, q.party_size party,
                  p.payment_method method, p.transaction_reference_number reference,
                  p.payment_date paid_at, p.amount_paid amount
                  FROM orders o JOIN customer c USING(customer_id)
                  LEFT JOIN queue q USING(queue_id) LEFT JOIN payment p USING(order_id)
                  ORDER BY o.order_id DESC""")
        by_id = {o["id"]: o | {"items": []} for o in orders}
        for i in rows("""SELECT i.order_id, p.product_name name, i.option, i.quantity, i.unit_price price
                         FROM order_item i JOIN product p USING(product_id)"""):
            by_id[i.pop("order_id")]["items"].append(i)
        products = rows("""SELECT product_id id, product_name name, unit_price price, options, image_url image,
                           is_available available, category_id FROM product ORDER BY product_id""")
        combos = rows("SELECT * FROM combo_item")
        for p in products:
            p["options"] = json.loads(p["options"])
            p["combo"] = [{"product_id": c["item_id"], "quantity": c["quantity"]}
                          for c in combos if c["combo_id"] == p["id"]]
        return {"me": me["name"], "today": now().date().isoformat(), "orders": list(by_id.values()),
                "categories": rows("SELECT category_id id, category_name name FROM category ORDER BY category_id"),
                "products": products}


class Action(BaseModel):
    action: str


@router.post("/orders/{order_id}")
def order_action(order_id: int, body: Action, me=Depends(admin)):
    with db(write=True) as con:
        o = con.execute("SELECT * FROM orders WHERE order_id=?", (order_id,)).fetchone()
        if not o:
            raise HTTPException(404, "Order not found.")
        if o["status"] not in OPEN_STATUSES:
            raise HTTPException(409, "Completed or cancelled orders cannot be changed.")
        paid = con.execute("SELECT 1 FROM payment WHERE order_id=?", (order_id,)).fetchone()
        a = body.action
        if a == "paid":
            if paid:
                raise HTTPException(409, "This order is already paid.")
            record_payment(con, order_id, "counter", f"CTR-{order_id}", o["total_price"])
            return {}
        if a not in ("preparing", "ready", "completed", "cancelled"):
            raise HTTPException(422, "Unknown action.")
        if a == "completed" and not paid:
            raise HTTPException(409, "Record the payment before completing this order.")
        con.execute("UPDATE orders SET status=?, updated_at=? WHERE order_id=?", (a, stamp(), order_id))
        if a in ("completed", "cancelled"):
            con.execute("UPDATE queue SET queue_status=? WHERE queue_id=?",
                        ("done" if a == "completed" else "cancelled", o["queue_id"]))
    return {}


@router.post("/queue/next")
def call_next(me=Depends(admin)):
    with db(write=True) as con:
        q = con.execute("""SELECT queue_id, queue_number FROM queue WHERE queue_status='waiting'
                           AND substr(joined_at,1,10)=? ORDER BY queue_number LIMIT 1""",
                        (now().date().isoformat(),)).fetchone()
        if not q:
            raise HTTPException(409, "No one is waiting in the queue.")
        con.execute("UPDATE queue SET queue_status='called', called_at=? WHERE queue_id=?", (stamp(), q["queue_id"]))
    return {"number": q["queue_number"]}


# ---------- Menu management ----------
class Category(BaseModel):
    name: str = Field(min_length=1, max_length=40)


@router.post("/categories")
def add_category(body: Category, me=Depends(admin)):
    with db(write=True) as con:
        if not body.name.strip():
            raise HTTPException(422, "Enter a category name.")
        t = stamp()
        con.execute("INSERT INTO category(category_name,admin_id,created_at,updated_at) VALUES (?,?,?,?)",
                    (body.name.strip(), me["id"], t, t))
    return {}


@router.delete("/categories/{category_id}")
def remove_category(category_id: int, me=Depends(admin)):
    with db(write=True) as con:
        if con.execute("SELECT 1 FROM product WHERE category_id=?", (category_id,)).fetchone():
            raise HTTPException(409, "Remove the items in this category first.")
        con.execute("DELETE FROM category WHERE category_id=?", (category_id,))
    return {}


class NewProduct(BaseModel):
    category_id: int


@router.post("/products")
def add_product(body: NewProduct, me=Depends(admin)):
    with db(write=True) as con:
        if not con.execute("SELECT 1 FROM category WHERE category_id=?", (body.category_id,)).fetchone():
            raise HTTPException(404, "Category not found.")
        t = stamp()
        pid = con.execute("""INSERT INTO product(product_name,unit_price,image_url,is_available,category_id,
                             admin_id,created_at,updated_at) VALUES ('New Item',0,'🍽️',0,?,?,?,?)""",
                          (body.category_id, me["id"], t, t)).lastrowid
    return {"id": pid}


class Option(BaseModel):
    label: str = Field(min_length=1, max_length=30)
    price: float = Field(gt=0, le=10000)


class ComboLine(BaseModel):
    product_id: int
    quantity: int = Field(ge=1, le=20)


class Product(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    price: float = Field(ge=0, le=10000)
    options: list[Option] = Field([], max_length=20)
    available: bool
    combo: list[ComboLine] = Field([], max_length=10)


@router.put("/products/{product_id}")
def edit_product(product_id: int, body: Product, me=Depends(admin)):
    options = [[o.label.strip(), o.price] for o in body.options]
    price = options[0][1] if options else body.price
    if not body.name.strip():
        raise HTTPException(422, "Enter an item name.")
    if body.available and price <= 0:
        raise HTTPException(422, "Set a price before making the item available.")
    if len({o[0] for o in options}) != len(options):
        raise HTTPException(422, "Option names must be different.")
    ids = [c.product_id for c in body.combo]
    with db(write=True) as con:
        if not con.execute("SELECT 1 FROM product WHERE product_id=?", (product_id,)).fetchone():
            raise HTTPException(404, "Item not found.")
        if product_id in ids or len(set(ids)) != len(ids):
            raise HTTPException(422, "Check the combo contents.")
        for pid in ids:
            if not con.execute("SELECT 1 FROM product WHERE product_id=?", (pid,)).fetchone():
                raise HTTPException(422, "A combo item must already exist.")
        con.execute("""UPDATE product SET product_name=?, unit_price=?, options=?, is_available=?,
                       admin_id=?, updated_at=? WHERE product_id=?""",
                    (body.name.strip(), price, json.dumps(options), int(body.available), me["id"], stamp(), product_id))
        con.execute("DELETE FROM combo_item WHERE combo_id=?", (product_id,))
        con.executemany("INSERT INTO combo_item VALUES (?,?,?)",
                        [(product_id, c.product_id, c.quantity) for c in body.combo])
    return {}


@router.put("/products/{product_id}/image")
async def upload_image(product_id: int, request: Request, me=Depends(admin)):
    blob = bytearray()
    async for chunk in request.stream():
        blob += chunk
        if len(blob) > 2_000_000:
            raise HTTPException(413, "Image must be 2 MB or smaller.")
    ext = ("png" if blob.startswith(b"\x89PNG") else "jpg" if blob.startswith(b"\xff\xd8\xff")
           else "webp" if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP" else None)
    if not ext:
        raise HTTPException(415, "Use a PNG, JPG or WEBP image.")
    with db(write=True) as con:
        if not con.execute("SELECT 1 FROM product WHERE product_id=?", (product_id,)).fetchone():
            raise HTTPException(404, "Item not found.")
        UPLOADS.mkdir(exist_ok=True)
        name = f"{secrets.token_hex(8)}.{ext}"
        (UPLOADS / name).write_bytes(blob)
        con.execute("UPDATE product SET image_url=?, updated_at=? WHERE product_id=?",
                    (f"/static/uploads/{name}", stamp(), product_id))
    return {}


@router.delete("/products/{product_id}")
def remove_product(product_id: int, me=Depends(admin)):
    with db(write=True) as con:
        if con.execute("SELECT 1 FROM order_item WHERE product_id=?", (product_id,)).fetchone():
            raise HTTPException(409, "This item is linked to existing orders, so it cannot be removed. "
                                     "Edit it and untick Available instead.")
        if con.execute("SELECT 1 FROM combo_item WHERE item_id=?", (product_id,)).fetchone():
            raise HTTPException(409, "This item is part of a combo. Remove it from the combo first.")
        con.execute("DELETE FROM combo_item WHERE combo_id=?", (product_id,))
        con.execute("DELETE FROM product WHERE product_id=?", (product_id,))
    return {}
