const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const config = require("../lib/config.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-config-"));
  // Windows will not remove a folder while the process is still inside it.
  t.after(() => {
    if (!path.relative(dir, process.cwd()).startsWith("..")) process.chdir(os.tmpdir());
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function write(dir, name, value) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

test("--config loads saved choices", (t) => {
  const file = write(tempDir(t), "weekly.json", { keep: "newest", closeNames: true, limit: 1, email: "Billing Email", phone: 4 });
  const result = dedupe("audit", sample, "--config", file);
  assert.equal(result.code, 0);
  assert.match(result.out, /^Settings: .*weekly\.json/);
  assert.match(result.out, /Duplicate groups: 8 \(5 strong, 3 to review\)/);
  assert.match(result.out, /Showing 1 of 8 groups/);
  const data = JSON.parse(dedupe("audit", sample, "--config", file, "--json").out);
  assert.equal(data.keepRule, "newest");
  assert.equal(data.groups, 8);
});

test("command line options win over the settings file", (t) => {
  const file = write(tempDir(t), "weekly.json", { keep: "newest", limit: 1 });
  const result = dedupe("audit", sample, "--config", file, "--limit", "3", "--keep=oldest", "--json");
  assert.equal(JSON.parse(result.out).keepRule, "oldest");
  assert.match(dedupe("audit", sample, "--config", file, "--limit", "3").out, /Showing 3 of 7 groups/);
});

test("a settings file is never picked up on its own", (t) => {
  const dir = tempDir(t);
  ["dedupe.json", ".deduperc", "dedupe.config.json", "config.json"].forEach((name) => write(dir, name, { limit: 1 }));
  const before = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(before));
  const result = dedupe("audit", sample);
  assert.doesNotMatch(result.out, /Settings:/);
  assert.match(result.out, /Group 7\./);
});

test("a settings file cannot name a file or turn on force, so it cannot cause a write", (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, "written.csv");
  ["out", "removed", "report", "decisions", "config", "force"].forEach((key) => {
    const file = write(dir, `${key}.json`, { [key]: key === "force" ? true : target });
    const result = dedupe("audit", sample, "--config", file);
    assert.equal(result.code, 2, key);
    assert.match(result.err, /cannot be set in a settings file/, key);
  });
  // Spellings the command line uses are not keys either.
  ["--out", "Out", "bom", "json", "merge", "includePossible", "newOnly", "help"].forEach((key) => {
    const result = config.parse(JSON.stringify({ [key]: target }));
    assert.equal(result.ok, false, key);
  });
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith(".csv")), []);
});

test("no allowed key is a file path or force", () => {
  Object.keys(config.KEYS).forEach((key) => assert.doesNotMatch(key, /out|removed|report|decisions|config|force|file|path/i, key));
});

test("unknown keys and wrong value types are refused with a clear message", (t) => {
  const dir = tempDir(t);
  const cases = [
    [{ colour: "red" }, /key that is not allowed: "colour"/],
    [{ closeNames: "yes" }, /"closeNames" must be true or false/],
    [{ maxShared: "25" }, /"maxShared" must be a whole number/],
    [{ limit: 2.5 }, /"limit" must be a whole number/],
    [{ limit: -1 }, /"limit" must be a whole number/],
    [{ keep: 1 }, /"keep" must be text in quotes/],
    [{ email: true }, /"email" must be a column name/],
    [{ email: ["Email"] }, /"email" must be a column name/],
    [{ name: { a: 1 } }, /"name" must be a column name/],
    [{ phone: 0 }, /"phone" must be a column name/],
    [[1, 2], /must be a JSON object/],
    ["null", /must be a JSON object/],
    ["{ not json", /not valid JSON/],
  ];
  cases.forEach(([value, pattern], index) => {
    const result = dedupe("audit", sample, "--config", write(dir, `case-${index}.json`, value));
    assert.equal(result.code, 2);
    assert.match(result.err, pattern);
  });
  // A value of the right type still has to pass the normal checks.
  assert.match(dedupe("audit", sample, "--config", write(dir, "keep.json", { keep: "random" })).err, /complete, oldest or newest/);
  assert.match(dedupe("audit", sample, "--config", write(dir, "col.json", { email: "Nope" })).err, /No column called "Nope"/);
  assert.match(dedupe("audit", sample, "--config", path.join(dir, "missing.json")).err, /Cannot find/);
  assert.match(dedupe("audit", sample, "--config", "-").err, /cannot be read from standard input/);
});

test("a settings file over the size limit is refused", (t) => {
  const file = write(tempDir(t), "big.json", `{"keep":"oldest"${" ".repeat(config.MAX_CONFIG_BYTES)}}`);
  const result = dedupe("audit", sample, "--config", file);
  assert.equal(result.code, 2);
  assert.match(result.err, /too large for a settings file/);
  assert.equal(config.parse(" ".repeat(config.MAX_CONFIG_BYTES + 1)).ok, false);
});

test("keys such as __proto__ in a settings file have no effect", (t) => {
  const dir = tempDir(t);
  ['{"__proto__": {"force": true, "out": "x.csv"}}', '{"constructor": {"prototype": {"force": true}}}', '{"prototype": {"force": true}}', '{"toString": "x"}'].forEach(
    (text, index) => {
      const result = dedupe("audit", sample, "--config", write(dir, `p-${index}.json`, text));
      assert.equal(result.code, 2);
      assert.match(result.err, /not allowed/);
    },
  );
  assert.equal({}.force, undefined);
  assert.equal({}.out, undefined);
  const parsed = config.parse('{"keep": "oldest", "closeNames": false}');
  assert.equal(Object.getPrototypeOf(parsed.options), null);
  assert.deepEqual(Object.keys(parsed.options), ["keep"]);
});

test("the settings file cannot be the output", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "weekly.json", { limit: 1 });
  const result = dedupe("audit", sample, "--config", file, "--out", file, "--force");
  assert.equal(result.code, 2);
  assert.match(result.err, /is a file being read/);
  assert.equal(fs.readFileSync(file, "utf8"), '{"limit":1}');
});

test("--bom starts a saved file with a byte order mark, and the earlier name still works", (t) => {
  const dir = tempDir(t);
  ["--bom", "--excel"].forEach((flag, index) => {
    const out = path.join(dir, `clean-${index}.csv`);
    assert.equal(dedupe("clean", sample, "--out", out, flag).code, 0);
    assert.equal(fs.readFileSync(out, "utf8").charCodeAt(0), 0xfeff);
  });
  const plain = path.join(dir, "plain.csv");
  assert.equal(dedupe("clean", sample, "--out", plain).code, 0);
  assert.notEqual(fs.readFileSync(plain, "utf8").charCodeAt(0), 0xfeff);
});
