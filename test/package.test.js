// What would be published to npm: exactly the program, the samples and the
// documents. Nothing here reaches the network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run } = require("../lib/cli.js");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

// Every file the package is meant to hold, and nothing else.
const INTENDED = [
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "bin/dedupe.js",
  "lib/baseline.js",
  "lib/cli.js",
  "lib/config.js",
  "lib/csv.js",
  "lib/diff.js",
  "lib/health.js",
  "lib/init.js",
  "lib/keys.js",
  "lib/match.js",
  "lib/merge.js",
  "lib/plan.js",
  "lib/report.js",
  "lib/xlsx.js",
  "package.json",
  "sample/accounts-last-week.csv",
  "sample/accounts.csv",
  "sample/accounts.xlsx",
  "sample/contacts.csv",
  "sample/new-leads.csv",
];

// Every file under one entry of "files", with / between the parts on every system.
function filesUnder(entry) {
  const full = path.join(root, entry);
  if (!fs.statSync(full).isDirectory()) return [entry];
  return [].concat(...fs.readdirSync(full).sort().map((name) => filesUnder(entry + "/" + name)));
}

// What npm packs: the "files" entries, and the three it always adds.
function packed() {
  return [].concat(...pkg.files.map(filesUnder), ["package.json", "README.md", "LICENSE"]).sort();
}

test("the package holds exactly the intended files", () => {
  assert.deepEqual(packed(), INTENDED.slice().sort());
  INTENDED.forEach((file) => assert.ok(fs.statSync(path.join(root, file)).isFile(), file));
});

test("no tests, workflows, hidden files or saved outputs are in the package", () => {
  const files = packed();
  files.forEach((file) => {
    assert.doesNotMatch(file, /^(test|\.github|node_modules)\//, file);
    assert.doesNotMatch(file, /(^|\/)\./, file);
    assert.doesNotMatch(file, /\.(tgz|log|html|json\.bak)$/, file);
    if (!file.startsWith("lib/")) assert.doesNotMatch(file, /clean|removed|merge-map|groups|decisions|report|settings/i, file);
  });
  assert.equal(pkg.files.some((entry) => /^(test|\.github|\.|\*|\/)/.test(entry) || entry.includes("..")), false);
  // The sample folder holds the five sample files and no output of a trial run.
  assert.deepEqual(
    files.filter((file) => file.startsWith("sample/")),
    ["accounts-last-week.csv", "accounts.csv", "accounts.xlsx", "contacts.csv", "new-leads.csv"].map((name) => "sample/" + name),
  );
  // There is no ignore file that could change the list behind the "files" entry.
  assert.equal(fs.existsSync(path.join(root, ".npmignore")), false);
});

test("the package is set up to run as a command, with tests before a publish", () => {
  assert.equal(pkg.name, "crm-dedupe-cli");
  assert.deepEqual(pkg.bin, { dedupe: "bin/dedupe.js" });
  assert.match(fs.readFileSync(path.join(root, "bin", "dedupe.js"), "utf8"), /^#!\/usr\/bin\/env node\r?\n/);
  assert.equal(pkg.scripts.prepublishOnly, pkg.scripts.test);
  assert.equal(pkg.scripts.test, "node --test");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.engines.node, ">=20");
});

test("the version is the same in the package, the program and the change log", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const out = [];
  assert.equal(run(["--version"], { out: (line) => out.push(line), err: () => {} }), 0);
  assert.deepEqual(out, [pkg.version]);
  const log = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  const versions = Array.from(log.matchAll(/^## (\d+\.\d+\.\d+)/gm), (found) => found[1]);
  assert.equal(versions[0], pkg.version);
  ["0.4.1", "0.4.0", "0.3.0", "0.2.0", "0.1.0"].forEach((version) => assert.ok(versions.includes(version), version));
  // Newest first, each version once.
  assert.deepEqual(versions, Array.from(new Set(versions)));
  const number = (version) => version.split(".").reduce((sum, part) => sum * 1000 + Number(part), 0);
  assert.deepEqual(versions.slice().sort((a, b) => number(b) - number(a)), versions);
});

test("the README shows both ways to run it, and marks the npm one as not yet published", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(readme, /npx github:shenrydev\/dedupe-cli audit your-export\.csv/);
  assert.match(readme, /npx crm-dedupe-cli audit your-export\.csv/);
  const lines = readme.split(/\r?\n/);
  const at = lines.findIndex((line) => line.includes("npx crm-dedupe-cli"));
  // The words "once published" stand right before the first npm command.
  assert.match(lines.slice(Math.max(0, at - 4), at).join(" "), /once published/i);
});

test("npm would pack the same list", (t) => {
  // Asks the npm on this machine what it would pack. Nothing is packed, and
  // npm is told to stay offline. Skipped where npm is not installed.
  const env = Object.assign({}, process.env, { npm_config_offline: "true", npm_config_update_notifier: "false", npm_config_loglevel: "error" });
  const result = spawnSync("npm pack --dry-run --json", { cwd: root, env, shell: true, encoding: "utf8", timeout: 60000, windowsHide: true });
  if (result.error || result.status !== 0) return t.skip("npm is not available here");
  let listed;
  try {
    const text = result.stdout;
    listed = JSON.parse(text.slice(text.indexOf("[")))[0].files.map((file) => file.path.replace(/\\/g, "/")).sort();
  } catch {
    return t.skip("this npm did not print a file list");
  }
  assert.deepEqual(listed, INTENDED.slice().sort());
});
