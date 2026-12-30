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

test("an input that exists but cannot be read is exit 2 with one line, not a crash", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "locked.csv", FILLER_BEFORE);
  const real = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (target, ...rest) => {
    if (target === file) throw Object.assign(new Error("EACCES: permission denied, open"), { code: "EACCES" });
    return real(target, ...rest);
  });
  [["audit", file], ["health", file], ["clean", file, "--out", path.join(dir, "out.csv")], ["audit", sample, "--ignore-values", file], ["audit", sample, "--baseline", file]].forEach((argv) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, /^Cannot read .*locked\.csv: EACCES\. Check that you are allowed to read it\.$/);
    assert.equal(result.out, "");
  });
  assert.equal(fs.existsSync(path.join(dir, "out.csv")), false);
});

const cannotLock = process.platform === "win32" || (typeof process.getuid === "function" && process.getuid() === 0);
test("a file with no read permission is exit 2", { skip: cannotLock && "needs a system where a file can be made unreadable" }, (t) => {
  const dir = tempDir(t);
  const file = write(dir, "locked.csv", FILLER_BEFORE);
  fs.chmodSync(file, 0o000);
  let result;
  try {
    result = dedupe("audit", file, "--fail-on-duplicates");
  } finally {
    fs.chmodSync(file, 0o600);
  }
  assert.equal(result.code, 2);
  assert.match(result.err, /^Cannot read .*locked\.csv: EACCES\./);
});

test("a path that cannot be looked at says so, and a missing one is still 'cannot find'", (t) => {
  const dir = tempDir(t);
  assert.match(dedupe("audit", path.join(dir, "nope.csv")).err, /^Cannot find .*nope\.csv\.$/);
  // A file used as a folder.
  const file = write(dir, "plain.csv", FILLER_BEFORE);
  const result = dedupe("audit", path.join(file, "inside.csv"));
  assert.equal(result.code, 2);
  assert.match(result.err, /^Cannot (find|read) /);
});

test("no unexpected error can end the program with code 1 or a stack trace", (t) => {
  const { spawnSync } = require("node:child_process");
  const dir = tempDir(t);
  // Loaded before the program, this makes a step deep inside it fail in a way nothing expects.
  const breaker = path.join(dir, "breaker.js");
  fs.writeFileSync(breaker, 'JSON.stringify = () => { throw new TypeError("something broke\\nsecond line \\u001b[31m"); };\n');
  const bin = path.join(__dirname, "..", "bin", "dedupe.js");
  const result = spawnSync(process.execPath, ["-r", breaker, bin, "audit", sample, "--json", "--fail-on-duplicates"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  const lines = result.stderr.split(/\r?\n/).filter((line) => line !== "");
  assert.equal(lines.length, 1, result.stderr);
  assert.match(lines[0], /^dedupe stopped on an error it did not expect: TypeError: something broke second line/);
  assert.doesNotMatch(result.stderr, /\u001b|\bat\s.*cli\.js/);
  // The same run without the break still works.
  assert.equal(spawnSync(process.execPath, [bin, "audit", sample, "--json", "--fail-on-duplicates"], { encoding: "utf8" }).status, 1);
});

test("health on a file with 200,000 columns does not overflow the stack", (t) => {
  const dir = tempDir(t);
  const headers = [];
  for (let i = 0; i < 200000; i++) headers.push("c" + i);
  const file = write(dir, "wide.csv", [headers.join(","), headers.map(() => "1").join(",")]);
  const result = dedupe("health", file);
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out.split("\n").filter((line) => /^c\d+ /.test(line)).length, 200000);
  assert.match(result.out, /^c199999\s+100\.0%/m);
});

test("listing 140,000 groups from two files does not overflow the stack", (t) => {
  const dir = tempDir(t);
  const lines = ["Name,Email"];
  for (let i = 0; i < 140000; i++) lines.push(`Person ${i},p${i}@many.example`);
  const first = write(dir, "first.csv", lines);
  const second = write(dir, "second.csv", lines);
  const result = dedupe("audit", first, second, "--name", "none", "--limit", "200000");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Duplicate groups: 140,000 \(140,000 strong, 0 to review\)/);
  assert.match(result.out, /^Group 140000\. Strong match\. 2 records$/m);
  // Every line of a group starts its record at the same place.
  assert.match(result.out, /^ {2}first\.csv row 140001 {2}keep {3}p139999@many\.example$/m);
  assert.match(result.out, /^ {2}second\.csv row 2 {6}merge {2}p0@many\.example$/m);
});

test("a keep rule over a group of 150,000 records does not overflow the stack", () => {
  const merge = require("../lib/merge.js");
  const others = [];
  for (let i = 0; i < 150000; i++) others.push(["x" + i, "2026-01-01"]);
  others[77] = ["the longest value of them all", "2026-06-01"];
  ["longest", "newest"].forEach((rule) => {
    const merged = merge.mergeRows(["kept", "2025-01-01"], others, { prefer: new Map([[0, rule]]), dateColumn: 1 });
    assert.equal(merged.row[0], "the longest value of them all", rule);
  });
  const oldest = merge.mergeRows(["", "2027-01-01"], others.concat([["first of all", "2020-01-01"]]), { prefer: new Map([[0, "oldest"]]), dateColumn: 1 });
  assert.equal(oldest.row[0], "first of all");
});

test("when one output cannot be written, no output is written", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const out = path.join(dir, "groups.csv");
  const missing = path.join(dir, "nodir", "r.md");
  // The second output is in a folder that does not exist.
  const audit = dedupe("audit", input, "--out", out, "--report", missing);
  assert.equal(audit.code, 2);
  assert.match(audit.err, /^Cannot write .*r\.md: the folder .*nodir does not exist\. Nothing was written\.$/);
  assert.equal(fs.existsSync(out), false);
  // The same for every command that saves more than one file, whichever output is the bad one.
  const base = path.join(dir, "base.json");
  [
    ["audit", input, "--id", "1", "--out", out, "--merge-map", missing],
    ["audit", input, "--out", out, "--report", path.join(dir, "r.md"), "--write-baseline", path.join(dir, "nodir", "b.json")],
    ["clean", input, "--out", out, "--removed", missing],
    ["clean", input, "--id", "1", "--out", out, "--removed", path.join(dir, "removed.csv"), "--merge-map", missing],
    ["clean", input, "--out", missing, "--removed", path.join(dir, "removed.csv")],
  ].forEach((argv) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, /does not exist\. Nothing was written\.$/);
  });
  assert.equal(fs.existsSync(base), false);
  // A folder is not a place a file can go, and neither is a path under a file.
  const folder = path.join(dir, "folder");
  fs.mkdirSync(folder);
  [folder, path.join(input, "r.md")].forEach((bad) => {
    const result = dedupe("audit", input, "--out", out, "--report", bad.endsWith(".md") ? bad : bad, "--force");
    assert.equal(result.code, 2);
    assert.equal(fs.existsSync(out), false);
  });
  assert.match(dedupe("clean", input, "--out", out, "--removed", folder, "--force").err, /^Cannot write .*folder: it is a folder\. Nothing was written\.$/);
  assert.match(dedupe("clean", input, "--out", out, "--removed", path.join(input, "x.csv")).err, /accounts\.csv is not a folder\. Nothing was written\.$/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "folder"]);
  // With good folders everything is written as before.
  assert.equal(dedupe("audit", input, "--out", out, "--report", path.join(folder, "r.md")).code, 0);
  assert.deepEqual(fs.readdirSync(folder), ["r.md"]);
});

const cannotProtect = process.platform === "win32" || (typeof process.getuid === "function" && process.getuid() === 0);
test("an output in a folder that cannot be written to stops the run before the first write", { skip: cannotProtect && "needs a system where a folder can be made read only" }, (t) => {
  const dir = tempDir(t);
  const locked = path.join(dir, "locked");
  fs.mkdirSync(locked);
  fs.chmodSync(locked, 0o500);
  const out = path.join(dir, "groups.csv");
  let result;
  try {
    result = dedupe("audit", sample, "--out", out, "--report", path.join(locked, "r.md"));
  } finally {
    fs.chmodSync(locked, 0o700);
  }
  assert.equal(result.code, 2);
  assert.match(result.err, /^Cannot write .*r\.md: the folder .*locked cannot be written to\. Nothing was written\.$/);
  assert.equal(fs.existsSync(out), false);
});

test("column names stay unique when a header already looks like a numbered copy", () => {
  const headersOf = (line) => csv.parse(line + "\n1,2,3,4,5,6\n").headers;
  // A header that is already unique keeps its name, so it can still be named with an option.
  assert.deepEqual(headersOf("A,A,A (2)").slice(0, 3), ["A", "A (3)", "A (2)"]);
  assert.deepEqual(headersOf("A (2),A,A").slice(0, 3), ["A (2)", "A", "A (3)"]);
  assert.deepEqual(headersOf("A,a,A (2),A (3),A").slice(0, 5), ["A", "a (4)", "A (2)", "A (3)", "A (5)"]);
  assert.deepEqual(headersOf("A,A,A,B,B").slice(0, 5), ["A", "A (2)", "A (3)", "B", "B (2)"]);
  assert.deepEqual(headersOf(",,Column 1,Column 2 (2)").slice(0, 4), ["Column 1", "Column 2", "Column 1 (2)", "Column 2 (2)"]);
  ["A,A,A (2)", "a (2),A,A,A (2),a", ",,,Column 1,Column 1 (2),column 2", "X,X (2),X (2),X,X (3),x (2) (2)"].forEach((line) => {
    const headers = headersOf(line).map((header) => header.toLowerCase());
    assert.equal(new Set(headers).size, headers.length, headers.join(" | "));
  });
});

test("a column named by a header that looks like a numbered copy is the right column", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "copies.csv", ["Email,Email,Email (2)", "a@one.example,x@two.example,same@three.example", "b@one.example,y@two.example,same@three.example"]);
  const json = JSON.parse(dedupe("audit", file, "--email", "Email (2)", "--json").out);
  assert.deepEqual(json.matchedOn, { email: "Email (2)" });
  assert.equal(json.groups, 1);
});

// One website on every row.
function commonFile(dir, name, rows, sites) {
  const lines = ["Account ID,Account Name,Website"];
  for (let i = 0; i < rows; i++) lines.push(`A${i},Company ${i} Holdings,site${i % (sites || 1)}.example`);
  return write(dir, name, lines);
}

test("--max-shared has a top value the matcher can hold, and a larger one is refused", (t) => {
  const dir = tempDir(t);
  const file = commonFile(dir, "common.csv", 60);
  ["2001", "10000", "999999999999"].forEach((value) => {
    ["audit", "explain", "clean", "trend", "check"].forEach((command) => {
      const argv =
        command === "explain" ? [command, file, "--row", "2"] : command === "clean" ? [command, file, "--out", path.join(dir, "o.csv")] : command === "audit" ? [command, file] : [command, file, file];
      const result = dedupe(...argv, "--max-shared", value);
      assert.equal(result.code, 2, command);
      assert.match(result.err, /^--max-shared must be 2,000 or less\./);
      assert.equal(result.out, "");
    });
  });
  assert.equal(fs.existsSync(path.join(dir, "o.csv")), false);
  // The top value itself works.
  const top = dedupe("audit", file, "--max-shared", "2000", "--limit", "0");
  assert.equal(top.code, 0, top.err);
  assert.match(top.out, /Duplicate groups: 1 \(0 strong, 1 to review\)/);
});

test("the hint about a value that is too common never advises a number over the top value", (t) => {
  const dir = tempDir(t);
  const small = dedupe("audit", commonFile(dir, "small.csv", 60));
  assert.match(small.out, /Ignored as too common: same website "site0\.example" is on 60 records\. Set --max-shared to 60 or more to include it\./);
  const large = dedupe("audit", commonFile(dir, "large.csv", 2500));
  assert.match(
    large.out,
    /Ignored as too common: same website "site0\.example" is on 2,500 records\. That is more than --max-shared can be \(2,000\), so it cannot link records\./,
  );
  assert.doesNotMatch(large.out, /Raise --max-shared|or more to include it/);
});

test("a settings file from an earlier version with a larger maxShared still runs, at the top value", (t) => {
  const dir = tempDir(t);
  const file = commonFile(dir, "common.csv", 60);
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ maxShared: 10000 }));
  const result = dedupe("audit", file, "--config", settings, "--json");
  assert.equal(result.code, 0, result.err);
  assert.equal(JSON.parse(result.out).groups, 1);
  assert.match(result.err, /^The settings file asks for maxShared 10,000\. The most it can be is 2,000, so 2,000 is used\.$/);
  // Typed on the command line it is refused, also next to the settings file.
  assert.equal(dedupe("audit", file, "--config", settings, "--max-shared", "10000").code, 2);
  assert.equal(dedupe("audit", file, "--config", settings, "--max-shared", "30").code, 0);
});

test("more shared values than the matcher can hold is exit 2 with a way forward, not a crash", (t) => {
  const dir = tempDir(t);
  // Ten websites, each on 2,000 records: about 20 million pairs of records.
  const file = commonFile(dir, "many.csv", 20000, 10);
  const out = path.join(dir, "groups.csv");
  const result = dedupe("audit", file, "--max-shared", "2000", "--out", out, "--fail-on-duplicates");
  assert.equal(result.code, 2);
  assert.match(result.err, /^Too many records share a value for the matcher to hold every pair of them\. .*Lower --max-shared \(it is 2,000\).*--ignore-values.*Nothing was written\.$/);
  assert.equal(fs.existsSync(out), false);
});
