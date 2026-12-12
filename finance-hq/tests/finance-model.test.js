import test from "node:test";
import assert from "node:assert/strict";
import { checkImport, defaults, validate } from "../campaign.js";
import { exportTransactions, findNewTransactions, importTransactions } from "../backup.js";
import { amortize, financialPosition, loanPosition, settleItem, transactionTotals } from "../finance-model.js";

const loan = {
  emiPayer: "Father",
  moratorium: false,
  tenureYears: 8,
  fatherEmisPaid: null,
  annualInterestRate: 4.25,
  fatherRepaymentDeadline: null,
  fatherRepaymentIncludesEmis: true,
};

const personal = {
  id: "synthetic-expense",
  date: "2026-12-10",
  type: "expense",
  category: "Groceries & supplements",
  amount: 24.12,
  note: "Fictional store",
  account: "Sample A",
  balanceStatus: "reflected",
  source: "manual",
};

test("all seven loan fields survive cloud normalization, unrelated saves and export/import", () => {
  const raw = { version: 1, tx: [], checked: [], india: loan };
  const loaded = validate(raw);
  loaded.notes = "Unrelated synthetic edit";
  const restored = checkImport(JSON.parse(JSON.stringify(loaded)));
  for (const [key, value] of Object.entries(loan)) assert.equal(restored.india[key], value);
  assert.throws(() => checkImport({ ...raw, india: { ...loan, moratorium: "false" } }), /Invalid india/);
  assert.throws(() => checkImport({ campaign_payload: raw }), /Unsupported backup version/);
});

test("unknown balances, funded protected reserves and liabilities determine spendable money", () => {
  const campaign = defaults();
  campaign.wallet = { "Sample A": 536.78, "Sample B": null };
  campaign.reserves.emergency = 200;
  campaign.reserves.savings = 100;
  campaign.liabilities = [{ id: "l1", amount: 32, status: "open" }];
  campaign.reimbursements = [{ id: "r1", amount: 52.13, status: "open" }];
  assert.equal(financialPosition(campaign).spendable, null);
  campaign.wallet["Sample B"] = 45;
  assert.equal(financialPosition(campaign).spendable, 249.78);
  assert.equal(financialPosition(campaign).pending, 52.13);
  assert.deepEqual(validate(campaignWithAccounts()).wallet, { "Sample account": null });
});

function campaignWithAccounts() {
  const campaign = defaults();
  campaign.wallet = { "Sample account": null };
  return campaign;
}

test("reflected expenses do not change balances and transfers do not enter spending", () => {
  const campaign = defaults();
  campaign.wallet = { "Sample A": 321, "Sample B": 43 };
  const transfer = { ...personal, id: "move", type: "transfer", category: "Transfer", amount: 42, toAccount: "Sample B" };
  campaign.tx = [personal, transfer, { ...personal, id: "refund", type: "refund", amount: 4.12 }];
  const restored = checkImport(campaign);
  assert.deepEqual(restored.wallet, campaign.wallet);
  assert.equal(restored.tx[0].balanceStatus, "reflected");
  assert.deepEqual(transactionTotals(restored.tx), { i: 0, e: 20, net: -20 });
  assert.throws(() => validate({ ...campaign, tx: [{ ...transfer, toAccount: transfer.account }] }), /two different/);
});

test("CSV preserves stable identifiers and detects both exact and legacy duplicates", () => {
  const fromCSV = importTransactions(exportTransactions([personal]));
  assert.deepEqual(fromCSV, [personal]);
  assert.deepEqual(findNewTransactions([personal], fromCSV), { added: [], duplicates: 1 });
  const a = { ...personal, id: "legacy-first" };
  const b = { ...personal, id: "legacy-second" };
  assert.deepEqual(findNewTransactions([personal], [a, b]), { added: [b], duplicates: 1 });
  assert.throws(() => findNewTransactions([personal], [{ ...personal, amount: 99 }]), /different ledger data/);
});

test("settlements link immutable financial facts to the ledger without changing the wallet", () => {
  const campaign = defaults();
  campaign.wallet = { "Sample A": 70 };
  campaign.liabilities.push({ id: "l", label: "Sample bill", amount: 11,
    category: "Health insurance", status: "open", dueDate: "2026-12-14" });
  campaign.reimbursements.push({ id: "r", label: "Sample repayment", amount: 17,
    category: "Reimbursement", status: "open", dueDate: null });
  const settlement = { date: "2026-12-14", account: "Sample A", balanceStatus: "reflected" };
  settleItem(campaign, "liabilities", "l", { ...settlement, id: "bill" });
  settleItem(campaign, "reimbursements", "r", { ...settlement, id: "receipt" });
  assert.throws(() => settleItem(campaign, "reimbursements", "r", { ...settlement, id: "dup" }));
  const restored = checkImport(campaign);
  assert.equal(financialPosition(restored).pending, 0);
  assert.equal(financialPosition(restored).liabilities, 0);
  assert.equal(restored.wallet["Sample A"], 70);
  assert.deepEqual(transactionTotals(restored.tx), { i: 17, e: 11, net: 6 });
  assert.throws(() => validate({ ...restored, tx: [] }), /matching ledger/);
});

test("father-paid EMI shifts full commitment while reducing bank principal only", () => {
  const india = { ...defaults().india, bankDebt: 90000, father: 39000, futureBank: 10000, pendingFather: 2000 };
  const result = loanPosition(india,
    [{ payer: "Father", principal: 450, interest: 250 }, { payer: "Self", principal: 600, interest: 150 }],
    [{ amount: 500 }]);
  assert.equal(result.bankOutstanding, 88950);
  assert.equal(result.familyOutstanding, 39200);
  assert.equal(result.interestPaid, 400);
  assert.equal(result.projectedDebt, 140150);
  const plan = amortize(result.bankOutstanding, 5, 96);
  const early = amortize(result.bankOutstanding, 5, 96, 500);
  assert.equal(plan.rows.at(-1).remaining, 0);
  assert.ok(early.interest < plan.interest && early.rows.length < plan.rows.length);
  assert.equal(amortize(1200, 0, 12).emi, 100);
  assert.equal(amortize(1200, null, 12).emi, null);
});
