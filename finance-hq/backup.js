const transactionHeader = ["Date", "Type", "Category", "Amount EUR", "Note"];
const fullHeader = [...transactionHeader, "ID", "Account", "Destination", "Balance treatment", "Source", "Direction"];
const formula = /^[\s]*[=+\-@]|^[\t\r]/;
const escapedFormula = /^'+(?:\s*[=+\-@]|[\t\r])/;

export function csv(rows) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          let field = String(value ?? "");
          if (
            typeof value === "string" &&
            (formula.test(field) || escapedFormula.test(field))
          ) {
            field = "'" + field;
          }
          return '"' + field.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}

export function exportTransactions(transactions) {
  return csv([
    fullHeader,
    ...transactions.map((t) => [t.date, t.type, t.category, t.amount, t.note,
      t.id, t.account, t.toAccount, t.balanceStatus, t.source, t.direction]),
  ]);
}

export function importTransactions(text) {
  const rows = [];
  const input = text.replace(/^\uFEFF/, "");
  let offset = 0;
  let row = [];
  const field = /"(?:[^"]|"")*"|[^",\r\n]*/y;
  while (offset < input.length) {
    field.lastIndex = offset;
    const [value] = field.exec(input);
    offset += value.length;
    const delimiter = input[offset];
    if (delimiter !== undefined && ![",", "\r", "\n"].includes(delimiter)) {
      throw Error("Malformed CSV field.");
    }
    row.push(
      value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value,
    );
    if (delimiter !== ",") {
      rows.push(row);
      row = [];
    }
    offset += input.slice(offset, offset + 2) === "\r\n" ? 2 : 1;
    if (delimiter === "," && offset === input.length) row.push("");
  }
  if (row.length) rows.push(row);
  const header = JSON.stringify(rows.shift());
  const extended = header === JSON.stringify(fullHeader);
  if (!extended && header !== JSON.stringify(transactionHeader)) {
    throw Error(
      "Use a Finance HQ transaction CSV with Date, Type, Category, Amount EUR and Note columns.",
    );
  }
  return rows
    .filter((r) => !(r.length === 1 && r[0] === ""))
    .map((r, i) => {
      if (
        r.length !== (extended ? fullHeader : transactionHeader).length ||
        !/^\d+(?:\.\d{1,2})?$/.test(r[3])
      ) {
        throw Error("Invalid CSV transaction on record " + (i + 2) + ".");
      }
      const [date, type, category, amount, note, id, account, toAccount, balanceStatus, source, direction] =
        r.map((field) => escapedFormula.test(field) ? field.slice(1) : field);
      return {
        id: id || crypto.randomUUID(),
        date,
        type,
        category,
        amount: Number(amount),
        note,
        source: source || "csv",
        ...(account && { account }),
        ...(toAccount && { toAccount }),
        ...(balanceStatus && { balanceStatus }),
        ...(direction && { direction }),
      };
    });
}


// A multiset preserves intentional identical rows in one statement export.
// A repeated import skips the matching occurrences already in the ledger.
export function findNewTransactions(existing, incoming) {
  const matchKey = (entry) => JSON.stringify([
    entry.date, entry.type, entry.category, entry.amount,
    entry.note.trim().toLowerCase(), entry.account ?? "", entry.toAccount ?? "", entry.direction ?? "",
  ]);
  const ids = new Map(existing.map((entry) => [entry.id, matchKey(entry)]));
  const counts = new Map();
  for (const key of ids.values()) counts.set(key, (counts.get(key) ?? 0) + 1);
  const added = [];
  let duplicates = 0;
  // Reserve exact ID matches before using a content match for legacy rows.
  for (const entry of incoming) {
    const key = matchKey(entry);
    if (!ids.has(entry.id)) continue;
    if (ids.get(entry.id) !== key) throw Error("A CSV transaction ID refers to different ledger data.");
    counts.set(key, Math.max(0, (counts.get(key) ?? 0) - 1));
  }
  for (const entry of incoming) {
    const key = matchKey(entry);
    if (ids.has(entry.id)) {
      if (ids.get(entry.id) !== key) throw Error("A CSV transaction ID refers to different ledger data.");
      duplicates++;
      continue;
    }
    if (counts.get(key) > 0) {
      counts.set(key, counts.get(key) - 1);
      duplicates++;
    } else {
      added.push(entry);
      ids.set(entry.id, key);
    }
  }
  return { added, duplicates };
}
