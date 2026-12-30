// Findings from a code review, each with the test that failed before its fix.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const earlier = path.join(__dirname, "..", "sample", "accounts-last-week.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-hard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, lines) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

// Two pairs of duplicates. Every row holds the same filler in the ID column.
const FILLER_BEFORE = ["ID,Name,Email", "N/A,Acme Inc,info@acme.example", "N/A,Acme,info@acme.example", "N/A,Solo One,one@solo.example"];
const FILLER_NOW = FILLER_BEFORE.concat(["N/A,Birch Co,hello@birch.example", "N/A,Birch Company,hello@birch.example"]);

test("a filler ID on every row does not make a new group look like one in the baseline", (t) => {
  const dir = tempDir(t);
  const before = write(dir, "before.csv", FILLER_BEFORE);
  const now = write(dir, "now.csv", FILLER_NOW);
  const base = path.join(dir, "base.json");
  assert.equal(dedupe("audit", before, "--id", "ID", "--write-baseline", base).code, 0);
  const result = dedupe("audit", now, "--id", "ID", "--baseline", base, "--fail-on-duplicates", "--json");
  const json = JSON.parse(result.out);
  assert.equal(json.baseline.newGroups, 1);
  assert.equal(json.baseline.knownGroups, 1);
  assert.equal(json.baseline.resolvedGroups, 0);
  // The gate in CI sees the new group.
  assert.equal(result.code, 1);
  assert.equal(json.duplicateGroups.length, 1);
  assert.deepEqual(json.duplicateGroups[0].rows, [5, 6]);
});

test("an ID that is on more than one row is not used to tell groups apart", (t) => {
  const dir = tempDir(t);
  // The same real-looking ID pasted down the column, and an empty one.
  const file = write(dir, "same.csv", ["ID,Name,Email", "001,Acme Inc,info@acme.example", "001,Acme,info@acme.example", "001,Birch Co,hello@birch.example", "001,Birch Company,hello@birch.example"]);
  const json = JSON.parse(dedupe("audit", file, "--id", "ID", "--json").out);
  assert.equal(json.duplicateGroups.length, 2);
  assert.notEqual(json.duplicateGroups[0].key, json.duplicateGroups[1].key);
  assert.equal(json.idsNotUsed, 4);
  // The printed result says so in one line.
  assert.match(dedupe("audit", file, "--id", "ID").out, /ID column: 4 records hold a filler or an ID that is on more than one row\. They are told apart by their cleaned values\./);
});

test("a decision on one group with filler IDs does not skip another group", (t) => {
  const dir = tempDir(t);
  const now = write(dir, "now.csv", FILLER_NOW);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", now, "--id", "ID", "--out", groups).code, 0);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  const keyAt = saved.headers.indexOf("Group key");
  const decisionAt = saved.headers.indexOf("Decision");
  assert.equal(new Set(saved.rows.map((row) => row[keyAt])).size, 2);
  // Mark the first group only.
  const first = saved.rows[0][keyAt];
  saved.rows.forEach((row) => {
    if (row[keyAt] === first) row[decisionAt] = "not a duplicate";
  });
  const reviewed = path.join(dir, "reviewed.csv");
  fs.writeFileSync(reviewed, csv.serialize([saved.headers].concat(saved.rows)));
  const json = JSON.parse(dedupe("audit", now, "--id", "ID", "--decisions", reviewed, "--json").out);
  assert.equal(json.skippedByDecision, 1);
  assert.equal(json.groups, 1);
});

test("a baseline and group keys from 0.7.0 still match for a file with proper IDs", (t) => {
  const dir = tempDir(t);
  // Saved by version 0.7.0 from sample/accounts-last-week.csv with --id "Account ID".
  const old = path.join(__dirname, "fixtures", "baseline-0.7.0.json");
  const result = dedupe("audit", sample, "--id", "Account ID", "--baseline", old, "--json");
  assert.equal(result.code, 0, result.err);
  const json = JSON.parse(result.out);
  assert.deepEqual([json.baseline.newGroups, json.baseline.knownGroups, json.baseline.resolvedGroups], [2, 5, 1]);
  assert.equal(json.idsNotUsed, 0);
  // The group keys are the ones 0.7.0 printed, so a decisions file from then still matches.
  assert.deepEqual(
    JSON.parse(dedupe("audit", earlier, "--id", "Account ID", "--json").out).duplicateGroups.map((group) => group.key),
    JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "group-keys-0.7.0.json"), "utf8")),
  );
  assert.equal(fs.readdirSync(dir).length, 0);
});
