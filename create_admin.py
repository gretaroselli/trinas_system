"""Developers only: create an admin account or reset its password.
    python create_admin.py
"""
from getpass import getpass

from app import db, stamp
from admin_api import hash_password

name = input("Admin name: ").strip()
password = getpass("Password (at least 8 characters, hidden while typing): ")
if not name or len(password) < 8 or password != getpass("Type it again: "):
    raise SystemExit("Not saved: need a name and two matching passwords of 8+ characters.")
with db(write=True) as con:
    t = stamp()
    if con.execute("UPDATE admin SET password=?, updated_at=? WHERE admin_name=?",
                   (hash_password(password), t, name)).rowcount:
        print("Password updated.")
    else:
        con.execute("INSERT INTO admin(admin_name,role,password,created_at,updated_at) VALUES (?,'staff',?,?,?)",
                    (name, hash_password(password), t, t))
        print("Account created.")
