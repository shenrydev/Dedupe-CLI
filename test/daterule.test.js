// A newest or oldest keep rule settles nothing when only some of the dates
// can be read. The record whose date cannot be read may be the one the rule
// is after. The browser auditor does the same, with the same example.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const merge = require("../lib/merge.js");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-date-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, lines) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

const rule = (column, name) => ({ prefer: new Map([[column, name]]), dateColumn: 2 });

test("the same three dates as the browser auditor: the rule settles nothing and the row is named", () => {
  // Day first: 25/12/2023 cannot be read, while 05/06/2024 reads as May 6.
  // Picking among the dates that can be read would call the June row the newest.
  // The third row is the kept record, as in the auditor's test.
  const kept = ["Third value", "x", "2021-01-01"];
  const others = [
    ["December value", "x", "25/12/2023"],
    ["June value", "x", "05/06/2024"],
  ];
  ["newest", "oldest"].forEach((name) => {
    const merged = merge.mergeRows(kept, others, Object.assign({ keptAt: 2 }, rule(0, name)));
    assert.equal(merged.row[0], "Third value", name);
    assert.deepEqual(merged.settled, [], name);
    assert.deepEqual(merged.unread, [{ column: 0, rule: name, from: [0] }], name);
    // Both other values are still listed as the conflict.
    assert.deepEqual(merged.conflicts.filter((conflict) => conflict.column === 0), [
      { column: 0, from: 0, kept: "Third value", other: "December value" },
      { column: 0, from: 1, kept: "Third value", other: "June value" },
    ]);
  });
  // A blank date is a date that cannot be read. The kept record is -1.
  const blank = merge.mergeRows(["A", "x", "2024-01-01"], [["B", "x", ""], ["C", "x", "n/a"]], rule(0, "oldest"));
  assert.deepEqual([blank.settled, blank.unread], [[], [{ column: 0, rule: "oldest", from: [0, 1] }]]);
  const keptDark = merge.mergeRows(["A", "x", "25/12/2023"], [["B", "x", "2024-01-01"]], rule(0, "newest"));
  assert.deepEqual([keptDark.row[0], keptDark.unread], ["A", [{ column: 0, rule: "newest", from: [-1] }]]);
  // A row with no value in the column is not a candidate, so its date does not matter.
  const empty = merge.mergeRows(["Old", "x", "2020-01-01"], [["", "x", "25/12/2023"], ["New", "x", "2024-01-01"]], rule(0, "newest"));
  assert.deepEqual([empty.row[0], empty.unread], ["New", []]);
  // No date at all can be read: nothing settled, as before, and nothing to name.
  const none = merge.mergeRows(["A", "x", "soon"], [["B", "x", "25/12/2023"]], rule(0, "newest"));
  assert.deepEqual([none.row[0], none.settled, none.unread], ["A", [], []]);
  // Other rules are not touched.
  const longest = merge.mergeRows(kept, others, { prefer: new Map([[0, "longest"]]), dateColumn: 2 });
  assert.deepEqual([longest.row[0], longest.unread], ["December value", []]);
});

const LINES = [
  "ID,Name,Email,City,Created",
  "1,Acme Inc,info@acme.example,December City,25/12/2023",
  "2,Acme,info@acme.example,June City,05/06/2024",
  "3,ACME,info@acme.example,Third City,2021-01-01",
  "4,Birch Co,hi@birch.example,Old Town,2020-01-01",
  "5,Birch,hi@birch.example,New Town,2024-01-01",
];

test("clean --merge says which keep rule settled nothing, and names the row", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "dates.csv", LINES);
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const argv = ["clean", file, "--id", "ID", "--merge", "--date-column", "Created", "--prefer", "City=newest", "--out", out, "--removed", removed];
  const result = dedupe(...argv);
  assert.equal(result.code, 0, result.err);
  assert.match(
    result.out,
    /^Keep rule City newest settled nothing in 1 group: the date on row 2 could not be read, so the newest record is not known\. The kept value stays\. Check this field by hand\.$/m,
  );
  assert.match(result.out, /Conflicts: 1 cell where rows held different values/);
  const cleaned = csv.parse(fs.readFileSync(out, "utf8"));
  // The group with a date that cannot be read keeps its own city. The other group takes the newest.
  assert.deepEqual(cleaned.rows.map((row) => [row[0], row[3]]), [["1", "December City"], ["4", "New Town"]]);
  const notes = csv.parse(fs.readFileSync(removed, "utf8"));
  const ruleAt = notes.headers.indexOf("Chosen by rule");
  assert.equal(notes.rows[0][ruleAt], "City: newest settled nothing, the date on row 2 could not be read");
  assert.equal(notes.rows[1][ruleAt], "City: newest settled nothing, the date on row 2 could not be read");
  assert.equal(notes.rows[2][ruleAt], "City: this row's value was taken (newest)");
  const json = JSON.parse(dedupe(...argv, "--force", "--json").out);
  assert.deepEqual(json.prefer, [{ column: "City", rule: "newest", replaced: 1, dateNotRead: { groups: 1, rows: [2] } }]);
  // The same from a settings file.
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ id: "ID", dateColumn: "Created", prefer: { City: "oldest" } }));
  const saved = dedupe("clean", file, "--config", settings, "--merge", "--out", out, "--force");
  assert.match(saved.out, /^Keep rule City oldest settled nothing in 1 group: the date on row 2 could not be read, so the oldest record is not known\./m);
  // With dates that can all be read, nothing is said.
  const fine = write(dir, "fine.csv", LINES.map((line) => line.replace("25/12/2023", "2023-12-25")));
  const ok = dedupe("clean", fine, "--id", "ID", "--merge", "--prefer", "City=newest", "--out", out, "--force");
  assert.doesNotMatch(ok.out, /settled nothing/);
  assert.equal(JSON.parse(dedupe("clean", fine, "--id", "ID", "--merge", "--prefer", "City=newest", "--out", out, "--force", "--json").out).prefer[0].dateNotRead, undefined);
});

test("the merge plan names the row in the Rule column and counts it", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "dates.csv", LINES);
  const target = path.join(dir, "plan.csv");
  const result = dedupe("audit", file, "--id", "ID", "--date-column", "Created", "--prefer", "City=newest", "--merge-plan", target);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /2 groups, 0 empty cells to fill on kept records, 1 conflict to settle by hand, 1 value replaced by a keep rule\./);
  assert.match(result.out, /^1 keep rule settled nothing because a date could not be read\. The Rule column names the rows\.$/m);
  const plan = csv.parse(fs.readFileSync(target, "utf8"));
  const at = (name) => plan.headers.indexOf(name);
  const city = plan.rows.filter((row) => row[at("Field")] === "City");
  assert.deepEqual(
    city.map((row) => [row[at("Keep row")], row[at("Action")], row[at("Planned value")], row[at("Rule")], row[at("Conflict")], row[at("Other values")]]),
    [
      ["2", "Keep", "December City", "newest: settled nothing, the date on row 2 could not be read", "Yes", "row 3: June City; row 4: Third City"],
      ["5", "Replace", "New Town", "newest", "No", ""],
    ],
  );
  const json = JSON.parse(dedupe("audit", file, "--id", "ID", "--date-column", "Created", "--prefer", "City=newest", "--merge-plan", target, "--force", "--json").out);
  assert.equal(json.mergePlan.rulesNotSettled, 1);
});
