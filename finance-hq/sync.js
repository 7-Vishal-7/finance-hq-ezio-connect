import { createClient } from "@supabase/supabase-js";

export function connect(url, key) {
  const match = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.exec(url);
  if (!match) throw Error("Enter your HTTPS Supabase project URL.");
  if (!/^sb_publishable_[\w-]+$/.test(key)) {
    try {
      const [, payload] = key.split(".");
      const claims = JSON.parse(
        atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
      );
      if (claims.role !== "anon" || key.split(".").length !== 3) throw Error();
    } catch {
      throw Error("Enter a public publishable or legacy anon key.");
    }
  }
  return createClient(url, key, {
    auth: { flowType: "pkce" },
    global: {
      fetch: (input, options) =>
        fetch(input, { ...options, cache: "no-store" }),
    },
  });
}

export class CampaignAcknowledgmentError extends Error {
  constructor() {
    super("Campaign replacement was not confirmed. Close the preview and refresh before retrying.");
    this.name = "CampaignAcknowledgmentError";
  }
}

export function snapshotStore(client, userId) {
  const table = () => client.from("finance_snapshots");
  return {
    async read() {
      const { data, error } = await table()
        .select("payload,revision")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async recoveryHistory() {
      const { data, error } = await client
        .from("finance_recovery_snapshots")
        .select("id,created_at,reason,transaction_count")
        .eq("user_id", userId)
        .order("id", { ascending: false })
        .limit(10);
      if (error) throw error;
      return data;
    },
    async recoverySnapshot(id) {
      const { data, error } = await client
        .from("finance_recovery_snapshots")
        .select("payload,created_at")
        .eq("user_id", userId)
        .eq("id", id)
        .single();
      if (error) throw error;
      return data;
    },
    async replace({ expected, revision, current, next, reason }) {
      const { data, error } = await client.rpc("replace_finance_campaign", {
        p_expected: expected,
        p_revision: revision,
        p_current: current,
        p_replacement: next,
        p_reason: reason,
      });
      if (error) throw error;
      if (data !== revision) throw new CampaignAcknowledgmentError();
      return data;
    },
    async write(payload, expected) {
      const revision = crypto.randomUUID();
      const received = await client.rpc("save_finance_campaign", {
        p_expected: expected, p_revision: revision, p_payload: payload,
      });
      if (!received.error) {
        if (received.data === null || received.data === revision) return received.data;
        throw Error("Campaign save was not confirmed.");
      }
      // Allows the preview to run against the previous backend until migration 007 is applied.
      if (received.error.code !== "PGRST202") throw received.error;
      const result =
        expected === null
          ? await table()
              .insert({ user_id: userId, payload, revision })
              .select("revision")
          : await table()
              .update({ payload, revision })
              .eq("user_id", userId)
              .eq("revision", expected)
              .select("revision");
      if (result.error?.code === "23505") return null;
      if (result.error) throw result.error;
      if (!result.data?.length) return null;
      if (result.data.length === 1 && result.data[0].revision === revision) return revision;
      throw Error("Campaign save was not confirmed.");
    },
  };
}
