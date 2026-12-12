export const transactionTypes = {
  expense: "Expense", income: "Income", transfer: "Internal transfer",
  refund: "Refund", reimbursement: "Reimbursement", adjustment: "Balance adjustment",
  shared_expense: "Shared expense",
};

export const validDate = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
export const isAccountName = (name) =>
  typeof name === "string" && /^[\p{L}\p{N} _.-]{1,60}$/u.test(name) &&
  name === name.trim() && !Object.hasOwn(Object.prototype, name);

function sumMoney(values) {
  return roundMoney(values.reduce((sum, value) => sum + value, 0));
}

export function financialPosition(campaign) {
  const values = Object.values(campaign.wallet);
  const known = values.filter(Number.isFinite);
  const confirmed = sumMoney(known);
  const unknownAccounts = values.length - known.length;
  const protectedReserves = sumMoney(["emergency", "deficit", "shopping", "savings"]
    .map((key) => campaign.reserves[key]));
  const liabilities = sumMoney(campaign.liabilities.filter((item) => item.status === "open").map((item) => item.amount));
  const pending = sumMoney(campaign.reimbursements.filter((item) => item.status === "open").map((item) => item.amount));
  return { confirmed, unknownAccounts, protectedReserves, liabilities, pending,
    spendable: !known.length || unknownAccounts ? null : roundMoney(confirmed - protectedReserves - liabilities) };
}

export function transactionTotals(entries) {
  const income = [], expenses = [];
  for (const entry of entries) {
    switch (entry.type) {
      case "expense":
      case "shared_expense":
        expenses.push(entry.amount);
        break;
      case "refund":
        expenses.push(-entry.amount);
        break;
      case "income":
      case "reimbursement":
        income.push(entry.amount);
        break;
    }
  }
  const i = sumMoney(income);
  const e = sumMoney(expenses);
  return { i, e, net: roundMoney(i - e) };
}

// Settlement records a ledger event without silently changing manual balances.
export function settleItem(campaign, group, id, transaction) {
  const item = campaign[group].find((candidate) => candidate.id === id);
  if (!item || item.status !== "open" || campaign.tx.some((entry) => entry.id === transaction.id))
    throw Error("This item has already been settled or is unavailable.");
  const type = group === "liabilities" ? "expense" : "reimbursement";
  item.status = "settled";
  item.settledAt = transaction.date;
  item.transactionId = transaction.id;
  campaign.tx.push({ ...transaction, type, amount: item.amount, category: item.category,
    note: item.label, source: "settlement" });
  delete campaign.closed[transaction.date.slice(0, 7)];
}

export function loanPosition(india, payments, familyPayments) {
  const principalPaid = sumMoney(payments.map((entry) => entry.principal));
  const bankOutstanding = roundMoney(india.bankDebt - principalPaid);
  const interestPaid = sumMoney(payments.map((entry) => entry.interest));
  const fatherEmis = sumMoney(payments.filter((entry) => entry.payer === "Father")
    .map((entry) => entry.principal + entry.interest));
  const returnedToFather = sumMoney(familyPayments.map((entry) => entry.amount));
  const familyOutstanding = Math.max(0, roundMoney(india.father + fatherEmis - returnedToFather));
  return { bankOutstanding, principalPaid, interestPaid, fatherEmis, returnedToFather, familyOutstanding,
    currentDebt: roundMoney(bankOutstanding + familyOutstanding),
    projectedDebt: roundMoney(bankOutstanding + familyOutstanding + india.futureBank + india.pendingFather) };
}

export function amortize(balance, annualRate, months, extra = 0) {
  if (!Number.isFinite(balance) || balance <= 0 ||
      !Number.isFinite(annualRate) || annualRate < 0 ||
      !Number.isInteger(months) || months < 1 || months > 1200 ||
      !Number.isFinite(extra) || extra < 0) return { emi: null, interest: null, rows: [] };
  const rate = annualRate / 1200;
  const emi = rate ? balance * rate / -Math.expm1(-months * Math.log1p(rate)) : balance / months;
  let remaining = balance;
  const rows = [];
  for (let month = 1; remaining > 0 && month <= months; month++) {
    const interest = roundMoney(remaining * rate);
    const principal = month === months ? remaining
      : Math.min(remaining, Math.max(0, roundMoney(emi + extra - interest)));
    remaining = roundMoney(remaining - principal);
    rows.push({ month, principal, interest, payment: roundMoney(principal + interest), remaining });
  }
  return { emi: roundMoney(emi), interest: sumMoney(rows.map((row) => row.interest)), rows };
}
