// --merge-plan saves, for each duplicate group, the record to keep and why,
// and what a merge would do to each column. It only writes the plan.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const match = require("../lib/match.js");
const merge = require("../lib/merge.js");
const plan = require("../lib/plan.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const earlier = path.join(__dirname, "..", "sample", "accounts-last-week.csv");
const ID = ["--id", "Account ID"];
const HEADERS = ["Group", "Group key", "Match", "Records", "Keep row", "Keep ID", "Why kept", "Merge rows", "Field", "Action", "Kept value", "Planned value", "From row", "From ID", "Rule", "Conflict", "Other values"];

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-plan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, lines) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

// Runs audit with --merge-plan and returns the plan as objects, one per row.
function planOf(t, file, ...more) {
  const target = path.join(tempDir(t), "plan.csv");
  const result = dedupe("audit", file, "--merge-plan", target, ...more);
  assert.equal(result.code, 0, result.err);
  const parsed = csv.parse(fs.readFileSync(target, "utf8"));
  // The columns of 0.8.0 are where they were. "Check" was added at the end in 0.9.0.
  assert.deepEqual(parsed.headers, HEADERS.concat(["Check"]));
  parsed.rows.forEach((row) => assert.match(row[HEADERS.length], /^p-[0-9a-f]{16}$/));
  return { result, target, rows: parsed.rows.map((row) => Object.fromEntries(HEADERS.map((header, index) => [header, row[index]]))) };
}

test("the plan names the record to keep in every group, why, and what a merge would do to each column", (t) => {
  const before = fs.readFileSync(sample);
  const { result, rows } = planOf(t, sample, ...ID, "--keep", "newest");
  assert.match(result.out, /Saved the merge plan to .*plan\.csv: 7 groups, 2 empty cells to fill on kept records, 6 conflicts to settle by hand\./);
  assert.match(result.out, /It is a plan\. Nothing was merged, and the file you read was not changed\./);
  assert.deepEqual(fs.readFileSync(sample), before);
  assert.equal(rows.length, 11);
  assert.equal(new Set(rows.map((row) => row["Group key"])).size, 7);
  // An empty cell on the kept record is filled from the row that has a value.
  assert.deepEqual(rows[0], {
    Group: "1",
    "Group key": "g-04c7cf5487efd667",
    Match: "Strong match",
    Records: "2",
    "Keep row": "4",
    "Keep ID": "A-1003",
    "Why kept": "Newest date in Created Date: 2022-04-06",
    "Merge rows": "2",
    Field: "Billing Email",
    Action: "Fill",
    "Kept value": "",
    "Planned value": "billing@harborpine.example",
    "From row": "2",
    "From ID": "A-1001",
    Rule: "",
    Conflict: "No",
    "Other values": "",
  });
  // A group where a merge would change nothing still has its row.
  assert.deepEqual([rows[1].Field, rows[1].Action, rows[1].Conflict, rows[1]["Keep row"], rows[1]["Merge rows"]], ["", "None", "No", "5", "8"]);
  // Two different real values are a conflict. The kept value stays and the other is shown.
  const phone = rows.find((row) => row.Group === "4" && row.Field === "Phone");
  assert.deepEqual([phone.Action, phone["Kept value"], phone["Planned value"], phone.Conflict, phone["Other values"]], ["Keep", "555-010-0199", "555-010-0199", "Yes", "row 7: 555-010-0106"]);
  // The same phone number typed two ways is not a conflict, and the ID column never is.
  assert.equal(rows.some((row) => row.Field === "Account ID"), false);
  assert.equal(rows.filter((row) => row.Field === "Phone").length, 2);
  assert.equal(rows.filter((row) => row.Match === "Needs review").length, 5);
});

test("the plan agrees with what clean --merge does, cell for cell", (t) => {
  const dir = tempDir(t);
  [[], ["--keep", "newest"], ["--keep", "oldest"], ["--close-names"], ["--keep", "newest", "--prefer", "Phone=longest"], ["--date-column", "Created Date", "--prefer", "City=newest", "--prefer", "Account Name=longest"]].forEach((more, index) => {
    [sample, earlier].forEach((file) => {
      const target = path.join(dir, `plan-${index}-${path.basename(file)}`);
      const planned = JSON.parse(dedupe("audit", file, ...ID, "--merge-plan", target, "--json", ...more).out).mergePlan;
      const cleaned = JSON.parse(dedupe("clean", file, ...ID, "--merge", "--include-possible", "--out", path.join(dir, "clean.csv"), "--removed", path.join(dir, "removed.csv"), "--force", "--json", ...more).out);
      assert.equal(planned.fills, cleaned.cellsFilled, more.join(" "));
      assert.equal(planned.conflicts, cleaned.conflicts, more.join(" "));
      assert.equal(planned.replaced, (cleaned.prefer || []).reduce((sum, entry) => sum + entry.replaced, 0), more.join(" "));
      // Every planned value is the value in the cleaned copy.
      const kept = csv.parse(fs.readFileSync(path.join(dir, "clean.csv"), "utf8"));
      const source = csv.parse(fs.readFileSync(file, "utf8"));
      const idAt = source.headers.indexOf("Account ID");
      const rows = csv.parse(fs.readFileSync(target, "utf8")).rows;
      rows.filter((row) => row[8] !== "").forEach((row) => {
        const record = kept.rows.find((candidate) => candidate[idAt] === row[5]);
        assert.ok(record, "the kept record is in the cleaned copy");
        assert.equal(record[kept.headers.indexOf(row[8])].trim(), row[11], `${row[8]} of ${row[5]} with ${more.join(" ")}`);
      });
      // And every kept record in the plan is one the cleaned copy kept.
      assert.equal(new Set(rows.map((row) => row[5])).size, cleaned.removed === 0 ? 0 : new Set(rows.map((row) => row[1])).size);
    });
  });
});

test("the words for why a record is kept follow the same steps as the matcher", () => {
  // Random small groups, every rule. The record the words name is the record the matcher keeps.
  let seed = 12345;
  const random = (below) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % below;
  };
  const dates = ["2024-01-05", "2023-06-30", "2024-01-05", "", "not a date", "2021-02-03", "N/A"];
  const cells = ["x", "", "N/A", "value", "unknown", "y"];
  for (let round = 0; round < 300; round++) {
    const rows = [];
    for (let i = 0; i < 2 + random(5); i++) rows.push([cells[random(6)], cells[random(6)], cells[random(6)], dates[random(7)]]);
    const members = rows.map((row, index) => index);
    ["complete", "oldest", "newest"].forEach((rule) => {
      const keeper = match.chooseKeepers([{ members }], rows, { rule, dateColumn: 3 })[0];
      const reason = plan.whyKept(members, rows, { rule, dateColumn: 3, dateHeader: "Created", isEmpty: match.isPlaceholder });
      assert.equal(reason.keeper, keeper, `${rule}: ${JSON.stringify(rows)}`);
      assert.ok(reason.why.length > 0);
    });
  }
});

test("the reason says which step decided: the count, the date, a fall back or a tie", () => {
  const rows = [
    ["a", "b", "", "2024-03-01"],
    ["a", "b", "c", "2022-01-01"],
    ["a", "b", "c", "2022-01-01"],
    ["a", "", "", ""],
    ["a", "N/A", "c", "soon"],
  ];
  const options = (rule) => ({ rule, dateColumn: 3, dateHeader: "Created", isEmpty: match.isPlaceholder });
  assert.deepEqual(plan.whyKept([0, 3], rows, options("complete")), { keeper: 0, why: "Most filled cells: 3 of 4" });
  assert.deepEqual(plan.whyKept([0, 1, 2], rows, options("complete")), { keeper: 1, why: "Tied on filled cells (4 of 4) with row 4. First in the file" });
  assert.deepEqual(plan.whyKept([0, 1], rows, options("newest")), { keeper: 0, why: "Newest date in Created: 2024-03-01" });
  assert.deepEqual(plan.whyKept([0, 1, 2], rows, options("oldest")), { keeper: 1, why: "Oldest date in Created (2022-01-01), tied with row 4. First in the file" });
  // No date can be read in these two, so the rule falls back to the most filled cells.
  assert.deepEqual(plan.whyKept([3, 4], rows, options("newest")), { keeper: 4, why: "No date could be read in Created. Most filled cells: 3 of 4" });
  assert.equal(plan.rowsInWords([4]), "row 4");
  assert.equal(plan.rowsInWords([4, 9]), "rows 4 and 9");
  assert.equal(plan.rowsInWords([4, 9, 12, 15, 20]), "rows 4, 9, 12 and 2 more");
});

test("a group of three: a fill from the first row that has a value, and a conflict among the others", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "three.csv", [
    "ID,Name,Email,Phone,City,Owner",
    "1,Acme Inc,info@acme.example,,,Dana",
    "2,Acme,info@acme.example,555-010-0101,Tampa,",
    "3,ACME Inc.,info@acme.example,555-010-0102,Miami,",
    "4,Acme Incorporated,info@acme.example,(555) 010 0101,N/A,dana",
  ]);
  const { rows, result } = planOf(t, file, "--id", "ID", "--keep", "oldest", "--date-column", "Owner");
  // No date can be read in the Owner column, so the most complete record is kept: row 3, the first of the tie.
  assert.equal(rows[0]["Why kept"], "No date could be read in Owner. Tied on filled cells (5 of 6) with rows 4 and 5. First in the file");
  assert.equal(rows[0]["Keep row"], "3");
  assert.equal(rows[0]["Keep ID"], "2");
  assert.equal(rows[0]["Merge rows"], "2; 4; 5");
  assert.deepEqual(
    rows.map((row) => [row.Field, row.Action, row["Planned value"], row["From row"], row["From ID"], row.Conflict, row["Other values"]]),
    [
      // The same number typed another way on row 5 is not a conflict. A filler is not a value.
      ["Phone", "Keep", "555-010-0101", "", "", "Yes", "row 4: 555-010-0102"],
      ["City", "Keep", "Tampa", "", "", "Yes", "row 4: Miami"],
    ],
  );
  assert.match(result.out, /1 group, 0 empty cells to fill on kept records, 2 conflicts to settle by hand\./);
  // With the first row kept, its empty cells are filled from the first row that has a value.
  const first = write(dir, "first.csv", ["ID,Name,Email,Phone,City,Created", "1,Acme Inc,info@acme.example,,,2020-01-01", "2,Acme,info@acme.example,555-010-0101,Tampa,2021-01-01", "3,ACME,info@acme.example,555-010-0102,N/A,2022-01-01"]);
  const oldest = planOf(t, first, "--id", "ID", "--keep", "oldest");
  assert.deepEqual(
    oldest.rows.map((row) => [row["Keep row"], row.Field, row.Action, row["Kept value"], row["Planned value"], row["From row"], row["From ID"], row.Conflict, row["Other values"]]),
    [
      ["2", "Phone", "Fill", "", "555-010-0101", "3", "2", "Yes", "row 4: 555-010-0102"],
      ["2", "City", "Fill", "", "Tampa", "3", "2", "No", ""],
    ],
  );
});

test("a keep rule shows in the plan: the value it chose, the row it came from and the rule", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "rules.csv", [
    "ID,Name,Email,Phone,City,Made",
    "1,Acme Inc,info@acme.example,555-0101,Tampa,2020-01-01",
    "2,Zenith,info@acme.example,+1 (555) 010-0101 ext 4,Miami,2022-01-01",
    "3,ACME,info@acme.example,555-0101,Tampa,2021-01-01",
  ]);
  const { rows, result } = planOf(t, file, "--id", "ID", "--prefer", "Phone=longest", "--prefer", "City=most-common", "--prefer", "Name=filled-first");
  assert.deepEqual(
    rows.map((row) => [row.Field, row.Action, row["Kept value"], row["Planned value"], row["From row"], row.Rule, row.Conflict, row["Other values"]]),
    [
      // The first value in file order is the kept record's own, and the rule passed over the others.
      ["Name", "Keep", "Acme Inc", "Acme Inc", "", "filled-first", "No", "row 3: Zenith"],
      // A value that starts with + and is not only a number is saved with an apostrophe in front.
      ["Phone", "Replace", "555-0101", "'+1 (555) 010-0101 ext 4", "3", "longest", "No", "row 4: 555-0101"],
      ["City", "Keep", "Tampa", "Tampa", "", "most-common", "No", "row 3: Miami"],
      ["Made", "Keep", "2020-01-01", "2020-01-01", "", "", "Yes", "row 3: 2022-01-01; row 4: 2021-01-01"],
    ],
  );
  assert.match(result.out, /1 group, 0 empty cells to fill on kept records, 1 conflict to settle by hand, 1 value replaced by a keep rule\./);
  // Keep rules from a settings file are used the same way.
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ id: "ID", prefer: { Phone: "longest" } }));
  const saved = planOf(t, file, "--config", settings);
  assert.equal(saved.rows.find((row) => row.Field === "Phone").Rule, "longest");
  // A keep rule on audit is only for the plan.
  assert.match(dedupe("audit", file, "--prefer", "Phone=longest").err, /^--prefer on audit needs --merge-plan\./);
  assert.match(dedupe("audit", file, "--merge-plan", path.join(dir, "p.csv"), "--prefer", "Nope=longest").err, /--prefer: no column called "Nope"/);
  assert.equal(fs.existsSync(path.join(dir, "p.csv")), false);
});

test("fieldPlan lists only the columns where a merge does something", () => {
  const same = (column, a, b) => a.toLowerCase() === b.toLowerCase();
  const isEmpty = (value) => value === "" || value === "N/A";
  const kept = ["Acme", "", "x", "N/A", "same"];
  const others = [
    ["ACME", "one", "y", "", "same"],
    ["Acme", "two", "x", "late", "SAME"],
  ];
  const options = { isEmpty, same };
  const fields = plan.fieldPlan(kept, others, merge.mergeRows(kept, others, options), options);
  assert.deepEqual(fields, [
    { column: 1, action: "Fill", keptValue: "", planned: "one", from: 0, rule: "", conflict: true, others: [{ from: 1, value: "two" }] },
    { column: 2, action: "Keep", keptValue: "x", planned: "x", from: -1, rule: "", conflict: true, others: [{ from: 0, value: "y" }] },
    { column: 3, action: "Fill", keptValue: "N/A", planned: "late", from: 1, rule: "", conflict: false, others: [] },
  ]);
  assert.deepEqual(plan.fieldPlan(["a"], [["a"]], merge.mergeRows(["a"], [["a"]], options), options), []);
});

test("the plan works with --baseline and --decisions, and holds the groups the run reports", (t) => {
  const dir = tempDir(t);
  const base = path.join(dir, "base.json");
  assert.equal(dedupe("audit", earlier, ...ID, "--write-baseline", base).code, 0);
  const fresh = planOf(t, sample, ...ID, "--baseline", base);
  assert.equal(new Set(fresh.rows.map((row) => row["Group key"])).size, 2);
  assert.match(fresh.result.out, /Groups in the baseline are not in the merge plan\./);
  // A group marked "not a duplicate" is not planned.
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, ...ID, "--out", groups).code, 0);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  const keyAt = saved.headers.indexOf("Group key");
  saved.rows.forEach((row) => {
    if (row[keyAt] === "g-5236128885688c69") row[saved.headers.indexOf("Decision")] = "not a duplicate";
  });
  const reviewed = path.join(dir, "reviewed.csv");
  fs.writeFileSync(reviewed, csv.serialize([saved.headers].concat(saved.rows)));
  const decided = planOf(t, sample, ...ID, "--decisions", reviewed);
  assert.equal(decided.rows.some((row) => row["Group key"] === "g-5236128885688c69"), false);
  assert.equal(new Set(decided.rows.map((row) => row["Group key"])).size, 6);
  // --top limits what is printed, not the plan. Without --id the ID columns are empty.
  const top = planOf(t, sample, "--top", "1");
  assert.equal(new Set(top.rows.map((row) => row.Group)).size, 7);
  assert.equal(top.rows.every((row) => row["Keep ID"] === "" && row["From ID"] === ""), true);
  // A file with no duplicates gives a plan with the column names only.
  const empty = path.join(dir, "empty-plan.csv");
  const none = dedupe("audit", write(dir, "none.csv", ["Name,Email", "A,a@a.example", "B,b@b.example"]), "--merge-plan", empty);
  assert.equal(none.code, 0);
  assert.equal(fs.readFileSync(empty, "utf8").trim(), HEADERS.concat(["Check"]).join(","));
  assert.match(none.out, /0 groups, 0 empty cells to fill/);
});

test("the JSON result counts what the plan holds", (t) => {
  const target = path.join(tempDir(t), "plan.csv");
  const json = JSON.parse(dedupe("audit", sample, ...ID, "--keep", "newest", "--merge-plan", target, "--json").out);
  assert.deepEqual(json.mergePlan, { out: target, groups: 7, rows: 11, fills: 2, conflicts: 6, replaced: 0, groupsWithConflicts: 3, groupsWithNothing: 3, rulesNotSettled: 0 });
  assert.equal(JSON.parse(dedupe("audit", sample, "--json").out).mergePlan, undefined);
});

test("the plan is checked and written like every other output", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");
  const target = path.join(dir, "plan.csv");
  // Never over a file being read, also through a link, also with --force.
  const targets = [input];
  if (process.platform !== "win32") {
    fs.symlinkSync(input, path.join(dir, "link.csv"));
    fs.linkSync(input, path.join(dir, "hard.csv"));
    targets.push(path.join(dir, "link.csv"), path.join(dir, "hard.csv"));
  }
  targets.forEach((bad) => {
    const result = dedupe("audit", input, "--merge-plan", bad, "--force");
    assert.equal(result.code, 2);
    assert.match(result.err, /is a file being read/);
  });
  assert.equal(fs.readFileSync(input, "utf8"), before);
  // Never the same file as another output, never standard output, never a missing folder.
  assert.match(dedupe("audit", input, "--out", target, "--merge-plan", target).err, /named for two outputs/);
  assert.match(dedupe("audit", input, ...ID, "--merge-map", target, "--merge-plan", target).err, /named for two outputs/);
  assert.match(dedupe("audit", input, "--merge-plan", "-").err, /An output needs a file name/);
  assert.match(dedupe("audit", input, "--out", path.join(dir, "groups.csv"), "--merge-plan", path.join(dir, "nodir", "p.csv")).err, /does not exist\. Nothing was written\./);
  assert.equal(fs.existsSync(path.join(dir, "groups.csv")), false);
  // An existing file is not replaced without --force, and nothing else is written either.
  fs.writeFileSync(target, "keep me");
  const blocked = dedupe("audit", input, "--out", path.join(dir, "groups.csv"), "--merge-plan", target);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /plan\.csv already exists\. Use --force/);
  assert.equal(fs.readFileSync(target, "utf8"), "keep me");
  assert.equal(fs.existsSync(path.join(dir, "groups.csv")), false);
  assert.equal(dedupe("audit", input, "--merge-plan", target, "--force").code, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(input, "utf8"), before);
  // A settings file cannot name it, and it works on one file with audit only.
  assert.equal(require("../lib/config.js").parse(JSON.stringify({ mergePlan: target })).ok, false);
  assert.match(dedupe("audit", input, sample, "--merge-plan", target, "--force").err, /^--merge-plan works on one file at a time/);
  ["clean", "apply", "check", "trend", "health", "explain", "init"].forEach((command) => {
    assert.match(dedupe(command, input, "--merge-plan", target).err, new RegExp(`^--merge-plan does not work with "${command}"\\. It works with: audit\\.$`), command);
  });
  assert.match(dedupe("audit", input, "--merge-plan").err, /--merge-plan needs a value/);
});

test("formula-like cells in a plan are made safe, and nothing from the file is printed raw", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "hostile.csv", [
    'ID,Name,Email,=HYPERLINK("http://x.example"),@Notes,Created',
    '=1+1,Acme Inc,info@acme.example,,"=cmd|\' /C calc\'!A0",2020-01-01',
    '+2+2,Acme,info@acme.example,"=HYPERLINK(""http://evil.example"",""click"")",@SUM(A1),-2+3',
    "-cmd,ACME,info@acme.example,\u001b[31m=2*3,\t=tab,2020-01-02",
  ]);
  const target = path.join(dir, "plan \u001b[2J.csv".replace(/[\u001b]/g, "_"));
  const result = dedupe("audit", file, "--id", "ID", "--keep", "oldest", "--merge-plan", target);
  assert.equal(result.code, 0, result.err);
  assert.doesNotMatch(result.out, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  const text = fs.readFileSync(target, "utf8");
  const parsed = csv.parse(text);
  assert.ok(parsed.rows.length >= 2);
  // No cell of the saved plan starts with a character a spreadsheet would run.
  parsed.rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/, cell)));
  const cells = parsed.rows.map((row) => row.join("\n")).join("\n");
  assert.match(cells, /'=HYPERLINK/);
  assert.match(cells, /'=cmd/);
  assert.match(cells, /'=1\+1/);
  assert.match(cells, /'\+2\+2|'-cmd/);
});
