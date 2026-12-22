const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run, parseArgs, show, findColumn } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const leads = path.join(__dirname, "..", "sample", "new-leads.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("audit reports the groups in the sample file", () => {
  const result = dedupe("audit", sample);
  assert.equal(result.code, 0);
  assert.match(result.out, /Records: 25/);
  assert.match(result.out, /Duplicate groups: 7 \(5 strong, 2 to review\)/);
  assert.match(result.out, /Extra records if every group were merged: 7/);
  assert.match(result.out, /row 2\s+keep/);
  assert.match(result.out, /row 4\s+merge/);
});

test("audit --json gives the same numbers in a form scripts can read", () => {
  const data = JSON.parse(dedupe("audit", sample, "--json").out);
  assert.equal(data.records, 25);
  assert.equal(data.groups, 7);
  assert.equal(data.strongGroups, 5);
  assert.equal(data.duplicateGroups.length, 7);
  assert.deepEqual(data.duplicateGroups[0].rows, [2, 4]);
  assert.equal(data.duplicateGroups[0].keepRow, 2);
  assert.equal(data.matchedOn.email, "Billing Email");
});

test("audit --limit controls how many groups are printed", () => {
  const result = dedupe("audit", sample, "--limit", "2");
  assert.match(result.out, /Group 2\./);
  assert.doesNotMatch(result.out, /Group 3\./);
  assert.match(result.out, /Showing 2 of 7 groups/);
});

test("audit --fail-on-duplicates exits 1 only when there are duplicates", (t) => {
  assert.equal(dedupe("audit", sample, "--fail-on-duplicates").code, 1);
  const cleanFile = write(tempDir(t), "clean.csv", "Name,Email\nAcme,a@acme.example\nBolt,b@bolt.example\n");
  const result = dedupe("audit", cleanFile, "--fail-on-duplicates");
  assert.equal(result.code, 0);
  assert.match(result.out, /No duplicates found/);
});

test("audit --out saves every group with a suggested action", (t) => {
  const out = path.join(tempDir(t), "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", out).code, 0);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 5), ["Group", "Match", "Why", "Suggested action", "Row in file"]);
  assert.equal(saved.rows.length, 14);
  assert.equal(saved.rows[0][3], "Keep");
  assert.equal(saved.rows[1][3], "Merge into row 2");
});

test("--keep newest picks by the date column", () => {
  const data = JSON.parse(dedupe("audit", sample, "--keep", "newest", "--json").out);
  assert.equal(data.keepRule, "newest");
  assert.equal(data.duplicateGroups[0].keepRow, 4);
});

test("--close-names finds names one typed character apart", () => {
  const without = JSON.parse(dedupe("audit", sample, "--json").out).groups;
  const withClose = JSON.parse(dedupe("audit", sample, "--close-names", "--json").out).groups;
  assert.ok(withClose > without);
});

test("columns can be named by header text, by position, or turned off", (t) => {
  const file = write(tempDir(t), "odd.csv", "Label,Contact\nAcme,a@acme.example\nAcme Inc,A@ACME.example\nBolt,b@bolt.example\n");
  assert.equal(dedupe("audit", file).code, 2);
  const byName = JSON.parse(dedupe("audit", file, "--email", "contact", "--json").out);
  assert.equal(byName.groups, 1);
  const byPosition = JSON.parse(dedupe("audit", file, "--email=2", "--json").out);
  assert.equal(byPosition.groups, 1);
  const off = JSON.parse(dedupe("audit", sample, "--name", "none", "--website", "none", "--phone", "none", "--json").out);
  assert.deepEqual(Object.keys(off.matchedOn), ["email"]);
  assert.match(dedupe("audit", file, "--email", "nope").err, /No column called "nope"/);
});

test("check finds which rows of a new list are already in the CRM file", () => {
  const result = dedupe("check", sample, leads);
  assert.equal(result.code, 0);
  assert.match(result.out, /Already in the CRM file: 4 \(50\.0%\)/);
  assert.match(result.out, /New: 4/);
  const data = JSON.parse(dedupe("check", sample, leads, "--json").out);
  assert.equal(data.alreadyInCrm, 4);
  assert.equal(data.rows[0].matchesCrmRow, 2);
  assert.equal(dedupe("check", sample, leads, "--fail-on-duplicates").code, 1);
});

test("check --out --new-only saves only the rows that are safe to import", (t) => {
  const dir = tempDir(t);
  const all = path.join(dir, "checked.csv");
  const fresh = path.join(dir, "new.csv");
  dedupe("check", sample, leads, "--out", all);
  dedupe("check", sample, leads, "--out", fresh, "--new-only");
  const checked = csv.parse(fs.readFileSync(all, "utf8"));
  assert.equal(checked.rows.length, 8);
  assert.equal(checked.headers[0], "Status");
  const onlyNew = csv.parse(fs.readFileSync(fresh, "utf8"));
  assert.equal(onlyNew.rows.length, 4);
  assert.deepEqual(onlyNew.headers, ["Company", "Website", "Work Email", "Phone", "Source"]);
  assert.equal(dedupe("check", sample, leads, "--new-only").code, 2);
});

test("clean removes strong duplicates and leaves review groups alone", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("clean", sample, "--out", out, "--removed", removed);
  assert.equal(result.code, 0);
  assert.match(result.out, /Removed: 5 duplicate rows/);
  assert.match(result.out, /Left alone: 2 groups that need review/);
  const cleaned = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(cleaned.rows.length, 20);
  assert.equal(csv.parse(fs.readFileSync(removed, "utf8")).rows.length, 5);
  // The cleaned file has no strong groups left.
  assert.equal(JSON.parse(dedupe("audit", out, "--json").out).strongGroups, 0);

  const all = path.join(dir, "all.csv");
  dedupe("clean", sample, "--out", all, "--include-possible");
  assert.equal(csv.parse(fs.readFileSync(all, "utf8")).rows.length, 18);
  assert.equal(dedupe("clean", sample).code, 2);
});

test("health reports how filled each column is", () => {
  const result = dedupe("health", sample);
  assert.equal(result.code, 0);
  assert.match(result.out, /Billing Email\s+68\.0%/);
  assert.match(result.out, /1 not a usable phone number/);
  const data = JSON.parse(dedupe("health", sample, "--json").out);
  assert.equal(data.columns.length, 7);
});

test("--max-rows limits how much is read and says so", () => {
  const result = dedupe("audit", sample, "--max-rows", "10");
  assert.match(result.out, /Records: 10/);
  assert.match(result.out, /Only the first 10 records were read/);
});

test("help, version and mistakes", () => {
  assert.equal(dedupe("--help").code, 0);
  assert.match(dedupe("--help").out, /dedupe audit <file\.csv>/);
  assert.equal(dedupe("--version").out, require("../package.json").version);
  assert.equal(dedupe().code, 2);
  assert.match(dedupe("merge", sample).err, /Unknown command merge/);
  assert.match(dedupe("audit", sample, "--nope").err, /Unknown option --nope/);
  assert.match(dedupe("audit", sample, "--limit").err, /--limit needs a value/);
  assert.match(dedupe("audit", sample, "--limit", "ten").err, /whole number/);
  assert.match(dedupe("audit", sample, "--keep", "random").err, /complete, oldest or newest/);
  assert.match(dedupe("audit", "missing.csv").err, /Cannot find missing\.csv/);
  assert.match(dedupe("audit", __dirname).err, /is not a file/);
});

test("option parsing and helpers", () => {
  assert.deepEqual(parseArgs(["audit", "a.csv", "--limit=3", "--json"]), {
    options: { limit: "3", json: true },
    positional: ["audit", "a.csv"],
  });
  assert.equal(findColumn(["A", "Email "], "email"), 1);
  assert.equal(findColumn(["A", "B"], "3"), -1);
  assert.equal(show("  plain  "), "plain");
});

test("an option that needs a value refuses another option in its place", (t) => {
  const dir = tempDir(t);
  const before = fs.readdirSync(dir);
  const cwd = fs.readdirSync(process.cwd());
  const forgotten = dedupe("clean", sample, "--out", "--force");
  assert.equal(forgotten.code, 2);
  assert.match(forgotten.err, /^--out needs a value, and --force is another option/);
  assert.match(dedupe("audit", sample, "--limit", "--json").err, /--limit needs a value/);
  assert.match(dedupe("audit", sample, "--out", "--report=x.md").err, /--out needs a value, and --report is another option/);
  assert.match(dedupe("audit", sample, "--id", "-h").err, /--id needs a value/);
  // Nothing was written, here or in the folder the tests run from.
  assert.deepEqual(fs.readdirSync(dir), before);
  assert.deepEqual(fs.readdirSync(process.cwd()), cwd);
  assert.equal(fs.existsSync("--force"), false);
  // The = form still takes any value, and a value that only looks like an option is fine.
  assert.deepEqual(parseArgs(["--name=--force"]).options, { name: "--force" });
  assert.deepEqual(parseArgs(["--name", "--not-an-option"]).options, { name: "--not-an-option" });
  assert.deepEqual(parseArgs(["--name", "-"]).options, { name: "-" });
  assert.throws(() => parseArgs(["--out", "--force"]), /needs a value/);
});

// ---- Fixes from the code review ----

test("a cleaned copy or a list of new rows is never written from part of a file", (t) => {
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-partial-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sampleDir = path.join(__dirname, "..", "sample");
  const accounts = path.join(sampleDir, "accounts.csv");
  const leads = path.join(sampleDir, "new-leads.csv");
  const run = (...argv) => {
    const out = [];
    const err = [];
    const code = require("../lib/cli.js").run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  const cleaned = path.join(dir, "clean.csv");
  const partial = run("clean", accounts, "--out", cleaned, "--max-rows", "10");
  assert.equal(partial.code, 2);
  assert.match(partial.err, /has more than 10 records, so the cleaned copy would be missing the rest\. Raise --max-rows/);
  assert.equal(fs.existsSync(cleaned), false);
  assert.equal(run("clean", accounts, "--out", cleaned, "--max-rows", "25").code, 0);

  const groups = path.join(dir, "groups.csv");
  assert.equal(run("audit", accounts, "--out", groups).code, 0);
  const applied = path.join(dir, "applied.csv");
  assert.equal(run("apply", accounts, "--decisions", groups, "--out", applied, "--max-rows", "10").code, 2);
  assert.equal(fs.existsSync(applied), false);

  const fresh = path.join(dir, "new.csv");
  const check = run("check", accounts, leads, "--new-only", "--out", fresh, "--max-rows", "5");
  assert.equal(check.code, 2);
  assert.match(check.err, /the list of new rows would be missing the rest/);
  assert.equal(fs.existsSync(fresh), false);
  // Without a saved list the check still runs, and the JSON says what was cut off.
  const json = JSON.parse(run("check", accounts, leads, "--max-rows", "8", "--json").out);
  assert.deepEqual(json.truncated, { crmFile: true, newFile: false });
  assert.deepEqual(JSON.parse(run("check", accounts, leads, "--json").out).truncated, { crmFile: false, newFile: false });
});
