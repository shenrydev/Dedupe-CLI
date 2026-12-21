const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const sampleDir = path.join(__dirname, "..", "sample");
const before = path.join(sampleDir, "accounts-last-week.csv");
const now = path.join(sampleDir, "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-trend-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("trend compares two exports and counts new and resolved groups", () => {
  const result = dedupe("trend", before, now, "--id", "Account ID");
  assert.equal(result.code, 0);
  assert.match(result.out, /Before: .*accounts-last-week\.csv \(23 records\)/);
  assert.match(result.out, /Now: .*accounts\.csv \(25 records\)/);
  assert.match(result.out, /Duplicate groups\s+6\s+7\s+\+1/);
  assert.match(result.out, /Strong matches\s+5\s+5\s+0\n/);
  assert.match(result.out, /Extra records\s+6\s+7\s+\+1/);
  assert.match(result.out, /New groups this time: 2/);
  assert.match(result.out, /Resolved since before: 1/);
  assert.match(result.out, /In both: 5/);
  assert.match(result.out, /New group 1\. Strong match\. 2 records\n  Why: Same email: orders@summitrow\.example/);
  assert.match(result.out, /Resolved group 1\. Strong match\. 2 records\n  Why: Same website: oldmillbakery\.example/);
  assert.doesNotMatch(result.out, /Name the record ID column/);
  assert.match(dedupe("trend", before, now).out, /Name the record ID column with --id/);
});

test("trend --json lists the new and the resolved groups", () => {
  const data = JSON.parse(dedupe("trend", before, now, "--id", "Account ID", "--json").out);
  assert.equal(data.before.groups, 6);
  assert.equal(data.now.groups, 7);
  assert.equal(data.before.extraRecords, 6);
  assert.equal(data.now.extraRecords, 7);
  assert.equal(data.groupsKeyedBy, "id");
  assert.equal(data.newGroups, 2);
  assert.equal(data.resolvedGroups, 1);
  assert.equal(data.unchangedGroups, 5);
  assert.deepEqual(data.new.map((group) => group.rows), [[9, 14], [12, 20]]);
  assert.deepEqual(data.resolved[0].rows, [2, 14]);
  assert.match(data.new[0].key, /^g-[0-9a-f]{16}$/);
  assert.equal(JSON.parse(dedupe("trend", before, now, "--json").out).groupsKeyedBy, "values");
});

test("trend --fail-on-duplicates exits 1 only when there are new groups", () => {
  assert.equal(dedupe("trend", before, now, "--fail-on-duplicates").code, 1);
  // The same file twice has duplicates but none of them is new.
  const same = dedupe("trend", now, now, "--fail-on-duplicates");
  assert.equal(same.code, 0);
  assert.match(same.out, /New groups this time: 0/);
  assert.match(same.out, /In both: 7/);
  // Going back in time: groups were resolved, one is new.
  assert.equal(dedupe("trend", now, before, "--fail-on-duplicates").code, 1);
});

test("with --id, an edited record keeps its group, and a moved row changes nothing", (t) => {
  const dir = tempDir(t);
  const lines = fs.readFileSync(now, "utf8").trim().split("\n");
  const moved = path.join(dir, "moved.csv");
  fs.writeFileSync(moved, [lines[0]].concat(lines.slice(1).reverse()).join("\n").replace("555.010.0101", "555 010 0101 x9") + "\n");
  const data = JSON.parse(dedupe("trend", now, moved, "--id", "Account ID", "--json").out);
  assert.equal(data.newGroups, 0);
  assert.equal(data.resolvedGroups, 0);
  assert.equal(data.unchangedGroups, 7);
});

test("a group that gains a record counts as one resolved and one new", (t) => {
  const grown = path.join(tempDir(t), "grown.csv");
  fs.writeFileSync(grown, fs.readFileSync(now, "utf8") + "A-1026,Harbor Pine Logistics,harborpine.example,,,Tampa,2024-09-01\n");
  const data = JSON.parse(dedupe("trend", now, grown, "--id", "Account ID", "--json").out);
  assert.equal(data.newGroups, 1);
  assert.equal(data.resolvedGroups, 1);
  assert.deepEqual(data.new[0].rows, [2, 4, 27]);
});

test("trend --report writes a report through the guarded writer", (t) => {
  const dir = tempDir(t);
  const md = path.join(dir, "trend.md");
  const result = dedupe("trend", before, now, "--id", "Account ID", "--report", md);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved the report to .*trend\.md\./);
  const text = fs.readFileSync(md, "utf8");
  assert.match(text, /^# Duplicate trend\n/);
  assert.match(text, /\| Measure \| Before \| Now \| Change \|/);
  assert.match(text, /\| Duplicate groups \| 6 \| 7 \| \+1 \|/);
  assert.match(text, /\| New groups this time \| 2 \|/);
  assert.match(text, /\| Groups resolved since before \| 1 \|/);
  assert.match(text, /## New groups, with rows from the newer file/);
  assert.match(text, /## Resolved groups, with rows from the earlier file/);
  if (process.platform !== "win32") assert.equal(fs.statSync(md).mode & 0o777, 0o600);
  const html = path.join(dir, "trend.html");
  assert.equal(dedupe("trend", before, now, "--report", html).code, 0);
  assert.match(fs.readFileSync(html, "utf8"), /<title>Duplicate trend<\/title>/);
  // Not over an input, not over an existing file.
  assert.match(dedupe("trend", before, now, "--report", md).err, /already exists/);
  const copy = path.join(dir, "copy.md");
  fs.copyFileSync(before, copy);
  assert.match(dedupe("trend", copy, now, "--report", copy, "--force").err, /is a file being read/);
  assert.equal(fs.readFileSync(copy, "utf8"), fs.readFileSync(before, "utf8"));
});

test("trend skips decided groups on both sides and reads the decisions file once", (t) => {
  const dir = tempDir(t);
  const groups = path.join(dir, "groups.csv");
  dedupe("audit", now, "--id", "Account ID", "--out", groups);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  saved.rows.find((row) => row.join(",").includes("Redfern"))[6] = "not a duplicate";
  const decisions = path.join(dir, "decisions.csv");
  fs.writeFileSync(decisions, csv.serialize([saved.headers].concat(saved.rows)));
  const data = JSON.parse(dedupe("trend", before, now, "--id", "Account ID", "--decisions", decisions, "--json").out);
  assert.equal(data.before.groups, 5);
  assert.equal(data.now.groups, 6);
  assert.equal(data.before.skippedByDecision, 1);
  assert.equal(data.now.skippedByDecision, 1);
  assert.equal(data.newGroups, 2);
  // The decisions can come from standard input, which can only be read once.
  const out = [];
  const code = run(["trend", before, now, "--id", "Account ID", "--decisions", "-", "--json"], {
    out: (line) => out.push(line),
    err: () => {},
    stdin: () => fs.readFileSync(decisions),
  });
  assert.equal(code, 0);
  assert.equal(JSON.parse(out.join("\n")).now.skippedByDecision, 1);
});

test("trend takes exactly two files and does not save a CSV", (t) => {
  assert.match(dedupe("trend", now).err, /Usage: dedupe trend <before\.csv> <now\.csv>/);
  assert.match(dedupe("trend", now, now, now).err, /Usage: dedupe trend/);
  const out = path.join(tempDir(t), "out.csv");
  const result = dedupe("trend", before, now, "--out", out);
  assert.equal(result.code, 2);
  assert.match(result.err, /trend does not save a CSV/);
  assert.equal(fs.existsSync(out), false);
  assert.match(dedupe("trend", before, now, "--id", "Nope").err, /--id: no column called "Nope"/);
});
