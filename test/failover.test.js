// --fail-over <percent> makes audit exit with code 3 when the share of records
// in duplicate groups is above the given percent, so a scheduled job or a CI
// step can stop on a dirty export.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-failover-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The sample has 14 of 25 records in a duplicate group: 56%.

test("audit exits with code 3 when the share is over --fail-over, and says so", () => {
  const result = dedupe("audit", sample, "--fail-over", "50");
  assert.equal(result.code, 3);
  assert.equal(result.err, "");
  assert.match(result.out, /Over the limit: 56\.00% of records are in a duplicate group\. --fail-over allows 50%\./);
});

test("a share equal to or under --fail-over exits with code 0", () => {
  const equal = dedupe("audit", sample, "--fail-over", "56");
  assert.equal(equal.code, 0);
  assert.match(equal.out, /Within the limit: 56\.00% of records are in a duplicate group\. --fail-over allows 56%\./);
  assert.equal(dedupe("audit", sample, "--fail-over=56.5").code, 0);
  assert.equal(dedupe("audit", sample, "--fail-over", "100").code, 0);
  assert.equal(dedupe("audit", sample, "--fail-over", "55.9").code, 3);
});

test("--fail-over 0 fails on any duplicate and passes a file with none", (t) => {
  assert.equal(dedupe("audit", sample, "--fail-over", "0").code, 3);
  const file = path.join(tempDir(t), "clean.csv");
  fs.writeFileSync(file, "Name,Email\nAcme,a@acme.example\nBolt,b@bolt.example\n");
  const result = dedupe("audit", file, "--fail-over", "0");
  assert.equal(result.code, 0);
  assert.match(result.out, /Within the limit: 0\.00%/);
});

test("code 3 wins over code 1 from --fail-on-duplicates, and code 1 stays when under the limit", () => {
  assert.equal(dedupe("audit", sample, "--fail-over", "50", "--fail-on-duplicates").code, 3);
  assert.equal(dedupe("audit", sample, "--fail-over", "60", "--fail-on-duplicates").code, 1);
  assert.equal(dedupe("audit", sample, "--fail-on-duplicates").code, 1);
  assert.equal(dedupe("audit", sample).code, 0);
});

test("--json carries the limit and whether the share is over it", () => {
  const over = dedupe("audit", sample, "--fail-over", "2.5", "--json");
  assert.equal(over.code, 3);
  assert.deepEqual(JSON.parse(over.out).failOver, { percent: 2.5, over: true });
  const within = dedupe("audit", sample, "--fail-over", "80", "--json");
  assert.equal(within.code, 0);
  assert.deepEqual(JSON.parse(within.out).failOver, { percent: 80, over: false });
  assert.equal(Object.hasOwn(JSON.parse(dedupe("audit", sample, "--json").out), "failOver"), false);
});

test("Markdown output and a saved report show the limit in the summary", (t) => {
  const printed = dedupe("audit", sample, "--fail-over", "50", "--format", "markdown");
  assert.equal(printed.code, 3);
  assert.match(printed.out, /\| Share allowed by --fail-over \| 50% \(over the limit\) \|/);
  const file = path.join(tempDir(t), "audit.md");
  const saved = dedupe("audit", sample, "--fail-over", "60", "--report", file);
  assert.equal(saved.code, 0);
  assert.match(fs.readFileSync(file, "utf8"), /\| Share allowed by --fail-over \| 60% \(within the limit\) \|/);
});

test("the decisions file counts: skipped groups are not in the share", (t) => {
  const groups = path.join(tempDir(t), "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups).code, 0);
  const marked = fs
    .readFileSync(groups, "utf8")
    .split(/\r?\n/)
    .map((line, index) => (index === 0 || line === "" ? line : line.replace(/^((?:[^,"]|"[^"]*")*,){6}/, (lead) => lead + "not a duplicate")))
    .join("\n");
  fs.writeFileSync(groups, marked);
  const result = dedupe("audit", sample, "--decisions", groups, "--fail-over", "0");
  assert.equal(result.code, 0, result.out + result.err);
});

test("a value that is not a number from 0 to 100 is refused with code 2", () => {
  ["abc", "101", "100.5", "5%", "-1", "1e2", "", " ", "0x10", "1,5", "5.", ".5", "1000", "2.55555"].forEach((value) => {
    const result = dedupe("audit", sample, `--fail-over=${value}`);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--fail-over must be a number from 0 to 100/, value);
    assert.equal(result.out, "", value);
  });
  assert.match(dedupe("audit", sample, "--fail-over").err, /--fail-over needs a value/);
});

test("--fail-over only works with audit, and cannot be set in a settings file", (t) => {
  ["check", "clean", "trend", "health", "explain", "init", "apply"].forEach((command) => {
    const result = dedupe(command, sample, "--fail-over", "5");
    assert.equal(result.code, 2, command);
    assert.match(result.err, /--fail-over does not work with/, command);
  });
  const config = path.join(tempDir(t), "weekly.json");
  fs.writeFileSync(config, JSON.stringify({ failOver: 5 }));
  const result = dedupe("audit", sample, "--config", config);
  assert.equal(result.code, 2);
  assert.match(result.err, /not allowed: "failOver"/);
});

test("the help text documents the option and exit code 3", () => {
  const help = dedupe("--help").out;
  assert.match(help, /--fail-over <percent>/);
  assert.match(help, /3 the share of records in duplicate groups is over --fail-over/);
});
