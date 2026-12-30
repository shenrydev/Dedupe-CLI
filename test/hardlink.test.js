// A hard link is a second name for the same file. Writing to it would write
// over the file being read, so every output is checked for it.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-link-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Makes a hard link. Returns false where the file system or the account does
// not allow one, so the test can be skipped there.
function hardLink(from, to) {
  try {
    fs.linkSync(from, to);
    return true;
  } catch {
    return false;
  }
}

// True when this file system gives two names of one file the same file number.
function fileNumbersWork(a, b) {
  const first = fs.statSync(a, { bigint: true });
  const second = fs.statSync(b, { bigint: true });
  return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev;
}

// A folder with a copy of the sample and hard links to it under other names.
// Returns null, after marking the test skipped, where hard links cannot be used.
function linked(t, names) {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const links = {};
  for (const name of names) {
    links[name] = path.join(dir, name);
    if (!hardLink(input, links[name])) {
      t.skip("hard links cannot be made here");
      return null;
    }
    if (!fileNumbersWork(input, links[name])) {
      t.skip("this file system gives no usable file numbers");
      return null;
    }
  }
  return { dir, input, links, before: fs.readFileSync(input, "utf8") };
}

test("no output can be a hard link to the file being read, with or without --force", (t) => {
  const made = linked(t, ["link.csv", "link.md", "link.html", "link.json"]);
  if (!made) return;
  const { dir, input, links, before } = made;
  const other = (name) => path.join(dir, name);
  const runs = [
    ["clean", input, "--out", links["link.csv"]],
    ["clean", input, "--out", other("clean.csv"), "--removed", links["link.csv"]],
    ["clean", input, "--id", "1", "--out", other("clean.csv"), "--merge-map", links["link.csv"]],
    ["audit", input, "--out", links["link.csv"]],
    ["audit", input, "--id", "1", "--merge-map", links["link.csv"]],
    ["audit", input, "--report", links["link.md"]],
    ["audit", input, "--report", links["link.html"]],
    ["trend", sample, input, "--report", links["link.md"]],
    ["check", sample, input, "--out", links["link.csv"]],
    ["init", input, "--out", links["link.json"]],
  ];
  runs.forEach((argv) => {
    [[], ["--force"]].forEach((force) => {
      const result = dedupe(...argv, ...force);
      const label = argv.concat(force).filter((part) => part.startsWith("--") || part.length < 8).join(" ");
      assert.equal(result.code, 2, label);
      assert.match(result.err, /is a file being read\. Choose a different name/, label);
      assert.equal(fs.readFileSync(input, "utf8"), before, label);
    });
  });
  // The check comes before the first write, so no other output was written either.
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "link.csv", "link.html", "link.json", "link.md"]);
});

test("the input can be named by its hard link and the output by the first name", (t) => {
  const made = linked(t, ["link.csv"]);
  if (!made) return;
  const { input, links, before } = made;
  const result = dedupe("clean", links["link.csv"], "--out", input, "--force");
  assert.equal(result.code, 2);
  assert.match(result.err, /is a file being read/);
  assert.equal(fs.readFileSync(input, "utf8"), before);
});

test("no output can be a hard link to the settings file or the decisions file", (t) => {
  const dir = tempDir(t);
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, '{"limit": 3}');
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups).code, 0);
  const settingsLink = path.join(dir, "settings-link.csv");
  const groupsLink = path.join(dir, "groups-link.csv");
  if (!hardLink(settings, settingsLink) || !hardLink(groups, groupsLink)) return t.skip("hard links cannot be made here");
  if (!fileNumbersWork(settings, settingsLink)) return t.skip("this file system gives no usable file numbers");
  const before = [fs.readFileSync(settings, "utf8"), fs.readFileSync(groups, "utf8")];
  const onSettings = dedupe("audit", sample, "--config", settings, "--out", settingsLink, "--force");
  assert.equal(onSettings.code, 2);
  assert.match(onSettings.err, /is a file being read/);
  const onDecisions = dedupe("clean", sample, "--decisions", groups, "--out", groupsLink, "--force");
  assert.equal(onDecisions.code, 2);
  assert.match(onDecisions.err, /is a file being read/);
  assert.deepEqual([fs.readFileSync(settings, "utf8"), fs.readFileSync(groups, "utf8")], before);
});

test("two outputs cannot be two names of one file", (t) => {
  const dir = tempDir(t);
  const first = path.join(dir, "first.csv");
  const second = path.join(dir, "second.csv");
  fs.writeFileSync(first, "old");
  if (!hardLink(first, second)) return t.skip("hard links cannot be made here");
  if (!fileNumbersWork(first, second)) return t.skip("this file system gives no usable file numbers");
  const result = dedupe("clean", sample, "--out", first, "--removed", second, "--force");
  assert.equal(result.code, 2);
  assert.match(result.err, /is named for two outputs/);
  assert.equal(fs.readFileSync(first, "utf8"), "old");
});

test("a hard link to a file that is not being read can be replaced with --force", (t) => {
  const dir = tempDir(t);
  const old = path.join(dir, "old.csv");
  const link = path.join(dir, "old-link.csv");
  fs.writeFileSync(old, "old");
  if (!hardLink(old, link)) return t.skip("hard links cannot be made here");
  assert.equal(dedupe("clean", sample, "--out", link).code, 2);
  assert.equal(fs.readFileSync(old, "utf8"), "old");
  assert.equal(dedupe("clean", sample, "--out", link, "--force").code, 0);
  assert.match(fs.readFileSync(link, "utf8"), /^Account ID,/);
});

test("where the file system gives no file number, the path and link checks still hold", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");
  const other = path.join(dir, "other.csv");
  fs.writeFileSync(other, "old");
  // Stand in for a file system that reports 0 for every file number.
  const real = fs.statSync;
  fs.statSync = (file, options) => {
    const stat = real(file, options);
    if (options && options.bigint) Object.defineProperty(stat, "ino", { value: 0n });
    return stat;
  };
  t.after(() => {
    fs.statSync = real;
  });
  // Two different files that both report 0 are not taken for the same file.
  assert.equal(dedupe("clean", input, "--out", other, "--force").code, 0);
  // The same path is still refused, spelled another way too.
  const again = dedupe("clean", input, "--out", path.join(dir, ".", "accounts.csv"), "--force");
  assert.equal(again.code, 2);
  assert.match(again.err, /is a file being read/);
  let symlinked = true;
  const link = path.join(dir, "symlink.csv");
  try {
    fs.symlinkSync(input, link);
  } catch {
    symlinked = false;
  }
  if (symlinked) {
    const through = dedupe("clean", input, "--out", link, "--force");
    assert.equal(through.code, 2);
    assert.match(through.err, /is a file being read/);
  }
  assert.equal(fs.readFileSync(input, "utf8"), before);
});

test("the guard compares device and file number, and only reads them", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "lib", "cli.js"), "utf8");
  assert.match(code, /a\.ino !== 0n && a\.ino === b\.ino && a\.dev === b\.dev/);
  // One for an input, two in the guard, and two in the check that an output's
  // folder is there and that the output is not a folder. All five only read.
  assert.equal((code.match(/fs\.statSync\(/g) || []).length, 5);
  assert.equal((code.match(/fs\.accessSync\(/g) || []).length, 2);
  assert.doesNotMatch(code, /fs\.(link|symlink|unlink|rename)\w*\(/);
});
