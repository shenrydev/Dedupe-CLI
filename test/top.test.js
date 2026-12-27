// --top <n> prints only the n largest groups of an audit, with a line saying
// how many were left out, in text, JSON and Markdown.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const contacts = path.join(__dirname, "..", "sample", "contacts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n"), lines: out };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-top-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Three groups: Bolt has 4 records, Cog has 3 and needs review, Acme has 2.
// In the full list Acme and Bolt are strong and come first, so Cog is group 3.
const SIZES = [
  "Name,Email,Phone",
  "Acme Tools,ops@acme.example,555-0101",
  "Acme Tools Inc,ops@acme.example,",
  "Bolt Supply,hi@bolt.example,555-0102",
  "Bolt Supply LLC,hi@bolt.example,",
  "Bolt Supply Co,HI@bolt.example,",
  "Bolt Supply,hi@bolt.example,555-0102",
  "Cog Works,,555-0103",
  "Cogworks Ltd,,555-0103",
  "Cog Works Group,,555-0103",
  "Dune Labs,x@dune.example,",
  "Elm Foods,y@elm.example,",
].join("\n");

function sizesFile(t) {
  const file = path.join(tempDir(t), "sizes.csv");
  fs.writeFileSync(file, SIZES);
  return file;
}

const headings = (result) => result.lines.filter((line) => /^(### )?Group \d+\./.test(line));

test("text output prints the largest groups first and says how many were left out", (t) => {
  const result = dedupe("audit", sizesFile(t), "--top", "2");
  assert.equal(result.code, 0);
  assert.deepEqual(headings(result), ["Group 1. Strong match. 4 records", "Group 3. Needs review. 3 records"]);
  assert.match(result.out, /Showing the 2 largest of 3 groups\. Left out: 1 group with 2 records\. Use --out to save them all\./);
  // The summary still counts every group.
  assert.match(result.out, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.doesNotMatch(result.out, /Use --limit/);
});

test("a group keeps the number it has in the full list and in a file saved with --out", (t) => {
  const file = sizesFile(t);
  const out = path.join(path.dirname(file), "groups.csv");
  const result = dedupe("audit", file, "--top", "2", "--out", out);
  assert.equal(result.code, 0);
  const saved = fs.readFileSync(out, "utf8").split(/\r?\n/).filter((line) => line !== "");
  // --out still holds every group: 9 records and the header.
  assert.equal(saved.length, 10);
  assert.equal(saved.filter((line) => line.startsWith("3,Needs review")).length, 3);
  assert.match(result.out, /Group 3\. Needs review\. 3 records/);
});

test("groups of the same size keep their order", () => {
  const result = dedupe("audit", sample, "--top", "3");
  assert.deepEqual(headings(result), ["Group 1. Strong match. 2 records", "Group 2. Strong match. 2 records", "Group 3. Strong match. 2 records"]);
  assert.match(result.out, /Showing the 3 largest of 7 groups\. Left out: 4 groups with 8 records\./);
});

test("--json holds only the largest groups, and a top entry with what was left out", (t) => {
  const result = dedupe("audit", sizesFile(t), "--top", "2", "--json");
  const data = JSON.parse(result.out);
  assert.deepEqual(data.top, { asked: 2, shown: 2, leftOutGroups: 1, leftOutRecords: 2 });
  assert.deepEqual(data.duplicateGroups.map((group) => group.rows.length), [4, 3]);
  // The counts are for the whole file.
  assert.equal(data.groups, 3);
  assert.equal(data.recordsInGroups, 9);
  const plain = JSON.parse(dedupe("audit", sample, "--json").out);
  assert.equal(Object.hasOwn(plain, "top"), false);
  assert.equal(plain.duplicateGroups.length, 7);
});

test("Markdown output and a saved report hold the largest groups and the line", (t) => {
  const file = sizesFile(t);
  const printed = dedupe("audit", file, "--top", "1", "--format", "markdown");
  assert.deepEqual(headings(printed), ["### Group 1. Strong match. 4 records"]);
  assert.match(printed.out, /Showing the 1 largest of 3 groups\. Left out: 2 groups with 5 records\./);
  const report = path.join(path.dirname(file), "audit.html");
  assert.equal(dedupe("audit", file, "--top", "2", "--report", report).code, 0);
  const html = fs.readFileSync(report, "utf8");
  assert.match(html, /<p>Showing the 2 largest of 3 groups\. Left out: 1 group with 2 records\.<\/p>/);
  assert.equal(html.split("<h3>").length - 1, 2);
});

test("--top with several files finds the largest group across them", () => {
  const result = dedupe("audit", sample, contacts, "--top", "2");
  assert.deepEqual(headings(result), ["Group 1. Strong match. 4 records", "Group 7. Needs review. 3 records"]);
  assert.match(result.out, /Showing the 2 largest of 11 groups\. Left out: 9 groups with 18 records\./);
});

test("a number at or above the group count shows every group, largest first", (t) => {
  const result = dedupe("audit", sizesFile(t), "--top", "50");
  assert.deepEqual(headings(result).map((line) => line.slice(0, 8)), ["Group 1.", "Group 3.", "Group 2."]);
  assert.match(result.out, /Showing all 3 groups, largest first\./);
  assert.doesNotMatch(result.out, /Left out/);
  assert.deepEqual(JSON.parse(dedupe("audit", sizesFile(t), "--top", "3", "--json").out).top, { asked: 3, shown: 3, leftOutGroups: 0, leftOutRecords: 0 });
});

test("--top is used in place of --limit, also a limit from a settings file", (t) => {
  const file = sizesFile(t);
  assert.equal(headings(dedupe("audit", file, "--top", "2", "--limit", "1")).length, 2);
  const config = path.join(path.dirname(file), "weekly.json");
  fs.writeFileSync(config, JSON.stringify({ limit: 1 }));
  assert.equal(headings(dedupe("audit", file, "--config", config, "--top", "3")).length, 3);
});

test("a file with no duplicates prints no line about --top", (t) => {
  const file = path.join(tempDir(t), "clean.csv");
  fs.writeFileSync(file, "Name,Email\nAcme,a@acme.example\nBolt,b@bolt.example\n");
  const result = dedupe("audit", file, "--top", "5");
  assert.equal(result.code, 0);
  assert.match(result.out, /No duplicates found\./);
  assert.doesNotMatch(result.out, /Showing/);
  assert.deepEqual(JSON.parse(dedupe("audit", file, "--top", "5", "--json").out).top, { asked: 5, shown: 0, leftOutGroups: 0, leftOutRecords: 0 });
});

test("a value that is not a whole number of 1 or more is refused before any file is read", () => {
  ["0", "-1", "2.5", "abc", "", "1e3", " 2"].forEach((value) => {
    const result = dedupe("audit", "no-such-file.csv", `--top=${value}`);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--top must be/, value);
    assert.equal(result.out, "", value);
  });
});

test("--top only works with audit, and cannot be set in a settings file", (t) => {
  ["check", "clean", "trend", "health", "explain", "init", "apply"].forEach((command) => {
    const result = dedupe(command, sample, "--top", "5");
    assert.equal(result.code, 2, command);
    assert.match(result.err, /--top does not work with/, command);
  });
  const config = path.join(tempDir(t), "weekly.json");
  fs.writeFileSync(config, JSON.stringify({ top: 5 }));
  assert.match(dedupe("audit", sample, "--config", config).err, /not allowed: "top"/);
});

test("a hostile cell in a group picked by --top is still escaped in Markdown", (t) => {
  const file = path.join(tempDir(t), "hostile.csv");
  fs.writeFileSync(file, 'Name,Email\n"<script>x</script> | # [a](http://evil.example)",a@acme.example\n"<script>x</script> | # [a](http://evil.example)",A@acme.example\n');
  const result = dedupe("audit", file, "--top", "1", "--format", "markdown");
  assert.doesNotMatch(result.out, /[<>]/);
  assert.doesNotMatch(result.out.replace(/\\[\s\S]/g, ""), /[`[\]*_~]/);
});

test("trend and check still number and limit their lists as before", () => {
  const earlier = path.join(__dirname, "..", "sample", "accounts-last-week.csv");
  const result = dedupe("trend", earlier, sample, "--limit", "1");
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.out, /largest/);
});
