import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

const app = process.env.FINANCE_TEST_URL || "http://localhost:3000/";
const testArgs = ["--no-sandbox"];
if (process.env.FINANCE_TEST_IGNORE_HTTPS_ERRORS === "1") {
  testArgs.push("--ignore-certificate-errors");
}
const nav = (page, name) => page.locator("nav").getByRole("button", { name });
const open = (page, name) => nav(page, name).click();

async function browserRun(run) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: testArgs,
  });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

async function transaction(page, amount, note) {
  await page.getByRole("button", { name: /Log transaction/ }).click();
  await page.getByLabel("Amount (€)").fill(amount);
  await page.getByLabel("Note", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Save transaction" }).click();
}

test("mobile campaign, ledger, monthly reviews, projections and installable app shell", async () =>
  browserRun(async (browser) => {
    const context = await browser.newContext({
      viewport: { width: 360, height: 780 },
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(app);
    await page.waitForFunction(async () =>
      Boolean((await navigator.serviceWorker.getRegistration())?.active),
    );
    assert.equal(await page.locator("#month option").count(), 24);

    const squad = page.getByRole("region", { name: "Meet Your Squad" });
    const cards = squad.getByRole("button");
    assert.equal(await cards.count(), 4);
    assert.equal(
      new Set(
        await cards.evaluateAll((items) =>
          items.map((item) =>
            getComputedStyle(item).getPropertyValue("--accent"),
          ),
        ),
      ).size,
      4,
    );
    for (const [role, heading] of [
      ["THE AUDITOR", "Ezio Auditore"],
      ["THE GUARDIAN", "Kratos"],
      ["THE STRATEGIST", "Ghost"],
      ["THE CAPTAIN", "MS Dhoni"],
    ]) {
      const card = squad.getByRole("button", { name: new RegExp(role, "i") });
      await card.focus();
      await card.press("Enter");
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      await open(page, /Command/);
    }

    let days = 0;
    await open(page, /Ezio/);
    for (const month of await page
      .locator("#month option")
      .evaluateAll((options) => options.map((o) => o.value))) {
      await page.locator("#month").selectOption(month);
      days += await page.locator("[data-day]").count();
    }
    assert.equal(days, 731);
    await page.locator("#month").selectOption("2028-02");
    await page.getByRole("button", { name: "2028-02-29", exact: true }).click();
    await page.getByRole("button", { name: /Mark reviewed/ }).click();
    await transaction(page, "15.25", "synthetic ledger entry");
    await page.getByRole("button", { name: "Show all days" }).click();
    await page.getByLabel("Search").fill("missing");
    assert.match(await page.locator("#ledger").innerText(), /0 transactions/);
    await page.getByLabel("Search").fill("synthetic");
    await page.locator("[data-filter=type]").selectOption("income");
    assert.match(await page.locator("#ledger").innerText(), /0 transactions/);
    await page.locator("[data-filter=type]").selectOption("expense");
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Amount (€)").fill("27.50");
    await page.getByRole("button", { name: "Save transaction" }).click();
    assert.match(await page.locator("#ledger").innerText(), /27\.50/);

    await open(page, /Dhoni/);
    await page.getByRole("button", { name: "Mark month reconciled" }).click();
    assert.equal(
      await page.getByRole("button", { name: "Reopen month" }).count(),
      1,
    );
    assert.match(
      await page.locator(".milestones").innerText(),
      /First reconciled month\s+Unlocked/,
    );
    const slider = page.getByRole("slider", { name: "Inspect period" });
    await slider.press("End");
    assert.match(await page.locator(".chart-reading").innerText(), /^28-11/);
    await open(page, /Ezio/);
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await open(page, /Dhoni/);
    assert.equal(
      await page.getByRole("button", { name: "Mark month reconciled" }).count(),
      1,
    );

    await open(page, /Kratos/);
    await page.getByLabel("Goal", { exact: true }).fill("Desk");
    await page.getByLabel("Budget (€)", { exact: true }).fill("120");
    await page.getByRole("button", { name: "Add shopping goal" }).click();
    await page.getByLabel("Desk", { exact: true }).check();
    await page.getByRole("button", { name: "Remove Desk" }).click();
    await open(page, /Ghost/);
    await page.getByLabel("First 6 months rent").fill("500");
    await page.getByLabel("Next 18 months rent").fill("600");
    await page.getByRole("button", { name: "Run projection" }).click();
    assert.match(await page.locator("#content").innerText(), /13,800\.00/);
    await page.getByLabel("bank Debt").fill("1000");
    await page.getByRole("button", { name: "Save India finances" }).click();
    assert.match(await page.locator("#content").innerText(), /₹1,000/);
    await open(page, /Settings/);
    assert.equal(await page.locator("#importFile").count(), 0);
    const downloaded = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Export Daily Tracker (CSV)" })
      .click();
    const file = await downloaded;
    const content = await new Promise(async (resolve, reject) => {
      const chunks = [];
      const stream = await file.createReadStream();
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("end", () => resolve(Buffer.concat(chunks).toString()));
      stream.on("error", reject);
    });
    assert.equal(content.split("\r\n").length, 732);
    assert.match(content, /2028-02-29/);
    for (const name of [
      /Command/,
      /Ezio/,
      /Kratos/,
      /Ghost/,
      /Dhoni/,
      /Settings/,
    ]) {
      await open(page, name);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        String(name),
      );
    }
    const manifest = await page.evaluate(async () => {
      const response = await fetch(
        document.querySelector('link[rel="manifest"]').href,
      );
      if (!response.ok) throw Error("Manifest fetch failed");
      return response.json();
    });
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.icons.length, 2);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole("heading", { name: "Campaign overview" }).waitFor();
    assert.deepEqual(errors, []);
  }));

test("authenticated restore, cross-device polling, stale write protection and sign-out", async () =>
  browserRun(async (browser) => {
    const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
    ]);
    const user = {
      id: "11000000-0000-4000-8000-000000000001",
      aud: "authenticated",
      email: "synthetic@example.test",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    };
    const token =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
      Buffer.from(
        JSON.stringify({
          sub: user.id,
          exp: Math.floor(Date.now() / 1000) + 3600,
          role: "authenticated",
        }),
      ).toString("base64url") +
      ".c3ludGhldGlj";
    let deviceActive = false;
    let devicePaired = false;
    let deviceSynced = false;
    let record = null;
    let externalEdit = false;
    let backupFails = false;
    let wrongAcknowledgment = false;
    const history = [];
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    for (const context of contexts) {
      await context.route(
        "https://finance-test.supabase.co/**",
        async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          const method = request.method();
          const reply = (json, status = 200) =>
            route.fulfill({ json, status, headers: cors });
          if (method === "OPTIONS")
            return route.fulfill({ status: 204, headers: cors });
          if (url.pathname === "/auth/v1/token")
            return reply({
              access_token: token,
              refresh_token: "mock",
              token_type: "bearer",
              expires_in: 3600,
              user,
            });
          if (url.pathname === "/auth/v1/logout")
            return route.fulfill({ status: 204, headers: cors });
          assert.match(request.headers().authorization, /^Bearer ey/);
          if (url.pathname === "/rest/v1/finance_recovery_snapshots") {
            const id = url.searchParams.get("id")?.slice(3);
            return reply(
              id ? history.find((row) => String(row.id) === id) : history,
            );
          }
          if (url.pathname === "/rest/v1/rpc/save_finance_campaign") {
            const args = request.postDataJSON();
            if (externalEdit) {
              record = { revision: "remote-update", payload: { ...record.payload, notes: "remote version" } };
              externalEdit = false;
            }
            if (args.p_expected !== (record?.revision ?? null)) return reply(null);
            record = { payload: args.p_payload, revision: args.p_revision };
            return reply(record.revision);
          }
          if (url.pathname === "/rest/v1/rpc/replace_finance_campaign") {
            const args = request.postDataJSON();
            if (backupFails)
              return reply({ message: "Synthetic backup failure" }, 400);
            if (wrongAcknowledgment) return reply("synthetic-wrong-revision");
            assert.equal(args.p_expected, record?.revision ?? null);
            const payload = structuredClone(args.p_current ?? record.payload);
            history.unshift({
              id: history.length + 1,
              created_at: new Date().toISOString(),
              reason: args.p_reason,
              transaction_count: payload.tx.length,
              payload,
            });
            record = { payload: args.p_replacement, revision: args.p_revision };
            return reply(record.revision);
          }
          if (url.pathname === "/rest/v1/rpc/ezio_device_dashboard") {
            const { p_action, p_name } = request.postDataJSON();
            const device = {
              id: "00000000-0000-4000-8000-000000000001",
              created_at: "2026-12-05T00:00:00Z",
              expires_at: "2026-12-12T00:00:00Z",
              name: "Galaxy S25",
              paired_at: devicePaired ? "2026-12-05T00:01:00Z" : null,
              last_seen_at: devicePaired ? "2026-12-05T00:01:00Z" : null,
              last_sync_at: deviceSynced ? "2026-12-05T00:02:01Z" : null,
            };
            if (p_action === "issue") {
              assert.equal(p_name, "Galaxy S25");
              deviceActive = true;
              return reply({ ...device, code: "ezio1_" + "a".repeat(64) });
            }
            if (p_action === "revoke") {
              deviceActive = false;
              return reply({});
            }
            return reply({
              server_now: "2026-12-05T00:02:00Z",
              devices: deviceActive ? [device] : [],
            });
          }
          assert.equal(url.pathname, "/rest/v1/finance_snapshots");
          if (method === "GET") return reply(record ? [record] : []);
          if (method === "POST") {
            assert.equal(record, null);
            record = request.postDataJSON();
            return reply([{ revision: record.revision }], 201);
          }
          if (method === "PATCH") {
            if (externalEdit) {
              record = {
                ...record,
                revision: "remote-update",
                payload: { ...record.payload, notes: "remote version" },
              };
              externalEdit = false;
            }
            if (url.searchParams.get("revision") !== "eq." + record.revision)
              return reply([]);
            record = { ...record, ...request.postDataJSON() };
            return reply([{ revision: record.revision }]);
          }
          throw Error("Unexpected request: " + method + " " + url);
        },
      );
    }
    const [a, b] = await Promise.all(
      contexts.map((context) => context.newPage()),
    );
    async function signIn(page) {
      page.on("dialog", (dialog) => dialog.accept());
      await page.goto(app);
      await open(page, /Settings/);
      await page
        .getByLabel("Project URL")
        .fill("https://finance-test.supabase.co");
      await page.getByLabel("Publishable key").fill("sb_publishable_fake");
      await page.getByRole("button", { name: "Connect Supabase" }).click();
      await page.getByLabel("Email", { exact: true }).fill(user.email);
      await page
        .getByLabel("Password", { exact: true })
        .fill("synthetic-password");
      await page.locator("#login").click();
      await page.locator("#pickJson").waitFor();
    }
    await signIn(a);
    await a.getByLabel("Device name (optional)").fill("Galaxy S25");
    await a.getByRole("button", { name: "Create device code" }).click();
    const code = a.getByLabel("Device code", { exact: true });
    await code.waitFor();
    assert.equal(await code.inputValue(), "ezio1_" + "a".repeat(64));
    await a
      .locator("#ezioCodeDialog")
      .getByRole("button", { name: "Close" })
      .click();
    await a.waitForFunction(
      () => document.getElementById("ezioCodeValue").value === "",
    );
    await a.getByText("Code generated · awaiting app").waitFor();
    assert.equal(
      await a.getByRole("button", { name: "Test connection" }).count(),
      0,
    );
    devicePaired = true;
    await a.getByRole("button", { name: "Refresh devices" }).click();
    await a.getByText("Authenticated Android client").waitFor();
    await a.getByRole("button", { name: "Test connection" }).click();
    await a.getByText(/Waiting up to 60 seconds/).waitFor();
    deviceSynced = true;
    await a
      .getByText(
        "Connection verified. Finance HQ received a new successful sync.",
      )
      .waitFor();
    await a.getByText("Recently synced").waitFor();
    await a.getByRole("button", { name: "Revoke", exact: true }).click();
    await a.getByText("No active pairings.").waitFor();

    for (const [invalid, message] of [
      ["{", "not valid JSON"],
      ['{"version":2,"tx":[],"checked":[]}', "Unsupported backup version"],
      [
        '{"version":1,"tx":[],"checked":["bad"]}',
        "invalid or duplicate check-in",
      ],
    ]) {
      await a.locator("#importFile").setInputFiles({
        name: "invalid.json",
        mimeType: "application/json",
        buffer: Buffer.from(invalid),
      });
      await a.locator("#toast").filter({ hasText: message }).waitFor();
      assert.equal(record, null);
      assert.equal(history.length, 0);
    }
    const loan = {
      emiPayer: "Father", moratorium: false, tenureYears: 8,
      fatherEmisPaid: null, annualInterestRate: 4.25,
      fatherRepaymentDeadline: null, fatherRepaymentIncludesEmis: true,
    };
    const assertLoan = (payload) => {
      for (const [key, value] of Object.entries(loan)) assert.equal(payload.india[key], value);
    };
    await a.locator("#importFile").setInputFiles({
      name: "synthetic.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          checked: ["2028-02-29"],
          tx: [],
          allowance: 600,
          india: loan,
        }),
      ),
    });
    await a
      .locator("#recoveryDetails")
      .filter({ hasText: "synthetic.json" })
      .waitFor();
    backupFails = true;
    await a.locator("#recoveryConfirm").click();
    await a
      .locator("#recoveryStatus")
      .filter({ hasText: "Synthetic backup failure" })
      .waitFor();
    assert.equal(record, null);
    assert.equal(history.length, 0);
    backupFails = false;
    await a.locator("#recoveryConfirm").click();
    await a.locator("#toast").filter({ hasText: "Data imported" }).waitFor();
    await a
      .locator("#saved")
      .filter({ hasText: "Synced with Supabase" })
      .waitFor();
    assert.equal(record.payload.allowance, 600);
    assertLoan(record.payload);
    await a.locator("#csvFile").setInputFiles({
      name: "synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        'Date,Type,Category,Amount EUR,Note\r\n2026-12-10,expense,Rent,500.31,"Synthetic, ""quoted"" note"',
      ),
    });
    await a.getByRole("heading", { name: "Review CSV import" }).waitFor();
    const beforeFailedRecovery = structuredClone(record);
    const beforeFailedHistory = structuredClone(history);

    backupFails = true;
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryStatus").filter({ hasText: "Synthetic backup failure" }).waitFor();
    assert.deepEqual(record, beforeFailedRecovery);
    assert.deepEqual(history, beforeFailedHistory);

    backupFails = false;
    wrongAcknowledgment = true;
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryStatus").filter({ hasText: "Campaign replacement was not confirmed" }).waitFor();
    assert.deepEqual(record, beforeFailedRecovery);
    assert.deepEqual(history, beforeFailedHistory);
    assert.equal(await a.locator("#recoveryModal").evaluate((dialog) => dialog.open), true);

    wrongAcknowledgment = false;
    // Force a previous dialog's queued close to arrive after the current preview opened.
    await a.locator("#recoveryModal").dispatchEvent("close");
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryModal").waitFor({ state: "hidden", timeout: 10000 }).catch(async (error) => {
      throw new Error(await a.locator("#recoveryStatus").textContent(), { cause: error });
    });
    await a
      .locator("#saved")
      .filter({ hasText: "Synced with Supabase" })
      .waitFor();
    assert.equal(record.payload.tx[0].note, 'Synthetic, "quoted" note');
    await signIn(b);
    await open(b, /Ezio/);
    assert.match(await b.locator("#ledger").innerText(), /500\.31/);
    await transaction(a, "25", "second device sync");
    await a
      .locator("#saved")
      .filter({ hasText: "Synced with Supabase" })
      .waitFor();
    await b.evaluate(() => window.dispatchEvent(new Event("focus")));
    await b.getByText("second device sync", { exact: true }).waitFor();
    assertLoan(record.payload);

    externalEdit = true;
    await transaction(a, "5", "conflicting edit");
    await a.locator("#resolve").waitFor();
    assert.equal(record.payload.tx.length, 2);
    await a.locator("#resolve").click();
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryModal").waitFor({ state: "hidden" });
    assert.equal(history[0].reason, "cloud_reload");
    assert.equal(history[0].payload.tx.length, 3);
    const restoreRow = a
      .getByRole("row")
      .filter({ hasText: "Before CSV import" });
    await restoreRow.getByRole("button", { name: "Restore" }).click();
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryModal").waitFor({ state: "hidden" });
    assert.equal(record.payload.tx.length, 0);
    assert.equal(history[0].reason, "restore");
    assert.equal(history[0].payload.tx.length, 2);
    assertLoan(record.payload);
    assertLoan(history[0].payload);
    await a.getByRole("button", { name: "Reset campaign" }).click();
    await a.locator("#recoveryConfirm").click();
    await a.locator("#recoveryModal").waitFor({ state: "hidden" });
    assert.equal(record.payload.allowance, 0);
    assert.equal(history[0].reason, "reset");
    assert.equal(history[0].payload.allowance, 600);

    await a
      .locator("#saved")
      .filter({ hasText: "Synced with Supabase" })
      .waitFor();
    await a.getByRole("button", { name: "Sign out" }).click();
    await a.locator("#demoBanner").waitFor();
    assert.equal(await a.locator("#importFile").count(), 0);
    await open(a, /Ezio/);
    assert.match(await a.locator("#ledger").innerText(), /0 transactions/);
    assert.equal(
      await a.evaluate(() =>
        Object.values(localStorage).some((value) =>
          value.includes("Synthetic,"),
        ),
      ),
      false,
    );
  }));

test("Guardian accounts, balances and settlements feed Command Center and the Auditor", async () =>
  browserRun(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(app);
    await open(page, /Kratos/);
    const wallet = page.locator("[data-group=wallet]");
    await wallet.nth(0).fill("305");
    await wallet.nth(1).fill("25");
    await wallet.nth(2).fill("0");
    await page.getByRole("button", { name: "Save wallet" }).click();
    const account = page.locator("#accountForm");
    await account.getByLabel("Account name").fill("Sample wallet");
    await account.getByRole("button", { name: "Add account" }).click();
    await open(page, /Command/);
    await page.locator(".panel").filter({ hasText: "SPENDABLE MONEY" }).getByText("Unknown", { exact: true }).waitFor();

    await open(page, /Kratos/);
    const rename = page.locator("#accountRename");
    await rename.getByLabel("Rename account").selectOption("Sample wallet");
    await rename.getByLabel("New account name").fill("Sample renamed");
    await rename.getByRole("button", { name: "Rename account" }).click();
    await page.locator('[data-group="wallet"][data-num="Sample renamed"]').fill("40");
    await page.getByRole("button", { name: "Save wallet" }).click();
    const obligation = page.locator("#obligationForm");
    await obligation.getByLabel("Description").fill("Synthetic bill");
    await obligation.getByLabel("Amount (€)").fill("25");
    await obligation.getByRole("button", { name: "Add outstanding item" }).click();
    await obligation.getByLabel("Kind").selectOption("reimbursements");
    await obligation.getByLabel("Description").fill("Synthetic receipt");
    await obligation.getByLabel("Amount (€)").fill("15");
    await obligation.getByRole("button", { name: "Add outstanding item" }).click();
    await open(page, /Command/);
    await page.locator(".panel").filter({ hasText: "SPENDABLE MONEY" }).getByText(/345\.00/).waitFor();

    await open(page, /Kratos/);
    await page.locator(".row").filter({ hasText: "Synthetic receipt" }).getByRole("button", { name: "Settle" }).click();
    const settlement = page.locator("#settlementForm");
    await settlement.getByLabel("Settlement date").fill("2026-12-10");
    await settlement.locator("[name=account]").selectOption("Sample renamed");
    await settlement.getByRole("button", { name: "Record settlement" }).click();
    await open(page, /Ezio/);
    await page.locator("#month").selectOption("2026-12");
    await page.locator("[data-filter=account]").selectOption("Sample renamed");
    await page.getByText("Synthetic receipt", { exact: true }).waitFor();

    await page.locator("#quick").click();
    const tx = page.locator("#txForm");
    await tx.locator("[name=type]").selectOption("transfer");
    await tx.locator("[name=account]").selectOption("Sample renamed");
    await tx.locator("[name=toAccount]").selectOption("Cash");
    await tx.getByLabel("Amount (€)").fill("9");
    await tx.getByRole("button", { name: "Save transaction" }).click();
    await page.locator("#ledger").getByText("Sample renamed → Cash", { exact: true }).waitFor();
    await open(page, /Command/);
    await page.locator(".panel").filter({ hasText: "SPENDABLE MONEY" }).getByText(/345\.00/).waitFor();
  }));
