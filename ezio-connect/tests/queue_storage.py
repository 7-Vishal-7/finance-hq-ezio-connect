"""Exercise the Android queue schema in real SQLite without a device."""
import re
import sqlite3
import tempfile
from pathlib import Path

source = (Path(__file__).parent.parent / "src/de/financehq/ezio/LocalQueue.java").read_text()
schema = re.findall(r'db\.execSQL\("(create table [^"]+)"\);', source)
assert len(schema) == 2
key = "synthetic market"
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "queue.db"
    with sqlite3.connect(path) as db:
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
    with sqlite3.connect(path) as db:
        assert db.execute("select category,reimbursable from queue where owner=? and uploaded=0", ("owner-a",)).fetchall() == [("Shopping", 1)]
        assert db.execute("select category,reimbursable from queue where owner=? and uploaded=0", ("owner-b",)).fetchall() == [(None, 0)]
        db.execute("update queue set merchant=null,merchant_key=null,amount=null,currency=null,category=null,uploaded=1 where owner=? and id=?", ("owner-a", "synthetic-id"))
        assert db.execute("select merchant,amount,uploaded from queue where owner=?", ("owner-a",)).fetchone() == (None,None,1)
        assert not db.execute("select category from queue where owner=? and uploaded=0 and category is not null", ("owner-b",)).fetchall()
print("SQLite storage checks passed: account-scoped merchant rules, unknown category, deduplication, persistence across reopen, and post-sync field clearing.")

# Upgrade a populated v1 queue using the application's actual schema migration.
migration = re.findall(r'db\.execSQL\("(alter table queue add column [^"]+)"\);', source)
assert len(migration) == 4
ready = re.search(r'"(select id,merchant,merchant_key,amount,currency,posted,category,reimbursable,attempts from queue [^"]+)".*?\+\s*\(categorized', source, re.S)[1]
with sqlite3.connect(":memory:") as db:
    old_queue = re.sub(
        r", attempts integer not null default 0, next_attempt integer not null default 0, failed integer not null default 0, uploaded_at integer",
        "",
        schema[0],
    )
    db.execute(old_queue)
    db.executemany(
        "insert into queue(owner,id,posted,category) values (?,?,?,?)",
        [("a", "permanent", 1, "Shopping"), ("a", "delayed", 2, "Shopping"),
         ("a", "next", 3, "Shopping"), ("a", "unclassified", 4, None),
         ("b", "other-owner", 1, "Shopping")],
    )
    for statement in migration:
        db.execute(statement)
    assert db.execute("select count(*) from queue").fetchone()[0] == 5
    db.execute("update queue set failed=1, attempts=1 where id='permanent'")
    db.execute("update queue set next_attempt=30000, attempts=1 where id='delayed'")
    available = ready + "not null order by posted asc"
    assert [row[0] for row in db.execute(available, ("a", 0))] == ["next"]
    assert [row[0] for row in db.execute(available, ("a", 30000))] == ["delayed", "next"]
    assert [row[0] for row in db.execute(available, ("b", 0))] == ["other-owner"]
print("SQLite v1 migration preserves rows and per-item retry skips failed or delayed entries.")
