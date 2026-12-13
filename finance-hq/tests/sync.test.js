import assert from "node:assert/strict";
import test from "node:test";
import { CampaignAcknowledgmentError, snapshotStore } from "../sync.js";

test("recovery accepts only the requested replacement revision", async () => {
  const request = {
    expected: "synthetic-old", revision: "synthetic-new", current: null,
    next: { version: 1, tx: [], checked: [] }, reason: "restore",
  };
  for (const response of ["unrelated-revision", null, { revision: request.revision }]) {
    const store = snapshotStore({ rpc: async () => ({ data: response, error: null }) }, "synthetic-owner");
    await assert.rejects(() => store.replace(request), CampaignAcknowledgmentError);
  }
  const store = snapshotStore({ rpc: async () => ({ data: request.revision, error: null }) }, "synthetic-owner");
  assert.equal(await store.replace(request), request.revision);
});

test("ordinary cloud save rejects the wrong revision and identifies a stale write", async () => {
  for (const data of ["unrelated-revision", null]) {
    const store = snapshotStore({ rpc: async () => ({ data, error: null }) }, "synthetic-owner");
    if (data === null) assert.equal(await store.write({}, "synthetic-old"), null);
    else await assert.rejects(() => store.write({}, "synthetic-old"), /not confirmed/);
  }
});
