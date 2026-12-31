// "apply --plan" writes the merged file from a merge plan a person has
// edited. Each group is applied only where its Check still fits the file,
// and a plan that does not fit stops the run with code 2 and writes nothing.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const plan = require("../lib/plan.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const ID = ["--id", "Account ID"];

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-applyplan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function table(file) {
  return csv.parse(fs.readFileSync(file, "utf8"));
}

let serial = 0;

// Saves a merge plan for a file and returns it as { file, headers, rows }.
function planFor(dir, file, ...options) {
  const target = path.join(dir, `plan-${++serial}.csv`);
  const result = dedupe("audit", file, "--merge-plan", target, ...options);
  assert.equal(result.code, 0, result.err);
  const parsed = table(target);
  return { file: target, headers: parsed.headers, rows: parsed.rows };
}

// Writes an edited copy of a plan. edit(rows, at) changes the rows, at(name)
// being the place of a column. It may return other rows, header first.
function edited(dir, saved, edit, ending) {
  const rows = saved.rows.map((row) => row.slice());
  const at = (name) => saved.headers.indexOf(name);
  const all = edit(rows, at) || [saved.headers].concat(rows);
  const file = path.join(dir, `edited-${++serial}.csv`);
  fs.writeFileSync(file, csv.serialize(all).split("\r\n").join(ending || "\r\n") + (ending || "\r\n"));
  return file;
}

// Runs apply --plan and checks it was refused: code 2, one message, nothing written.
function refused(dir, file, planFile, pattern, ...more) {
  const out = path.join(dir, `refused-${++serial}.csv`);
  const removed = path.join(dir, `refused-${serial}-removed.csv`);
  const before = fs.readdirSync(dir).sort();
  const result = dedupe("apply", file, "--plan", planFile, "--out", out, "--removed", removed, ...more);
  assert.equal(result.code, 2, result.out);
  assert.equal(result.out, "");
  assert.match(result.err, pattern);
  assert.deepEqual(fs.readdirSync(dir).sort(), before, "nothing was written");
  return result;
}

test("a plan nobody edited gives the file that clean --merge gives, byte for byte", (t) => {
  const dir = tempDir(t);
  // Cells with spaces around them, so "as the file holds it" is put to the test.
  const padded = path.join(dir, "padded.csv");
  fs.writeFileSync(
    padded,
    ["Id,Name,Email,Phone,City,Created", "1, Acorn Ltd ,a@acorn.example,,Leeds,2021-01-05", "2,Acorn Limited,a@acorn.example, 555-010-0142 , ,2023-03-09", "3,Birch,b@birch.example,555-010-0150,York,2020-02-02"].join("\r\n") + "\r\n",
  );
  const cases = [
    [sample, ...ID],
    [sample, ...ID, "--keep", "newest"],
    [sample, ...ID, "--keep", "oldest", "--prefer", "Account Name=longest", "--prefer", "Phone=newest"],
    [sample, "--keep", "newest", "--prefer", "City=most-common", "--prefer", "Website=filled-first"],
    [padded, "--id", "Id"],
    [padded, "--id", "Id", "--keep", "newest", "--prefer", "Name=longest", "--prefer", "Phone=oldest"],
  ];
  cases.forEach(([file, ...options]) => {
    const saved = planFor(dir, file, ...options);
    const merged = path.join(dir, `merged-${++serial}.csv`);
    const cleaned = path.join(dir, `cleaned-${serial}.csv`);
    const result = dedupe("apply", file, "--plan", saved.file, "--out", merged);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.err, "");
    assert.equal(dedupe("clean", file, "--out", cleaned, "--merge", "--include-possible", ...options).code, 0);
    assert.equal(fs.readFileSync(merged, "utf8"), fs.readFileSync(cleaned, "utf8"), options.join(" "));
    assert.match(result.out, /Every group still fits the file\./);
    assert.match(result.out, /0 typed into the plan\./);
  });
});

test("the sample: 7 groups merged, 2 cells filled, and the counts are in --json", (t) => {
  const dir = tempDir(t);
  const before = fs.readFileSync(sample);
  const saved = planFor(dir, sample, ...ID, "--keep", "newest");
  const planBytes = fs.readFileSync(saved.file);
  const out = path.join(dir, "merged.csv");
  const result = dedupe("apply", sample, "--plan", saved.file, "--out", out);
  assert.equal(result.code, 0, result.err);
  const lines = result.out.split("\n");
  assert.match(lines[0], /\(25 records\)$/);
  assert.match(lines[1], /\(7 groups on 11 rows\)\. Every group still fits the file\.$/);
  assert.equal(lines[2], "Merged: 7 groups, as the plan says. No matching was run.");
  assert.equal(lines[3], "Removed: 7 rows that the plan merges into a kept record");
  assert.match(lines[4], /^Kept: 18 records, saved to /);
  assert.equal(lines[5], "Changed: 2 cells on kept records. 2 empty filled from a merged row, 0 replaced by a merged row's value, 0 typed into the plan.");
  assert.equal(lines[6], 'Conflicts: 6 cells marked "Yes" under "Conflict" kept the kept record\'s value, as the plan has it.');
  assert.equal(lines.length, 7);
  assert.equal(table(out).rows.length, 18);
  const json = JSON.parse(dedupe("apply", sample, "--plan", saved.file, "--out", out, "--force", "--json").out);
  assert.deepEqual(
    [json.records, json.groups, json.planRows, json.removed, json.kept, json.cellsChanged, json.cellsFilled, json.cellsReplaced, json.cellsTyped, json.conflictsLeftAsKept],
    [25, 7, 11, 7, 18, 2, 2, 0, 0, 6],
  );
  assert.deepEqual(json.typed, []);
  // It wrote the one file it was told to. The export and the plan are as they were.
  assert.deepEqual(fs.readFileSync(sample), before);
  assert.deepEqual(fs.readFileSync(saved.file), planBytes);
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(saved.file), "merged.csv"].sort());
});

test("an edited planned value is what the kept record holds, and each one typed is listed", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID, "--keep", "newest");
  // Group 4 keeps row 16 and has a conflict on Phone: row 7 holds another number.
  const file = edited(dir, saved, (rows, at) => {
    const phone = rows.find((row) => row[at("Keep row")] === "16" && row[at("Field")] === "Phone");
    assert.equal(phone[at("Planned value")], "555-010-0199");
    assert.equal(phone[at("Conflict")], "Yes");
    phone[at("Planned value")] = "555-010-0106";
    // A value nobody had: typed in by the reviewer.
    const email = rows.find((row) => row[at("Keep row")] === "4" && row[at("Field")] === "Billing Email");
    email[at("Planned value")] = "accounts@harborpine.example";
  });
  const out = path.join(dir, "merged.csv");
  const result = dedupe("apply", sample, "--plan", file, "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Changed: 3 cells on kept records\. 1 empty filled from a merged row, 0 replaced by a merged row's value, 2 typed into the plan\./);
  assert.match(result.out, /^Typed into the plan$/m);
  assert.match(result.out, /^ {2}row 4 {2}Billing Email: "" to "accounts@harborpine\.example"$/m);
  assert.match(result.out, /^ {2}row 16 {2}Phone: "555-010-0199" to "555-010-0106"$/m);
  assert.match(result.out, /Conflicts: 5 cells marked "Yes"/);
  const merged = table(out);
  const cell = (id, name) => merged.rows.find((row) => row[0] === id)[merged.headers.indexOf(name)];
  assert.equal(cell("A-1015", "Phone"), "555-010-0106");
  assert.equal(cell("A-1003", "Billing Email"), "accounts@harborpine.example");
  // The cell the plan did not touch is as the file has it.
  assert.equal(cell("A-1015", "Account Name"), table(sample).rows[14][1]);
  const json = JSON.parse(dedupe("apply", sample, "--plan", file, "--out", out, "--force", "--json").out);
  assert.deepEqual(json.typed, [
    { row: 4, field: "Billing Email", before: "", now: "accounts@harborpine.example" },
    { row: 16, field: "Phone", before: "555-010-0199", now: "555-010-0106" },
  ]);
  // --limit shortens the printed list, not what is written.
  assert.match(dedupe("apply", sample, "--plan", file, "--out", out, "--force", "--limit", "1").out, /Showing 1 of 2\. Use --limit for more, or --json for all\./);
});

test("a group taken out of the plan is left alone, the rows of a plan can be in any order, and a cleared value clears the cell", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  const file = edited(dir, saved, (rows, at) => {
    const left = rows.filter((row) => row[at("Group")] === "1" || row[at("Group")] === "6");
    left.forEach((row) => {
      if (row[at("Field")] === "Account Name") row[at("Planned value")] = "";
    });
    return [saved.headers].concat(left.reverse());
  });
  const out = path.join(dir, "merged.csv");
  const removed = path.join(dir, "removed.csv");
  const map = path.join(dir, "map.csv");
  const result = dedupe("apply", sample, "--plan", file, "--out", out, "--removed", removed, "--merge-map", map, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Merged: 2 groups, as the plan says\./);
  assert.match(result.out, /Kept: 23 records/);
  assert.deepEqual(table(removed).headers.slice(0, 3), ["Row in file", "Kept row", "Account ID"]);
  assert.deepEqual(table(removed).rows.map((row) => `${row[0]}>${row[1]}`).sort(), ["20>12", "4>2"]);
  assert.deepEqual(table(map).rows.map((row) => `${row[0]}<${row[1]} ${row[3]}`).sort(), ["A-1001<A-1003 Strong match", "A-1011<A-1019 Needs review"]);
  const merged = table(out);
  assert.equal(merged.rows.find((row) => row[0] === "A-1011")[1], "", "the cleared name");
  assert.equal(merged.rows.find((row) => row[0] === "A-1001")[1], "Harbor & Pine Logistics");
  assert.match(result.out, /^ {2}row 12 {2}Account Name: "Lanternfish Media" to ""$/m);
  assert.ok(merged.rows.some((row) => row[0] === "A-1007"), "group 2 was not merged");
});

test("a plan that no longer fits the file is refused with code 2 and nothing is written", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  const lines = fs.readFileSync(sample, "utf8").split(/\r?\n/).filter((line) => line !== "");
  const variant = (name, change) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, change(lines.slice()).join("\n") + "\n");
    return file;
  };
  // One record of one group was edited after the plan was made.
  const oneEdit = variant("one-edit.csv", (all) => {
    all[3] = all[3].replace("Tampa", "Miami");
    return all;
  });
  const one = refused(dir, oneEdit, saved.file, /does not fit .*one-edit\.csv in 1 of its 7 groups\. Nothing was written\. The group on row 2 of the plan \(keep row 2, merge row 4\) no longer fits\./);
  assert.match(one.err, /Save a new plan from this file/);
  // A row was added above, so every record is one row further down.
  const shifted = variant("shifted.csv", (all) => [all[0], "A-0999,Zephyr Tools,zephyr.example,555-010-0190,hi@zephyr.example,Reno,2019-01-01"].concat(all.slice(1)));
  refused(dir, shifted, saved.file, /in any of its 7 groups\. Nothing was written\./);
  // The same records, sorted another way.
  const sorted = variant("sorted.csv", (all) => [all[0]].concat(all.slice(1).reverse()));
  refused(dir, sorted, saved.file, /in any of its 7 groups/);
  // A column was renamed.
  const renamed = variant("renamed.csv", (all) => [all[0].replace("City", "Town")].concat(all.slice(1)));
  refused(dir, renamed, saved.file, /in any of its 7 groups/);
  // A shorter file: the plan names rows it does not have.
  const short = variant("short.csv", (all) => all.slice(0, 6));
  refused(dir, short, saved.file, /names a row the file does not have\. Its records are on rows 2 to 6\./);
  // Another file altogether.
  refused(dir, path.join(__dirname, "..", "sample", "contacts.csv"), saved.file, /Nothing was written/);
  // Reading only part of the file is refused before anything is compared.
  refused(dir, sample, saved.file, /has more than 10 records, so the merged copy would be missing the rest/, "--max-rows", "10");
  // The file itself still fits.
  assert.equal(dedupe("apply", sample, "--plan", saved.file, "--out", path.join(dir, "fine.csv")).code, 0);
});

test("changing which rows a group is, or its check, is refused: only the planned values are for editing", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  const change = (edit) => edited(dir, saved, edit);
  // Swap the record to keep.
  refused(dir, sample, change((rows, at) => {
    rows[0][at("Keep row")] = "4";
    rows[0][at("Merge rows")] = "2";
  }), /keep row 4, merge row 2\) no longer fits/);
  // Add a row to a group.
  refused(dir, sample, change((rows, at) => {
    rows[0][at("Merge rows")] = "4; 10";
  }), /keep row 2, merge rows 4 and 10\) no longer fits/);
  // Change or clear the check.
  refused(dir, sample, change((rows, at) => {
    rows[0][at("Check")] = "p-0000000000000000";
  }), /no longer fits/);
  refused(dir, sample, change((rows, at) => {
    rows[0][at("Check")] = "";
  }), /no longer fits/);
  // Another group's check does not pass for this one.
  refused(dir, sample, change((rows, at) => {
    rows[0][at("Check")] = rows[rows.length - 1][at("Check")];
  }), /no longer fits/);
  // Two rows of one group that disagree.
  const two = planFor(dir, sample, ...ID, "--keep", "newest");
  refused(dir, sample, edited(dir, two, (rows, at) => {
    const group = rows.filter((row) => row[at("Keep row")] === "16");
    assert.ok(group.length >= 2);
    group[1][at("Merge rows")] = "7; 9";
  }), /keep the same record, row 16 of the file, but do not agree under "Merge rows" or "Check"/);
  // One record in two groups.
  refused(dir, sample, change((rows, at) => {
    const other = rows.find((row) => row[at("Keep row")] !== rows[0][at("Keep row")]);
    other[at("Merge rows")] = rows[0][at("Keep row")];
  }), /names row 2 of the file in two groups/);
  // Row numbers that are not row numbers.
  ["", "0", "1", "-4", "4.5", "1e3", "99999999999999999999", "row 4", "__proto__"].forEach((value) => {
    refused(dir, sample, change((rows, at) => {
      rows[0][at("Keep row")] = value;
    }), /has no row number under "Keep row" on row 2/);
  });
  ["", "2", "4; 4", "four", "4; 0", "constructor"].forEach((value) => {
    refused(dir, sample, change((rows, at) => {
      rows[0][at("Merge rows")] = value;
    }), /has a "Merge rows" cell on row 2 that is not a list of other rows of the file/);
  });
});

test("a plan from before the Check column, and a file that is not a plan, are refused", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  // The plan as 0.8.0 saved it: the same columns without the last one.
  const old = edited(dir, saved, (rows) => [saved.headers.slice(0, -1)].concat(rows.map((row) => row.slice(0, -1))));
  assert.equal(table(old).headers.includes("Check"), false);
  refused(dir, sample, old, /is a merge plan without a "Check" column, so it cannot be checked against the file\. Plans saved before version 0\.9\.0 have none/);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups, ...ID).code, 0);
  refused(dir, sample, groups, /is not a merge plan\. It has no column called "Keep row", "Merge rows", "Field", "Planned value", "Check"/);
  refused(dir, sample, sample, /is not a merge plan/);
  const empty = edited(dir, saved, () => [saved.headers, saved.headers.map(() => "")].slice(0, 2));
  refused(dir, sample, empty, /has a header row but no records|no row number/);
  const missing = path.join(dir, "nowhere.csv");
  refused(dir, sample, missing, /Cannot find/);
});

test("a row of the plan that cannot be applied stops the run before anything is written", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID, "--keep", "newest");
  const first = (rows, at) => rows.find((row) => row[at("Field")] !== "");
  refused(dir, sample, edited(dir, saved, (rows, at) => {
    first(rows, at)[at("Field")] = "Fax";
  }), /row 2: there is no column called "Fax" in .*accounts\.csv\. The columns are: Account ID, Account Name/);
  ["__proto__", "constructor", "toString", "2", "0"].forEach((name) => {
    refused(dir, sample, edited(dir, saved, (rows, at) => {
      first(rows, at)[at("Field")] = name;
    }), /there is no column called/);
  });
  // The record ID is never written over, when the run is told which column it is.
  const idPlan = edited(dir, saved, (rows, at) => {
    first(rows, at)[at("Field")] = "Account ID";
    first(rows, at)[at("Planned value")] = "A-9999";
  });
  refused(dir, sample, idPlan, /the plan changes the --id column\. A record ID is never copied from one record to another or typed over\./, ...ID);
  // One cell planned twice with two values.
  refused(dir, sample, edited(dir, saved, (rows, at) => {
    const twin = first(rows, at).slice();
    twin[at("Planned value")] = "someone@else.example";
    rows.push(twin);
  }), /the column Billing Email of the kept record on row 4 is planned twice, with two different values\. The other is on row 2 of the plan\./);
  // A "From row" outside the group.
  refused(dir, sample, edited(dir, saved, (rows, at) => {
    first(rows, at)[at("From row")] = "9";
  }), /"From row" holds "9", which is not one of the rows merged in this group \(row 2\)/);
  // The same cell planned twice with one value is one plan.
  const twice = edited(dir, saved, (rows, at) => {
    rows.push(first(rows, at).slice());
  });
  assert.equal(dedupe("apply", sample, "--plan", twice, "--out", path.join(dir, "twice.csv")).code, 0);
});

test("--plan does not mix with the options that decide a merge another way", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  refused(dir, sample, saved.file, /--plan and --decisions are two ways to say what to merge\. Use one of them\./, "--decisions", saved.file);
  refused(dir, sample, saved.file, /--merge does not work with --plan/, "--merge");
  refused(dir, sample, saved.file, /--prefer does not work with --plan/, "--prefer", "Phone=longest");
  refused(dir, sample, saved.file, /--include-possible does not work with --plan/, "--include-possible");
  refused(dir, sample, "-", /--plan needs a file name\. It cannot be read from standard input\./);
  refused(dir, sample, saved.file, /--merge-map needs --id/, "--merge-map", path.join(dir, "map.csv"));
  // It needs --out, and works with apply only.
  const noOut = dedupe("apply", sample, "--plan", saved.file);
  assert.equal(noOut.code, 2);
  assert.match(noOut.err, /Usage: dedupe apply <file\.csv> --plan <merge-plan\.csv> --out <merged\.csv>/);
  ["audit", "clean", "trend", "check", "health", "init", "explain"].forEach((command) => {
    const result = dedupe(command, sample, "--plan", saved.file);
    assert.equal(result.code, 2, command);
    assert.match(result.err, /--plan does not work with/);
  });
  // A settings file cannot name a plan.
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ plan: saved.file }));
  assert.equal(dedupe("apply", sample, "--config", settings, "--out", path.join(dir, "x.csv")).code, 2);
  assert.equal(fs.existsSync(path.join(dir, "x.csv")), false);
});

test("the merged file is written like every other output: never over a file being read, never over a file that exists", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const saved = planFor(dir, input, ...ID);
  const bytes = { input: fs.readFileSync(input), plan: fs.readFileSync(saved.file) };
  const tryOut = (...targets) => dedupe("apply", input, "--plan", saved.file, ...targets, "--force", ...ID);
  [
    ["--out", input],
    ["--out", saved.file],
    ["--out", path.join(dir, "ok.csv"), "--removed", saved.file],
    ["--out", path.join(dir, "ok.csv"), "--merge-map", input],
    ["--out", path.join(dir, "ok.csv"), "--removed", path.join(dir, "ok.csv")],
    ["--out", path.join(dir, "no-such-folder", "ok.csv")],
  ].forEach((targets) => {
    const result = tryOut(...targets);
    assert.equal(result.code, 2, targets.join(" "));
    assert.equal(fs.existsSync(path.join(dir, "ok.csv")), false, targets.join(" "));
  });
  assert.deepEqual(fs.readFileSync(input), bytes.input);
  assert.deepEqual(fs.readFileSync(saved.file), bytes.plan);
  const existing = path.join(dir, "existing.csv");
  fs.writeFileSync(existing, "keep me");
  const kept = dedupe("apply", input, "--plan", saved.file, "--out", existing);
  assert.equal(kept.code, 2);
  assert.match(kept.err, /already exists\. Use --force to replace it\./);
  assert.equal(fs.readFileSync(existing, "utf8"), "keep me");
});

test("a hostile plan cannot print control characters, run a formula, or reach outside the columns of the file", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID, "--keep", "newest");
  const file = edited(dir, saved, (rows, at) => {
    const fields = rows.filter((row) => row[at("Field")] !== "");
    fields[0][at("Planned value")] = "\u001b[2J\u001b[31mowned\u0007\u202e";
    fields[1][at("Planned value")] = '=HYPERLINK("http://bad.example","x")';
    fields[2][at("Planned value")] = "@SUM(1)";
    rows[0][at("Group key")] = "\u001b]0;title\u0007";
    rows[0][at("Match")] = "=cmd|' /C calc'!A0";
  });
  const out = path.join(dir, "merged.csv");
  const map = path.join(dir, "map.csv");
  const result = dedupe("apply", sample, "--plan", file, "--out", out, "--merge-map", map, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.doesNotMatch(result.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  const text = fs.readFileSync(out, "utf8");
  assert.match(text, /'=HYPERLINK/);
  assert.match(text, /'@SUM\(1\)/);
  assert.doesNotMatch(text, /(^|,)[=@]/m);
  assert.doesNotMatch(fs.readFileSync(map, "utf8"), /(^|,)[=@]/m);
  const json = JSON.parse(dedupe("apply", sample, "--plan", file, "--out", out, "--force", "--json").out);
  assert.equal(json.cellsTyped, 3);
});

test("a formula-like value keeps its guard through the plan and back, and counts as unchanged", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "formula.csv");
  fs.writeFileSync(file, ["Id,Name,Email,Note", "1,Acorn Ltd,a@acorn.example,=1+1", "2,Acorn Limited,a@acorn.example,-other"].join("\r\n") + "\r\n");
  const saved = planFor(dir, file, "--id", "Id");
  const note = saved.rows.find((row) => row[saved.headers.indexOf("Field")] === "Note");
  assert.equal(note[saved.headers.indexOf("Planned value")], "'=1+1");
  const out = path.join(dir, "merged.csv");
  const result = dedupe("apply", file, "--plan", saved.file, "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /0 typed into the plan/);
  const cleaned = path.join(dir, "cleaned.csv");
  assert.equal(dedupe("clean", file, "--out", cleaned, "--merge", "--id", "Id").code, 0);
  assert.equal(fs.readFileSync(out, "utf8"), fs.readFileSync(cleaned, "utf8"));
  // Taking the other row's value, as its guarded text in "Other values" shows it.
  const other = edited(dir, saved, (rows, at) => {
    rows.find((row) => row[at("Field")] === "Note")[at("Planned value")] = "'-other";
  });
  const second = path.join(dir, "second.csv");
  const typed = JSON.parse(dedupe("apply", file, "--plan", other, "--out", second, "--json").out).typed;
  assert.deepEqual(typed, [{ row: 2, field: "Note", before: "=1+1", now: "-other" }]);
  assert.match(fs.readFileSync(second, "utf8"), /,'-other\r\n/);
});

test("a plan saved again by a spreadsheet still reads: other line endings, a byte order mark, semicolons", (t) => {
  const dir = tempDir(t);
  const saved = planFor(dir, sample, ...ID);
  const expected = path.join(dir, "expected.csv");
  assert.equal(dedupe("apply", sample, "--plan", saved.file, "--out", expected).code, 0);
  const text = fs.readFileSync(saved.file, "utf8");
  const variants = {
    "lf.csv": text.split("\r\n").join("\n"),
    "bom.csv": "\ufeff" + text,
    "semicolon.csv": csv
      .parse(text)
      .rows.reduce((all, row) => all.concat([row]), [csv.parse(text).headers])
      .map((row) => row.map((cell) => (/[";\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell)).join(";"))
      .join("\n"),
  };
  Object.keys(variants).forEach((name) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, variants[name]);
    const out = path.join(dir, "out-" + name);
    const result = dedupe("apply", sample, "--plan", file, "--out", out);
    assert.equal(result.code, 0, name + " " + result.err);
    assert.equal(fs.readFileSync(out, "utf8"), fs.readFileSync(expected, "utf8"), name);
  });
});

test("the check of a group changes with any cell, column name or row of the group, and with nothing else", () => {
  const headers = ["Id", "Name", "Email"];
  const rows = [["1", "Acorn", "a@acorn.example"], ["2", "Acorn Ltd", ""], ["3", "Birch", "b@birch.example"], ["4", "Acorn Limited", "a@acorn.example"]];
  const rowAt = (list) => (row) => list[row - 2];
  const check = plan.checkOf(headers, 2, [3, 5], rowAt(rows));
  assert.match(check, /^p-[0-9a-f]{16}$/);
  assert.equal(plan.checkOf(headers, 2, [5, 3], rowAt(rows)), check, "the order of the merge rows does not matter");
  const changed = (edit) => {
    const copy = rows.map((row) => row.slice());
    edit(copy);
    return plan.checkOf(headers, 2, [3, 5], rowAt(copy));
  };
  assert.equal(changed((copy) => (copy[2][1] = "Birch Co")), check, "a row outside the group can change");
  assert.notEqual(changed((copy) => (copy[0][1] = "acorn")), check);
  assert.notEqual(changed((copy) => (copy[1][2] = " ")), check);
  assert.notEqual(changed((copy) => (copy[3][0] = "5")), check);
  assert.notEqual(plan.checkOf(["Id", "Name", "E-mail"], 2, [3, 5], rowAt(rows)), check);
  assert.notEqual(plan.checkOf(headers, 3, [2, 5], rowAt(rows)), check, "another record to keep");
  assert.notEqual(plan.checkOf(headers, 2, [3], rowAt(rows)), check);
  // Cells cannot be shifted from one into the next to make the same text.
  assert.notEqual(plan.checkOf(headers, 2, [3], rowAt([["1", "a,b", "c"], ["2", "", ""]])), plan.checkOf(headers, 2, [3], rowAt([["1", "a", "b,c"], ["2", "", ""]])));
});

test("readPlan reads only the columns it needs and groups the rows by the record to keep", () => {
  const headers = ["Keep row", "Merge rows", "Field", "Planned value", "Check", "From row", "Conflict", "Notes of mine"];
  const read = plan.readPlan(headers, [
    ["2", "4", "Phone", " 555-010-0100 ", "p-1", "4", "yes", "call them"],
    ["9", "12; 10", "", "", "p-2", "", "No", ""],
    ["2", "4", "City", "Leeds", "p-1", "", "No", ""],
  ]);
  assert.equal(read.ok, true);
  assert.deepEqual(read.groups.map((group) => [group.line, group.keepRow, group.mergeRows, group.check, group.fields.length]), [[2, 2, [4], "p-1", 2], [3, 9, [12, 10], "p-2", 0]]);
  assert.deepEqual(read.groups[0].fields[0], { line: 2, field: "Phone", planned: "555-010-0100", fromRow: "4", conflict: true });
  assert.equal(plan.readPlan(headers, []).ok, false);
  assert.equal(plan.readPlan(["Keep row"], [["2"]]).ok, false);
  assert.equal(plan.unguarded("'=1+1", csv.safeCell), "=1+1");
  assert.equal(plan.unguarded("'quoted'", csv.safeCell), "'quoted'");
  assert.equal(plan.unguarded("'+1 555 010 0199", csv.safeCell), "'+1 555 010 0199");
});
