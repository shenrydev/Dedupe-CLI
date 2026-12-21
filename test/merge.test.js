const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const match = require("../lib/match.js");
const { mergeRows, conflictedCells } = require("../lib/merge.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-merge-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("mergeRows fills empty and filler cells from the rows being replaced", () => {
  const kept = ["Acme", "", "N/A", "Tampa"];
  const merged = mergeRows(kept, [["Acme Inc", "acme.example", "", ""], ["Acme", "other.example", "555-010-0101", "Tampa"]], {
    isEmpty: match.isPlaceholder,
  });
  assert.deepEqual(merged.row, ["Acme", "acme.example", "555-010-0101", "Tampa"]);
  assert.deepEqual(
    merged.filled.map((cell) => [cell.column, cell.from]),
    [[1, 0], [2, 1]],
  );
  // The kept row passed in is not changed.
  assert.deepEqual(kept, ["Acme", "", "N/A", "Tampa"]);
});

test("mergeRows keeps the kept value and counts a conflict when real values differ", () => {
  const merged = mergeRows(["Acme", "Tampa"], [["Acme", "Denver"], ["ACME", "Boise"], ["Acme", "tampa"]], {
    isEmpty: match.isPlaceholder,
  });
  assert.deepEqual(merged.row, ["Acme", "Tampa"]);
  assert.equal(merged.filled.length, 0);
  assert.deepEqual(merged.conflicts, [
    { column: 1, from: 0, kept: "Tampa", other: "Denver" },
    { column: 1, from: 1, kept: "Tampa", other: "Boise" },
  ]);
  // Two rows disagreeing about one cell is one conflicted cell.
  assert.equal(conflictedCells(merged.conflicts), 1);
});

test("mergeRows counts a conflict when the rows that fill a cell disagree with each other", () => {
  const merged = mergeRows(["Acme", ""], [["Acme", "Denver"], ["Acme", "Boise"]], { isEmpty: match.isPlaceholder });
  assert.deepEqual(merged.row, ["Acme", "Denver"]);
  assert.equal(merged.filled.length, 1);
  assert.deepEqual(merged.conflicts, [{ column: 1, from: 1, kept: "Denver", other: "Boise" }]);
});

test("mergeRows leaves ignored columns alone and accepts a custom comparison", () => {
  const merged = mergeRows(["", "555-010-0101"], [["A-2", "(555) 010-0101"]], {
    isEmpty: match.isPlaceholder,
    ignore: new Set([0]),
    same: (column, a, b) => match.normalizePhone(a) === match.normalizePhone(b),
  });
  assert.deepEqual(merged.row, ["", "555-010-0101"]);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(mergeRows(["a"], [], {}).row, ["a"]);
});

test("clean --merge fills the kept record and reports cells filled and conflicts", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("clean", sample, "--out", out, "--removed", removed, "--merge", "--keep", "oldest");
  assert.equal(result.code, 0);
  assert.match(result.out, /Removed: 5 duplicate rows/);
  assert.match(result.out, /Filled: 5 empty cells on kept records/);
  assert.match(result.out, /Conflicts: 6 cells where rows held different values/);
  assert.match(result.out, /Account ID 5, Phone 1/);
  assert.doesNotMatch(result.out, /not merged/);

  const cleaned = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(cleaned.rows.length, 20);
  const summit = cleaned.rows.find((row) => row[0] === "A-1013");
  // The oldest record had no website or phone. They came from the row it replaced.
  assert.deepEqual(summit.slice(1, 5), ["The Summit Row Coffee Company", "summitrow.example", "555-010-0108", "orders@summitrow.example"]);

  const saved = csv.parse(fs.readFileSync(removed, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 4), ["Row in file", "Kept row", "Copied to kept row", "Conflicts"]);
  const quill = saved.rows.find((row) => row[4] === "A-1015");
  assert.match(quill[3], /Phone: kept "555-010-0106", this row has "555-010-0199"/);
  const fromSummit = saved.rows.find((row) => row[4] === "A-1008");
  assert.equal(fromSummit[2], "Website; Phone");
});

test("clean --merge treats the same value typed two ways as agreement", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "in.csv");
  fs.writeFileSync(
    file,
    "Name,Website,Phone,Email,Notes\nAcme Inc,https://www.acme.example,(555) 010-0101,a@acme.example,\nACME,acme.example/about,555.010.0101,,Renewal in May\n",
  );
  const data = JSON.parse(dedupe("clean", file, "--out", path.join(dir, "out.csv"), "--merge", "--json").out);
  assert.equal(data.merged, true);
  assert.equal(data.cellsFilled, 1);
  assert.equal(data.conflicts, 0);
  assert.deepEqual(data.conflictsByColumn, []);
});

test("without --merge, clean is unchanged", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("clean", sample, "--out", out, "--removed", removed, "--keep", "oldest");
  assert.match(result.out, /Rows were removed, not merged/);
  assert.doesNotMatch(result.out, /Filled:/);
  const summit = csv.parse(fs.readFileSync(out, "utf8")).rows.find((row) => row[0] === "A-1013");
  assert.equal(summit[2], "");
  assert.deepEqual(csv.parse(fs.readFileSync(removed, "utf8")).headers.slice(0, 3), ["Row in file", "Kept row", "Account ID"]);
  const data = JSON.parse(dedupe("clean", sample, "--out", path.join(dir, "j.csv"), "--json").out);
  assert.equal(data.merged, false);
  assert.equal(data.cellsFilled, null);
});
