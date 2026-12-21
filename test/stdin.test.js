const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const root = path.join(__dirname, "..");
const sample = path.join(root, "sample", "accounts.csv");
const leads = path.join(root, "sample", "new-leads.csv");
const sampleBytes = fs.readFileSync(sample);

// stdin: the bytes to hand over as standard input, or null for "nothing piped".
function dedupe(stdin, ...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line), stdin: () => stdin });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-stdin-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("audit and health read standard input when the file is -", () => {
  const audit = dedupe(sampleBytes, "audit", "-");
  assert.equal(audit.code, 0);
  assert.match(audit.out, /File: standard input/);
  assert.match(audit.out, /Duplicate groups: 7 \(5 strong, 2 to review\)/);
  const health = dedupe(sampleBytes, "health", "-");
  assert.equal(health.code, 0);
  assert.match(health.out, /Billing Email\s+68\.0%/);
});

test("clean reads standard input and still writes only to --out", (t) => {
  const out = path.join(tempDir(t), "clean.csv");
  const result = dedupe(sampleBytes, "clean", "-", "--out", out);
  assert.equal(result.code, 0);
  assert.equal(csv.parse(fs.readFileSync(out, "utf8")).rows.length, 20);
});

test("either side of check can be standard input, but not both", () => {
  const second = dedupe(fs.readFileSync(leads), "check", sample, "-");
  assert.match(second.out, /Already in the CRM file: 4 \(50\.0%\)/);
  const first = dedupe(sampleBytes, "check", "-", leads);
  assert.match(first.out, /Already in the CRM file: 4 \(50\.0%\)/);
  const both = dedupe(sampleBytes, "check", "-", "-");
  assert.equal(both.code, 2);
  assert.match(both.err, /can be used for one file only/);
});

test("- with nothing piped in, or with too much, is refused clearly", () => {
  const none = dedupe(null, "audit", "-");
  assert.equal(none.code, 2);
  assert.match(none.err, /nothing was piped in/);
  const noReader = run(["audit", "-"], { out: () => {}, err: () => {} });
  assert.equal(noReader, 2);
  const huge = dedupe({ length: 200 * 1024 * 1024 + 1 }, "audit", "-");
  assert.equal(huge.code, 2);
  assert.match(huge.err, /standard input is over 200 MB/);
  assert.match(dedupe(Buffer.alloc(0), "audit", "-").err, /standard input: That file is empty/);
});

test("- is never accepted as a place to write", (t) => {
  const dir = tempDir(t);
  const result = dedupe(sampleBytes, "audit", "-", "--out", "-");
  assert.equal(result.code, 2);
  assert.match(result.err, /An output needs a file name/);
  assert.equal(fs.existsSync(path.join(dir, "-")), false);
});

test("the real program reads a pipe", () => {
  const result = spawnSync(process.execPath, [path.join(root, "bin", "dedupe.js"), "audit", "-", "--json"], { input: sampleBytes });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout.toString()).groups, 7);
});
