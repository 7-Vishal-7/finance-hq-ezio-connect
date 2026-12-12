import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const companion = "../../ezio-connect/";
const migrations = [
  "../supabase.sql",
  "../recovery.sql",
  companion + "migration.sql",
  companion + "security-hardening.sql",
  companion + "device-scope.sql",
  companion + "device-dashboard.sql",
  "../migrations/007_campaign_integrity.sql",
];

test("Ezio backend migrations preserve payment and device boundaries", async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create table auth.sessions (
        id uuid primary key,
        user_id uuid not null,
        not_after timestamptz
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
      $$;
      grant usage on schema auth to authenticated;
    `);
    const fixtures = new Map([
      [2, "synthetic.sql"],
      [3, "revocation.sql"],
      [4, "device-scope.sql"],
      [5, "device-dashboard.sql"],
      [6, "campaign-integrity.sql"],
    ]);
    const read = (file) => readFile(new URL(file, import.meta.url), "utf8");

    let existingCode;
    for (const [index, migration] of migrations.entries()) {
      if (index === 6) {
        const owner = "01385407-4fb9-4c48-b712-e92bfac5743b";
        const session = "1b5236b5-044e-4469-86ab-7e93455431c2";
        await db.query("insert into auth.users values ($1)", [owner]);
        await db.query("insert into auth.sessions(id,user_id) values ($1,$2)", [session, owner]);
        await db.exec("set role authenticated");
        await db.query("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",
          [owner, JSON.stringify({ session_id: session })]);
        const issued = await db.query("select public.ezio_manage_device('issue')->>'code' as code");
        existingCode = issued.rows[0].code;
        await db.exec("reset role");
      }
      await db.exec(await read(migration));
      const fixture = fixtures.get(index);
      if (fixture) {
        const results = await db.exec(await read(companion + "tests/" + fixture));
        const summary = results.at(-1)?.rows[0]?.result;
        assert.match(summary, /passed$/);
        t.diagnostic(summary);
      }
    }
    await db.exec("set role anon");
    const paired = await db.query("select public.ezio_device_payment($1,'pair') as device", [existingCode]);
    assert.ok(paired.rows[0].device.expires_at);
    const inbox = await db.query("select public.ezio_device_payment($1,'list') as payments", [existingCode]);
    assert.deepEqual(inbox.rows[0].payments, []);
    await db.exec("reset role");

    await db.exec(await read("../migrations/007_campaign_integrity_rollback.sql"));
    const rolledBack = await db.query(`select
      to_regprocedure('public.save_finance_campaign(text,text,jsonb)') is null as removed,
      has_table_privilege('authenticated','public.finance_snapshots','update') as restored`);
    assert.deepEqual(rolledBack.rows, [{ removed: true, restored: true }]);
  } finally {
    await db.close();
  }
});
