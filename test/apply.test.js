const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const lastWeek = path.join(__dirname, "..", "sample", "accounts-last-week.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-apply-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function table(file) {
  return csv.parse(fs.readFileSync(file, "utf8"));
}

// Saves the groups of the sample and types a decision on the first row of each
// group whose rows hold one of the given texts. marks: { text: decision }.
// Returns the reviewed file.
function review(dir, marks, ...extra) {
  const groups = path.join(dir, `groups-${fs.readdirSync(dir).length}.csv`);
  assert.equal(dedupe("audit", sample, "--out", groups, ...extra).code, 0);
  const saved = table(groups);
  const decisionColumn = saved.headers.indexOf("Decision");
  Object.keys(marks).forEach((needle) => {
    const row = saved.rows.find((cells) => cells.join(",").includes(needle));
    assert.ok(row, needle);
    row[decisionColumn] = marks[needle];
  });
  const file = path.join(dir, `reviewed-${fs.readdirSync(dir).length}.csv`);
  fs.writeFileSync(file, csv.serialize([saved.headers].concat(saved.rows)));
  return file;
}

const STRONG = { "Harbor & Pine": "merge", "Brightwell Analytics": "merge", "Copperline Roofing LLC": "merge", "Quill & Ledger": "merge", "Summit Row Coffee Co.": "merge" };

test("apply merges the groups marked merge and leaves the others alone", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, { "Harbor & Pine": "merge", "Lanternfish Media": "Merge", "Redfern": "not a duplicate" });
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.match(result.out, /\(25 records\)/);
  assert.match(result.out, /\(7 group keys: 7 matched a group in the file, 0 did not\)/);
  assert.match(result.out, /Merged: 2 groups marked "merge"/);
  assert.match(result.out, /Removed: 2 duplicate rows, keeping the most complete record in each group/);
  assert.match(result.out, /Kept: 23 records, saved to /);
  assert.match(result.out, /Left alone: 1 group marked "not a duplicate"/);
  assert.match(result.out, /Left alone: 4 undecided groups\. /);
  assert.match(result.out, /Rows were removed, not merged/);
  const ids = table(out).rows.map((row) => row[0]);
  assert.equal(ids.length, 23);
  // A group that needs review is merged when a person marked it. A-1019 was the Lanternfish duplicate.
  assert.equal(ids.includes("A-1003"), false);
  assert.equal(ids.includes("A-1019"), false);
  // Both Redfern records stay, and so do the undecided strong groups.
  ["A-1014", "A-1021", "A-1004", "A-1007", "A-1005", "A-1010"].forEach((id) => assert.ok(ids.includes(id), id));
  assert.deepEqual(table(out).headers, table(sample).headers);
});

test("apply with every strong group marked merge writes what clean writes", (t) => {
  const dir = tempDir(t);
  const options = ["--id", "Account ID", "--merge", "--keep", "oldest", "--prefer", "Account Name=longest", "--prefer", "Phone=newest"];
  const reviewed = review(dir, STRONG, "--id", "Account ID", "--keep", "oldest");
  const files = (name) => ["--out", path.join(dir, `${name}.csv`), "--removed", path.join(dir, `${name}-removed.csv`), "--merge-map", path.join(dir, `${name}-map.csv`)];
  const cleaned = dedupe("clean", sample, ...files("clean"), ...options);
  const applied = dedupe("apply", sample, "--decisions", reviewed, ...files("apply"), ...options);
  assert.equal(cleaned.code, 0);
  assert.equal(applied.code, 0);
  ["", "-removed", "-map"].forEach((part) => {
    assert.equal(fs.readFileSync(path.join(dir, `apply${part}.csv`), "utf8"), fs.readFileSync(path.join(dir, `clean${part}.csv`), "utf8"), part);
  });
  assert.match(applied.out, /Removed: 5 duplicate rows, keeping the oldest record in each group/);
  assert.match(applied.out, /Removed rows saved to /);
  assert.match(applied.out, /Merge map: 5 rows saved to /);
  assert.match(applied.out, /Filled: 5 empty cells on kept records/);
  assert.match(applied.out, /Conflicts: 0/);
  assert.match(applied.out, /Keep rules: Account Name longest, Phone newest\. 6 cells on kept records took a different value/);
  assert.match(applied.out, /Left alone: 2 undecided groups/);
  // The file was reviewed with the same keep rule, so the kept rows agree.
  assert.doesNotMatch(applied.out, /on another row/);
});

test("apply reads a decisions file with one row per group, as the browser auditor saves it", (t) => {
  const dir = tempDir(t);
  const groups = JSON.parse(dedupe("audit", sample, "--json").out).duplicateGroups;
  const say = ["Merge", "Merge", "Undecided", "Undecided", "Undecided", "Not a duplicate", "Undecided"];
  const rows = [["Group", "Group key", "Decision", "Match", "Why", "Row to keep", "Rows in group"]];
  groups.forEach((group, index) => {
    rows.push([index + 1, group.key, say[index], "Strong match", "", say[index] === "Not a duplicate" ? "" : group.keepRow, group.rows.join("; ")]);
  });
  const decisions = path.join(dir, "decisions.csv");
  fs.writeFileSync(decisions, csv.serialize(rows) + "\r\n");
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", sample, "--decisions", decisions, "--out", out, "--json");
  assert.equal(result.code, 0);
  const data = JSON.parse(result.out);
  assert.equal(data.decisionKeys, 7);
  assert.equal(data.keysMatched, 7);
  assert.equal(data.keysNotMatched, 0);
  assert.equal(data.groups, 7);
  assert.equal(data.groupsMerged, 2);
  assert.equal(data.groupsNotADuplicate, 1);
  assert.equal(data.groupsUndecided, 4);
  assert.equal(data.groupsNotInDecisions, 0);
  assert.equal(data.decisionsNotUnderstood, 0);
  assert.equal(data.keepRowDiffers, 0);
  assert.equal(data.removed, 2);
  assert.equal(data.kept, 23);
  assert.equal(data.merged, false);
  assert.equal(data.out, out);
  assert.equal(table(out).rows.length, 23);
});

test("apply refuses, and writes nothing, when no group key in the decisions file matches", (t) => {
  const dir = tempDir(t);
  // Keys saved without --id do not match groups keyed by --id.
  const reviewed = review(dir, STRONG);
  const before = fs.readdirSync(dir).sort();
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "clean.csv"), "--removed", path.join(dir, "removed.csv"), "--id", "Account ID");
  assert.equal(result.code, 2);
  assert.equal(result.out, "");
  assert.match(result.err, /None of the 7 group keys in .* belong to a group in .*: 0 matched, 7 did not\. Nothing was written\./);
  assert.match(result.err, /same --id and matching options/);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
  // The same with --force, and with --json.
  assert.equal(dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "clean.csv"), "--id", "Account ID", "--force", "--json").code, 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
  // A file with the two columns and no group in it has nothing to apply.
  const empty = path.join(dir, "empty.csv");
  fs.writeFileSync(empty, "Group key,Decision\n,merge\n");
  const none = dedupe("apply", sample, "--decisions", empty, "--out", path.join(dir, "clean.csv"));
  assert.equal(none.code, 2);
  assert.match(none.err, /holds no group keys, so there is nothing to apply/);
  // A file without the two columns is refused as a decisions file.
  const wrong = dedupe("apply", sample, "--decisions", sample, "--out", path.join(dir, "clean.csv"));
  assert.equal(wrong.code, 2);
  assert.match(wrong.err, /needs a "Group key" column and a "Decision" column/);
  assert.equal(fs.existsSync(path.join(dir, "clean.csv")), false);
});

test("apply goes ahead when at least one key matches, and counts the ones that do not", (t) => {
  const dir = tempDir(t);
  // Reviewed on this week's export, applied to last week's.
  const reviewed = review(dir, Object.assign({ "Redfern": "not a duplicate" }, STRONG), "--id", "Account ID");
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", lastWeek, "--decisions", reviewed, "--out", out, "--id", "Account ID");
  assert.equal(result.code, 0);
  const audit = JSON.parse(dedupe("audit", lastWeek, "--id", "Account ID", "--json").out);
  const data = JSON.parse(dedupe("apply", lastWeek, "--decisions", reviewed, "--out", out, "--id", "Account ID", "--json", "--force").out);
  assert.equal(data.decisionKeys, 7);
  assert.equal(data.keysMatched + data.keysNotMatched, 7);
  assert.ok(data.keysMatched >= 1 && data.keysNotMatched >= 1);
  assert.equal(data.groups, audit.groups);
  assert.equal(data.groupsMerged + data.groupsNotADuplicate + data.groupsUndecided, audit.groups);
  assert.ok(data.groupsNotInDecisions >= 1);
  assert.equal(data.kept, audit.records - data.removed);
  assert.match(result.out, new RegExp(`\\(7 group keys: ${data.keysMatched} matched a group in the file, ${data.keysNotMatched} did not\\)`));
  assert.match(result.out, /A key that did not match is for a group that is gone or has changed since the review/);
  assert.match(result.out, new RegExp(`${data.groupsNotInDecisions} of them not in the decisions file`));
  assert.equal(table(out).rows.length, data.kept);
});

test("a decision that is not understood decides nothing, and not a duplicate wins a disagreement", (t) => {
  const dir = tempDir(t);
  const first = review(dir, { "Harbor & Pine": "merge", "Brightwell Analytics": "yes please", "Copperline Roofing LLC": "merge" });
  // On the second row of the Copperline group, type the opposite.
  const saved = table(first);
  const decisionColumn = saved.headers.indexOf("Decision");
  saved.rows.filter((row) => row.join(",").includes("Copperline"))[1][decisionColumn] = "not a duplicate";
  const reviewed = path.join(dir, "reviewed.csv");
  fs.writeFileSync(reviewed, csv.serialize([saved.headers].concat(saved.rows)));
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Merged: 1 group marked "merge"/);
  assert.match(result.out, /Left alone: 1 group marked "not a duplicate"/);
  assert.match(result.out, /Left alone: 5 undecided groups/);
  assert.match(result.out, /1 decision was not understood and decided nothing\. Type "merge" or "not a duplicate"\./);
  assert.equal(table(out).rows.length, 24);
});

test("apply with no group marked merge saves a full copy and says so", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, { "Redfern": "not a duplicate" });
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Merged: 0 groups marked "merge"/);
  assert.match(result.out, /Removed: 0 duplicate rows/);
  assert.match(result.out, /No group is marked "merge", so the saved copy holds every record\./);
  assert.doesNotMatch(result.out, /Rows were removed, not merged/);
  assert.deepEqual(table(out).rows, table(sample).rows);
});

test("apply says when the kept record is not the one the decisions file shows", (t) => {
  const dir = tempDir(t);
  // Reviewed with the most complete record kept, applied keeping the oldest.
  const reviewed = review(dir, STRONG);
  const kept = JSON.parse(dedupe("audit", sample, "--json").out).duplicateGroups.map((group) => group.keepRow);
  const oldest = JSON.parse(dedupe("audit", sample, "--keep", "oldest", "--json").out).duplicateGroups.map((group) => group.keepRow);
  const differs = kept.slice(0, 5).filter((row, index) => row !== oldest[index]).length;
  assert.ok(differs > 0);
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "clean.csv"), "--keep", "oldest");
  assert.equal(result.code, 0);
  assert.match(result.out, new RegExp(`In ${differs} merged groups? the record kept is on another row than the decisions file shows`));
  const data = JSON.parse(dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "clean.csv"), "--keep", "oldest", "--json", "--force").out);
  assert.equal(data.keepRowDiffers, differs);
  assert.equal(data.keepRule, "oldest");
});

test("apply reads the export from standard input and keep rules from a settings file", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, STRONG, "--id", "Account ID");
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ id: "Account ID", prefer: { "Account Name": "longest" } }));
  const out = path.join(dir, "clean.csv");
  const lines = [];
  const code = run(["apply", "-", "--decisions", reviewed, "--out", out, "--merge", "--config", settings], {
    out: (line) => lines.push(line),
    err: (line) => lines.push(line),
    stdin: () => fs.readFileSync(sample),
  });
  assert.equal(code, 0);
  const text = lines.join("\n");
  assert.match(text, /File: standard input \(25 records\)/);
  assert.match(text, /Merged: 5 groups marked "merge"/);
  assert.match(text, /Keep rules: Account Name longest/);
  assert.equal(table(out).rows.length, 20);
  assert.ok(table(out).rows.some((row) => row[1] === "Harbor and Pine Logistics, Inc."));
});

test("apply mistakes", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, STRONG);
  const out = path.join(dir, "clean.csv");
  const usage = /Usage: dedupe apply <file\.csv> --decisions <decisions\.csv> --out <cleaned\.csv>/;
  assert.match(dedupe("apply").err, usage);
  assert.match(dedupe("apply", sample, "--out", out).err, usage);
  assert.match(dedupe("apply", sample, "--decisions", reviewed).err, usage);
  assert.match(dedupe("apply", sample, lastWeek, "--decisions", reviewed, "--out", out).err, /apply works on one file at a time/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--include-possible").err, /--include-possible does not work with "apply"/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--prefer", "Phone=longest").err, /--prefer needs --merge/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--merge-map", path.join(dir, "map.csv")).err, /--merge-map needs --id/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--keep", "biggest").err, /--keep must be complete, oldest or newest/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--merge", "--prefer", "Phone=shortest").err, /"shortest" is not a rule/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--report", path.join(dir, "r.md")).err, /--report does not work with "apply"/);
  assert.match(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--by", "City").err, /--by does not work with "apply"/);
  assert.match(dedupe("apply", sample, "--decisions", path.join(dir, "none.csv"), "--out", out).err, /Cannot find/);
  assert.match(dedupe("apply", "-", "--decisions", "-", "--out", out).err, /nothing was piped in|can be used for one file only/);
  [dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--keep", "biggest"), dedupe("apply")].forEach((result) => assert.equal(result.code, 2));
  // None of the mistakes wrote anything.
  assert.equal(fs.existsSync(out), false);
  assert.equal(fs.existsSync(path.join(dir, "map.csv")), false);
  assert.match(dedupe("--help").out, /dedupe apply <file\.csv> --decisions <reviewed\.csv> --out <file>/);
});
