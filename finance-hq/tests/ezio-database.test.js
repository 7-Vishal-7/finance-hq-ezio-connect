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

    for (const [index, migration] of migrations.entries()) {
      await db.exec(await read(migration));
      const fixture = fixtures.get(index);
      if (fixture) {
        const results = await db.exec(await read(companion + "tests/" + fixture));
        const summary = results.at(-1)?.rows[0]?.result;
        assert.match(summary, /passed$/);
        t.diagnostic(summary);
      }
    }
  } finally {
    await db.close();
  }
});
