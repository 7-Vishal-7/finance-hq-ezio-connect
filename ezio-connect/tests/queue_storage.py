"""Exercise the Android queue schema in real SQLite without a device."""
import re
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

source = (Path(__file__).parent.parent / "src/de/financehq/ezio/LocalQueue.java").read_text()
schema = re.findall(r'db\.execSQL\("(create table [^"]+)"\);', source)
assert len(schema) == 2
key = "synthetic market"
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "queue.db"
    with closing(sqlite3.connect(path)) as db, db:
        for statement in schema:
            db.execute(statement)
        db.execute("insert into rules values (?, ?, ?, ?)", ("owner-a", key, "Shopping", 1))
        for owner in ("owner-a", "owner-b"):
            rule = db.execute("select category,reimbursable from rules where owner=? and merchant_key=?", (owner,key)).fetchone()
            category, reimbursable = rule or (None, 0)
            for _ in range(2):
                db.execute(
                    "insert or ignore into queue(owner,id,merchant,merchant_key,amount,currency,posted,category,reimbursable) values (?,?,?,?,?,?,?,?,?)",
                    (owner, "synthetic-id", "Synthetic Market", key, "49.98", "EUR", 123, category, reimbursable),
                )
    with closing(sqlite3.connect(path)) as db, db:
        assert db.execute("select category,reimbursable from queue where owner=? and uploaded=0", ("owner-a",)).fetchall() == [("Shopping", 1)]
        assert db.execute("select category,reimbursable from queue where owner=? and uploaded=0", ("owner-b",)).fetchall() == [(None, 0)]
        db.execute("update queue set merchant=null,merchant_key=null,amount=null,currency=null,category=null,uploaded=1 where owner=? and id=?", ("owner-a", "synthetic-id"))
        assert db.execute("select merchant,amount,uploaded from queue where owner=?", ("owner-a",)).fetchone() == (None,None,1)
        assert not db.execute("select category from queue where owner=? and uploaded=0 and category is not null", ("owner-b",)).fetchall()
print("SQLite storage checks passed: account-scoped merchant rules, unknown category, deduplication, persistence across reopen, and post-sync field clearing.")
