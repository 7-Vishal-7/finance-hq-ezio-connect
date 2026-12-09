import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("the Supabase migration isolates account rows and rejects stale revisions", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
    `);
    const migration = await readFile(
      new URL("../supabase.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    const alice = "11000000-0000-4000-8000-000000000001";
    const bob = "11000000-0000-4000-8000-000000000002";
    await db.query("insert into auth.users values ($1), ($2)", [alice, bob]);
    await db.exec("set role anon");
    await assert.rejects(
      db.query("select * from public.finance_snapshots"),
      /permission denied/,
    );
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    await db.query(
      "insert into public.finance_snapshots values ($1, '{}', 'first')",
      [alice],
    );
    const written = await db.query(
      "update public.finance_snapshots set revision = 'second' where user_id = $1 and revision = 'first' returning revision",
      [alice],
    );
    const stale = await db.query(
      "update public.finance_snapshots set revision = 'third' where user_id = $1 and revision = 'first' returning revision",
      [alice],
    );
    assert.deepEqual(written.rows, [{ revision: "second" }]);
    assert.equal(stale.rows.length, 0);
    await assert.rejects(
      db.query("update public.finance_snapshots set user_id = $1", [bob]),
      /row-level security/,
    );
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      bob,
    ]);
    assert.equal(
      (await db.query("select * from public.finance_snapshots")).rows.length,
      0,
    );
    assert.equal(
      (
        await db.query(
          "update public.finance_snapshots set revision = 'other' where user_id = $1 returning revision",
          [alice],
        )
      ).rows.length,
      0,
    );
    await assert.rejects(
      db.query(
        "insert into public.finance_snapshots values ($1, '{}', 'bad')",
        [alice],
      ),
      /row-level security/,
    );
  } finally {
    await db.close();
  }
});

test("recovery captures the previous state atomically, retains ten and isolates accounts", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
    `);
    for (const file of ["supabase.sql", "recovery.sql"]) {
      await db.exec(
        await readFile(new URL("../" + file, import.meta.url), "utf8"),
      );
    }
    const alice = "11000000-0000-4000-8000-000000000001";
    const bob = "11000000-0000-4000-8000-000000000002";
    await db.query("insert into auth.users values ($1), ($2)", [alice, bob]);
    const replace = (expected, current, next, reason = "json_import") =>
      db.query(
        "select public.replace_finance_campaign($1, $2, $3::jsonb, $4::jsonb, $5) as revision",
        [
          expected,
          crypto.randomUUID(),
          current && JSON.stringify(current),
          JSON.stringify(next),
          reason,
        ],
      );
    const use = (id) =>
      db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    const list = () =>
      db.query(
        "select * from public.finance_recovery_snapshots order by id desc",
      );
    const blank = { version: 1, checked: [], tx: [], allowance: 0 };
    await db.exec("set role anon");
    await assert.rejects(replace(null, blank, blank), /permission denied/);
    await db.exec("set role authenticated");
    await use(alice);
    let revision = (await replace(null, blank, { ...blank, allowance: 1 }))
      .rows[0].revision;
    assert.equal((await list()).rows[0].payload.allowance, 0);
    await assert.rejects(
      replace(revision, { ...blank, notes: "x".repeat(5_000_000) }, blank),
      /check constraint/,
    );
    await assert.rejects(
      replace(revision, null, { ...blank, notes: "x".repeat(5_000_000) }),
      /check constraint/,
    );
    await assert.rejects(replace("stale", null, blank), /another device/);
    assert.equal((await list()).rows.length, 1);
    assert.equal(
      (await db.query("select payload from public.finance_snapshots")).rows[0]
        .payload.allowance,
      1,
    );
    for (let allowance = 2; allowance <= 13; allowance++) {
      revision = (await replace(revision, null, { ...blank, allowance }))
        .rows[0].revision;
    }
    const retained = await list();
    assert.equal(retained.rows.length, 10);
    assert.equal(retained.rows.at(-1).payload.allowance, 3);
    await replace(revision, null, retained.rows.at(-1).payload, "restore");
    assert.equal((await list()).rows[0].payload.allowance, 13);
    await use(bob);
    assert.equal((await list()).rows.length, 0);
    await assert.rejects(
      db.query("delete from public.finance_recovery_snapshots"),
      /permission denied/,
    );
    await assert.rejects(replace(revision, null, blank), /another device/);
    await use(alice);
    assert.equal((await list()).rows.length, 10);
  } finally {
    await db.close();
  }
});
