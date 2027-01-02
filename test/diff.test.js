// "diff" compares two exports by a record ID column: the records added,
// removed and changed, with the changed fields of each, as text, CSV and
// JSON Lines. --fail-on-change makes it a check for a script.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const diff = require("../lib/diff.js");

const samples = path.join(__dirname, "..", "sample");
const sample = path.join(samples, "accounts.csv");
const lastWeek = path.join(samples, "accounts-last-week.csv");
const workbook = path.join(samples, "accounts.xlsx");
const ID = ["--id", "Account ID"];
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

function dedupe(...argv) {
  return dedupeWith(null, ...argv);
}

function dedupeWith(stdin, ...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line), stdin: stdin === null ? undefined : () => stdin });
  return { code, lines: out, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-diff-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, rows, ending) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, csv.serialize(rows).split("\r\n").join(ending || "\n") + (ending || "\n"));
  return file;
}

// Two made-up exports of one list. Between them: one record added, one
// removed, two changed in three fields, one moved, and one unchanged.
const BEFORE = [
  ["Id", "Name", "Phone", "City"],
  ["C-1", "Acorn Ltd", "555-010-0101", "Leeds"],
  ["C-2", "Birch Co", "555-010-0102", "York"],
  ["C-3", "Cedar LLC", "555-010-0103", "Bath"],
  ["C-4", "Dogwood Inc", "555-010-0104", "Hull"],
  ["C-5", "Elm Group", "555-010-0105", "Ely"],
];
const NOW = [
  ["Id", "Name", "Phone", "City"],
  ["C-1", "Acorn Ltd", "555-010-0101", "Leeds"],
  ["C-5", "Elm Group", "555-010-0105", "Ely"],
  ["C-2", "Birch Company", "555-010-0199", "York"],
  ["C-4", "Dogwood Inc", "555-010-0104", "Derby"],
  ["C-6", "Fir Partners", "555-010-0106", "Ripon"],
];

test("the two sample exports: 3 records added, 1 removed, none changed", () => {
  const result = dedupe("diff", lastWeek, sample, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.equal(result.err, "");
  assert.match(result.lines[0], /^Before: .*accounts-last-week\.csv \(23 records\)$/);
  assert.match(result.lines[1], /^Now: {4}.*accounts\.csv \(25 records\)$/);
  assert.equal(result.lines[2], "Compared by: Account ID, on 6 columns that both files have");
  assert.deepEqual(result.lines.slice(3, 8), ["", "Added:     3", "Removed:   1", "Changed:   0", "Unchanged: 22"]);
  assert.match(result.out, /^Added\n {2}A-1013 {2}row 14 {2}The Summit Row Coffee Company \| orders@summitrow\.example \| Seattle \| 2020-06-04$/m);
  assert.match(result.out, /^Removed\n {2}A-0998 {2}was row 2 {2}Old Mill Bakery Inc\./m);
  assert.doesNotMatch(result.out, /^Changed$/m);
  // The other way round, added and removed change places.
  const back = dedupe("diff", sample, lastWeek, ...ID);
  assert.deepEqual(back.lines.slice(4, 8), ["Added:     1", "Removed:   3", "Changed:   0", "Unchanged: 22"]);
});

test("a changed record lists each field that changed, with the value before and now", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  const result = dedupe("diff", before, now, "--id", "Id");
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.lines.slice(4, 8), ["Added:     1", "Removed:   1", "Changed:   2 (3 fields)", "Unchanged: 2"]);
  assert.deepEqual(result.lines.slice(8), [
    "",
    "Added",
    "  C-6  row 6  Fir Partners | 555-010-0106 | Ripon",
    "",
    "Removed",
    "  C-3  was row 4  Cedar LLC | 555-010-0103 | Bath",
    "",
    "Changed",
    "  C-2  row 4, was row 3",
    '    Name: "Birch Co" to "Birch Company"',
    '    Phone: "555-010-0102" to "555-010-0199"',
    "  C-4  row 5",
    '    City: "Hull" to "Derby"',
  ]);
});

test("--fail-on-change exits 1 on any difference and 0 on none, and an error is still 2", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  assert.equal(dedupe("diff", before, now, "--id", "Id", "--fail-on-change").code, 1);
  assert.equal(dedupe("diff", before, now, "--id", "Id").code, 0);
  ["text", "csv", "jsonl"].forEach((format) => assert.equal(dedupe("diff", before, now, "--id", "Id", "--fail-on-change", "--format", format).code, 1, format));
  assert.equal(dedupe("diff", before, now, "--id", "Id", "--fail-on-change", "--json").code, 1);
  // The same records in another order, with other line endings and spaces around a cell, are no change.
  const moved = write(dir, "moved.csv", [BEFORE[0]].concat(BEFORE.slice(1).reverse().map((row) => row.map((cell) => ` ${cell}  `))), "\r\n");
  const same = dedupe("diff", before, moved, "--id", "Id", "--fail-on-change");
  assert.equal(same.code, 0);
  assert.match(same.out, /Unchanged: 5\n\nNo difference in the records that were compared\.$/);
  // Each kind of difference alone is enough.
  const only = (rows) => dedupe("diff", before, write(dir, `only-${rows.length}-${rows[1].length}-${rows[1][1]}.csv`, rows), "--id", "Id", "--fail-on-change").code;
  assert.equal(only(BEFORE.slice(0, 5)), 1, "a record removed");
  assert.equal(only(BEFORE.concat([["C-9", "Yew", "", ""]])), 1, "a record added");
  assert.equal(only(BEFORE.map((row, index) => (index === 2 ? [row[0], "birch co", row[2], row[3]] : row))), 1, "letter case is a change");
  assert.equal(only(BEFORE.map((row, index) => row.concat([index === 0 ? "Owner" : ""]))), 1, "a column added");
  // A run that cannot start is code 2 with or without the option.
  assert.equal(dedupe("diff", before, path.join(dir, "missing.csv"), "--id", "Id", "--fail-on-change").code, 2);
  assert.equal(dedupe("diff", before, now, "--id", "Nope", "--fail-on-change").code, 2);
});

test("--format csv prints one line for each added record, removed record and changed field", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  const result = dedupe("diff", before, now, "--id", "Id", "--format", "csv");
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.lines, [
    "Change,ID,Row before,Row now,Field,Before,Now",
    "Added,C-6,,6,,,",
    "Removed,C-3,4,,,,",
    "Changed,C-2,3,4,Name,Birch Co,Birch Company",
    "Changed,C-2,3,4,Phone,555-010-0102,555-010-0199",
    "Changed,C-4,5,5,City,Hull,Derby",
  ]);
  // Saved with --out it is the same table, and the usual text is printed.
  const out = path.join(dir, "changes.csv");
  const saved = dedupe("diff", before, now, "--id", "Id", "--out", out);
  assert.equal(saved.code, 0, saved.err);
  assert.match(saved.out, /^Changed: {3}2 \(3 fields\)$/m);
  assert.match(saved.out, /Saved every difference to .*changes\.csv\.$/);
  assert.equal(fs.readFileSync(out, "utf8"), result.lines.join("\r\n") + "\r\n");
  const withMark = path.join(dir, "bom.csv");
  assert.equal(dedupe("diff", before, now, "--id", "Id", "--out", withMark, "--format", "csv", "--bom").code, 0);
  assert.equal(fs.readFileSync(withMark, "utf8"), "\ufeff" + result.lines.join("\r\n") + "\r\n");
  // No difference is a header and nothing else.
  assert.deepEqual(dedupe("diff", before, before, "--id", "Id", "--format", "csv").lines, ["Change,ID,Row before,Row now,Field,Before,Now"]);
});

test("--format jsonl prints one object for each record that differs, with the same keys on every line", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  const result = dedupe("diff", before, now, "--id", "Id", "--format", "jsonl");
  assert.equal(result.code, 0, result.err);
  const objects = result.lines.map((line) => JSON.parse(line));
  objects.forEach((entry) => assert.deepEqual(Object.keys(entry), ["change", "id", "rowBefore", "rowNow", "fields", "changes"]));
  assert.deepEqual(objects, [
    { change: "added", id: "C-6", rowBefore: null, rowNow: 6, fields: { Id: "C-6", Name: "Fir Partners", Phone: "555-010-0106", City: "Ripon" }, changes: null },
    { change: "removed", id: "C-3", rowBefore: 4, rowNow: null, fields: { Id: "C-3", Name: "Cedar LLC", Phone: "555-010-0103", City: "Bath" }, changes: null },
    {
      change: "changed",
      id: "C-2",
      rowBefore: 3,
      rowNow: 4,
      fields: null,
      changes: [
        { field: "Name", before: "Birch Co", now: "Birch Company" },
        { field: "Phone", before: "555-010-0102", now: "555-010-0199" },
      ],
    },
    { change: "changed", id: "C-4", rowBefore: 5, rowNow: 5, fields: null, changes: [{ field: "City", before: "Hull", now: "Derby" }] },
  ]);
  const out = path.join(dir, "changes.jsonl");
  const saved = dedupe("diff", before, now, "--id", "Id", "--format", "jsonl", "--out", out, "--bom");
  assert.equal(saved.code, 0, saved.err);
  assert.match(saved.out, /Saved every difference to .*changes\.jsonl, one JSON object on each line\.$/);
  assert.equal(fs.readFileSync(out, "utf8"), result.lines.join("\n") + "\n");
  assert.deepEqual(dedupe("diff", before, before, "--id", "Id", "--format", "jsonl").lines, []);
});

test("--json holds the counts, the columns and every record that differs", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  const result = dedupe("diff", before, now, "--id", "Id", "--json");
  const json = JSON.parse(result.out);
  assert.deepEqual(
    [json.before.records, json.now.records, json.idColumn, json.added, json.removed, json.changed, json.unchanged, json.fieldsChanged, json.differs],
    [5, 5, "Id", 1, 1, 2, 2, 3, true],
  );
  assert.deepEqual(json.columnsCompared, ["Name", "Phone", "City"]);
  assert.deepEqual([json.columnsAdded, json.columnsRemoved], [[], []]);
  assert.deepEqual(json.notCompared, { before: { noId: 0, idOnSeveralRows: 0 }, now: { noId: 0, idOnSeveralRows: 0 }, idsOnSeveralRows: [] });
  assert.deepEqual(json.records.map((entry) => `${entry.change} ${entry.id}`), ["added C-6", "removed C-3", "changed C-2", "changed C-4"]);
  assert.equal(JSON.parse(dedupe("diff", before, before, "--id", "Id", "--json").out).differs, false);
});

test("columns are paired by name wherever they sit, and a column in one file only is listed, not counted on every row", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE.map((row, index) => row.concat([index === 0 ? "Fax" : "555-010-0150"])));
  // The newer file: other column order, another letter case in a header, no Fax, and a new Owner column.
  const now = write(
    dir,
    "now.csv",
    BEFORE.map((row, index) => [row[3], index === 0 ? "Owner" : "Ana", index === 0 ? "NAME" : row[1], row[0], row[2]]),
  );
  const result = dedupe("diff", before, now, "--id", "Id");
  assert.equal(result.code, 0, result.err);
  assert.equal(result.lines[2], "Compared by: Id, on 3 columns that both files have");
  assert.equal(result.lines[3], "Columns only in the newer file, not compared: Owner");
  assert.equal(result.lines[4], "Columns only in the earlier file, not compared: Fax");
  assert.deepEqual(result.lines.slice(6, 10), ["Added:     0", "Removed:   0", "Changed:   0", "Unchanged: 5"]);
  assert.doesNotMatch(result.out, /No difference/);
  const json = JSON.parse(dedupe("diff", before, now, "--id", "Id", "--json").out);
  assert.deepEqual([json.columnsCompared, json.columnsAdded, json.columnsRemoved, json.differs], [["City", "NAME", "Phone"], ["Owner"], ["Fax"], true]);
  // The ID column can be named by its place, which may differ between two files only when named by header.
  assert.equal(dedupe("diff", before, before, "--id", "1").code, 0);
});

test("records with no ID, a filler, or an ID on several rows are counted and not compared", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", [
    ["Id", "Name"],
    ["C-1", "Acorn"],
    ["", "No id one"],
    ["N/A", "Filler id"],
    ["C-7", "Twice a"],
    ["C-7", "Twice b"],
    ["C-8", "Once here"],
  ]);
  const now = write(dir, "now.csv", [
    ["Id", "Name"],
    ["C-1", "Acorn"],
    ["", "No id two"],
    ["C-7", "Once now"],
    ["C-8", "Twice there"],
    ["C-8", "Twice there too"],
    ["C-8", "And again"],
  ]);
  const result = dedupe("diff", before, now, "--id", "Id", "--fail-on-change");
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.lines.slice(4, 8), ["Added:     0", "Removed:   0", "Changed:   0", "Unchanged: 1"]);
  assert.equal(
    result.lines[8],
    "Not compared, because a record without an ID of its own cannot be paired. Earlier file: 2 rows with no ID, 3 rows whose ID is on more than one row. Newer file: 1 row with no ID, 4 rows whose ID is on more than one row.",
  );
  assert.equal(result.lines[9], '  IDs on more than one row: "C-7", "C-8"');
  const json = JSON.parse(dedupe("diff", before, now, "--id", "Id", "--json").out);
  assert.deepEqual(json.notCompared, { before: { noId: 2, idOnSeveralRows: 3 }, now: { noId: 1, idOnSeveralRows: 4 }, idsOnSeveralRows: ["C-7", "C-8"] });
  assert.deepEqual(json.records, []);
});

test("it reads the file types the other commands read: .xlsx, CSV with semicolons or tabs, and standard input", (t) => {
  const dir = tempDir(t);
  // The sample workbook holds the same records as the sample CSV.
  const same = dedupe("diff", workbook, sample, ...ID, "--fail-on-change");
  assert.equal(same.code, 0, same.err);
  assert.match(same.lines[0], /accounts\.xlsx, sheet "[^"]+" \(25 records\)$/);
  assert.match(same.out, /Unchanged: 25\n\nNo difference in the records that were compared\.$/);
  const fromWorkbook = dedupe("diff", lastWeek, workbook, ...ID);
  assert.deepEqual(fromWorkbook.lines.slice(4, 8), ["Added:     3", "Removed:   1", "Changed:   0", "Unchanged: 22"]);
  const text = fs.readFileSync(sample, "utf8");
  const rows = csv.parse(text);
  const all = [rows.headers].concat(rows.rows);
  const semicolons = path.join(dir, "semicolons.csv");
  fs.writeFileSync(semicolons, all.map((row) => row.map((cell) => (/[";]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell)).join(";")).join("\r\n"));
  const tabs = path.join(dir, "tabs.tsv");
  fs.writeFileSync(tabs, "\ufeff" + all.map((row) => row.join("\t")).join("\n") + "\n");
  assert.equal(dedupe("diff", semicolons, tabs, ...ID, "--fail-on-change").code, 0);
  assert.equal(dedupe("diff", sample, tabs, ...ID, "--fail-on-change").code, 0);
  const piped = dedupeWith(fs.readFileSync(lastWeek), "diff", "-", sample, ...ID);
  assert.equal(piped.code, 0, piped.err);
  assert.match(piped.lines[0], /^Before: standard input \(23 records\)$/);
  assert.deepEqual(piped.lines.slice(4, 8), ["Added:     3", "Removed:   1", "Changed:   0", "Unchanged: 22"]);
  assert.equal(dedupeWith(fs.readFileSync(lastWeek), "diff", "-", "-", ...ID).code, 2);
});

test("--limit shortens the three printed lists, and --out still saves everything", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "all.csv");
  const result = dedupe("diff", lastWeek, sample, ...ID, "--limit", "1", "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^Added\n {2}A-1013 .*\n {2}Showing 1 of 3\. Use --limit for more, or --out to save them all\.$/m);
  assert.equal(csv.parse(fs.readFileSync(out, "utf8")).rows.length, 4);
  const none = dedupe("diff", lastWeek, sample, ...ID, "--limit", "0");
  assert.equal(none.lines.length, 8);
  assert.equal(none.lines[4], "Added:     3");
});

test("mistakes stop with one message and code 2, and write nothing", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", BEFORE);
  const now = write(dir, "now.csv", NOW);
  const noName = write(dir, "no-id.csv", [["Key", "Name"], ["C-1", "Acorn"]]);
  const out = path.join(dir, "out.csv");
  const existing = path.join(dir, "existing.csv");
  fs.writeFileSync(existing, "keep me");
  [
    [[before, now], /diff needs --id <column>, the record ID column/],
    [[before, "--id", "Id"], /Usage: dedupe diff <before\.csv> <now\.csv> --id <column>/],
    [[before, now, now, "--id", "Id"], /Usage: dedupe diff/],
    [[before, noName, "--id", "Id"], /--id: no column called "Id" in .*no-id\.csv\. The columns are: Key, Name\./],
    [[before, now, "--id", "9"], /--id: no column called "9"/],
    [[before, now, "--id", "Id", "--format", "markdown"], /--format must be text, csv or jsonl\./],
    [[before, now, "--id", "Id", "--format", "xml"], /--format must be text, csv or jsonl\./],
    [[before, now, "--id", "Id", "--format", "csv", "--json"], /--format csv and --json are two ways to print the result\. Use one of them\./],
    [[before, now, "--id", "Id", "--format", "jsonl", "--json"], /--format jsonl and --json are two ways/],
    [[before, now, "--id", "Id", "--max-rows", "3"], /has more than 3 records, so a comparison would count the rest as added or removed\. Raise --max-rows/],
    [[before, now, "--id", "Id", "--out", before], /is a file being read/],
    [[before, now, "--id", "Id", "--out", now, "--force"], /is a file being read/],
    [[before, now, "--id", "Id", "--out", existing], /already exists\. Use --force to replace it\./],
    [[before, now, "--id", "Id", "--out", "-"], /An output needs a file name/],
    [[before, now, "--id", "Id", "--out", path.join(dir, "no-folder", "x.csv")], /does not exist\. Nothing was written\./],
    [[before, now, "--id", "Id", "--limit", "many"], /--limit must be a whole number/],
    [[before, now, "--id", "Id", "--report", path.join(dir, "r.md")], /--report does not work with "diff"/],
    [[before, now, "--id", "Id", "--decisions", before], /--decisions does not work with "diff"/],
    [[before, now, "--id", "Id", "--merge-map", out], /--merge-map does not work with "diff"/],
  ].forEach(([argv, pattern]) => {
    const result = dedupe("diff", ...argv);
    assert.equal(result.code, 2, argv.slice(2).join(" "));
    assert.equal(result.out, "", argv.slice(2).join(" "));
    assert.match(result.err, pattern);
  });
  assert.equal(fs.readFileSync(existing, "utf8"), "keep me");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["before.csv", "existing.csv", "no-id.csv", "now.csv"]);
  // The option belongs to diff alone, and --format csv to diff alone.
  ["audit", "clean", "trend", "check", "health"].forEach((command) => {
    assert.match(dedupe(command, before, "--fail-on-change").err, /--fail-on-change does not work with/, command);
  });
  assert.match(dedupe("audit", before, "--format", "csv").err, /--format must be text, markdown or jsonl\./);
  assert.match(dedupe("health", before, "--format", "csv").err, /--format must be text, markdown or jsonl\./);
  // A settings file can hold the ID column, and cannot name an output or the option.
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ id: "Id", limit: 1 }));
  const viaSettings = dedupe("diff", before, now, "--config", settings);
  assert.equal(viaSettings.code, 0, viaSettings.err);
  assert.match(viaSettings.lines[0], /^Settings: /);
  assert.equal(dedupe("diff", before, now, "--config", settings, "--format", "csv").lines[0], "Change,ID,Row before,Row now,Field,Before,Now");
  fs.writeFileSync(settings, JSON.stringify({ id: "Id", failOnChange: true }));
  assert.equal(dedupe("diff", before, now, "--config", settings).code, 2);
});

test("hostile cells are never printed raw, are kept as they are in JSON, and get the formula guard in a saved CSV", (t) => {
  const dir = tempDir(t);
  const evil = "\u001b[2J\u001b[31mowned\u0007\u202egnp\u009b";
  const before = write(dir, "before.csv", [
    ["Id", "Name", "Note", "__proto__"],
    ["C-1", "Acorn", "plain", "a"],
    ["__proto__", "Proto", "x", "a"],
    ["constructor", "Ctor", "x", "a"],
    ["=1+1", "Formula id", "x", "a"],
    [evil, "Evil id", "x", "a"],
  ]);
  const now = write(dir, "now.csv", [
    ["Id", "Name", "Note", "__proto__"],
    ["C-1", evil, '=HYPERLINK("http://bad.example")', "b"],
    ["__proto__", "Proto", "line one\nline two", "a"],
    ["constructor", "Ctor", "x", "a"],
    ["@new", "+added", "-x", "a"],
  ]);
  const text = dedupe("diff", before, now, "--id", "Id");
  assert.equal(text.code, 0, text.err);
  assert.doesNotMatch(text.out, CONTROL);
  assert.deepEqual(text.lines.slice(4, 8), ["Added:     1", "Removed:   2", "Changed:   2 (4 fields)", "Unchanged: 1"]);
  const printed = dedupe("diff", before, now, "--id", "Id", "--format", "csv");
  assert.doesNotMatch(printed.out, CONTROL);
  // One line for each row, also where a cell holds a line break.
  assert.equal(printed.lines.length, 1 + 1 + 2 + 4);
  printed.lines.forEach((line) => assert.doesNotMatch(line, /[\r\n]/));
  assert.doesNotMatch(printed.out, /(^|,)[=@]/m);
  const lines = dedupe("diff", before, now, "--id", "Id", "--format", "jsonl");
  assert.doesNotMatch(lines.out, CONTROL);
  const objects = lines.lines.map((line) => JSON.parse(line));
  assert.equal(objects.length, 5);
  // JSON gives the cells back exactly.
  assert.equal(objects.find((entry) => entry.id === "C-1").changes[0].now, evil);
  assert.equal(objects.find((entry) => entry.id === "__proto__").changes[0].now, "line one\nline two");
  assert.equal(objects.find((entry) => entry.change === "removed" && entry.fields.Name === "Evil id").id, evil);
  assert.ok(Object.hasOwn(objects[0].fields, "__proto__"));
  assert.equal(Object.getPrototypeOf(objects[0].fields), Object.prototype);
  // A saved CSV keeps the line break in its cell and guards every formula-like cell.
  const out = path.join(dir, "saved.csv");
  assert.equal(dedupe("diff", before, now, "--id", "Id", "--out", out).code, 0);
  const saved = fs.readFileSync(out, "utf8");
  assert.doesNotMatch(saved, /(^|,)"?[=@]/m);
  assert.match(saved, /Added,'@new,/);
  assert.match(saved, /Removed,'=1\+1,/);
  assert.match(saved, /'=HYPERLINK/);
  assert.match(saved, /"line one\nline two"/);
  const table = csv.parse(saved);
  assert.equal(table.rows.length, 7);
});

test("the comparison itself: text with the spaces around it left off, and nothing else changed", () => {
  const side = (headers, rows, idColumn) => ({ headers, rows, idColumn });
  const before = side(["Id", "A", "B"], [["1", "x", "1.0"], ["2", "", "0"], ["3", "same", "same"]], 0);
  const now = side(["B", "Id", "A"], [["1", "1", " x "], ["", "2", "N/A"], ["same", "3", "same"], ["new", "4", ""]], 1);
  const result = diff.compare(before, now);
  assert.equal(result.idField, "Id");
  assert.deepEqual(result.columns, { compared: ["B", "A"], added: [], removed: [] });
  assert.deepEqual(result.added, [{ id: "4", rowNow: 5, row: 3 }]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.changed, [
    { id: "1", rowBefore: 2, rowNow: 2, changes: [{ field: "B", before: "1.0", now: "1" }] },
    { id: "2", rowBefore: 3, rowNow: 3, changes: [{ field: "B", before: "0", now: "" }, { field: "A", before: "", now: "N/A" }] },
  ]);
  assert.deepEqual([result.unchanged, result.fieldsChanged], [1, 3]);
  // Two columns of one name: each is paired once, by its place among them.
  const twins = diff.compare(side(["Id", "X", "X (2)"], [["1", "a", "b"]], 0), side(["Id", "X", "X (2)"], [["1", "a", "c"]], 0));
  assert.deepEqual(twins.changed[0].changes, [{ field: "X (2)", before: "b", now: "c" }]);
  // Nothing is compared through an object key, so these IDs are ordinary records.
  const odd = ["__proto__", "constructor", "hasOwnProperty", "toString", "0", "-0", "1e3", "1000"];
  const many = diff.compare(side(["Id", "V"], odd.map((id) => [id, "a"]), 0), side(["Id", "V"], odd.map((id) => [id, id === "1e3" ? "b" : "a"]), 0));
  assert.deepEqual([many.added.length, many.removed.length, many.unchanged], [0, 0, 7]);
  assert.deepEqual(many.changed.map((entry) => entry.id), ["1e3"]);
});

test("two exports of 60,000 records are compared without trouble", (t) => {
  const dir = tempDir(t);
  const line = (index, city) => `R-${index},Company ${index},${city},c${index}@list.example`;
  const before = ["Id,Name,City,Email"];
  const now = ["Id,Name,City,Email"];
  for (let index = 0; index < 60000; index++) {
    if (index % 1000 !== 7) before.push(line(index, "Leeds"));
    if (index % 1000 !== 9) now.push(line(index, index % 500 === 3 ? "York" : "Leeds"));
  }
  const a = path.join(dir, "a.csv");
  const b = path.join(dir, "b.csv");
  fs.writeFileSync(a, before.join("\n"));
  fs.writeFileSync(b, now.reverse().slice(0, -1).concat(["Id,Name,City,Email"]).reverse().join("\n"));
  const json = JSON.parse(dedupe("diff", a, b, "--id", "Id", "--json").out);
  assert.deepEqual([json.added, json.removed, json.changed, json.unchanged, json.fieldsChanged], [60, 60, 120, 59760, 120]);
});

test("the help text names diff, --fail-on-change, apply --plan and the Keep record column", () => {
  const help = dedupe("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /dedupe diff <before\.csv> <now\.csv> --id <column>/);
  assert.match(help.out, /--fail-on-change {6}diff: exit with code 1/);
  assert.match(help.out, /dedupe apply <file\.csv> --plan <merge-plan\.csv> --out <file>/);
  assert.match(help.out, /--plan <file> {9}apply: a merge plan/);
  assert.match(help.out, /"Keep record"/);
  assert.match(help.out, /1 duplicates found with --fail-on-duplicates, or a difference found/);
  assert.doesNotMatch(help.out, /[\u2013\u2014]/);
});

test("a file this tool saved is not different from its original because of the leading ' on formula-like cells", (t) => {
  const dir = tempDir(t);
  const original = path.join(dir, "original.csv");
  fs.writeFileSync(
    original,
    ["Id,Name,Note,Phone", "=A1,Acorn,=SUM(1),+1 555 010 0100", "-b2,Birch,+plus,555", "@c3,Cedar,-minus,555", "+d4,Dogwood,@at,555", "E-5,Elm,'quoted,555"].join("\n") + "\n",
  );
  // clean finds no duplicates here, so the saved copy is the same records with the guard added.
  const saved = path.join(dir, "saved.csv");
  assert.equal(dedupe("clean", original, "--out", saved, "--id", "Id").code, 0);
  const text = fs.readFileSync(saved, "utf8");
  ["'=A1,Acorn,'=SUM(1),+1 555 010 0100", "'-b2,Birch,'+plus", "'@c3,Cedar,'-minus", "'+d4,Dogwood,'@at", "E-5,Elm,'quoted"].forEach((line) => assert.ok(text.includes(line), line));
  [[original, saved], [saved, original]].forEach(([before, now]) => {
    const result = dedupe("diff", before, now, "--id", "Id", "--fail-on-change");
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(result.lines.slice(4, 8), ["Added:     0", "Removed:   0", "Changed:   0", "Unchanged: 5"]);
    const json = JSON.parse(dedupe("diff", before, now, "--id", "Id", "--json").out);
    assert.deepEqual([json.added, json.removed, json.changed, json.unchanged, json.differs], [0, 0, 0, 5, false]);
  });
  // A real change next to a guarded cell is still found, and is given as the text without the guard.
  const edited = path.join(dir, "edited.csv");
  fs.writeFileSync(edited, text.replace("'=SUM(1)", "'=SUM(2)").replace("'-b2,Birch", "'-b2,Beech"));
  const lines = dedupe("diff", original, edited, "--id", "Id", "--format", "jsonl").lines.map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => [line.change, line.id, line.changes]), [
    ["changed", "=A1", [{ field: "Note", before: "=SUM(1)", now: "=SUM(2)" }]],
    ["changed", "-b2", [{ field: "Name", before: "Birch", now: "Beech" }]],
  ]);
  // The module, on its own: a guard is read through, and an apostrophe that is not a guard is text.
  const side = (rows) => ({ headers: ["Id", "V"], rows, idColumn: 0 });
  const result = diff.compare(side([["=1", "@x"], ["2", "'plain"], ["3", "-5"], ["4", "'\tpadded"]]), side([["'=1", "'@x"], ["2", "plain"], ["3", "'-5"], ["4", "padded"]]));
  assert.deepEqual([result.added.length, result.removed.length, result.unchanged], [0, 0, 2]);
  // "-5" is a number no saved file guards, so "'-5" is other text. So is "'plain".
  assert.deepEqual(result.changed.map((entry) => [entry.id, entry.changes[0].before, entry.changes[0].now]), [["2", "'plain", "plain"], ["3", "-5", "'-5"]]);
});

test("a column name that starts like a formula is the same column in an export and in the copy saved from it", (t) => {
  const dir = tempDir(t);
  const original = path.join(dir, "original.csv");
  fs.writeFileSync(original, ["-Id,Name,@handle,=Total", "1,Acorn,@acorn,5", "2,Birch,@birch,6"].join("\n") + "\n");
  const saved = path.join(dir, "saved.csv");
  assert.equal(dedupe("clean", original, "--out", saved, "--id=-Id").code, 0);
  const text = fs.readFileSync(saved, "utf8");
  assert.ok(text.startsWith("'-Id,Name,'@handle,'=Total"), text);
  [[original, saved], [saved, original]].forEach(([before, now]) => {
    // The ID column is found by the name the export has, and by the name the saved copy has.
    ["--id=-Id", "--id='-Id"].forEach((id) => {
      const result = dedupe("diff", before, now, id, "--fail-on-change");
      assert.equal(result.code, 0, result.out + result.err);
      assert.equal(result.out.includes("Columns only in"), false, result.out);
      assert.deepEqual(result.lines.filter((line) => /^(Added|Removed|Changed|Unchanged):/.test(line)), ["Added:     0", "Removed:   0", "Changed:   0", "Unchanged: 2"]);
      const json = JSON.parse(dedupe("diff", before, now, id, "--json").out);
      assert.deepEqual([json.added, json.removed, json.changed, json.unchanged, json.differs], [0, 0, 0, 2, false]);
    });
  });
  // A real change in such a column is found, under the name without the guard.
  const edited = path.join(dir, "edited.csv");
  fs.writeFileSync(edited, text.replace("'@birch", "'@beech"));
  const changed = dedupe("diff", original, edited, "--id=-Id", "--fail-on-change", "--format", "jsonl");
  assert.equal(changed.code, 1);
  assert.deepEqual(changed.lines.map((line) => JSON.parse(line)).map((line) => [line.change, line.id, line.changes]), [["changed", "2", [{ field: "@handle", before: "@birch", now: "@beech" }]]]);
  // The module, on its own. A name no saved file would guard is another name.
  const result = diff.compare({ headers: ["Id", "@a", "plain", "-5"], rows: [["1", "x", "y", "z"]], idColumn: 0 }, { headers: ["Id", "'@a", "'plain", "'-5"], rows: [["1", "x", "y", "z"]], idColumn: 0 });
  assert.deepEqual(result.columns, { compared: ["@a"], added: ["'plain", "'-5"], removed: ["plain", "-5"] });
  assert.equal(diff.compare({ headers: ["'=Id", "V"], rows: [["1", "x"]], idColumn: 0 }, { headers: ["=Id", "V"], rows: [["1", "x"]], idColumn: 0 }).idField, "=Id");
});
