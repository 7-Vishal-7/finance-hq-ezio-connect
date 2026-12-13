import { transactionTypes, transactionTotals, financialPosition, isAccountName, settleItem, loanPosition, amortize } from "./finance-model.js";
import { months, cats, incomeCats, defaults, clone, validate, checkImport, transactionCategories } from "./campaign.js";
import { CampaignAcknowledgmentError, connect, snapshotStore } from "./sync.js";
import { csv, exportTransactions, importTransactions, findNewTransactions } from "./backup.js";
import "./pwa.js";

const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const KEY = "finance-hq-v1",
  CFG = "finance-hq-cloud-v1";
let state = defaults();
let filter = { query: "", type: "", category: "", account: "", scope: "month" };
let page = "hq",
  month = months.includes(localDate().slice(0, 7))
    ? localDate().slice(0, 7)
    : months[0],
  selectedDay = "",
  editId = null,
  sb = null,
  session = null,
  cloudStamp = null,
  toastTimer;
function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const euro = (n) =>
  new Intl.NumberFormat("en-DE", { style: "currency", currency: "EUR" })
    .format(Number(n) || 0)
    .replace(/\s€/, " €");
const inr = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(n) || 0);
const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (a) => round(a.reduce((s, n) => s + Number(n || 0), 0));
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const pages = [
  ["hq", "◈", "Command center"],
  ["ezio", "✦", "Ezio · Auditor"],
  ["kratos", "Ω", "Kratos · Guardian"],
  ["ghost", "☠", "Ghost · Strategist"],
  ["dhoni", "🏏", "Dhoni · Captain"],
  ["settings", "⚙", "Settings & backup"],
];
const squad = {
  ezio: {
    name: "Ezio Auditore",
    role: "THE AUDITOR",
    icon: "✦",
    color: "#f5bc82",
    line: "Every coin leaves a trail. Know where yours goes.",
    desc: "Log daily transactions, track expenses, and analyze spending.",
  },
  kratos: {
    name: "Kratos",
    role: "THE GUARDIAN",
    icon: "Ω",
    color: "#ff778d",
    line: "Discipline protects what strength alone cannot.",
    desc: "Manage emergency funds, savings, reserves, and shopping budgets.",
  },
  ghost: {
    name: "Ghost",
    role: "THE STRATEGIST",
    icon: "☠",
    color: "#b99aff",
    line: "Prepare for the worst. Never count unconfirmed funds.",
    desc: "Simulate rent, project cash flow, and track Indian finances and debt.",
  },
  dhoni: {
    name: "MS Dhoni",
    role: "THE CAPTAIN",
    icon: "🏏",
    color: "#f5d477",
    line: "Stay composed. Finish the month, not just the day.",
    desc: "Review each month, track achievements and budgets, and plan your financial recovery.",
  },
};
function notice(s) {
  $("#toast").textContent = s;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 3500);
}
function save() {
  if (!session) {
    status("Demo data resets on reload");
    return;
  }
  dirty++;
  queueDraft();
  status(
    conflict
      ? "Sync conflict · export edits before reloading"
      : "Changes awaiting sync",
  );
  clearTimeout(timer);
  timer = setTimeout(sync, 450);
}
function stats(m) {
  let tx = state.tx.filter((t) => t.date.startsWith(m));
  const { i, e, net } = transactionTotals(tx);
  return {
    tx,
    i,
    e,
    net,
    checked: state.checked.filter((d) => d.startsWith(m)).length,
  };
}
function planned(m) {
  return Math.max(
    0,
    round(
      sum(Object.values(state.budget)) -
        (months.indexOf(m) < 4 ? state.wheySaving : 0) -
        (m === months[0] && state.decTransportPaid
          ? state.budget.Transport
          : 0),
    ),
  );
}
function scenario() {
  const a = state.scenario,
    b = state.budget,
    other = sum(Object.values(b)) - b.Rent - b.Gym + a.gym;
  const first = round(a.rent + other - state.allowance),
    later = round(a.june + other - state.allowance);
  const gap = round(first * 6 + later * 18 - state.wheySaving * 4);
  return {
    first,
    later,
    gap,
    extra: Math.max(0, round(gap - state.reserves.deficit - a.sublet)),
    funded: round(state.reserves.deficit + a.sublet),
    expense: round(a.rent + other),
  };
}
const card = (label, value, sub = "", cls = "") =>
  `<div class="panel"><div class="tag">${esc(label)}</div><div class="value ${cls}">${esc(value)}</div><small>${esc(sub)}</small></div>`;
const bar = (n, max, color = "") =>
  `<div class="bar ${color}"><i style="--progress:${Math.max(0, Math.min(100, max ? (n / max) * 100 : 0))}%"></i></div>`;
const reserve = (label, n, max, color) =>
  `<div class="panel"><div class="tag">${esc(label)}</div><div class="value">${euro(n)} <small>of ${euro(max)}</small></div>${bar(n, max, color)}<small>${max ? Math.round((n / max) * 100) : 0}% funded</small></div>`;
const hero = (k) => {
  let s = squad[k];
  return `<section class="panel hero" style="--accent:${s.color}"><div class="sigil">${s.icon}</div><div><div class="tag" style="color:${s.color}">${s.role}</div><h2>${s.name}</h2><p>${s.line}</p></div></section>`;
};
function lineChart(data, labels, series) {
  const w = 640,
    h = 220,
    L = 49,
    R = 12,
    T = 16,
    B = 35;
  const nums = data.flat();
  const low = Math.min(0, ...nums);
  const high = Math.max(0, ...nums);
  const increment = (high - low || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(increment));
  const step =
    ([1, 2, 2.5, 5, 10].find((value) => value * magnitude >= increment) || 10) *
    magnitude;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil((high || (low === 0 ? 1 : 0)) / step) * step;
  const tickLabel = new Intl.NumberFormat("en-DE", {
    notation: "compact",
    maximumFractionDigits: 2,
  });
  let x = (i) => L + (i * (w - L - R)) / Math.max(1, labels.length - 1),
    y = (v) => T + ((max - v) * (h - T - B)) / (max - min);
  let out = `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Financial trend chart">`;
  for (let i = 0; i <= Math.round((max - min) / step); i++) {
    const v = min + step * i;
    out += `<line class="gridline" x1="${L}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}"/><text x="3" y="${y(v) + 4}">${tickLabel.format(v)}</text>`;
  }
  labels.forEach((v, i) => {
    if (
      i % Math.max(1, Math.ceil(labels.length / 8)) === 0 ||
      i === labels.length - 1
    )
      out += `<text x="${x(i)}" y="${h - 10}" text-anchor="middle">${esc(v)}</text>`;
  });
  data.forEach((arr, j) => {
    out += `<polyline fill="none" stroke="${series[j].color}" stroke-width="2.5" stroke-linejoin="round" points="${arr.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>`;
  });
  const readings = labels.map(
    (label, index) =>
      label +
      " · " +
      series
        .map((item, j) => item.label + " " + euro(data[j][index]))
        .join(" · "),
  );
  const points = labels
    .map(
      (_, index) =>
        `<line data-guide="${index}" x1="${x(index)}" x2="${x(index)}" y1="${T}" y2="${h - B}" class="chart-guide" ${index ? 'visibility="hidden"' : ""}/>`,
    )
    .join("");
  return (
    '<div class="interactive-chart">' +
    out +
    points +
    '</svg><div class="legend">' +
    series
      .map((s) => `<span style="--c:${s.color}">${esc(s.label)}</span>`)
      .join("") +
    `</div><label class="chart-picker">Inspect period
    <input type="range" min="0" max="${labels.length - 1}" value="0" data-chart-reader data-readings="${esc(JSON.stringify(readings))}" aria-valuetext="${esc(readings[0])}">
    </label><output class="chart-reading">${esc(readings[0])}</output></div>`
  );
}
function breakdown(s) {
  let data = cats
    .map((c) => [
      c,
      transactionTotals(s.tx.filter((t) => t.category === c)).e,
    ])
    .filter((x) => x[1] > 0)
    .sort((a, b) => b[1] - a[1]);
  return data.length
    ? data
        .map(
          ([c, n]) =>
            `<div class="row"><span>${esc(c)}</span><b>${euro(n)}</b></div>${bar(n, s.e)}`,
        )
        .join("")
    : "<p>No expenses logged for this month.</p>";
}
function hq() {
  const s = stats(month),
    r = state.reserves,
    sc = scenario(),
    closed = Object.keys(state.closed).filter((m) => months.includes(m)).length;
  const position = financialPosition(state);
  return `<div class="grid">${card("CONFIRMED HOLDINGS", Object.values(state.wallet).some(Number.isFinite) ? euro(position.confirmed) : "Unknown", state.snapshotDate || "Wallet snapshot undated")}${card("SPENDABLE MONEY", position.spendable === null ? "Unknown" : euro(position.spendable), position.unknownAccounts ? "Some account balances are unknown" : "After protected reserves and liabilities" + (state.tx.some((entry) => entry.balanceStatus === "needs_update") ? " · wallet update needed" : ""))}${card("OUTSTANDING LIABILITIES", euro(position.liabilities), "Recorded open items")}${card("PENDING REIMBURSEMENTS", euro(position.pending), "Excluded from spendable money")}${card("PROTECTED RESERVES", euro(position.protectedReserves), "Funded allocations")}${card("MONTHLY BUDGET", euro(planned(month)), month)}${card("ACTUAL SPENDING", state.closed[month] ? euro(s.e) : "Incomplete", s.tx.length ? "Logged " + euro(s.e) : "No activity recorded")}<div class="panel"><div class="tag">SYNC STATUS</div><div class="value" id="overviewSync">${esc(session ? syncMessage || "Connecting…" : "Demo")}</div><small>Campaign ledger</small></div></div><div class="grid three">${reserve("EMERGENCY SHIELD", r.emergency, r.emergencyTarget, "green")}${reserve("DEFICIT HEALTH", r.deficit, r.deficitTarget, "red")}${card("SHOPPING INVENTORY", euro(r.shopping), "Allocated, not additional cash", "purple")}</div><div class="grid two"><section class="panel"><h2>Campaign trajectory</h2>${lineChart(
    [months.map(() => state.allowance), months.map(planned)],
    months.map((x) => x.slice(2)),
    [
      { label: "Allowance", color: "#59e5ff" },
      { label: "Planned spending", color: "#b99aff" },
    ],
  )}<small>Plans only · actuals appear in the Captain’s review</small></section><section class="panel"><h2>Mission status</h2><div class="row"><span>Campaign months closed</span><b>${closed}/24</b></div>${bar(closed, 24)}<div class="row"><span>Daily check-ins</span><b>${state.checked.length}/731</b></div>${bar(state.checked.length, 731, "green")}<div class="row"><span>Projected 24-month gap</span><b class="${sc.gap > 0 ? "bad" : "good"}">${euro(sc.gap)}</b></div><div class="row"><span>Extra funding needed</span><b>${euro(sc.extra)}</b></div><p>Pending income is excluded from wallet and reserves.</p></section></div><section aria-labelledby="squad-title"><h2 id="squad-title">Meet Your Squad</h2><div class="grid squad-grid">${Object.entries(
    squad,
  )
    .map(
      ([k, x]) =>
        `<button type="button" class="panel char" data-page="${k}" style="--accent:${x.color}"><span class="sigil" aria-hidden="true">${x.icon}</span><span class="char-name"><span class="tag">${x.role}</span><strong>${x.name}</strong></span><span class="char-description">${x.desc}</span></button>`,
    )
    .join("")}</div></section>`;
}
function calendar() {
  const [yr, mo] = month.split("-").map(Number),
    days = new Date(yr, mo, 0).getDate(),
    offset = (new Date(yr, mo - 1, 1).getDay() + 6) % 7;
  return `<div class="calendar">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<div class="week">${x}</div>`).join("")}${Array(offset).fill('<div class="day blank"></div>').join("")}${Array.from(
    { length: days },
    (_, i) => {
      let d = month + "-" + String(i + 1).padStart(2, "0"),
        t = state.tx.filter((t) => t.date === d),
        e = transactionTotals(t).e;
      return `<button class="day ${state.checked.includes(d) ? "checked" : ""} ${t.length ? "has" : ""}" data-day="${d}" aria-label="${d}" aria-pressed="${d === selectedDay}">${i + 1}${state.checked.includes(d) ? " ✓" : ""}<span>${t.length ? euro(e) : "—"}</span></button>`;
    },
  ).join("")}</div>`;
}
function transactions(list) {
  return list.length
    ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Category</th><th>Account</th><th>Note</th><th>Amount</th><th></th></tr></thead><tbody>${[
        ...list,
      ]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(
          (t) =>
            `<tr><td>${t.date}</td><td>${esc(t.category)}</td><td>${esc(t.account || "Unassigned")}${t.toAccount ? " → " + esc(t.toAccount) : ""}</td><td><span>${esc(t.note)}</span><br><small>${esc(transactionTypes[t.type])} · ${esc(t.source || (t.id.startsWith("ezio-") ? "ezio" : "legacy"))} · ${t.balanceStatus === "reflected" ? "Already reflected" : t.balanceStatus === "needs_update" ? "Wallet update needed" : "Balance treatment unknown"}</small></td><td>${euro(t.amount)}</td><td><button data-edit="${esc(t.id)}">Edit</button></td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : "<p>No transactions match this view.</p>";
}
function filteredLedger() {
  const d = selectedDay.startsWith(month) ? selectedDay : "";
  const query = filter.query.trim().toLowerCase();
  const matches = state.tx.filter(
    (t) =>
      (filter.scope === "campaign" ||
        (d ? t.date === d : t.date.startsWith(month))) &&
      (!filter.type || t.type === filter.type) &&
      (!filter.account || t.account === filter.account || t.toAccount === filter.account) &&
      (!filter.category || t.category === filter.category) &&
      (!query ||
        [t.note, t.category, t.date, t.amount]
          .join(" ")
          .toLowerCase()
          .includes(query)),
  );
  return `<p class="ledger-count" role="status">${matches.length} transaction${matches.length === 1 ? "" : "s"}</p>${transactions(matches)}`;
}

function ledgerFilters() {
  const options = (values, active) =>
    values
      .map(
        ([value, name]) =>
          `<option value="${esc(value)}" ${value === active ? "selected" : ""}>${esc(name)}</option>`,
      )
      .join("");
  return `<div class="ledger-filters">
    <label>Search<input type="search" data-filter="query" placeholder="Note, date, category or amount" value="${esc(filter.query)}"></label>
    <label>Period<select data-filter="scope">${options(
      [
        ["month", "Month or day"],
        ["campaign", "Entire campaign"],
      ],
      filter.scope,
    )}</select></label>
    <label>Type<select data-filter="type">${options(
      [
        ["", "All types"],
        ...Object.entries(transactionTypes),
      ],
      filter.type,
    )}</select></label>
    <label>Category<select data-filter="category">${options([["", "All categories"], ...[...cats, ...incomeCats].map((c) => [c, c])], filter.category)}</select></label>
    </div><label>Account<select data-filter="account">${options([["", "All accounts"], ...Object.keys(state.wallet).map((name) => [name, name])], filter.account)}</select></label><div id="ledger">${filteredLedger()}</div>`;
}

function ezio() {
  let s = stats(month),
    d = selectedDay && selectedDay.startsWith(month) ? selectedDay : "";
  return (
    hero("ezio") +
    `<div class="grid three">${card("INCOME", euro(s.i), "Logged only", "good")}${card("EXPENSES", euro(s.e), "Logged only", "bad")}${card("DAYS CHECKED", s.checked, "Mark days even when spending is zero")}</div><div class="grid two"><section class="panel"><h2>Daily quest log</h2><p>Choose any day in the 24-month campaign.</p>${calendar()}${d ? `<div class="row"><b>${d}</b><button data-check="${d}">${state.checked.includes(d) ? "Undo check-in" : "Mark reviewed ✓"}</button><button data-add="${d}">＋ Add</button></div>` : ""}</section><section class="panel"><h2>Spending intelligence</h2>${breakdown(s)}</section></div><section class="panel"><div class="row"><h2>${d ? "Transactions · " + d : "All monthly transactions"}</h2>${d ? '<button id="allDays">Show all days</button>' : ""}</div>${ledgerFilters()}</section>${session ? `<section class="panel"><h2>Ezio payment inbox</h2><button id="refreshInbox" type="button">Load captured payments</button><div id="webEzioInbox" aria-live="polite"></div></section>` : ""}`
  );
}
const numberField = (group, k, label, val, step = ".01") =>
  `<label>${esc(label)}<input type="number" min="0" max="1000000000" step="${step}" ${group === "wallet" ? "" : "required"} value="${esc(val ?? "")}" data-num="${esc(k)}" data-group="${group}"></label>`;
const accountOptions = () => '<option value="">Unassigned</option>' +
  Object.keys(state.wallet).map((name) => `<option>${esc(name)}</option>`).join("");

function obligations() {
  const list = (group) => state[group].map((item) => `
    <div class="row"><span>${esc(item.label)}
    <small> · ${item.status === "settled" ? "Settled " + esc(item.settledAt) : item.dueDate ? "Due " + esc(item.dueDate) : "Open"}</small></span>
    <b>${euro(item.amount)}</b>
    ${item.status === "open" ? `<button data-settle="${esc(item.id)}" data-group="${group}">Settle</button>` : ""}</div>`).join("");
  return `<section class="panel"><h2>Liabilities and reimbursements</h2>
    <h3>Outstanding liabilities</h3>${list("liabilities") || "<p>No liabilities recorded.</p>"}
    <h3>Pending reimbursements</h3>${list("reimbursements") || "<p>No reimbursements recorded.</p>"}
    <form id="obligationForm"><div class="fields">
    <label>Kind<select name="group"><option value="liabilities">Liability</option><option value="reimbursements">Reimbursement</option></select></label>
    <label>Description<input name="label" maxlength="120" required></label>
    <label>Amount (€)<input name="amount" type="number" min=".01" max="1000000" step=".01" required></label>
    <label>Due date<input name="dueDate" type="date"></label>
    <label>Expense category<select name="category">${cats.map((category) => `<option>${esc(category)}</option>`).join("")}</select></label>
    </div><button>Add outstanding item</button></form></section>`;
}

function educationLoan() {
  const i = state.india;
  const balances = loanPosition(i, state.loanPayments, state.familyPayments);
  const duration = Math.round((i.tenureYears ?? 0) * 12);
  const original = amortize(i.bankDebt, i.annualInterestRate, duration);
  const defaultEstimate = amortize(balances.bankOutstanding, i.annualInterestRate, duration);
  const choice = (value) => `<option value="">Unknown</option><option value="true" ${value === true ? "selected" : ""}>Yes</option><option value="false" ${value === false ? "selected" : ""}>No</option>`;
  return `<section class="panel"><h2>Education loan and family repayment · INR</h2>
    <div class="grid three">${card("BANK PRINCIPAL OUTSTANDING", inr(balances.bankOutstanding), "Disbursed principal less recorded principal repayments")}
    ${card("FAMILY COMMITMENT OUTSTANDING", inr(balances.familyOutstanding), "Original contribution plus confirmed father-paid EMI less repayments to him")}
    ${card("CURRENT AND PROJECTED DEBT", inr(balances.currentDebt), "Projected including future funding " + inr(balances.projectedDebt))}</div>
    <p>Historical repayments may be incomplete. The calculated balances use only confirmed entries recorded here. Estimated EMIs are excluded from actual payments.</p>
    <form id="loanTerms"><div class="fields">
    <label>Annual interest (%)<input type="number" name="annualInterestRate" value="${esc(i.annualInterestRate ?? "")}" min="0" max="100" step=".01"></label>
    <label>Tenure (years)<input type="number" name="tenureYears" value="${esc(i.tenureYears ?? "")}" min=".083333" max="100" step="any"></label>
    <label>Disbursement month (approximate)<input type="month" name="disbursementMonth" value="${esc(i.disbursementMonth ?? "")}"></label>
    <label>Moratorium<select name="moratorium">${choice(i.moratorium)}</select></label>
    <label>Current EMI payer<input name="emiPayer" value="${esc(i.emiPayer ?? "")}" maxlength="120"></label>
    <label>Father repayment deadline<input type="date" name="fatherRepaymentDeadline" value="${esc(i.fatherRepaymentDeadline ?? "")}"></label>
    <label>Legacy confirmed EMI count<input type="number" name="fatherEmisPaid" value="${esc(i.fatherEmisPaid ?? "")}" min="0" step="1"></label>
    <label>Legacy commitment includes EMIs<select name="fatherRepaymentIncludesEmis">${choice(i.fatherRepaymentIncludesEmis)}</select></label>
    </div><button>Save loan terms</button></form>
    <h3>Loan projection</h3><div class="row"><span>Estimated original monthly EMI</span><b>${original.emi === null ? "Terms incomplete" : inr(original.emi)}</b></div>
    <p>The extra-repayment scenario models the current calculated principal with the term entered below. It assumes monthly interest, no fees or moratorium and recalculates the scheduled installment for that horizon.</p>
    <form id="amortizationForm"><div class="fields">
    <label>Projection term (months)<input name="months" type="number" min="1" max="1200" value="${duration || ""}" required></label>
    <label>Additional monthly principal (₹)<input name="extra" type="number" min="0" step=".01" value="0" required></label>
    </div><button>Show amortization schedule</button></form>
    <div id="amortizationResult">${defaultEstimate.emi === null ? "<p>Enter a rate, term and principal to calculate.</p>" : ""}</div>
    <h3>Confirmed EMI payment history</h3>
    <p>Recorded principal ${inr(balances.principalPaid)} · recorded interest ${inr(balances.interestPaid)} · father-paid installments ${inr(balances.fatherEmis)}.</p>
    ${state.loanPayments.map((entry) => `<div class="row"><span>${esc(entry.date)} · ${esc(entry.payer)}</span><b>Principal ${inr(entry.principal)} · Interest ${inr(entry.interest)}</b></div>`).join("")}
    <form id="loanPaymentForm"><div class="fields">
    <label>Paid on<input name="date" type="date" required></label>
    <label>Payer<select name="payer"><option>Father</option><option>Self</option><option>Other</option></select></label>
    <label>Principal paid (₹)<input name="principal" type="number" min="0" max="1000000000" step=".01" required></label>
    <label>Interest paid (₹)<input name="interest" type="number" min="0" max="1000000000" step=".01" required></label>
    </div><button>Record confirmed EMI</button></form>
    <h3>Family repayment ledger</h3>
    ${state.familyPayments.map((entry) => `<div class="row"><span>${esc(entry.date)} · Repaid to father</span><b>${inr(entry.amount)}</b></div>`).join("")}
    <form id="familyPaymentForm"><div class="fields"><label>Paid on<input name="date" type="date" required></label>
    <label>Repaid to father (₹)<input name="amount" type="number" min=".01" max="1000000000" step=".01" required></label>
    </div><button>Record family repayment</button></form></section>`;
}

function saveStructuredForm(form) {
  if (session && (!ready || recovering)) throw Error("Wait for the private campaign to load.");
  const next = clone(state);
  const fields = Object.fromEntries(new FormData(form));
  const id = crypto.randomUUID();
  const amount = round(Number(fields.amount));
  switch (form.id) {
    case "accountForm": {
      const label = fields.label.trim();
      if (!isAccountName(label) || Object.hasOwn(next.wallet, label))
        throw Error("Choose a valid, unique account name.");
      next.wallet[label] = fields.amount === "" ? null : amount;
      break;
    }
    case "accountRename": {
      const previous = fields.oldLabel;
      const label = fields.label.trim();
      if (!Object.hasOwn(next.wallet, previous) || !isAccountName(label) || Object.hasOwn(next.wallet, label))
        throw Error("Choose an existing account and a new unique name.");
      next.wallet[label] = next.wallet[previous];
      delete next.wallet[previous];
      for (const entry of next.tx) {
        if (entry.account === previous) entry.account = label;
        if (entry.toAccount === previous) entry.toAccount = label;
      }
      if (filter.account === previous) filter.account = label;
      break;
    }
    case "obligationForm":
      next[fields.group].push({ id, label: fields.label.trim(), amount,
        category: fields.group === "liabilities" ? fields.category : "Reimbursement",
        dueDate: fields.dueDate || null, status: "open" });
      break;
    case "settlementForm":
      settleItem(next, fields.group, fields.item, { id, date: fields.date,
        account: fields.account || undefined, balanceStatus: fields.balanceStatus });
      break;
    case "loanTerms":
      for (const [field, value] of Object.entries(fields)) {
        next.india[field] = value === "" ? null :
          ["annualInterestRate", "tenureYears", "fatherEmisPaid"].includes(field) ? Number(value) :
          ["moratorium", "fatherRepaymentIncludesEmis"].includes(field) ? value === "true" : value;
      }
      break;
    case "loanPaymentForm": {
      const entry = { id, date: fields.date, payer: fields.payer,
        principal: round(Number(fields.principal)), interest: round(Number(fields.interest)) };
      if (next.loanPayments.some((payment) => ["date", "payer", "principal", "interest"]
        .every((key) => payment[key] === entry[key]))) throw Error("This EMI already appears in the history.");
      next.loanPayments.push(entry);
      break;
    }
    case "familyPaymentForm":
      if (next.familyPayments.some((entry) => entry.date === fields.date && entry.amount === amount))
        throw Error("This family repayment already appears in the history.");
      next.familyPayments.push({ id, date: fields.date, amount });
      break;
  }
  state = validate(next);
  form.closest("dialog")?.close();
  save();
  render();
  notice(session ? "Changes queued for sync" : "Changes recorded in demo");
}

function openSettlement(group, id) {
  const item = state[group].find((candidate) => candidate.id === id);
  if (!item || item.status !== "open" || $("#settlementDialog")?.open) return;
  const dialog = document.createElement("dialog");
  dialog.id = "settlementDialog";
  dialog.innerHTML = `<form id="settlementForm"><h2>Settle ${esc(item.label)}</h2>
  <input name="group" type="hidden" value="${group}"><input name="item" type="hidden" value="${esc(id)}">
  <p>${euro(item.amount)} will be entered in the ledger. Update your manual balance separately if this is new activity.</p>
  <label>Settlement date<input name="date" type="date" value="${esc(localDate())}" required></label>
  <label>Account<select name="account">${accountOptions()}</select></label>
  <label>Balance treatment<select name="balanceStatus"><option value="reflected">Already reflected in wallet</option><option value="needs_update">Wallet needs manual update</option><option value="unknown">Unknown</option></select></label>
  <div class="actions"><button type="button" id="cancelSettlement">Cancel</button><button>Record settlement</button></div></form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

async function refreshPaymentInbox() {
  const panel = $("#webEzioInbox");
  const owner = session?.user.id;
  if (!panel || !owner) return;
  panel.textContent = "Reading payments…";
  const { data, error } = await sb.from("ezio_payments")
    .select("id,merchant,amount,currency,posted_at,category,status,reimbursable")
    .eq("user_id", owner).eq("status", "pending").order("posted_at").limit(100);
  if (!panel.isConnected || session?.user.id !== owner) return;
  panel.innerHTML = error ? "<p>Could not load payments.</p>" : data.length ? data.map((item) =>
    `<div class="row"><span>${esc(item.merchant)} · ${esc(item.category)}${item.reimbursable ? " · Reimbursable" : ""}</span><b>${esc(item.currency)} ${esc(item.amount)}</b>
    <button data-review-payment="${esc(item.id)}" data-decision="verify" data-category="${esc(item.category)}" data-reimbursable="${item.reimbursable}">Verify</button>
    <button data-review-payment="${esc(item.id)}" data-decision="dismiss" data-category="${esc(item.category)}" data-reimbursable="${item.reimbursable}">Dismiss</button></div>`).join("")
    : "<p>No pending payments on the server.</p>";
}

function kratos() {
  const r = state.reserves;
  return (
    hero("kratos") +
    `<div class="grid three">${reserve("EMERGENCY SHIELD", r.emergency, r.emergencyTarget, "green")}${reserve("DEFICIT HEALTH", r.deficit, r.deficitTarget, "red")}${reserve("SHOPPING RESERVE", r.shopping, r.shoppingTarget, "purple")}${reserve("SAVINGS GOAL", r.savings, r.savingsTarget, "green")}</div><div class="grid two"><section class="panel"><h2>Reserve controls</h2><form data-finance-form><p>Update actual allocations only after money is received.</p><div class="fields">${Object.entries(
      r,
    )
      .map(([k, v]) =>
        numberField("reserves", k, k.replace(/([A-Z])/g, " $1"), v),
      )
      .join(
        "",
      )}</div><button class="primary">Save reserves</button></form></section><section class="panel"><h2>Wallet snapshot</h2><form data-finance-form><p>Manually reconciled balances. Leave a balance blank if unknown. Transactions never alter these balances automatically.</p>${Object.entries(
      state.wallet,
    )
      .map(([k, v]) => numberField("wallet", k, k, v))
      .join(
        "",
      )}<label>Snapshot date<input name="snapshotDate" type="date" value="${esc(state.snapshotDate)}"></label><label>Wallet notes<textarea name="notes" maxlength="1000">${esc(state.notes)}</textarea></label><button class="primary">Save wallet</button></form><form id="accountForm"><div class="fields"><label>Account name<input name="label" maxlength="60" required></label><label>Confirmed balance (€)<input name="amount" type="number" min="0" max="1000000000" step=".01"></label></div><button>Add account</button></form><form id="accountRename"><div class="fields">
    <label>Rename account<select name="oldLabel" required>${accountOptions()}</select></label>
    <label>New account name<input name="label" maxlength="60" required></label></div><button>Rename account</button></form></section></div><section class="panel"><h2>Shopping inventory</h2><div class="row"><span>Outstanding goals</span><b>${euro(sum(state.shopping.filter((item) => !item.done).map((item) => item.amount)))}</b></div>${state.shopping.length ? state.shopping.map((x, i) => `<div class="row"><label style="display:flex;align-items:center;margin:0"><input type="checkbox" data-shop="${i}" ${x.done ? "checked" : ""} style="width:auto">${esc(x.name)}</label><b>${euro(x.amount)}</b><button type="button" class="danger" data-remove-goal="${i}" aria-label="Remove ${esc(x.name)}">Remove</button></div>`).join("") : "<p>No shopping goals yet.</p>"}<form id="shoppingForm"><div class="fields"><label>Goal<input name="goal" maxlength="100" required></label><label>Budget (€)<input type="number" name="cost" min="0" max="1000000" step=".01" required></label></div><button>Add shopping goal</button></form></section>${obligations()}`
  );
}
function ghost() {
  const sc = scenario(),
    a = state.scenario,
    i = state.india;
  let remaining = Array.from({ length: 25 }, (_, j) =>
    round(
      state.reserves.deficitTarget -
        Math.min(j, 6) * sc.first -
        Math.max(j - 6, 0) * sc.later +
        Math.min(j, 4) * state.wheySaving,
    ),
  );
  return (
    hero("ghost") +
    `<div class="grid three">${card("MONTHLY EXPENSES", euro(sc.expense), "Before temporary whey saving")}${card("24-MONTH NET DEFICIT", euro(sc.gap), "Scenario · no job assumed", sc.gap > 0 ? "bad" : "good")}${card("EXTRA FUNDS NEEDED", euro(sc.extra), "After current reserve + expected sublet")}</div><div class="grid two"><section class="panel"><h2>Rent survival simulator</h2><form data-finance-form><div class="fields">${numberField("scenario", "rent", "First 6 months rent", a.rent)}${numberField("scenario", "june", "Next 18 months rent", a.june)}${numberField("scenario", "gym", "Planned gym", a.gym)}${numberField("scenario", "sublet", "Expected sublet income", a.sublet)}</div><button class="primary">Run projection</button></form><div class="row"><span>First 6 months deficit / month</span><b>${euro(sc.first)}</b></div><div class="row"><span>Next 18 months deficit / month</span><b>${euro(sc.later)}</b></div><p>Conservative baseline: no job income, constant allowance and other expenses, four months of whey savings and no prepaid transport adjustment. Projected gap after funding also assumes the expected sublet arrives.</p></section><section class="panel"><h2>Reserve depletion</h2>${lineChart(
      [remaining],
      remaining.map((_, j) => String(j)),
      [{ label: "Reserve if target fully funded", color: "#ff778d" }],
    )}<small>Negative values mean additional funding is needed.</small></section></div><section class="panel"><h2>India finances · INR</h2><div class="grid three">${card("FATHER CONTRIBUTION", inr(i.father), "Confirmed principal")}${card("PENDING FAMILY SUPPORT", inr(i.pendingFather), "Not received")}${card("PROJECTED TOTAL DEBT", inr(i.father + i.pendingFather + i.bankDebt + i.futureBank), "Principal only, including pending")}</div><form data-finance-form><div class="fields">${Object.entries(
      i,
    ).filter(([key]) => ["father","pendingFather","bankDebt","futureBank","bankFunds","secondBlocked","tuition","chatgpt"].includes(key))
      .map(([k, v]) =>
        numberField("india", k, k.replace(/([A-Z])/g, " $1"), v, "0.01"),
      )
      .join(
        "",
      )}</div><button class="primary">Save India finances</button></form><div class="row"><span>Projected remaining bank funds</span><b>${inr(i.bankFunds + i.futureBank - i.secondBlocked - i.tuition - i.chatgpt)}</b></div></section>${educationLoan()}`
  );
}
function dhoni() {
  const s = stats(month),
    cl = state.closed[month],
    rows = months.map((m) => ({
      m,
      ...stats(m),
      p: planned(m),
      closed: state.closed[m],
    }));
  const budget = planned(month);
  const completeness = cl ? "Reconciled month" : "Incomplete · recorded entries only";
  const variance = round(budget - s.e);
  const monthDays = new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5)),
    0,
  ).getDate();
  const achievements = [
    ["First entry", state.tx.length > 0],
    ["Seven days reviewed", state.checked.length >= 7],
    ["First reconciled month", Object.keys(state.closed).length > 0],
    [
      "Emergency goal funded",
      state.reserves.emergencyTarget > 0 &&
        state.reserves.emergency >= state.reserves.emergencyTarget,
    ],
  ];
  const guidance =
    s.checked < monthDays
      ? "Work through any unreviewed days before closing the month."
      : variance < 0
        ? "Start with the spending category furthest over plan. Adjust one upcoming expense at a time."
        : "Bring the ledger and account balances together before deciding how much to set aside.";
  return (
    hero("dhoni") +
    `<div class="grid three">${card("PLANNED EXPENSES", euro(planned(month)), "Current budget model")}${card("ACTUAL LOGGED EXPENSES", cl || s.tx.length ? euro(s.e) : "Unknown", completeness)}${card("LOGGED NET", euro(s.net), "Reconcile before closing", s.net < 0 ? "bad" : "good")}</div><div class="grid two"><section class="panel"><h2>Monthly performance</h2>${lineChart(
      [rows.map((x) => x.i), rows.map((x) => x.e)],
      months.map((x) => x.slice(2)),
      [
        { label: "Logged income", color: "#51e2a0" },
        { label: "Logged expenses", color: "#ff778d" },
      ],
    )}<small>Zero means no recorded amount, not confirmed zero spending.</small></section><section class="panel"><h2>Monthly review</h2><p>${guidance}</p><div class="row"><span>Logged budget variance</span><b class="${variance < 0 ? "bad" : "good"}">${s.tx.length || cl ? euro(variance) : "Unknown"}</b></div><div class="row"><span>Logged budget utilization</span><b>${budget && (s.tx.length || cl) ? Math.round(s.e * 100 / budget) + "%" : "Unknown"}</b></div>${bar(s.e, budget, variance < 0 ? "red" : "green")}<div class="row"><span>Days reviewed</span><b>${s.checked}/${monthDays}</b></div><div class="row"><span>Month status</span><b>${cl ? "CLOSED" : "OPEN"}</b></div><button id="closeMonth" class="primary">${cl ? "Reopen month" : "Mark month reconciled"}</button><p>Closing records a snapshot; any later edit reopens that month.</p></section></div><section class="panel milestones"><h2>Achievements</h2><ul>${achievements.map(([name, unlocked]) => `<li><span>${name}</span><span class="${unlocked ? "badge" : "muted"}">${unlocked ? "Unlocked" : "Locked"}</span></li>`).join("")}</ul></section><section class="panel"><h2>24-month scoreboard</h2><div class="tablewrap"><table><thead><tr><th>Month</th><th>Plan</th><th>Logged income</th><th>Logged expense</th><th>Net</th><th>Status</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${x.m}</td><td>${euro(x.p)}</td><td>${euro(x.i)}</td><td>${euro(x.e)}</td><td class="${x.net < 0 ? "bad" : "good"}">${euro(x.net)}</td><td>${x.closed ? "CLOSED" : "OPEN"}</td></tr>`).join("")}</tbody></table></div></section>`
  );
}
function settings() {
  const account = session || recovering;
  return `<div class="grid two"><section class="panel"><h2>Monthly budget</h2><form id="budgetForm"><div class="fields">${numberField("root", "allowance", "Monthly allowance", state.allowance)}${numberField("root", "wheySaving", "Whey saving / month (first 4)", state.wheySaving)}${cats.map((c) => numberField("budget", c, c, state.budget[c])).join("")}</div><label class="inline"><input type="checkbox" name="transportPaid" ${state.decTransportPaid ? "checked" : ""}> December transport already paid</label><button class="primary">Save budget</button></form></section>
  <section class="panel"><h2>Backup & restore</h2>
  <p>JSON restores the full campaign. Transaction CSV adds rows to the ledger. Daily CSV includes all 731 campaign days for Google Sheets.</p>
  ${session && ready && !recovering ? '<div class="actions start"><button id="pickJson" class="primary">Import Financial Data (JSON)</button><button id="pickCsv">Import Transactions (CSV)</button></div><input hidden id="importFile" type="file" accept=".json,application/json"><input hidden id="csvFile" type="file" accept=".csv,text/csv">' : "<p>Sign in to import or restore financial data.</p>"}
  <div class="actions start"><button id="exportJson">Export Full Backup (JSON)</button><button id="exportCsv">Export Transactions (CSV)</button><button id="exportDaily">Export Daily Tracker (CSV)</button></div>
  ${session && ready && !recovering && localStorage.getItem(KEY) ? '<button id="importLegacy">Restore starter data from this browser</button>' : ""}
  <p>Google Sheets remains an independent backup. Export a CSV to update it yourself.</p><a href="https://sheets.google.com" target="_blank" rel="noopener">Open Google Sheets</a></section></div>
  <section class="panel recovery-history"><h2>Backup History</h2>
  <p>The latest 10 safety snapshots are kept in your private account.</p>
  <div id="backupHistory" aria-live="polite">${session && ready ? "Loading backups…" : "Sign in to view your backups."}</div>
  ${session && ready && !recovering ? '<div class="actions start"><button id="resetCampaign" class="danger">Reset campaign</button></div>' : ""}
  </section><section class="panel recovery-history"><h2>Ezio Connect</h2>
  ${
    session && !recovering
      ? `<p>Pair a phone with access to Expatrio payments only. Each code expires after seven days.</p>
    <label>Device name (optional)<input id="ezioDeviceName" maxlength="60" placeholder="Galaxy S25" autocomplete="off"></label>
    <div class="actions start"><button id="ezioIssue" class="primary">Create device code</button><button id="ezioList">Refresh devices</button></div>
    <p id="ezioTestStatus" role="status"></p>
    <div id="ezioDevices" aria-live="polite">Loading devices…</div>
    <dialog id="ezioCodeDialog" aria-labelledby="ezioCodeTitle">
      <h2 id="ezioCodeTitle">Ezio device code</h2>
      <p>Enter this code in Ezio Connect. Treat it like a password. It can be shown only once.</p>
      <label>Device code<input id="ezioCodeValue" readonly autocomplete="off"></label>
      <p id="ezioCodeExpiry"></p>
      <form method="dialog"><button>Close</button></form>
    </dialog>`
      : "<p>Sign in to manage paired phones.</p>"
  }
  </section><section class="panel" id="account"><h2>Private cloud account</h2>
  ${!hostedConfig.url && !account ? `<div class="fields"><label>Project URL<input id="sbUrl" type="url" placeholder="https://project.supabase.co" value="${esc(config.url || "")}"></label><label>Publishable key<input id="sbKey" placeholder="sb_publishable_…" value="${esc(config.key || "")}"></label></div><button id="connectCloud">Connect Supabase</button>` : ""}
  ${
    recovering
      ? '<label>New password<input id="password" type="password" autocomplete="new-password"></label><button id="updatePassword" class="primary">Update password</button>'
      : session
        ? `<p>Signed in as ${esc(session.user.email || "your cloud account")}. Changes sync automatically across devices.</p><div class="actions start"><button id="syncNow">Sync now</button><button id="resolve" class="danger" ${conflict ? "" : "hidden"}>Load cloud version</button><button id="logout">Sign out</button></div>`
        : '<div class="fields"><label>Email<input id="email" type="email" autocomplete="email"></label><label>Password<input id="password" type="password" autocomplete="current-password"></label></div><div class="actions start"><button id="login" class="primary">Sign in</button><button id="signup">Create account</button><button id="resetPassword">Reset password</button></div>'
  }
  <p id="cloudStatus" role="status">${esc(syncMessage)}</p>
  ${pendingDrafts().length ? '<div class="actions start"><button id="reviewDraft">Review unsent draft</button><button id="discardDraft">Discard latest unsent draft</button></div>' : ""}</section>`;
}
const EZIO_RECENT_SYNC_MS = 20 * 60 * 1000;

async function ezioDashboardCall(action, id = null, name = null) {
  const { data, error } = await sb.rpc("ezio_device_dashboard", {
    p_action: action,
    p_id: id,
    p_name: name,
  });
  if (error) throw error;
  return data;
}

function renderEzioDevices(panel, { devices, server_now }) {
  const now = Date.parse(server_now);
  const date = (value) =>
    value ? esc(formatBackupDate(value)) : "No activity recorded";
  panel.innerHTML = devices.length
    ? devices
        .map((device) => {
          const expired = Date.parse(device.expires_at) <= now;
          const recent =
            device.last_sync_at &&
            now - Date.parse(device.last_sync_at) <= EZIO_RECENT_SYNC_MS;
          const status = expired
            ? "Credential expired"
            : recent
              ? "Recently synced"
              : device.paired_at
                ? "Authenticated Android client"
                : "Code generated · awaiting app";
          const name =
            device.name ||
            (device.paired_at ? "Unnamed Android device" : "Unnamed pairing");
          return `<div class="ezio-device">
      <div class="row"><strong>${esc(name)}</strong><span class="tag">${status}</span></div>
      <dl class="ezio-device-details">
        <dt>Last connection</dt><dd>${date(device.last_seen_at)}</dd>
        <dt>Last successful sync</dt><dd>${date(device.last_sync_at)}</dd>
        <dt>Credential expiry</dt><dd>${date(device.expires_at)}</dd>
      </dl>
      <div class="actions start">
        ${!expired && device.paired_at ? `<button data-ezio-test="${esc(device.id)}">Test connection</button>` : ""}
        <button class="danger" data-ezio-revoke="${esc(device.id)}">Revoke</button>
      </div>
    </div>`;
        })
        .join("")
    : "<p>No active pairings.</p>";
}

async function refreshEzioDevices() {
  const panel = $("#ezioDevices");
  const owner = session?.user.id;
  if (!panel || !owner) return;
  try {
    const data = await ezioDashboardCall("list");
    if (panel.isConnected && session?.user.id === owner)
      renderEzioDevices(panel, data);
  } catch {
    if (panel.isConnected && session?.user.id === owner)
      panel.textContent =
        "Could not load Ezio devices. Tap Refresh devices to retry.";
  }
}

async function testEzioConnection(id, panel, stillHere) {
  if (panel.dataset.testing) return;
  panel.dataset.testing = "true";
  const status = $("#ezioTestStatus");
  try {
    const initial = await ezioDashboardCall("status", id);
    if (!stillHere()) return;
    if (!initial.devices[0]) {
      status.textContent = "This device has been revoked.";
      return;
    }
    const start = Date.parse(initial.server_now);
    status.textContent =
      "On the phone, open Ezio Connect and tap Sync and refresh. Waiting up to 60 seconds…";
    const deadline = Date.now() + 60_000;
    while (stillHere() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (!stillHere()) return;
      const check = await ezioDashboardCall("status", id);
      if (!stillHere()) return;
      const device = check.devices[0];
      if (
        !device ||
        Date.parse(device.expires_at) <= Date.parse(check.server_now)
      ) {
        status.textContent =
          "This device credential has expired or been revoked.";
        return;
      }
      if (Date.parse(device.last_sync_at) > start) {
        status.textContent =
          "Connection verified. Finance HQ received a new successful sync.";
        await refreshEzioDevices();
        return;
      }
    }
    if (stillHere())
      status.textContent =
        "No new sync arrived during the test. The phone may be offline or the app may be closed.";
  } finally {
    delete panel.dataset.testing;
  }
}

async function manageEzioDevice(button) {
  const owner = session?.user.id;
  const panel = $("#ezioDevices");
  if (!owner || !sb || recovering || !panel) return;
  const stillHere = () => panel.isConnected && session?.user.id === owner;
  button.disabled = true;
  try {
    if (button.dataset.ezioTest) {
      await testEzioConnection(button.dataset.ezioTest, panel, stillHere);
      return;
    }
    if (button.id === "ezioIssue") {
      const result = await ezioDashboardCall(
        "issue",
        null,
        $("#ezioDeviceName").value.trim() || null,
      );
      if (!stillHere()) return;
      const dialog = $("#ezioCodeDialog");
      const field = $("#ezioCodeValue");
      field.value = result.code;
      $("#ezioCodeExpiry").textContent =
        "Expires " + formatBackupDate(result.expires_at);
      dialog.addEventListener(
        "close",
        () => {
          field.value = "";
        },
        { once: true },
      );
      dialog.showModal();
      field.select();
    } else if (button.dataset.ezioRevoke) {
      await ezioDashboardCall("revoke", button.dataset.ezioRevoke);
      if (stillHere()) notice("Ezio device revoked.");
    }
    if (stillHere()) await refreshEzioDevices();
  } catch (error) {
    if (stillHere()) {
      if (button.dataset.ezioTest)
        $("#ezioTestStatus").textContent =
          "Connection test could not reach Finance HQ.";
      notice(error.message || "Could not manage Ezio devices.");
    }
  } finally {
    button.disabled = false;
  }
}
function render() {
  if (recovering) page = "settings";
  const p = pages.find((x) => x[0] === page);
  $("#eyebrow").textContent =
    page === "hq" ? "COMMAND CENTER" : "SQUAD / " + p[2].toUpperCase();
  $("#pageTitle").textContent = page === "hq" ? "Campaign overview" : p[2];
  const nav = $("#nav");
  const scrollLeft = nav.scrollLeft;
  nav.innerHTML = pages
    .map(
      ([k, i, l]) =>
        `<button class="${page === k ? "active" : ""}" data-page="${k}" ${k === page ? 'aria-current="page"' : ""}><span>${i}</span>${l}</button>`,
    )
    .join("");
  nav.scrollLeft = scrollLeft;
  $("#month").value = month;
  $("#content").innerHTML = { hq, ezio, kratos, ghost, dhoni, settings }[
    page
  ]();
  if (page === "settings") {
    void refreshHistory();
    void refreshEzioDevices();
  }
  const locked = Boolean(recovering || (session && !ready));
  $("#quick").disabled = locked;
  $("#content")
    .querySelectorAll("input, button, select")
    .forEach((element) => {
      if (locked && !element.closest("#account")) element.disabled = true;
    });
  $("#accountButton").textContent = session ? "Account" : "Sign in";
  $("#demoBanner").hidden = Boolean(session);
  status(syncMessage);
}
function openTx(date, id) {
  if (recovering || (session && !ready)) return;
  editId = id || null;
  const f = $("#txForm"),
    t = state.tx.find((x) => x.id === id);
  f.reset();
  f.elements.date.value =
    t?.date ||
    date ||
    (localDate().startsWith(month) ? localDate() : month + "-01");
  f.elements.type.value = t?.type || "expense";
  const accounts = Object.keys(state.wallet);
  for (const field of ["account", "toAccount"]) {
    const known = [...new Set([...accounts, t?.[field]].filter(Boolean))];
    f.elements[field].innerHTML = '<option value="">Unassigned</option>' +
      known.map((account) => `<option>${esc(account)}</option>`).join("");
    f.elements[field].value = t?.[field] ?? "";
  }
  f.elements.balanceStatus.value = t?.balanceStatus ?? "unknown";
  f.elements.direction.value = t?.direction ?? "increase";
  categories();
  if (t) f.elements.category.value = t.category;
  f.elements.amount.value = t?.amount || "";
  f.elements.note.value = t?.note || "";
  $("#modalTitle").textContent = t ? "Edit transaction" : "Log transaction";
  $("#deleteTx").hidden = !t;
  $("#modal").showModal();
}
function categories() {
  let f = $("#txForm");
  const type = f.elements.type.value;
  $("#transferDestination").hidden = type !== "transfer";
  $("#adjustmentDirection").hidden = type !== "adjustment";
  f.elements.category.innerHTML = transactionCategories(type)
    .map((c) => `<option>${esc(c)}</option>`)
    .join("");
}
function download(name, data, mime) {
  let a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportDaily() {
  const days = Array.from({ length: 731 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
  );
  download(
    "finance-hq-daily.csv",
    csv([
      [
        "Date",
        "Month",
        "Income",
        ...cats,
        "Total expenses",
        "Net",
        "Logged?",
        "Notes",
      ],
      ...days.map((d) => {
        let t = state.tx.filter((x) => x.date === d),
          inc = transactionTotals(t).i,
          ex = cats.map((c) => transactionTotals(t.filter((x) => x.category === c)).e),
          has = t.length || state.checked.includes(d);
        return [
          d,
          d.slice(0, 7),
          has ? inc : "",
          ...ex.map((n) => (has ? n : "")),
          has ? sum(ex) : "",
          has ? round(inc - sum(ex)) : "",
          state.checked.includes(d) ? "TRUE" : "FALSE",
          t
            .map((x) => x.note)
            .filter(Boolean)
            .join("; "),
        ];
      }),
    ]),
    "text/csv",
  );
}
const hostedConfig = {
  url: import.meta.env.VITE_SUPABASE_URL,
  key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
};
let config = hostedConfig;
let subscription;
let store;
let ready = false;
let dirty = 0;
let conflict = false;
let pending;
let timer;
let syncMessage = "";
let draftEnabled = true;
const draftTab = crypto.randomUUID();
const draftPrefix = () => `finance-hq-draft:${session?.user.id}:`;
const draftKey = () => draftPrefix() + draftTab;

function queueDraft() {
  if (!session || !ready || !draftEnabled) return;
  try {
    localStorage.setItem(draftKey(), JSON.stringify({ payload: state, revision: cloudStamp, savedAt: new Date().toISOString() }));
  } catch {
    draftEnabled = false;
    notice("This browser could not store an offline draft. Export JSON before closing.");
  }
}

function clearDraft(key = draftKey()) {
  try { localStorage.removeItem(key); } catch {}
}

function pendingDrafts() {
  if (!session || !ready) return [];
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(draftPrefix()) && key !== draftKey())
      .concat(dirty ? [] : [draftKey()])
      .flatMap((key) => {
        const draft = JSON.parse(localStorage.getItem(key));
        return draft?.payload ? [{ ...draft, key }] : [];
      }).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch { return []; }
}
let recovering = false;
let authBusy = false;

function status(message) {
  syncMessage = message;
  $("#saved").textContent = message;
  const detail = $("#cloudStatus");
  if (detail) detail.textContent = message;
  const overview = $("#overviewSync");
  if (overview) overview.textContent = session ? message : "Demo";
  $("#mode").textContent = session
    ? conflict
      ? "SYNC CONFLICT"
      : "PRIVATE CLOUD"
    : "DEMO MODE";
  const resolve = $("#resolve");
  if (resolve) resolve.hidden = !conflict;
}

function editing() {
  if (
    $("#modal").open ||
    $("#recoveryModal").open ||
    $("#settlementDialog")?.open ||
    document.activeElement?.matches(
      "#content input, #content textarea, #content select",
    )
  )
    return true;
  return $$(
    "#budgetForm input, [data-finance-form] input, [data-finance-form] textarea, #shoppingForm input, #loanTerms input, #loanTerms select, #loanPaymentForm input, #familyPaymentForm input, #accountForm input, #obligationForm input",
  ).some((input) =>
    input.type === "checkbox"
      ? input.checked !== input.defaultChecked
      : input instanceof HTMLSelectElement
        ? [...input.options].some((option) => option.selected !== option.defaultSelected) && input.selectedIndex !== 0
        : input.value !== input.defaultValue,
  );
}

function sync() {
  if (!store || recovering || conflict || replacing || $("#recoveryModal").open)
    return Promise.resolve();
  if (pending) return pending;
  if (ready && !dirty && editing()) return Promise.resolve();
  const account = store;
  pending = (async () => {
    try {
      if (!ready || !dirty) {
        const data = await account.read();
        if (store !== account) return;
        const revision = data?.revision ?? null;
        if (!ready || (!dirty && revision !== cloudStamp && !editing())) {
          state = data ? validate(data.payload) : defaults();
          cloudStamp = revision;
          ready = true;
          $("#modal").close();
          render();
        }
      } else {
        const generation = dirty;
        const revision = await account.write(clone(state), cloudStamp);
        if (store !== account) return;
        if (!revision) {
          const latest = await account.read();
          if (store !== account) return;
          if (
            latest &&
            JSON.stringify(validate(latest.payload)) === JSON.stringify(state)
          ) {
            cloudStamp = latest.revision;
            dirty = 0;
            clearDraft();
          } else {
            conflict = true;
          }
        } else {
          cloudStamp = revision;
          dirty = dirty === generation ? 0 : dirty;
          if (dirty) queueDraft();
          else clearDraft();
        }
      }
      status(
        conflict
          ? "Another device saved changes. Export your edits before loading its version."
          : dirty
            ? "Changes awaiting sync"
            : "Synced with Supabase",
      );
    } catch (error) {
      if (store === account)
        status("Sync paused · " + (error.message || "Connection error"));
    }
  })().finally(() => {
    pending = null;
    if (store && store !== account) void sync();
    else if (
      store &&
      ready &&
      dirty &&
      !conflict &&
      syncMessage === "Changes awaiting sync"
    ) {
      clearTimeout(timer);
      timer = setTimeout(sync, 450);
    }
  });
  return pending;
}

function adoptSession(next) {
  if (session?.user.id === next?.user.id) {
    session = next;
    return;
  }
  session = next;
  store = next ? snapshotStore(sb, next.user.id) : null;
  ready = false;
  dirty = 0;
  conflict = false;
  cloudStamp = null;
  state = defaults();
  filter = { query: "", type: "", category: "", account: "", scope: "month" };
  selectedDay = "";
  $("#txForm").reset();
  $("#recoveryModal").close();
  $("#modal").close();
  status(next ? "Loading private data…" : "Demo data resets on reload");
  render();
  if (next) void sync();
}

async function configure(url, key) {
  const client = connect(url, key);
  subscription?.unsubscribe();
  sb = client;
  config = { url, key };
  if (!hostedConfig.url) localStorage.setItem(CFG, JSON.stringify(config));
  subscription = client.auth.onAuthStateChange((event, next) => {
    setTimeout(() => {
      if (sb !== client) return;
      if (event === "PASSWORD_RECOVERY") {
        recovering = true;
        render();
      }
      adoptSession(next);
    }, 0);
  }).data.subscription;
  const result = await client.auth.getSession();
  if (sb !== client) return;
  if (result.error) throw result.error;
  adoptSession(result.data.session);
}

async function cloudAction(id) {
  if (id === "connectCloud") {
    await configure($("#sbUrl").value.trim(), $("#sbKey").value.trim());
    render();
    notice("Supabase connected");
    return;
  }
  if (!sb) throw Error("Connect Supabase first.");
  if (id === "syncNow") {
    await sync();
    return;
  }
  if (id === "resolve") {
    const account = store;
    const data = await account.read();
    if (store !== account) return;
    const raw = data?.payload ?? defaults();
    previewRecovery({
      raw,
      next: validate(raw),
      name: "Current cloud campaign",
      reason: "cloud_reload",
      expected: data?.revision ?? null,
    });
    return;
  }
  if (id === "logout") {
    if (dirty) {
      await sync();
      if (
        dirty &&
        !confirm(
          "Sign out and discard unsynced edits? Export JSON first to keep a copy.",
        )
      )
        return;
    }
    const ownerDraft = draftKey();
    const { error } = await sb.auth.signOut({ scope: "local" });
    if (error) throw error;
    clearDraft(ownerDraft);
    recovering = false;
    adoptSession(null);
    return;
  }
  if (id === "updatePassword") {
    const password = $("#password").value;
    if (password.length < 8) throw Error("Use at least eight characters.");
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw error;
    recovering = false;
    render();
    await sync();
    notice("Password updated");
    return;
  }
  const email = $("#email").value.trim();
  if (!$("#email").validity.valid || !email)
    throw Error("Enter a valid email address.");
  const emailRedirectTo = location.origin + "/";
  if (id === "resetPassword") {
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: emailRedirectTo,
    });
    if (error) throw error;
    notice("Check your email for the recovery link.");
    return;
  }
  const password = $("#password").value;
  if (password.length < 8)
    throw Error("Use at least eight password characters.");
  const credentials = { email, password };
  const result =
    id === "signup"
      ? await sb.auth.signUp({ ...credentials, options: { emailRedirectTo } })
      : await sb.auth.signInWithPassword(credentials);
  if (result.error) throw result.error;
  adoptSession(result.data.session);
  render();
  if (!result.data.session) notice("Check your email to confirm signup.");
}

$("#month").innerHTML = months
  .map(
    (m) =>
      `<option value="${m}">${new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</option>`,
  )
  .join("");
$("#month").addEventListener("change", (e) => {
  month = e.target.value;
  selectedDay = "";
  render();
});
$("#quick").onclick = () =>
  openTx(selectedDay.startsWith(month) ? selectedDay : undefined);
$("#closeModal").onclick = () => $("#modal").close();
$("#txForm").elements.type.onchange = categories;
$("#txForm").onsubmit = (e) => {
  e.preventDefault();
  let f = e.currentTarget,
    old = state.tx.find((t) => t.id === editId),
    t = {
      id: editId || crypto.randomUUID(),
      date: f.elements.date.value,
      type: f.elements.type.value,
      category: f.elements.category.value,
      amount: round(Number(f.elements.amount.value)),
      note: f.elements.note.value.trim(),
      account: f.elements.account.value || undefined,
      toAccount: f.elements.toAccount.value || undefined,
      direction: f.elements.direction.value,
      balanceStatus: f.elements.balanceStatus.value,
      source: old?.source ?? (old?.id.startsWith("ezio-") ? "ezio" : "manual"),
    };
  if (!months.includes(t.date.slice(0, 7)) || !(t.amount > 0)) return;
  try {
    state.tx = validate({ ...state, tx: state.tx.filter((x) => x.id !== t.id).concat(t) }).tx;
  } catch (error) {
    notice(error.message);
    return;
  }
  if (old) delete state.closed[old.date.slice(0, 7)];
  delete state.closed[t.date.slice(0, 7)];
  save();
  $("#modal").close();
  month = t.date.slice(0, 7);
  render();
  notice(session ? "Transaction queued for sync" : "Transaction recorded in demo");
};
$("#deleteTx").onclick = () => {
  if ([...state.liabilities, ...state.reimbursements].some((item) => item.transactionId === editId)) {
    notice("Settlement transactions are linked to an obligation and cannot be deleted here.");
    return;
  }
  if (!confirm("Delete this transaction?")) return;
  let t = state.tx.find((x) => x.id === editId);
  state.tx = state.tx.filter((x) => x.id !== editId);
  if (t) delete state.closed[t.date.slice(0, 7)];
  save();
  $("#modal").close();
  render();
};
document.addEventListener("click", async (e) => {
  let b = e.target.closest("button");
  if (!b) return;
  let d = b.dataset;
  if (
    b.id === "ezioIssue" ||
    b.id === "ezioList" ||
    d.ezioRevoke ||
    d.ezioTest
  ) {
    await manageEzioDevice(b);
  } else if (d.settle) {
    openSettlement(d.group, d.settle);
  } else if (b.id === "cancelSettlement") {
    $("#settlementDialog").close();
  } else if (b.id === "refreshInbox") {
    await refreshPaymentInbox();
  } else if (d.reviewPayment) {
    if (dirty || conflict) { notice("Sync your browser changes before reviewing a payment."); return; }
    b.disabled = true;
    const { error } = await sb.rpc("ezio_review", {
      p_id: d.reviewPayment, p_category: d.category,
      p_reimbursable: d.reimbursable === "true", p_decision: d.decision,
    });
    if (error) { notice(error.message); b.disabled = false; }
    else { await sync(); await refreshPaymentInbox(); }
  } else if (b.id === "reviewDraft" || b.id === "discardDraft") {
    const draft = pendingDrafts()[0];
    if (!draft) return;
    if (b.id === "discardDraft") {
      if (confirm("Discard the latest unsent draft from this browser?")) clearDraft(draft.key);
      render();
      return;
    }
    if (draft.revision !== cloudStamp) {
      exportJson(validate(draft.payload));
      notice("Cloud data changed. The draft was exported for review; no cloud data changed.");
      return;
    }
    if (!confirm("Recover this unsent draft and sync it to your current campaign?")) return;
    state = validate(draft.payload);
    save();
    if (draftEnabled && draft.key !== draftKey()) clearDraft(draft.key);
    render();
  } else if (d.page) {
    page = d.page;
    render();
  } else if (d.day) {
    filter.scope = "month";
    selectedDay = d.day;
    render();
  } else if (d.add) openTx(d.add);
  else if (d.edit) openTx(null, d.edit);
  else if (d.check) {
    state.checked = state.checked.includes(d.check)
      ? state.checked.filter((x) => x !== d.check)
      : [...state.checked, d.check];
    delete state.closed[d.check.slice(0, 7)];
    save();
    render();
  } else if (d.removeGoal !== undefined) {
    if (!confirm("Remove this shopping goal?")) return;
    state.shopping.splice(Number(d.removeGoal), 1);
    save();
    render();
  } else if (b.id === "allDays") {
    selectedDay = "";
    render();
  } else if (b.id === "closeMonth") {
    if (state.closed[month]) delete state.closed[month];
    else {
      if (
        !confirm(
          "Confirm all actual income, expenses and balances have been reconciled for " +
            month +
            "?",
        )
      )
        return;
      let s = stats(month);
      state.closed[month] = {
        income: s.i,
        expenses: s.e,
        at: new Date().toISOString(),
      };
    }
    save();
    render();
  } else if (
    [
      "pickJson",
      "pickCsv",
      "exportJson",
      "exportCsv",
      "exportDaily",
      "importLegacy",
      "resetCampaign",
    ].includes(b.id) ||
    d.recoveryDownload ||
    d.recoveryRestore
  ) {
    await backupAction(b);
  } else if (
    [
      "connectCloud",
      "signup",
      "login",
      "logout",
      "syncNow",
      "resolve",
      "resetPassword",
      "updatePassword",
    ].includes(b.id)
  ) {
    if (authBusy) return;
    authBusy = true;
    b.disabled = true;
    try {
      await cloudAction(b.id);
    } catch (err) {
      notice(err.message || "Cloud error");
    } finally {
      authBusy = false;
      b.disabled = false;
    }
  }
});
document.addEventListener("input", (e) => {
  if (e.target.hasAttribute("data-chart-reader")) {
    const slider = e.target;
    const chart = slider.closest(".interactive-chart");
    const reading = JSON.parse(slider.dataset.readings)[Number(slider.value)];
    chart
      .querySelectorAll("[data-guide]")
      .forEach((line) =>
        line.setAttribute(
          "visibility",
          line.dataset.guide === slider.value ? "visible" : "hidden",
        ),
      );
    chart.querySelector("output").textContent = reading;
    slider.setAttribute("aria-valuetext", reading);
    return;
  }
  const field = e.target.dataset.filter;
  if (!field) return;
  filter[field] = e.target.value;
  $("#ledger").innerHTML = filteredLedger();
});

document.addEventListener("change", async (e) => {
  let el = e.target;
  if (el.dataset.shop !== undefined) {
    state.shopping[Number(el.dataset.shop)].done = el.checked;
    save();
    render();
  } else if (["importFile", "csvFile"].includes(el.id) && el.files[0]) {
    const file = el.files[0];
    const account = store;
    try {
      if (file.size >= 4_900_000)
        throw Error("Choose a backup smaller than 4.9 MB.");
      const text = await file.text();
      if (store !== account || !el.isConnected) return;
      if (el.id === "importFile") {
        let raw;
        try {
          raw = JSON.parse(text);
        } catch {
          throw Error("The selected file is not valid JSON.");
        }
        previewRecovery({
          raw,
          next: checkImport(raw),
          name: file.name,
          date: raw.exportedAt,
          reason: "json_import",
        });
      } else {
        const incoming = validate({ version: 1, checked: [], tx: importTransactions(text) }).tx;
        if (!incoming.length) throw Error("The CSV contains no transactions.");
        const { added: imported, duplicates } = findNewTransactions(state.tx, incoming);
        if (!imported.length) throw Error("All CSV rows already exist. Nothing was added.");
        const next = validate({ ...state, tx: [...state.tx, ...imported] });
        imported.forEach((t) => delete next.closed[t.date.slice(0, 7)]);
        previewRecovery({
          raw: { tx: imported },
          next,
          name: file.name,
          reason: "csv_import",
          count: imported.length,
          duplicates,
        });
      }
    } catch (error) {
      notice(error.message || "Import failed.");
    } finally {
      el.value = "";
    }
  }
});

const recoveryReasons = {
  json_import: "Before JSON import",
  csv_import: "Before CSV import",
  restore: "Before recovery restore",
  reset: "Before campaign reset",
  cloud_reload: "Before loading cloud version",
};
const backupSections = {
  tx: "Transactions",
  checked: "Daily check-ins",
  closed: "Monthly reviews",
  budget: "Budget",
  allowance: "Allowance",
  wheySaving: "Savings adjustments",
  reserves: "Reserves",
  wallet: "Wallet balances",
  india: "Indian finances",
  shopping: "Shopping goals",
  scenario: "Rent projections",
  notes: "Notes",
};
let recoveryPlan;
let replacing = false;

function exportJson(payload, at = new Date().toISOString()) {
  download(
    "finance-hq-private-backup.json",
    JSON.stringify({ ...payload, exportedAt: at }, null, 2),
    "application/json",
  );
}

function formatBackupDate(at) {
  return typeof at === "string" && Number.isFinite(Date.parse(at))
    ? new Date(at).toLocaleString()
    : "Unavailable in this backup";
}

async function refreshHistory() {
  const panel = $("#backupHistory");
  const account = store;
  if (!panel || !account || !ready || recovering) return;
  try {
    const rows = await account.recoveryHistory();
    if (account !== store || !panel.isConnected) return;
    panel.innerHTML = rows.length
      ? `<div class="tablewrap"><table>
      <thead><tr><th>Saved</th><th>Reason</th><th>Transactions</th><th>Recovery actions</th></tr></thead>
      <tbody>${rows
        .map(
          (row) => `<tr><td>${esc(formatBackupDate(row.created_at))}</td>
        <td>${esc(recoveryReasons[row.reason])}</td><td>${esc(row.transaction_count)}</td>
        <td><button data-recovery-download="${esc(row.id)}">Download</button>
        <button data-recovery-restore="${esc(row.id)}">Restore</button></td></tr>`,
        )
        .join("")}</tbody>
    </table></div>`
      : "<p>No recovery snapshots yet.</p>";
  } catch {
    if (panel.isConnected && account === store)
      panel.textContent =
        "Could not load backup history. Reopen Settings to retry.";
  }
}

function previewRecovery({
  raw,
  next,
  name,
  reason,
  date,
  expected = cloudStamp,
  count,
  duplicates = 0,
}) {
  if (
    !store ||
    !ready ||
    recovering ||
    replacing ||
    (conflict && reason !== "cloud_reload")
  ) {
    throw Error("Sign in and resolve any sync conflict before continuing.");
  }
  const dialog = $("#recoveryModal");
  if (dialog.open) return;
  recoveryPlan = { account: store, expected, next, reason };
  $("#recoveryTitle").textContent = {
    json_import: "Review JSON import",
    csv_import: "Review CSV import",
    restore: "Review recovery snapshot",
    reset: "Review campaign reset",
    cloud_reload: "Review cloud version",
  }[reason];
  $("#recoveryDetails").innerHTML = `<dt>Source</dt><dd>${esc(name)}</dd>
    <dt>Backup date</dt><dd>${esc(formatBackupDate(date))}</dd>
    <dt>Financial sections</dt><dd>${esc(
      Object.entries(backupSections)
        .filter(([key]) => Object.hasOwn(raw, key))
        .map(([, label]) => label)
        .join(", "),
    )}</dd>
    <dt>Transactions</dt><dd>${count ?? next.tx.length}</dd>
    ${reason === "csv_import" ? `<dt>Duplicates skipped</dt><dd>${duplicates}</dd>` : ""}`;
  $("#recoveryWarning").textContent =
    reason === "csv_import"
      ? "This adds new transactions to the ledger. Matching rows are skipped. A safety snapshot is required."
      : "This replaces your current campaign. A complete recovery snapshot must be saved before any changes take effect.";
  $("#recoveryConfirm").textContent =
    reason === "csv_import"
      ? "Import transactions"
      : reason === "json_import"
        ? "Replace campaign"
        : reason === "reset"
          ? "Reset campaign"
          : "Restore campaign";
  $("#recoveryStatus").textContent = "";
  dialog.showModal();
}

async function commitRecovery() {
  const plan = recoveryPlan;
  if (!plan || plan.account !== store || replacing) return;
  const dialog = $("#recoveryModal");
  replacing = true;
  $("#recoveryConfirm").disabled = $("#recoveryCancel").disabled = true;
  $("#recoveryStatus").textContent =
    "Saving your safety snapshot and applying changes…";
  try {
    await pending;
    if (plan.account !== store) return;
    const revision = crypto.randomUUID();
    try {
      await plan.account.replace({
        expected: plan.expected,
        revision,
        current: dirty || plan.expected === null ? state : null,
        next: plan.next,
        reason: plan.reason,
      });
    } catch (error) {
      if (error instanceof CampaignAcknowledgmentError) throw error;
      // If an interrupted response followed a commit, check the operation's revision.
      const cloud = await plan.account.read().catch(() => null);
      if (cloud?.revision !== revision) throw error;
    }
    if (plan.account !== store) return;
    state = plan.next;
    cloudStamp = revision;
    dirty = 0;
    clearDraft();
    conflict = false;
    status("Synced with Supabase");
    dialog.close();
    render();
    notice(
      plan.reason.endsWith("_import")
        ? "Data imported. Safety snapshot saved."
        : plan.reason === "reset"
          ? "Campaign reset. Safety snapshot saved."
          : "Campaign restored. Safety snapshot saved.",
    );
  } catch (error) {
    if (plan.account === store) {
      $("#recoveryStatus").textContent =
        "Could not complete the operation. " +
        (error.message || "Try again after checking your connection.");
    }
  } finally {
    replacing = false;
    $("#recoveryConfirm").disabled = $("#recoveryCancel").disabled = false;
  }
}

$("#recoveryConfirm").onclick = commitRecovery;
$("#recoveryCancel").onclick = () => $("#recoveryModal").close();
$("#recoveryModal").addEventListener("cancel", (event) => {
  if (replacing) event.preventDefault();
});
$("#recoveryModal").addEventListener("close", (event) => {
  // A queued close can arrive after a new import has opened the same dialog.
  if (event.currentTarget.open) return;
  recoveryPlan = undefined;
  void sync();
});

async function backupAction(button) {
  try {
    if (button.id === "pickJson" || button.id === "pickCsv") {
      $(button.id === "pickJson" ? "#importFile" : "#csvFile").click();
      return;
    }
    if (button.id === "exportJson") exportJson(state);
    else if (button.id === "exportCsv")
      download(
        "finance-hq-transactions.csv",
        exportTransactions(state.tx),
        "text/csv",
      );
    else if (button.id === "exportDaily") exportDaily();
    else if (button.id === "resetCampaign") {
      const blank = defaults();
      previewRecovery({
        raw: blank,
        next: blank,
        name: "Empty campaign",
        reason: "reset",
      });
      return;
    } else if (button.id === "importLegacy") {
      const raw = JSON.parse(localStorage.getItem(KEY));
      previewRecovery({
        raw,
        next: checkImport(raw),
        name: "Starter data from this browser",
        date: raw.exportedAt,
        reason: "json_import",
      });
      return;
    } else {
      const account = store;
      if (!account || !ready || recovering) return;
      const snapshot = await account.recoverySnapshot(
        button.dataset.recoveryDownload || button.dataset.recoveryRestore,
      );
      if (account !== store || !button.isConnected) return;
      if (button.dataset.recoveryRestore) {
        previewRecovery({
          raw: snapshot.payload,
          next: validate(snapshot.payload),
          name: "Recovery snapshot",
          date: snapshot.created_at,
          reason: "restore",
        });
        return;
      }
      exportJson(snapshot.payload, snapshot.created_at);
    }
    notice("Download requested. Check your browser’s downloads.");
  } catch (error) {
    notice(error.message || "Backup operation failed.");
  }
}

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id === "budgetForm" || form.matches("[data-finance-form]")) {
    event.preventDefault();
    if (session && (!ready || recovering)) { notice("Wait for the private campaign to load."); return; }
    const before = clone(state);
    form.querySelectorAll("[data-num]").forEach((input) => {
      const { group, num: key } = input.dataset;
      (group === "root" ? state : state[group])[key] =
        group === "wallet" && input.value === "" ? null : round(Number(input.value));
    });
    if (form.elements.transportPaid)
      state.decTransportPaid = form.elements.transportPaid.checked;
    if (form.elements.snapshotDate)
      state.snapshotDate = form.elements.snapshotDate.value;
    if (form.elements.notes) state.notes = form.elements.notes.value;
    try { state = validate(state); }
    catch (error) { state = before; notice(error.message); return; }

    save();
    render();
    notice(session ? "Changes queued for sync" : "Changes recorded in demo");
  }
  if (form.id === "amortizationForm") {
    event.preventDefault();
    const fields = new FormData(form);
    const balance = loanPosition(state.india, state.loanPayments, state.familyPayments).bankOutstanding;
    const months = Number(fields.get("months"));
    const base = amortize(balance, state.india.annualInterestRate, months);
    const plan = amortize(balance, state.india.annualInterestRate, months, Number(fields.get("extra")));
    $("#amortizationResult").innerHTML = !plan.rows.length ? "<p>Enter a rate, term and principal to calculate.</p>" :
      `<p>Projected payoff in ${plan.rows.length} months · total interest ${inr(plan.interest)} · interest saved ${inr(base.interest - plan.interest)}.</p>
      <details><summary>Show monthly breakdown</summary><div class="tablewrap"><table><thead><tr><th>Month</th><th>Principal</th><th>Interest</th><th>Payment</th><th>Remaining</th></tr></thead><tbody>
      ${plan.rows.map((row) => `<tr><td>${row.month}</td><td>${inr(row.principal)}</td><td>${inr(row.interest)}</td><td>${inr(row.payment)}</td><td>${inr(row.remaining)}</td></tr>`).join("")}</tbody></table></div></details>`;
  }
  if (["accountForm", "accountRename", "obligationForm", "settlementForm", "loanTerms", "loanPaymentForm", "familyPaymentForm"].includes(form.id)) {
    event.preventDefault();
    try { saveStructuredForm(form); }
    catch (error) { notice(error.message); }
  }
  if (form.id === "shoppingForm") {
    event.preventDefault();
    const name = form.elements.goal.value.trim();
    if (!name) return;
    state.shopping.push({
      name,
      amount: round(Number(form.elements.cost.value)),
      done: false,
    });
    save();
    render();
  }
});
status("Demo data resets on reload");
try {
  if (!config.url) config = JSON.parse(localStorage.getItem(CFG)) || {};
  if (config.url && config.key) {
    configure(config.url, config.key)
      .then(render)
      .catch((error) => {
        status("Supabase connection failed · " + error.message);
      });
  }
} catch {}
render();
setInterval(() => {
  if (document.visibilityState === "visible") void sync();
}, 15000);
window.addEventListener("focus", sync);
window.addEventListener("online", sync);
window.addEventListener("beforeunload", (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = "";
});
