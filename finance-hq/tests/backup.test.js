import assert from "node:assert/strict";
import test from "node:test";
import { csv, exportTransactions, importTransactions } from "../backup.js";

const transaction = {
  date: "2027-01-02",
  type: "expense",
  category: "Synthetic category",
  amount: 3.25,
  note: 'Example, with "quotes"\nand a line break',
};

test("transaction CSV accepts a BOM and preserves quoted multiline notes", () => {
  const [imported] = importTransactions("\uFEFF" + exportTransactions([transaction]));
  const { id, ...fields } = imported;
  assert.match(id, /^[\da-f-]{36}$/);
  assert.deepEqual(fields, transaction);
});

test("export neutralizes formula-like strings and import restores original notes", () => {
  for (const note of ["=1+1", "  @SUM(1)", "'=1+1", "\ttext"]) {
    assert.equal(csv([[note]]), `"'${note}"`);
    const [imported] = importTransactions(exportTransactions([{ ...transaction, note }]));
    assert.equal(imported.note, note);
  }
});

test("import rejects malformed CSV and invalid amounts", () => {
  assert.throws(() => importTransactions('"unterminated'), /Malformed CSV field/);
  assert.throws(
    () => importTransactions(exportTransactions([{ ...transaction, amount: 1.234 }])),
    /Invalid CSV transaction on record 2/,
  );
});
