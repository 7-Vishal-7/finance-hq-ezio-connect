const transactionHeader = ["Date", "Type", "Category", "Amount EUR", "Note"];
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
    transactionHeader,
    ...transactions.map((t) => [t.date, t.type, t.category, t.amount, t.note]),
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
  if (JSON.stringify(rows.shift()) !== JSON.stringify(transactionHeader)) {
    throw Error(
      "Use a Finance HQ transaction CSV with Date, Type, Category, Amount EUR and Note columns.",
    );
  }
  return rows
    .filter((r) => !(r.length === 1 && r[0] === ""))
    .map((r, i) => {
      if (
        r.length !== transactionHeader.length ||
        !/^\d+(?:\.\d{1,2})?$/.test(r[3])
      ) {
        throw Error("Invalid CSV transaction on record " + (i + 2) + ".");
      }
      const [date, type, category, amount, note] = r;
      return {
        id: crypto.randomUUID(),
        date,
        type,
        category,
        amount: Number(amount),
        note: escapedFormula.test(note) ? note.slice(1) : note,
      };
    });
}
