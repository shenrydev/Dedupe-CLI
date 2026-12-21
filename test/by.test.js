const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");

const contacts = path.join(__dirname, "..", "sample", "contacts.csv");
const accounts = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function write(t, name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-by-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("--by counts records and duplicates for each value, most duplicates first", () => {
  const result = dedupe("audit", contacts, "--by", "owner");
  assert.equal(result.code, 0);
  assert.match(result.out, /Duplicates by Owner/);
  const lines = result.out.split("\n");
  const start = lines.findIndex((line) => line === "Duplicates by Owner");
  assert.match(lines[start + 2], /Priya Raman\s+5\s+5\s+100\.0%/);
  assert.match(lines[start + 3], /Wen Zhao\s+4\s+2\s+50\.0%/);
  assert.match(lines[start + 4], /Tomas Lindqvist\s+3\s+1\s+33\.3%/);
});

test("--by is in the JSON output with every value", () => {
  const data = JSON.parse(dedupe("audit", contacts, "--by", "Lead Source", "--json").out);
  assert.equal(data.by.column, "Lead Source");
  assert.equal(data.by.values.reduce((sum, entry) => sum + entry.records, 0), 12);
  assert.equal(data.by.values.reduce((sum, entry) => sum + entry.inGroups, 0), data.recordsInGroups);
  for (let i = 1; i < data.by.values.length; i++) assert.ok(data.by.values[i - 1].inGroups >= data.by.values[i].inGroups);
  assert.deepEqual(Object.keys(data.by.values[0]), ["value", "records", "inGroups", "share"]);
  assert.equal(JSON.parse(dedupe("audit", contacts, "--json").out).by, undefined);
});

test("--by prints the top 20 values and says how many more there are", (t) => {
  const rows = ["Name,Email,Owner"];
  for (let i = 0; i < 30; i++) rows.push(`Company ${i},person${i}@company${i}.example,Owner ${String(i).padStart(2, "0")}`);
  rows.push("Company 0 Inc,person0@company0.example,Owner 29", "Other,,", "Another,,  ");
  const result = dedupe("audit", write(t, "owners.csv", rows.join("\n") + "\n"), "--by", "3");
  const lines = result.out.split("\n");
  const start = lines.findIndex((line) => line === "Duplicates by Owner");
  // Owner 29 has two records, one in a group. It sorts above Owner 00, which has one of one.
  assert.match(lines[start + 2], /Owner 29\s+2\s+1\s+50\.0%/);
  assert.match(lines[start + 3], /Owner 00\s+1\s+1\s+100\.0%/);
  assert.match(lines[start + 4], /\(empty\)\s+2\s+0\s+0\.0%/);
  assert.match(lines[start + 22], /And 11 more values\. Use --json to get them all\./);
  assert.equal(lines.filter((line) => /^\s+Owner \d\d\s/.test(line)).length, 19);
});

test("--by needs a real column and only works on audit", () => {
  const missing = dedupe("audit", accounts, "--by", "Owner");
  assert.equal(missing.code, 2);
  assert.match(missing.err, /--by: no column called "Owner"/);
  assert.match(dedupe("health", accounts, "--by", "City").err, /--by does not work with "health"/);
});

test("values printed by --by are cleaned for the terminal", (t) => {
  const file = write(t, "hostile.csv", "Name,Email,Owner\nAcme,a@acme.example,Eve\u001b[2J\u202e\nAcme,a@acme.example,Eve\u001b[2J\u202e\n");
  const result = dedupe("audit", file, "--by", "Owner");
  assert.doesNotMatch(result.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
});
