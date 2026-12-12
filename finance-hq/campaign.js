import { transactionTypes, validDate, isAccountName, roundMoney } from "./finance-model.js";

export const months = Array.from({ length: 24 }, (_, i) =>
  new Date(Date.UTC(2026, 11 + i, 1)).toISOString().slice(0, 7),
);
export const cats = [
  "Rent",
  "Health insurance",
  "Groceries & supplements",
  "Transport",
  "Gym",
  "Mobile",
  "Grooming",
  "Eating out",
  "Toiletries",
  "Miscellaneous",
  "Shopping",
];
export const incomeCats = [
  "Blocked account",
  "Salary",
  "Sublet",
  "Family funding",
  "Other income",
  "Reimbursement",
];
const bounded = (value) => Number.isFinite(value) && value >= 0 && value <= 1e9;
const title = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 120;
const uuidLike = (value) => typeof value === "string" && !!value && value.length <= 200;
const boolean = (value) => typeof value === "boolean";
export const loanFields = {
  emiPayer: title,
  moratorium: boolean,
  tenureYears: (value) => Number.isFinite(value) && value > 0 && value <= 100,
  fatherEmisPaid: (value) => Number.isInteger(value) && bounded(value),
  annualInterestRate: (value) => bounded(value) && value <= 100,
  fatherRepaymentDeadline: validDate,
  fatherRepaymentIncludesEmis: boolean,
  disbursementMonth: (value) => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value),
};
export const transactionCategories = (type) => ({
  transfer: ["Transfer"], adjustment: ["Balance adjustment"],
  reimbursement: ["Reimbursement"], income: incomeCats,
}[type] ?? cats);

function structuredRows(raw, key, validator) {
  if (raw[key] === undefined) return [];
  if (!Array.isArray(raw[key])) throw Error("Invalid " + key + ".");
  const ids = new Set();
  return raw[key].map((row) => {
    if (!row || !uuidLike(row.id) || ids.has(row.id) || !validator(row))
      throw Error("Invalid or duplicate " + key + " item.");
    ids.add(row.id);
    return { ...row };
  });
}
export const defaults = () => ({
  version: 1,
  tx: [],
  checked: [],
  closed: {},
  budget: Object.fromEntries(cats.map((c) => [c, 0])),
  allowance: 0,
  wheySaving: 0,
  decTransportPaid: false,
  reserves: {
    emergency: 0,
    emergencyTarget: 1000,
    deficit: 0,
    deficitTarget: 400,
    shopping: 0,
    shoppingTarget: 0,
    savings: 0,
    savingsTarget: 0,
  },
  wallet: { Expatrio: null, Cash: null, "Axis Forex": null },
  india: {
    father: 0,
    pendingFather: 0,
    bankDebt: 0,
    futureBank: 0,
    bankFunds: 0,
    secondBlocked: 0,
    tuition: 0,
    chatgpt: 0,
    ...Object.fromEntries(Object.keys(loanFields).map((field) => [field, null])),
  },
  shopping: [],
  liabilities: [],
  reimbursements: [],
  loanPayments: [],
  familyPayments: [],
  scenario: { rent: 0, june: 0, gym: 0, sublet: 0 },
  snapshotDate: "",
  notes: "",
});
export const clone = (x) => JSON.parse(JSON.stringify(x));
export function validate(raw) {
  if (
    !raw ||
    raw.version !== 1 ||
    !Array.isArray(raw.tx) ||
    !Array.isArray(raw.checked)
  )
    throw Error("Not a Finance HQ v1 backup");
  const d = defaults();
  for (const group of ["budget", "reserves", "wallet", "india", "scenario"]) {
    if (raw[group] === undefined) continue;
    if (
      !raw[group] ||
      typeof raw[group] !== "object" ||
      Array.isArray(raw[group])
    ) {
      throw Error("Invalid " + group + " settings.");
    }
    if (group === "wallet") d.wallet = {};
    for (const [key, value] of Object.entries(raw[group])) {
      const known = Object.hasOwn(d[group], key);
      if (!known && !(group === "wallet" && isAccountName(key))) continue;
      const isValid = group === "india" && Object.hasOwn(loanFields, key)
        ? value === null || loanFields[key](value)
        : value === null && group === "wallet" || bounded(value);
      if (!isValid) throw Error("Invalid " + group + " setting: " + key);
      d[group][key] = value;
    }
  }
  for (const key of ["allowance", "wheySaving"]) {
    if (raw[key] === undefined) continue;
    if (!Number.isFinite(raw[key]) || raw[key] < 0 || raw[key] > 1e9) {
      throw Error("Invalid " + key);
    }
    d[key] = raw[key];
  }
  d.decTransportPaid = raw.decTransportPaid === true;
  d.snapshotDate =
    typeof raw.snapshotDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(raw.snapshotDate)
      ? raw.snapshotDate
      : "";
  d.notes = typeof raw.notes === "string" ? raw.notes.slice(0, 1000) : "";
  for (const month of months) {
    const review = raw.closed?.[month];
    if (
      Number.isFinite(review?.income) &&
      Number.isFinite(review?.expenses) &&
      typeof review.at === "string" &&
      Number.isFinite(Date.parse(review.at))
    ) {
      d.closed[month] = {
        income: review.income,
        expenses: review.expenses,
        at: review.at,
      };
    }
  }
  const goodDate = (x) =>
    typeof x === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(x) &&
    months.includes(x.slice(0, 7)) &&
    !isNaN(Date.parse(x)) &&
    new Date(x).toISOString().slice(0, 10) === x;
  const ids = new Set();
  d.tx = raw.tx.map((t) => {
    if (
      !t ||
      !goodDate(t.date) ||
      !Object.hasOwn(transactionTypes, t.type) ||
      !transactionCategories(t.type).includes(t.category) ||
      !Number.isFinite(t.amount) ||
      t.amount < 0.01 ||
      t.amount > 1000000 ||
      typeof t.id !== "string" ||
      !t.id ||
      t.id.length > 200 ||
      ids.has(t.id)
    )
      throw Error("Invalid or duplicate transaction");
    for (const key of ["account", "toAccount"]) {
      if (t[key] != null && !isAccountName(t[key])) throw Error("Invalid transaction account.");
    }
    if (t.type === "transfer" && (!t.account || !t.toAccount || t.account === t.toAccount))
      throw Error("A transfer needs two different accounts.");
    if (t.balanceStatus !== undefined && !["unknown", "reflected", "needs_update"].includes(t.balanceStatus))
      throw Error("Invalid balance status.");
    if (t.source !== undefined && !["manual", "csv", "ezio", "settlement"].includes(t.source))
      throw Error("Invalid transaction source.");
    if (t.type === "adjustment" && !["increase", "decrease"].includes(t.direction))
      throw Error("A balance adjustment needs a direction.");
    ids.add(t.id);
    return {
      id: t.id,
      date: t.date,
      type: t.type,
      category: t.category,
      amount: Math.round(t.amount * 100) / 100,
      note: String(t.note || "").slice(0, 200),
      ...(t.account != null && { account: t.account }),
      ...(t.type === "transfer" && { toAccount: t.toAccount }),
      ...(t.type === "adjustment" && { direction: t.direction }),
      ...(t.balanceStatus && { balanceStatus: t.balanceStatus }),
      ...(t.source && { source: t.source }),
    };
  });
  d.checked = [...new Set(raw.checked.filter(goodDate))];
  d.shopping = Array.isArray(raw.shopping)
    ? raw.shopping
        .filter(
          (x) =>
            x &&
            typeof x.name === "string" &&
            Number.isFinite(x.amount) &&
            x.amount >= 0,
        )
        .map((x) => ({ name: x.name, amount: x.amount, done: !!x.done }))
    : [];
  for (const group of ["liabilities", "reimbursements"]) {
    const categories = group === "liabilities" ? cats : ["Reimbursement"];
    d[group] = structuredRows(raw, group, (item) =>
      title(item.label) && bounded(item.amount) && item.amount > 0 &&
      categories.includes(item.category) && (item.dueDate === null || validDate(item.dueDate)) &&
      (item.status === "open" || item.status === "settled" && validDate(item.settledAt) && uuidLike(item.transactionId)));
  }
  for (const [group, type] of [["liabilities", "expense"], ["reimbursements", "reimbursement"]]) {
    for (const item of d[group].filter((entry) => entry.status === "settled")) {
      if (!d.tx.some((entry) => entry.id === item.transactionId && entry.type === type &&
          entry.date === item.settledAt && entry.amount === item.amount && entry.category === item.category))
        throw Error("A settled item is missing its matching ledger entry.");
    }
  }
  d.loanPayments = structuredRows(raw, "loanPayments", (entry) =>
    validDate(entry.date) && bounded(entry.principal) && bounded(entry.interest) &&
    entry.principal + entry.interest > 0 && title(entry.payer));
  d.familyPayments = structuredRows(raw, "familyPayments", (entry) =>
    validDate(entry.date) && bounded(entry.amount) && entry.amount > 0);
  if (roundMoney(d.loanPayments.reduce((total, entry) => total + entry.principal, 0)) > d.india.bankDebt)
    throw Error("Recorded loan principal payments exceed the confirmed disbursement.");
  return d;
}
export function checkImport(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Choose a Finance HQ JSON backup.");
  if (raw.version !== 1)
    throw Error("Unsupported backup version. Expected Finance HQ version 1.");
  const validated = validate(raw);
  if (validated.checked.length !== raw.checked.length)
    throw Error("The backup contains invalid or duplicate check-in dates.");
  if (
    raw.closed !== undefined &&
    (!raw.closed ||
      typeof raw.closed !== "object" ||
      Array.isArray(raw.closed) ||
      Object.keys(raw.closed).length !== Object.keys(validated.closed).length)
  ) {
    throw Error("The backup contains invalid monthly reviews.");
  }
  if (
    raw.shopping !== undefined &&
    (!Array.isArray(raw.shopping) ||
      raw.shopping.some(
        (item) =>
          !item ||
          typeof item.name !== "string" ||
          !item.name.trim() ||
          !Number.isFinite(item.amount) ||
          item.amount < 0 ||
          (item.done !== undefined && typeof item.done !== "boolean"),
      ))
  ) {
    throw Error("The backup contains invalid shopping goals.");
  }
  if (
    raw.tx.some(
      (item) =>
        item.note !== undefined &&
        (typeof item.note !== "string" || item.note.length > 200),
    ) ||
    (raw.notes !== undefined &&
      (typeof raw.notes !== "string" || raw.notes.length > 1000)) ||
    (raw.decTransportPaid !== undefined &&
      typeof raw.decTransportPaid !== "boolean") ||
    (raw.snapshotDate !== undefined &&
      raw.snapshotDate !== "" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(raw.snapshotDate) ||
        !Number.isFinite(Date.parse(raw.snapshotDate)) ||
        new Date(raw.snapshotDate).toISOString().slice(0, 10) !==
          raw.snapshotDate)) ||
    (raw.exportedAt !== undefined &&
      (typeof raw.exportedAt !== "string" ||
        !Number.isFinite(Date.parse(raw.exportedAt))))
  ) {
    throw Error("The backup contains invalid notes, dates or preferences.");
  }
  for (const group of ["budget", "reserves", "wallet", "india", "scenario"]) {
    if (
      raw[group] &&
      Object.keys(raw[group]).some(
        (key) => !Object.hasOwn(validated[group], key),
      )
    ) {
      throw Error("Unrecognized field in " + group + ".");
    }
  }
  return validated;
}
