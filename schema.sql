-- 8 tables from the project ERD
CREATE TABLE IF NOT EXISTS admin(
  admin_id INTEGER PRIMARY KEY, admin_name TEXT NOT NULL, role TEXT, email TEXT UNIQUE,
  password TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS customer(
  customer_id INTEGER PRIMARY KEY, customer_name TEXT NOT NULL, contact_number TEXT, email TEXT,
  created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS queue(
  queue_id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customer,
  queue_number INTEGER, party_size INTEGER, estimated_wait_mins INTEGER,
  queue_status TEXT NOT NULL, joined_at TEXT, called_at TEXT);
CREATE TABLE IF NOT EXISTS category(
  category_id INTEGER PRIMARY KEY, category_name TEXT NOT NULL, admin_id INTEGER REFERENCES admin,
  created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS product(
  product_id INTEGER PRIMARY KEY, product_name TEXT NOT NULL, unit_price REAL NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',   -- added: [["1 rice",75],["2 rice",85]]
  image_url TEXT, is_available INTEGER NOT NULL DEFAULT 1,
  category_id INTEGER REFERENCES category, admin_id INTEGER REFERENCES admin,
  created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS orders(      -- "Order" is a reserved word in SQL
  order_id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customer,
  queue_id INTEGER UNIQUE REFERENCES queue, order_date TEXT, order_time TEXT, order_mode TEXT,
  scheduled_time TEXT, status TEXT, notes TEXT, total_price REAL,
  payment_choice TEXT, access_token TEXT NOT NULL,   -- both added
  created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS order_item(
  order_id INTEGER REFERENCES orders, product_id INTEGER REFERENCES product,
  option TEXT NOT NULL DEFAULT '',      -- added to the key: same dish can be 1 rice and 2 rice
  unit_price REAL NOT NULL, quantity INTEGER NOT NULL, created_at TEXT, updated_at TEXT,
  PRIMARY KEY(order_id, product_id, option));
CREATE TABLE IF NOT EXISTS payment(
  payment_id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE REFERENCES orders,
  payment_method TEXT, transaction_reference_number TEXT, amount_paid REAL, discount REAL, vat REAL,
  payment_date TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS combo_item(  -- added: what is inside a combo
  combo_id INTEGER REFERENCES product, item_id INTEGER REFERENCES product, quantity INTEGER NOT NULL,
  PRIMARY KEY(combo_id, item_id));
