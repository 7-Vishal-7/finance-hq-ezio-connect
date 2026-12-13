import assert from "node:assert/strict";
import test from "node:test";
import { connect, snapshotStore } from "../sync.js";

const jwt = (role) => `synthetic.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.synthetic`;
const project = "https://synthetic.supabase.co/";

test("connection configuration rejects private keys and non-Supabase hosts", () => {
  for (const key of ["sb_secret_example", jwt("service_role"), jwt("authenticated"), "bad.token"]) {
    assert.throws(() => connect(project, key), /public publishable or legacy anon key/);
  }
  for (const url of ["https://example.invalid", "http://synthetic.supabase.co", project + "extra"]) {
    assert.throws(() => connect(url, "sb_publishable_synthetic"), /HTTPS Supabase/);
  }
  assert.ok(connect(project, "sb_publishable_synthetic").auth);
  assert.ok(connect(project, jwt("anon")).auth);
});

test("replacement is confirmed only when its revision is returned", async () => {
  const revision = crypto.randomUUID();
  const request = { expected: null, revision, current: {}, next: {}, reason: "restore" };
  for (const data of [null, crypto.randomUUID(), revision]) {
    const store = snapshotStore({
      async rpc(name, payload) {
        assert.equal(name, "replace_finance_campaign");
        assert.equal(payload.p_revision, revision);
        return { data, error: null };
      },
    }, "synthetic-owner");
    if (data === revision) {
      assert.equal(await store.replace(request), revision);
    } else {
      await assert.rejects(store.replace(request), /replacement was not confirmed/);
    }
  }
});
