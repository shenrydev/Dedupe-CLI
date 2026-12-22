const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const keys = require("../lib/keys.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-decisions-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function groupKeys(...argv) {
  return JSON.parse(dedupe("audit", ...argv, "--json").out).duplicateGroups.map((group) => group.key).sort();
}

// Saves the groups, marks the groups whose rows hold `needle`, and returns the file.
function decide(dir, needle, decision, ...extra) {
  const groups = path.join(dir, `groups-${fs.readdirSync(dir).length}.csv`);
  assert.equal(dedupe("audit", sample, "--out", groups, ...extra).code, 0);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  const decisionColumn = saved.headers.indexOf("Decision");
  let marked = false;
  saved.rows.forEach((row) => {
    if (!marked && row.join(",").includes(needle)) {
      row[decisionColumn] = decision;
      marked = true;
    }
  });
  assert.ok(marked);
  const file = path.join(dir, `decisions-${fs.readdirSync(dir).length}.csv`);
  fs.writeFileSync(file, csv.serialize([saved.headers].concat(saved.rows)));
  return file;
}

test("groupKey ignores the order of the members and changes when a member is added", () => {
  const key = keys.groupKey(["id:A-1", "id:A-2"]);
  assert.match(key, /^g-[0-9a-f]{16}$/);
  assert.equal(keys.groupKey(["id:A-2", "id:A-1"]), key);
  assert.notEqual(keys.groupKey(["id:A-1", "id:A-2", "id:A-3"]), key);
  assert.notEqual(keys.groupKey(["id:A-1", "id:A-3"]), key);
  assert.notEqual(keys.groupKey(["id:A-1\nid:A-2"]), key);
  // Many different groups get different keys.
  const seen = new Set();
  for (let i = 0; i < 20000; i++) seen.add(keys.groupKey([`id:A-${i}`, `id:A-${i + 1}`]));
  assert.equal(seen.size, 20000);
});

test("audit --out has a Group key column and an empty Decision column", (t) => {
  const out = path.join(tempDir(t), "groups.csv");
  dedupe("audit", sample, "--out", out);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 8), ["Group", "Match", "Why", "Suggested action", "Row in file", "Group key", "Decision", "Account ID"]);
  saved.rows.forEach((row) => {
    assert.match(row[5], /^g-[0-9a-f]{16}$/);
    assert.equal(row[6], "");
  });
  // Rows of one group share a key. Different groups have different keys.
  assert.equal(saved.rows[0][5], saved.rows[1][5]);
  assert.equal(new Set(saved.rows.map((row) => row[5])).size, 7);
});

test("group keys do not depend on where the rows sit in the file", (t) => {
  const dir = tempDir(t);
  const lines = fs.readFileSync(sample, "utf8").trim().split("\n");
  const shuffled = path.join(dir, "shuffled.csv");
  fs.writeFileSync(shuffled, [lines[0]].concat(lines.slice(1).reverse()).join("\n") + "\n");
  assert.deepEqual(groupKeys(shuffled), groupKeys(sample));
  assert.deepEqual(groupKeys(shuffled, "--id", "Account ID"), groupKeys(sample, "--id", "Account ID"));
  // With --id the key comes from the IDs, so it differs from the key built from values.
  assert.notDeepEqual(groupKeys(sample, "--id", "Account ID"), groupKeys(sample));
});

test("with --id a key survives an edit to the record, and changes when the group gains a member", (t) => {
  const dir = tempDir(t);
  const text = fs.readFileSync(sample, "utf8");
  const edited = path.join(dir, "edited.csv");
  fs.writeFileSync(edited, text.replace("555.010.0101", "555 010 0101 ext 4").replace("Harbor and Pine Logistics, Inc.", "Harbor and Pine Logistics Incorporated"));
  assert.deepEqual(groupKeys(edited, "--id", "Account ID"), groupKeys(sample, "--id", "Account ID"));

  const grown = path.join(dir, "grown.csv");
  fs.writeFileSync(grown, text + "A-1026,Harbor Pine Logistics,harborpine.example,,,Tampa,2024-09-01\n");
  const before = groupKeys(sample, "--id", "Account ID");
  const after = groupKeys(grown, "--id", "Account ID");
  assert.equal(after.length, before.length);
  assert.equal(after.filter((key) => !before.includes(key)).length, 1);
});

test("a group marked not a duplicate is left out of the audit", (t) => {
  const dir = tempDir(t);
  const decisions = decide(dir, "Redfern", "Not a Duplicate");
  const result = dedupe("audit", sample, "--decisions", decisions);
  assert.equal(result.code, 0);
  assert.match(result.out, /Duplicate groups: 6 \(5 strong, 1 to review\)/);
  assert.match(result.out, /Records in a group: 12 \(48\.0% of the file\)/);
  assert.match(result.out, /Skipped: 1 group marked "not a duplicate" in /);
  assert.doesNotMatch(result.out, /Redfern/);
  const data = JSON.parse(dedupe("audit", sample, "--decisions", decisions, "--json").out);
  assert.equal(data.groups, 6);
  assert.equal(data.skippedByDecision, 1);
  assert.equal(data.duplicateGroups.length, 6);
});

test("a decided group is never removed by clean", (t) => {
  const dir = tempDir(t);
  const decisions = decide(dir, "Harbor", "not a duplicate");
  const out = path.join(dir, "clean.csv");
  const result = dedupe("clean", sample, "--out", out, "--decisions", decisions);
  assert.match(result.out, /Removed: 4 duplicate rows/);
  assert.match(result.out, /Skipped: 1 group marked "not a duplicate"/);
  const cleaned = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(cleaned.rows.length, 21);
  assert.equal(cleaned.rows.filter((row) => /Harbor/.test(row[1])).length, 2);
  const data = JSON.parse(dedupe("clean", sample, "--out", path.join(dir, "c2.csv"), "--decisions", decisions, "--include-possible", "--json").out);
  assert.equal(data.removed, 6);
  assert.equal(data.skippedByDecision, 1);
});

test("a group that gains a member shows up again", (t) => {
  const dir = tempDir(t);
  const decisions = decide(dir, "Redfern", "not a duplicate", "--id", "Account ID");
  assert.match(dedupe("audit", sample, "--id", "Account ID", "--decisions", decisions).out, /Skipped: 1 group/);
  const grown = path.join(dir, "grown.csv");
  fs.writeFileSync(grown, fs.readFileSync(sample, "utf8") + "A-1026,Redfern Property Group,,,,Mesa,2024-09-01\n");
  const result = dedupe("audit", grown, "--id", "Account ID", "--decisions", decisions);
  assert.match(result.out, /Skipped: 0 groups/);
  assert.match(result.out, /Duplicate groups: 7/);
});

test("the file saved with --decisions carries old decisions forward", (t) => {
  const dir = tempDir(t);
  const decisions = decide(dir, "Redfern", "not a duplicate");
  const next = path.join(dir, "next.csv");
  dedupe("audit", sample, "--decisions", decisions, "--out", next);
  const saved = csv.parse(fs.readFileSync(next, "utf8"));
  const carried = saved.rows.filter((row) => row[6] === "not a duplicate");
  assert.equal(carried.length, 2);
  assert.equal(carried[0][1], "Marked not a duplicate");
  assert.equal(saved.rows.length, 14);
  // The new file works as the decisions file for the run after.
  assert.match(dedupe("audit", sample, "--decisions", next).out, /Skipped: 1 group/);
});

test("decisions that say something else are counted and ignored", (t) => {
  const dir = tempDir(t);
  const decisions = decide(dir, "Redfern", "merge these");
  const result = dedupe("audit", sample, "--decisions", decisions);
  assert.match(result.out, /Duplicate groups: 7/);
  assert.match(result.out, /Skipped: 0 groups .* 1 other decision was not understood and ignored/);
  assert.equal(keys.isNotADuplicate("  NOT a duplicate. "), true);
  assert.equal(keys.isNotADuplicate("'not a dupe"), true);
  assert.equal(keys.isNotADuplicate("duplicate"), false);
  assert.equal(keys.isNotADuplicate(""), false);
});

test("a decisions file needs its two columns, and can never be written over", (t) => {
  const dir = tempDir(t);
  const result = dedupe("audit", sample, "--decisions", sample);
  assert.equal(result.code, 2);
  assert.match(result.err, /needs a "Group key" column and a "Decision" column/);
  assert.match(dedupe("audit", sample, "--decisions", path.join(dir, "none.csv")).err, /Cannot find/);
  const decisions = decide(dir, "Redfern", "not a duplicate");
  const before = fs.readFileSync(decisions, "utf8");
  const over = dedupe("audit", sample, "--decisions", decisions, "--out", decisions, "--force");
  assert.equal(over.code, 2);
  assert.match(over.err, /is a file being read/);
  assert.equal(fs.readFileSync(decisions, "utf8"), before);
  assert.match(dedupe("audit", sample, "--id", "Nope").err, /--id: no column called "Nope"/);
  assert.match(dedupe("health", sample, "--decisions", decisions).err, /--decisions does not work with "health"/);
  assert.match(dedupe("audit", sample, "--merge").err, /--merge does not work with "audit"/);
});

test("readDecisions finds the columns in any letter case", () => {
  const read = keys.readDecisions(["group KEY", "x", "DECISION"], [["g-1", "", "not a duplicate"], ["g-2", "", ""], ["", "", "not a duplicate"], ["g-3", "", "keep"]]);
  assert.equal(read.ok, true);
  assert.deepEqual(Array.from(read.keys), ["g-1"]);
  assert.equal(read.notUnderstood, 2);
});

test("merge and undecided are understood in a decisions file, and do not skip a group", (t) => {
  const dir = tempDir(t);
  const result = dedupe("audit", sample, "--decisions", decide(dir, "Redfern", "Merge"));
  assert.match(result.out, /Duplicate groups: 7/);
  assert.match(result.out, /Skipped: 0 groups marked "not a duplicate"/);
  assert.doesNotMatch(result.out, /not understood/);
  const read = keys.readDecisions(["Group key", "Decision"], [["g-1", "Merge"], ["g-2", "Undecided"], ["g-3", "Not a duplicate"], ["g-4", "maybe"]]);
  assert.deepEqual(Array.from(read.keys), ["g-3"]);
  assert.equal(read.notUnderstood, 1);
});

test("decision words come from a fixed list", () => {
  assert.ok(Object.isFrozen(keys.DECISION_WORDS));
  assert.equal(keys.decisionOf(" MERGE. "), "merge");
  assert.equal(keys.decisionOf("'Not a duplicate"), "not");
  assert.equal(keys.decisionOf("Undecided"), "");
  assert.equal(keys.decisionOf(""), "");
  assert.equal(keys.decisionOf(null), "");
  ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__", "merge all", "yes"].forEach((word) => {
    assert.equal(keys.decisionOf(word), null, word);
  });
});

test("readReview reads a groups file: every key, each decision, and the row to keep", () => {
  const headers = ["Group", "Match", "Why", "Suggested action", "Row in file", "Group key", "Decision", "Name"];
  const read = keys.readReview(headers, [
    ["1", "Strong match", "", "Keep", "2", "g-1", "merge", "a"],
    ["1", "Strong match", "", "Merge into row 2", "4", "g-1", "", "a"],
    ["2", "Needs review", "", "Review first: Merge into row 9", "5", "g-2", "", "b"],
    ["2", "Needs review", "", "Review first: Keep", "9", "g-2", "not a duplicate", "b"],
    ["3", "Strong match", "", "Keep", "6", "g-3", "", "c"],
    ["3", "Strong match", "", "Merge into row 6", "7", "g-3", "", "c"],
    ["4", "Strong match", "", "Keep", "10", "g-4", "ask Sam", "d"],
    ["4", "Strong match", "", "Merge into row 10", "11", "", "merge", "d"],
  ]);
  assert.equal(read.ok, true);
  assert.deepEqual(Array.from(read.keys), ["g-1", "g-2", "g-3", "g-4"]);
  assert.deepEqual(Array.from(read.decisions), [["g-1", "merge"], ["g-2", "not"]]);
  assert.deepEqual(Array.from(read.keepRows), [["g-1", 2], ["g-2", 9], ["g-3", 6], ["g-4", 10]]);
  // One decision that is not a word, and one on a row with no key.
  assert.equal(read.notUnderstood, 2);
});

test("readReview reads a decisions file with one row per group, as the browser auditor saves it", () => {
  const headers = ["Group", "Group key", "Decision", "Match", "Why", "Row to keep", "Rows in group"];
  const read = keys.readReview(headers, [
    ["1", "g-1", "Merge", "Strong match", "", "2", "2; 4"],
    ["2", "g-2", "Not a duplicate", "Needs review", "", "", "5; 9"],
    ["3", "g-3", "Undecided", "Strong match", "", "6", "6; 7"],
  ]);
  assert.deepEqual(Array.from(read.keys), ["g-1", "g-2", "g-3"]);
  assert.deepEqual(Array.from(read.decisions), [["g-1", "merge"], ["g-2", "not"]]);
  assert.deepEqual(Array.from(read.keepRows), [["g-1", 2], ["g-3", 6]]);
  assert.equal(read.notUnderstood, 0);
});

test("readReview leaves a group alone when its rows disagree, and needs both columns", () => {
  const rows = [["g-1", "merge"], ["g-1", "not a duplicate"], ["g-2", "not a dupe"], ["g-2", "merge"]];
  const read = keys.readReview(["Group key", "Decision"], rows);
  assert.deepEqual(Array.from(read.decisions), [["g-1", "not"], ["g-2", "not"]]);
  assert.equal(read.keepRows.size, 0);
  assert.equal(keys.readReview(["Group key", "Notes"], rows).ok, false);
  assert.match(keys.readReview(["Key", "Decision"], rows).message, /needs a "Group key" column and a "Decision" column/);
});
