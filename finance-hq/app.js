import { connect, snapshotStore } from "./sync.js";
import { csv, exportTransactions, importTransactions } from "./backup.js";
import "./pwa.js";

const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const KEY = "finance-hq-v1",
  CFG = "finance-hq-cloud-v1";
const months = Array.from({ length: 24 }, (_, i) =>
  new Date(Date.UTC(2026, 11 + i, 1)).toISOString().slice(0, 7),
);
const cats = [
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
const incomeCats = [
  "Blocked account",
  "Salary",
  "Sublet",
  "Family funding",
  "Other income",
];
const defaults = () => ({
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
    savings: 0,
    savingsTarget: 0,
  },
  wallet: { Expatrio: 0, Cash: 0, "Axis Forex": 0 },
  india: {
    father: 0,
    pendingFather: 0,
    bankDebt: 0,
    futureBank: 0,
    bankFunds: 0,
    secondBlocked: 0,
    tuition: 0,
    chatgpt: 0,
  },
  shopping: [],
  scenario: { rent: 0, june: 0, gym: 0, sublet: 0 },
  snapshotDate: "",
  notes: "",
});
const clone = (x) => JSON.parse(JSON.stringify(x));
function validate(raw) {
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
    for (const [key, value] of Object.entries(raw[group])) {
      const known = Object.hasOwn(d[group], key);
      if (
        !known &&
        !(
          group === "wallet" &&
          /^[\p{L}\p{N} _.-]{1,60}$/u.test(key) &&
          !Object.hasOwn(Object.prototype, key)
        )
      )
        continue;
      if (!Number.isFinite(value) || value < 0 || value > 1e9) {
        throw Error("Invalid numeric setting: " + key);
      }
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
      !["income", "expense"].includes(t.type) ||
      !(t.type === "income" ? incomeCats : cats).includes(t.category) ||
      !Number.isFinite(t.amount) ||
      t.amount < 0.01 ||
      t.amount > 1000000 ||
      typeof t.id !== "string" ||
      !t.id ||
      t.id.length > 200 ||
      ids.has(t.id)
    )
      throw Error("Invalid or duplicate transaction");
    ids.add(t.id);
    return {
      id: t.id,
      date: t.date,
      type: t.type,
      category: t.category,
      amount: Math.round(t.amount * 100) / 100,
      note: String(t.note || "").slice(0, 200),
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
  return d;
}
let state = defaults();
let filter = { query: "", type: "", category: "", scope: "month" };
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
  let i = sum(tx.filter((t) => t.type === "income").map((t) => t.amount)),
    e = sum(tx.filter((t) => t.type === "expense").map((t) => t.amount));
  return {
    tx,
    i,
    e,
    net: round(i - e),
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
      sum(
        s.tx
          .filter((t) => t.type === "expense" && t.category === c)
          .map((t) => t.amount),
      ),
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
  return `<div class="grid">${card("LAST WALLET SNAPSHOT", euro(sum(Object.values(state.wallet))), state.snapshotDate || "Not yet recorded")}${card("MONTHLY ALLOWANCE", euro(state.allowance), "Planning baseline")}${card("LOGGED SPENDING", euro(s.e), month + " · not a bank balance")}${card("LOGGED NET", euro(s.net), "Income minus logged expenses", s.net < 0 ? "bad" : "good")}</div><div class="grid three">${reserve("EMERGENCY SHIELD", r.emergency, r.emergencyTarget, "green")}${reserve("DEFICIT HEALTH", r.deficit, r.deficitTarget, "red")}${card("SHOPPING INVENTORY", euro(r.shopping), "Allocated, not additional cash", "purple")}</div><div class="grid two"><section class="panel"><h2>Campaign trajectory</h2>${lineChart(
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
        e = sum(t.filter((t) => t.type === "expense").map((t) => t.amount));
      return `<button class="day ${state.checked.includes(d) ? "checked" : ""} ${t.length ? "has" : ""}" data-day="${d}" aria-label="${d}" aria-pressed="${d === selectedDay}">${i + 1}${state.checked.includes(d) ? " ✓" : ""}<span>${t.length ? euro(e) : "—"}</span></button>`;
    },
  ).join("")}</div>`;
}
function transactions(list) {
  return list.length
    ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Category</th><th>Note</th><th>Amount</th><th></th></tr></thead><tbody>${[
        ...list,
      ]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(
          (t) =>
            `<tr><td>${t.date}</td><td>${esc(t.category)}</td><td>${esc(t.note)}</td><td class="${t.type === "income" ? "good" : "bad"}">${t.type === "income" ? "+" : "−"}${euro(t.amount)}</td><td><button data-edit="${esc(t.id)}">Edit</button></td></tr>`,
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
        ["expense", "Expense"],
        ["income", "Income"],
      ],
      filter.type,
    )}</select></label>
    <label>Category<select data-filter="category">${options([["", "All categories"], ...[...cats, ...incomeCats].map((c) => [c, c])], filter.category)}</select></label>
    </div><div id="ledger">${filteredLedger()}</div>`;
}

function ezio() {
  let s = stats(month),
    d = selectedDay && selectedDay.startsWith(month) ? selectedDay : "";
  return (
    hero("ezio") +
    `<div class="grid three">${card("INCOME", euro(s.i), "Logged only", "good")}${card("EXPENSES", euro(s.e), "Logged only", "bad")}${card("DAYS CHECKED", s.checked, "Mark days even when spending is zero")}</div><div class="grid two"><section class="panel"><h2>Daily quest log</h2><p>Choose any day in the 24-month campaign.</p>${calendar()}${d ? `<div class="row"><b>${d}</b><button data-check="${d}">${state.checked.includes(d) ? "Undo check-in" : "Mark reviewed ✓"}</button><button data-add="${d}">＋ Add</button></div>` : ""}</section><section class="panel"><h2>Spending intelligence</h2>${breakdown(s)}</section></div><section class="panel"><div class="row"><h2>${d ? "Transactions · " + d : "All monthly transactions"}</h2>${d ? '<button id="allDays">Show all days</button>' : ""}</div>${ledgerFilters()}</section>`
  );
}
const numberField = (group, k, label, val, step = ".01") =>
  `<label>${esc(label)}<input type="number" min="0" max="1000000000" step="${step}" required value="${esc(val)}" data-num="${esc(k)}" data-group="${group}"></label>`;
function kratos() {
  const r = state.reserves;
  return (
    hero("kratos") +
    `<div class="grid three">${reserve("EMERGENCY SHIELD", r.emergency, r.emergencyTarget, "green")}${reserve("DEFICIT HEALTH", r.deficit, r.deficitTarget, "red")}${card("SHOPPING RESERVE", euro(r.shopping), "Allocation only", "purple")}${reserve("SAVINGS GOAL", r.savings, r.savingsTarget, "green")}</div><div class="grid two"><section class="panel"><h2>Reserve controls</h2><form data-finance-form><p>Update actual allocations only after money is received.</p><div class="fields">${Object.entries(
      r,
    )
      .map(([k, v]) =>
        numberField("reserves", k, k.replace(/([A-Z])/g, " $1"), v),
      )
      .join(
        "",
      )}</div><button class="primary">Save reserves</button></form></section><section class="panel"><h2>Wallet snapshot</h2><form data-finance-form><p>Manually reconciled balances; transactions never automatically alter this snapshot.</p>${Object.entries(
      state.wallet,
    )
      .map(([k, v]) => numberField("wallet", k, k, v))
      .join(
        "",
      )}<label>Snapshot date<input name="snapshotDate" type="date" value="${esc(state.snapshotDate)}"></label><label>Wallet notes<textarea name="notes" maxlength="1000">${esc(state.notes)}</textarea></label><button class="primary">Save wallet</button></form></section></div><section class="panel"><h2>Shopping inventory</h2><div class="row"><span>Outstanding goals</span><b>${euro(sum(state.shopping.filter((item) => !item.done).map((item) => item.amount)))}</b></div>${state.shopping.length ? state.shopping.map((x, i) => `<div class="row"><label style="display:flex;align-items:center;margin:0"><input type="checkbox" data-shop="${i}" ${x.done ? "checked" : ""} style="width:auto">${esc(x.name)}</label><b>${euro(x.amount)}</b><button type="button" class="danger" data-remove-goal="${i}" aria-label="Remove ${esc(x.name)}">Remove</button></div>`).join("") : "<p>No shopping goals yet.</p>"}<form id="shoppingForm"><div class="fields"><label>Goal<input name="goal" maxlength="100" required></label><label>Budget (€)<input type="number" name="cost" min="0" max="1000000" step=".01" required></label></div><button>Add shopping goal</button></form></section>`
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
    `<div class="grid three">${card("MONTHLY EXPENSES", euro(sc.expense), "Before temporary whey saving")}${card("24-MONTH NET DEFICIT", euro(sc.gap), "Scenario · no job assumed", sc.gap > 0 ? "bad" : "good")}${card("EXTRA FUNDS NEEDED", euro(sc.extra), "After current reserve + expected sublet")}</div><div class="grid two"><section class="panel"><h2>Rent survival simulator</h2><form data-finance-form><div class="fields">${numberField("scenario", "rent", "First 6 months rent", a.rent)}${numberField("scenario", "june", "Next 18 months rent", a.june)}${numberField("scenario", "gym", "Planned gym", a.gym)}${numberField("scenario", "sublet", "Expected sublet income", a.sublet)}</div><button class="primary">Run projection</button></form><div class="row"><span>First 6 months deficit / month</span><b>${euro(sc.first)}</b></div><div class="row"><span>Next 18 months deficit / month</span><b>${euro(sc.later)}</b></div><p>Assumes constant allowance and other expenses, 4 months of whey savings. Ignores prepaid December transport for conservative planning.</p></section><section class="panel"><h2>Reserve depletion</h2>${lineChart(
      [remaining],
      remaining.map((_, j) => String(j)),
      [{ label: "Reserve if target fully funded", color: "#ff778d" }],
    )}<small>Negative values mean additional funding is needed.</small></section></div><section class="panel"><h2>India finances · INR</h2><div class="grid three">${card("FATHER CONTRIBUTION", inr(i.father), "Confirmed principal")}${card("PENDING FAMILY SUPPORT", inr(i.pendingFather), "Not received")}${card("PROJECTED TOTAL DEBT", inr(i.father + i.pendingFather + i.bankDebt + i.futureBank), "Principal only, including pending")}</div><form data-finance-form><div class="fields">${Object.entries(
      i,
    )
      .map(([k, v]) =>
        numberField("india", k, k.replace(/([A-Z])/g, " $1"), v, "0.01"),
      )
      .join(
        "",
      )}</div><button class="primary">Save India finances</button></form><div class="row"><span>Projected remaining bank funds</span><b>${inr(i.bankFunds + i.futureBank - i.secondBlocked - i.tuition - i.chatgpt)}</b></div></section>`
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
    `<div class="grid three">${card("PLANNED EXPENSES", euro(planned(month)), "Current budget model")}${card("ACTUAL LOGGED EXPENSES", euro(s.e), cl ? "Month marked closed" : "Month open")}${card("LOGGED NET", euro(s.net), "Reconcile before closing", s.net < 0 ? "bad" : "good")}</div><div class="grid two"><section class="panel"><h2>Monthly performance</h2>${lineChart(
      [rows.map((x) => x.i), rows.map((x) => x.e)],
      months.map((x) => x.slice(2)),
      [
        { label: "Logged income", color: "#51e2a0" },
        { label: "Logged expenses", color: "#ff778d" },
      ],
    )}<small>Zero means no recorded amount, not confirmed zero spending.</small></section><section class="panel"><h2>Monthly review</h2><p>${guidance}</p><div class="row"><span>Budget variance</span><b class="${variance < 0 ? "bad" : "good"}">${euro(variance)}</b></div>${bar(s.e, budget, variance < 0 ? "red" : "green")}<div class="row"><span>Days reviewed</span><b>${s.checked}/${monthDays}</b></div><div class="row"><span>Month status</span><b>${cl ? "CLOSED" : "OPEN"}</b></div><button id="closeMonth" class="primary">${cl ? "Reopen month" : "Mark month reconciled"}</button><p>Closing records a snapshot; any later edit reopens that month.</p></section></div><section class="panel milestones"><h2>Achievements</h2><ul>${achievements.map(([name, unlocked]) => `<li><span>${name}</span><span class="${unlocked ? "badge" : "muted"}">${unlocked ? "Unlocked" : "Locked"}</span></li>`).join("")}</ul></section><section class="panel"><h2>24-month scoreboard</h2><div class="tablewrap"><table><thead><tr><th>Month</th><th>Plan</th><th>Logged income</th><th>Logged expense</th><th>Net</th><th>Status</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${x.m}</td><td>${euro(x.p)}</td><td>${euro(x.i)}</td><td>${euro(x.e)}</td><td class="${x.net < 0 ? "bad" : "good"}">${euro(x.net)}</td><td>${x.closed ? "CLOSED" : "OPEN"}</td></tr>`).join("")}</tbody></table></div></section>`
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
  <p id="cloudStatus" role="status">${esc(syncMessage)}</p></section>`;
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
  categories();
  f.elements.category.value = t?.category || cats[0];
  f.elements.amount.value = t?.amount || "";
  f.elements.note.value = t?.note || "";
  $("#modalTitle").textContent = t ? "Edit transaction" : "Log transaction";
  $("#deleteTx").hidden = !t;
  $("#modal").showModal();
}
function categories() {
  let f = $("#txForm");
  f.elements.category.innerHTML = (
    f.elements.type.value === "income" ? incomeCats : cats
  )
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
          inc = sum(t.filter((x) => x.type === "income").map((x) => x.amount)),
          ex = cats.map((c) =>
            sum(
              t
                .filter((x) => x.type === "expense" && x.category === c)
                .map((x) => x.amount),
            ),
          ),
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
let recovering = false;
let authBusy = false;

function status(message) {
  syncMessage = message;
  $("#saved").textContent = message;
  const detail = $("#cloudStatus");
  if (detail) detail.textContent = message;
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
    document.activeElement.matches(
      "#content input, #content textarea, #content select",
    )
  )
    return true;
  return $$(
    "#budgetForm input, [data-finance-form] input, [data-finance-form] textarea, #shoppingForm input",
  ).some((input) =>
    input.type === "checkbox"
      ? input.checked !== input.defaultChecked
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
          } else {
            conflict = true;
          }
        } else {
          cloudStamp = revision;
          dirty = dirty === generation ? 0 : dirty;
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
  filter = { query: "", type: "", category: "", scope: "month" };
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
    const { error } = await sb.auth.signOut({ scope: "local" });
    if (error) throw error;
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
    };
  if (!months.includes(t.date.slice(0, 7)) || !(t.amount > 0)) return;
  state.tx = state.tx.filter((x) => x.id !== t.id).concat(t);
  if (old) delete state.closed[old.date.slice(0, 7)];
  delete state.closed[t.date.slice(0, 7)];
  save();
  $("#modal").close();
  month = t.date.slice(0, 7);
  render();
  notice("Transaction saved");
};
$("#deleteTx").onclick = () => {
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
        const imported = importTransactions(text);
        if (!imported.length) throw Error("The CSV contains no transactions.");
        const next = validate({ ...state, tx: [...state.tx, ...imported] });
        imported.forEach((t) => delete next.closed[t.date.slice(0, 7)]);
        previewRecovery({
          raw: { tx: imported },
          next,
          name: file.name,
          reason: "csv_import",
          count: imported.length,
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

function checkImport(raw) {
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
    <dt>Transactions</dt><dd>${count ?? next.tx.length}</dd>`;
  $("#recoveryWarning").textContent =
    reason === "csv_import"
      ? "This adds transactions to the ledger. Importing the same CSV again creates duplicates. A safety snapshot is required."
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
      // If an interrupted response followed a commit, check the operation's revision.
      const cloud = await plan.account.read().catch(() => null);
      if (cloud?.revision !== revision) throw error;
    }
    if (plan.account !== store) return;
    state = plan.next;
    cloudStamp = revision;
    dirty = 0;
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
  // The queued close event may arrive after another import has reopened the dialog.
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
    form.querySelectorAll("[data-num]").forEach((input) => {
      const { group, num: key } = input.dataset;
      (group === "root" ? state : state[group])[key] = round(
        Number(input.value),
      );
    });
    if (form.elements.transportPaid)
      state.decTransportPaid = form.elements.transportPaid.checked;
    if (form.elements.snapshotDate)
      state.snapshotDate = form.elements.snapshotDate.value;
    if (form.elements.notes) state.notes = form.elements.notes.value;

    save();
    render();
    notice("Changes saved");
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
