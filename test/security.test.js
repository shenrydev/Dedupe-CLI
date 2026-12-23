// Guards the promises in SECURITY.md so a later change cannot quietly break them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run, show } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const sources = ["bin/dedupe.js"].concat(fs.readdirSync(path.join(root, "lib")).map((name) => "lib/" + name));
const sample = path.join(root, "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-sec-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("there are no dependencies and no install scripts", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
  // The tests, and the same tests again before the maintainer publishes.
  // npm runs neither when the package is installed.
  assert.deepEqual(pkg.scripts, { test: "node --test", prepublishOnly: "node --test" });
  assert.equal(fs.existsSync(path.join(root, "package-lock.json")), false);
});

test("the published package holds only the program, the samples and the documents", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(pkg.files, ["bin", "lib", "sample", "SECURITY.md", "CHANGELOG.md"]);
  assert.deepEqual(pkg.bin, { dedupe: "bin/dedupe.js" });
  assert.equal(pkg.engines.node, ">=20");
  assert.match(pkg.repository.url, /^git\+https:\/\/github\.com\//);
  assert.equal(pkg.main, undefined);
  assert.equal(pkg.publishConfig, undefined);
  // No script that npm would run on install, or when packing.
  ["preinstall", "install", "postinstall", "prepare", "prepublish", "prepack", "postpack", "preuninstall", "uninstall", "postuninstall"].forEach((name) =>
    assert.equal(pkg.scripts[name], undefined, name),
  );
  // Every file in lib is one the security document lists.
  const security = read("SECURITY.md");
  sources.forEach((file) => assert.ok(security.includes("`" + file + "`"), `SECURITY.md does not list ${file}`));
});

test("the code only loads the file system and path modules, zlib for .xlsx, and its own files", () => {
  const allowed = new Set(["node:fs", "node:path"]);
  sources.forEach((file) => {
    const code = read(file);
    for (const found of code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
      const name = found[1];
      // zlib unpacks the parts of an .xlsx file in memory. Only the .xlsx
      // reader may load it, and that reader may load nothing else.
      const zlibInReader = file === "lib/xlsx.js" && name === "node:zlib";
      assert.ok(zlibInReader || (file !== "lib/xlsx.js" && (allowed.has(name) || name.startsWith("./") || name.startsWith("../"))), `${file} loads ${name}`);
    }
    assert.doesNotMatch(code, /require\(\s*[^"'\s]/, `${file} loads a module by a computed name`);
    assert.doesNotMatch(code, /\bimport\s*\(/, `${file} uses dynamic import`);
  });
});

test("the code cannot reach the network, run programs, or run text as code", () => {
  const banned = [
    /\bfetch\s*\(/,
    /XMLHttpRequest|WebSocket/,
    /node:(http|https|http2|net|tls|dgram|dns|child_process|worker_threads|vm|cluster)/,
    /["'](http|https|http2|net|tls|dgram|dns|child_process|worker_threads|vm|cluster)["']/,
    /\beval\s*\(/,
    /new\s+Function\b/,
    /process\.env/,
    /process\.binding|process\.dlopen/,
  ];
  sources.forEach((file) => {
    const code = read(file);
    banned.forEach((pattern) => assert.doesNotMatch(code, pattern, `${file} matches ${pattern}`));
  });
});

test("the only file writes go through one guarded function", () => {
  sources.forEach((file) => {
    const code = read(file);
    const writes = code.match(/fs\.(writeFile|appendFile|rm|unlink|rename|copyFile|mkdir|chmod|symlink|truncate|createWriteStream)\w*/g) || [];
    if (file === "lib/cli.js") assert.deepEqual(writes, ["fs.writeFileSync", "fs.chmodSync"]);
    else assert.deepEqual(writes, [], `${file} writes to disk`);
  });
});

test("an output file never replaces the input or an existing file by accident", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");

  const onInput = dedupe("clean", input, "--out", input, "--force");
  assert.equal(onInput.code, 2);
  assert.match(onInput.err, /is a file being read/);
  const link = path.join(dir, "link.csv");
  fs.symlinkSync(input, link);
  assert.equal(dedupe("clean", input, "--out", link, "--force").code, 2);
  assert.equal(fs.readFileSync(input, "utf8"), before);

  const existing = path.join(dir, "existing.csv");
  fs.writeFileSync(existing, "keep me");
  const blocked = dedupe("audit", input, "--out", existing);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /already exists\. Use --force/);
  assert.equal(fs.readFileSync(existing, "utf8"), "keep me");
  assert.equal(dedupe("audit", input, "--out", existing, "--force").code, 0);
});

test("saved files can be read only by their owner", { skip: process.platform === "win32" }, (t) => {
  const out = path.join(tempDir(t), "groups.csv");
  dedupe("audit", sample, "--out", out);
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
});

test("terminal control characters in a file are never printed", (t) => {
  const esc = "\u001b";
  const hostile = [
    "Name,Email",
    `Acme${esc}[2J${esc}[31m,a@acme.example`,
    `Acme\u0007\u202e,A@acme.example`,
    `Bolt${esc}]0;owned\u0007,b@bolt.example`,
  ].join("\n");
  const file = path.join(tempDir(t), "hostile.csv");
  fs.writeFileSync(file, hostile);
  ["audit", "health"].forEach((command) => {
    const result = dedupe(command, file, "--limit", "50");
    assert.equal(result.code, 0);
    assert.doesNotMatch(result.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  });
  const badHeader = path.join(path.dirname(file), "header.csv");
  fs.writeFileSync(badHeader, `Na${esc}[31mme,Email\nAcme,a@acme.example\nAcme,a@acme.example\n`);
  const result = dedupe("audit", badHeader, "--email", `no${esc}[31mpe`);
  assert.doesNotMatch(result.out + result.err, /\u001b/);
  assert.equal(show(`a${esc}[31mb\u202ec`), "a [31mb c");
});

test("the newer commands and options never print terminal control characters either", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const text = [
    `Na${esc}[31mme,Email,Ow${esc}[2Jner,Street,Zip`,
    `Acme${esc}[2J${esc}[31m,a@acme.example,Eve${esc}]0;owned\u0007,1 Main${esc}[5m St,33912`,
    `Acme\u0007\u202e,A@acme.example,Eve\u2066,1 Main Street${esc}[0m,33912`,
    `Bolt${esc}[1m,b@bolt.example,Mal\u009b31m,,`,
  ].join("\n");
  // Windows refuses control characters in a file name, so the name is plain there.
  const first = path.join(dir, process.platform === "win32" ? "one.csv" : `one${esc}[31m.csv`);
  const second = path.join(dir, "two.csv");
  fs.writeFileSync(first, text);
  fs.writeFileSync(second, text.replace("Bolt", "Cog"));
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ [`bad${esc}[31mkey`]: 1 }));
  const runs = [
    ["audit", first, second, "--by", "3", "--limit", "50"],
    ["audit", first, "--by", "3", "--address", "4", "--postal", "5"],
    ["trend", first, second, "--limit", "50"],
    ["clean", first, "--out", path.join(dir, "clean.csv"), "--merge"],
    ["audit", first, "--config", settings],
    ["audit", first, "--id", `no${esc}[31mpe`],
    ["audit", first, "--sheet", `no${esc}[31mpe`, "--decisions", second],
  ];
  runs.forEach((argv, index) => {
    const result = dedupe(...argv);
    // The first four run to the end. The rest stop on a mistake that names text from the command line or a file.
    assert.equal(result.code, index < 4 ? 0 : 2, String(index));
    assert.doesNotMatch(result.out + result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/, String(index));
  });
});

test("formula-like cells are made safe in every saved file", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "formula.csv");
  fs.writeFileSync(
    file,
    'Name,Email\n"=HYPERLINK(""http://evil.example"",""x"")",a@acme.example\n+cmd,A@acme.example\n@sum,b@bolt.example\n-1+1,c@cog.example\n',
  );
  const groups = path.join(dir, "groups.csv");
  const cleaned = path.join(dir, "clean.csv");
  dedupe("audit", file, "--out", groups);
  dedupe("clean", file, "--out", cleaned);
  [groups, cleaned].forEach((saved) => {
    const parsed = csv.parse(fs.readFileSync(saved, "utf8"));
    parsed.rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/)));
  });
});

test("files that are not text, or are too large to be a CRM export, are refused", (t) => {
  const dir = tempDir(t);
  const binary = path.join(dir, "binary.csv");
  fs.writeFileSync(binary, Buffer.from([0x4e, 0x61, 0x6d, 0x65, 0x00, 0x01, 0x02, 0x0a, 0x41, 0x0a]));
  assert.equal(dedupe("audit", binary).code, 2);
  const huge = path.join(dir, "huge.csv");
  const handle = fs.openSync(huge, "w");
  fs.ftruncateSync(handle, 200 * 1024 * 1024 + 1);
  fs.closeSync(handle);
  const result = dedupe("audit", huge);
  assert.equal(result.code, 2);
  assert.match(result.err, /over 200 MB/);
});

test("option names cannot reach built-in object properties", () => {
  ["--__proto__", "--constructor", "--toString", "--hasOwnProperty"].forEach((name) => {
    const result = dedupe("audit", sample, name, "x");
    assert.equal(result.code, 2);
    assert.match(result.err, /Unknown option/);
  });
  assert.equal(dedupe("constructor", sample).code, 2);
  assert.equal(dedupe("__proto__", sample).code, 2);
});

test("a settings file is read only when named, and can never name a file or turn on --force", (t) => {
  const config = require("../lib/config.js");
  const dir = tempDir(t);
  const target = path.join(dir, "should-not-exist.csv");
  ["out", "removed", "report", "decisions", "config"].forEach((key) => {
    assert.equal(config.parse(JSON.stringify({ [key]: target })).ok, false, key);
  });
  assert.equal(config.parse('{"force": true}').ok, false);
  assert.equal(config.parse('{"__proto__": {"force": true}}').ok, false);
  Object.keys(config.KEYS).forEach((key) => assert.doesNotMatch(key, /out|removed|report|decisions|config|force|file|path/i, key));
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ out: target, force: true }));
  assert.equal(dedupe("audit", sample, "--config", settings).code, 2);
  assert.equal(fs.existsSync(target), false);
  // Only the code that handles --config may mention it, and only cli.js opens files.
  sources.forEach((file) => {
    if (file === "lib/cli.js" || file === "bin/dedupe.js") return;
    assert.doesNotMatch(read(file), /fs\.\w+\(|require\(\s*["']node:fs["']\s*\)/, `${file} opens files`);
  });
});

test("a saved report holds no script, loads nothing, and escapes everything from the file", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "hostile.csv");
  fs.writeFileSync(
    file,
    'Name,Email,"<script>h()</script>"\n"<script>alert(1)</script>",a@acme.example,"<img src=x onerror=a()>"\n"\"\'><svg onload=a()>",A@acme.example,"<a href=javascript:a()>"\n',
  );
  const page = path.join(dir, "report.html");
  const notes = path.join(dir, "report.md");
  assert.equal(dedupe("audit", file, "--by", "3", "--report", page).code, 0);
  assert.equal(dedupe("audit", file, "--by", "3", "--report", notes).code, 0);
  const html = fs.readFileSync(page, "utf8");
  assert.doesNotMatch(html, /<script|<img|<svg|<a\s|<link|<iframe|<object|<embed|<base|<form|@import|url\(/i);
  // No tag in the page carries a link, a source or an event handler.
  (html.match(/<[^>]*>/g) || []).forEach((tag) => assert.doesNotMatch(tag, /\s(src|href|action|on\w+)\s*=/i, tag));
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(fs.readFileSync(notes, "utf8"), /[<>]/);
  assert.equal(dedupe("audit", file, "--report", path.join(dir, "report.js")).code, 2);
  // The report code itself contains no script tag and no link to load.
  const code = read("lib/report.js");
  assert.doesNotMatch(code, /<script|https?:\/\/|<link|<img/i);
});

test("the .xlsx reader unpacks in memory only, within fixed limits, and uses zlib for nothing but inflating", () => {
  const xlsx = require("../lib/xlsx.js");
  const code = read("lib/xlsx.js");
  // It cannot touch the disk: it loads no file system or path module.
  assert.deepEqual(Array.from(code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g), (found) => found[1]), ["node:zlib"]);
  assert.doesNotMatch(code, /\bfs\.\w|\bpath\.\w|\bprocess\.\w/);
  // The only zlib call is the one that inflates into memory with a size cap.
  assert.deepEqual(code.match(/zlib\.\w+/g), ["zlib.inflateRawSync"]);
  assert.match(code, /zlib\.inflateRawSync\(packed, \{ maxOutputLength:/);
  assert.ok(xlsx.LIMITS.maxEntries <= 2000);
  assert.ok(xlsx.LIMITS.maxUnpackedBytes <= 400 * 1024 * 1024);
  assert.ok(xlsx.LIMITS.maxCells <= 50 * 1000 * 1000);
  assert.ok(Object.isFrozen(xlsx.LIMITS));
  assert.match(code, /<!DOCTYPE\|<!ENTITY/);
  // Garbage that starts like a zip is refused, not thrown on.
  const junk = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 0x41)]);
  assert.equal(xlsx.read(junk).ok, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-sec-"));
  try {
    const file = path.join(dir, "junk.xlsx");
    fs.writeFileSync(file, junk);
    assert.equal(dedupe("audit", file).code, 2);
    assert.deepEqual(fs.readdirSync(dir), ["junk.xlsx"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the sample files use only reserved example domains and phone numbers", () => {
  const names = fs.readdirSync(path.join(root, "sample")).filter((name) => name.endsWith(".csv"));
  assert.ok(names.includes("accounts.csv") && names.includes("new-leads.csv"));
  names.forEach((name) => {
    const text = read("sample/" + name);
    (text.match(/[a-z0-9.-]+\.[a-z]{2,}/gi) || [])
      .filter((value) => /\.[a-z]{2,}$/i.test(value) && !/\.csv$/i.test(value))
      .forEach((domain) => assert.match(domain, /\.example$/i, domain));
    (text.match(/555[-. ]?\d{3}[-. ]?\d{4}/g) || []).forEach((phone) =>
      assert.match(phone.replace(/\D/g, ""), /^55501\d{5}$/, phone),
    );
  });
});

test("the test workflow is read only and pinned to a commit", () => {
  const workflow = read(".github/workflows/test.yml");
  assert.match(workflow, /permissions:\s*\n\s*contents: read/);
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(workflow, /persist-credentials: false/);
});

test("the merge map is checked and written like every other output", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");
  const out = path.join(dir, "clean.csv");
  const map = path.join(dir, "map.csv");

  // Never over a file being read, also through a link, also with --force.
  const link = path.join(dir, "link.csv");
  fs.symlinkSync(input, link);
  [input, link].forEach((target) => {
    const result = dedupe("clean", input, "--id", "1", "--out", out, "--merge-map", target, "--force");
    assert.equal(result.code, 2);
    assert.match(result.err, /is a file being read/);
  });
  assert.equal(dedupe("audit", input, "--id", "1", "--merge-map", input, "--force").code, 2);
  assert.equal(fs.readFileSync(input, "utf8"), before);

  // Never the same file as another output, and never standard output.
  assert.match(dedupe("clean", input, "--id", "1", "--out", out, "--merge-map", out).err, /named for two outputs/);
  assert.match(dedupe("clean", input, "--id", "1", "--out", out, "--removed", map, "--merge-map", map).err, /named for two outputs/);
  assert.match(dedupe("audit", input, "--id", "1", "--report", path.join(dir, "r.md"), "--merge-map", path.join(dir, "r.md")).err, /named for two outputs/);
  assert.match(dedupe("clean", input, "--id", "1", "--out", out, "--merge-map", "-").err, /An output needs a file name/);

  // An existing file is not replaced without --force, and the check comes
  // before the first write, so the cleaned copy is not written either.
  fs.writeFileSync(map, "keep me");
  const blocked = dedupe("clean", input, "--id", "1", "--out", out, "--merge-map", map);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /map\.csv already exists\. Use --force/);
  assert.equal(fs.readFileSync(map, "utf8"), "keep me");
  assert.equal(fs.existsSync(out), false);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", input, "--id", "1", "--out", groups, "--merge-map", map).code, 2);
  assert.equal(fs.existsSync(groups), false);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "link.csv", "map.csv"]);

  assert.equal(dedupe("clean", input, "--id", "1", "--out", out, "--merge-map", map, "--force").code, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(map).mode & 0o777, 0o600);
  // A settings file cannot name it.
  assert.equal(require("../lib/config.js").parse(JSON.stringify({ mergeMap: map })).ok, false);
});

test("a merge map makes formula-like IDs safe and prints no control characters", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const file = path.join(dir, "ids.csv");
  fs.writeFileSync(
    file,
    [
      "ID,Name,Email",
      '"=HYPERLINK(""http://evil.example"",""x"")",Acme,a@acme.example',
      "+cmd,Acme Inc,a@acme.example",
      "@sum,Bolt,b@bolt.example",
      `-2+3${esc}[31m,Bolt Inc,b@bolt.example`,
    ].join("\n"),
  );
  const map = path.join(dir, process.platform === "win32" ? "map.csv" : `map${esc}[2J.csv`);
  const result = dedupe("audit", file, "--id", "ID", "--merge-map", map);
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.out + result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  const parsed = csv.parse(fs.readFileSync(map, "utf8"));
  assert.equal(parsed.rows.length, 2);
  parsed.rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/)));
  const cleaned = dedupe("clean", file, "--id", "ID", "--out", path.join(dir, "clean.csv"), "--merge-map", map, "--force");
  assert.equal(cleaned.code, 0);
  assert.doesNotMatch(cleaned.out + cleaned.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
});

test("keep rules are read from fixed lists and cannot reach built-in object properties", (t) => {
  const config = require("../lib/config.js");
  const merge = require("../lib/merge.js");
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  // A rule name is looked up in a frozen list with Object.hasOwn.
  assert.ok(Object.isFrozen(merge.PREFER_RULES));
  assert.match(read("lib/merge.js"), /Object\.hasOwn\(PREFER_RULES, rule\)/);
  ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"].forEach((name) => {
    assert.equal(merge.ruleNamed(name), "", name);
    assert.equal(merge.parsePrefer(`Phone=${name}`).ok, false, name);
    assert.equal(config.parse(JSON.stringify({ prefer: { Phone: name } })).ok, false, name);
    // As a column name it is only text to look for among the headers.
    const result = dedupe("clean", sample, "--out", out, "--merge", "--prefer", `${name}=longest`);
    assert.equal(result.code, 2, name);
    assert.match(result.err, /--prefer: no column called/);
  });
  const parsed = config.parse('{"prefer": {"__proto__": "longest", "constructor": "kept"}}');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.options.prefer, ["__proto__=longest", "constructor=kept"]);
  assert.equal({}.longest, undefined);
  assert.equal(Object.getPrototypeOf(parsed.options), null);
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, '{"prefer": {"__proto__": "longest"}}');
  assert.match(dedupe("clean", sample, "--out", out, "--merge", "--config", settings).err, /--prefer: no column called "__proto__"/);
  // Keep rules cannot name a file, and a refused run writes nothing.
  assert.equal(config.parse(JSON.stringify({ prefer: { out: out } })).ok, false);
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
  // The record ID column is never given a rule.
  assert.equal(dedupe("clean", sample, "--out", out, "--merge", "--id", "1", "--prefer", "1=longest").code, 2);
  assert.equal(fs.existsSync(out), false);
});

test("keep rules print no control characters and keep saved cells safe", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const file = path.join(dir, "hostile.csv");
  fs.writeFileSync(
    file,
    [`Name,Email,No${esc}[31mte,Created`, "Acme,a@acme.example,x,2020-01-01", `Acme,a@acme.example,=cmd${esc}[2J|calc\u202e,2021-01-01`, "Acme,a@acme.example,+1+1,2022-01-01"].join("\n"),
  );
  const clean = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("clean", file, "--out", out, "--removed", removed, "--merge", "--prefer", "3=longest");
  assert.equal(result.code, 0);
  assert.match(result.out, /Keep rules: No \[31mte longest/);
  assert.doesNotMatch(result.out + result.err, clean);
  [out, removed].forEach((saved) => {
    csv.parse(fs.readFileSync(saved, "utf8")).rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/)));
  });
  // Mistakes that name text from the command line are cleaned too.
  [`Na${esc}[31mme=longest`, `3=lon${esc}[31mgest`, `${esc}[2J`, `3=longest`].forEach((entry, index) => {
    const bad = dedupe("clean", file, "--out", path.join(dir, "x.csv"), "--merge", "--prefer", entry, "--prefer", "3=kept");
    assert.equal(bad.code, 2, String(index));
    assert.doesNotMatch(bad.out + bad.err, clean, String(index));
  });
});

test("init writes only with --out, through the guarded writer, and never a file path", (t) => {
  const config = require("../lib/config.js");
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");
  const cwd = fs.readdirSync(process.cwd());

  // Without --out nothing is written, whatever else is typed.
  assert.equal(dedupe("init", input).code, 0);
  assert.equal(dedupe("init", input, "--force", "--json", "--removed", path.join(dir, "removed.json")).code, 0);
  assert.deepEqual(fs.readdirSync(dir), ["accounts.csv"]);
  assert.deepEqual(fs.readdirSync(process.cwd()), cwd);

  // Never over the file being read, also through a link and with --force. Never over the settings file in use.
  const link = path.join(dir, "link.json");
  fs.symlinkSync(input, link);
  const onInput = dedupe("init", input, "--out", link, "--force");
  assert.equal(onInput.code, 2);
  assert.match(onInput.err, /is a file being read/);
  assert.equal(fs.readFileSync(input, "utf8"), before);
  const settings = path.join(dir, "settings.json");
  assert.equal(dedupe("init", input, "--out", settings).code, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(settings).mode & 0o777, 0o600);
  const saved = fs.readFileSync(settings, "utf8");
  assert.match(dedupe("init", input, "--config", settings, "--out", settings, "--force").err, /is a file being read/);
  assert.match(dedupe("init", input, "--out", "-").err, /ends in \.json/);

  // An existing file is not replaced without --force.
  const again = dedupe("init", input, "--out", settings);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists\. Use --force/);
  assert.equal(fs.readFileSync(settings, "utf8"), saved);
  assert.equal(dedupe("init", input, "--out", settings, "--force").code, 0);

  // The file holds only keys a settings file may hold, and none of them can name a file.
  const parsed = config.parse(saved);
  assert.equal(parsed.ok, true);
  Object.keys(JSON.parse(saved)).forEach((key) => {
    assert.ok(Object.hasOwn(config.KEYS, key), key);
    assert.doesNotMatch(key, /out|removed|report|decisions|config|force|file|path|map/i, key);
  });
  // The settings are built by code that cannot open a file, and written by the one writer.
  assert.doesNotMatch(read("lib/init.js"), /\bfs\b|node:fs|node:path|process\./);
  assert.equal((read("lib/cli.js").match(/fs\.writeFileSync/g) || []).length, 1);
});

test("init prints no control characters, and a hostile header is only ever a column name", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const file = path.join(dir, process.platform === "win32" ? "hostile.csv" : `ho${esc}[31mstile.csv`);
  fs.writeFileSync(
    file,
    [
      `I${esc}[2JD,Na${esc}[31mme,Em\u202eail,__proto__,"../../etc/passwd",Crea${esc}]0;x\u0007ted,=cmd|calc`,
      `1${esc}[1m,Acme\u009b31m,a@acme.example,p,q,soon${esc}[5m,x`,
      "2,Acme,a@acme.example,r,s,later,y",
      "3,Acme,a@acme.example,t,u,never,z",
      "4,Acme,b@bolt.example,v,w,,",
    ].join("\n"),
  );
  const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  const settings = path.join(dir, "settings.json");
  // Headers like these are not guessed, so the columns are named by position.
  const result = dedupe("init", file, "--name", "2", "--email", "3", "--date-column", "6", "--id", "1", "--out", settings);
  assert.equal(result.code, 0);
  assert.match(result.out, /Doubtful guesses\n/);
  assert.match(result.out, /"name": "Na\\u001b\[31mme"/);
  assert.doesNotMatch(result.out + result.err, control);
  assert.doesNotMatch(dedupe("init", file, "--id", `no${esc}[31mpe`).err, control);
  // Nothing was written but the one file that was named.
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(file), "settings.json"].sort());
  // The saved file is plain JSON whose values are headers. Read back, it has no effect beyond choosing columns.
  const saved = JSON.parse(fs.readFileSync(settings, "utf8"));
  assert.equal(Object.getPrototypeOf(saved), Object.prototype);
  assert.equal({}.name, undefined);
  assert.equal(saved.name, `Na${esc}[31mme`);
  assert.equal(saved.id, `I${esc}[2JD`);
  const back = dedupe("audit", file, "--config", settings, "--json");
  assert.equal(back.code, 0);
  assert.equal(JSON.parse(back.out).groups, 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(file), "settings.json"].sort());
});

test("apply writes only through the guarded writer, never over a file it reads", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const reviewed = path.join(dir, "reviewed.csv");
  assert.equal(dedupe("audit", input, "--id", "1", "--out", reviewed).code, 0);
  // Mark every group merge.
  const saved = csv.parse(fs.readFileSync(reviewed, "utf8"));
  const decision = saved.headers.indexOf("Decision");
  saved.rows.forEach((row) => (row[decision] = "merge"));
  fs.writeFileSync(reviewed, csv.serialize([saved.headers].concat(saved.rows)));
  const before = [fs.readFileSync(input, "utf8"), fs.readFileSync(reviewed, "utf8")];
  const out = path.join(dir, "clean.csv");
  const base = ["apply", input, "--decisions", reviewed, "--id", "1"];

  // No output can be the export or the decisions file, also with --force and through a link.
  const link = path.join(dir, "link.csv");
  fs.symlinkSync(reviewed, link);
  [input, reviewed, link].forEach((target) => {
    [["--out", target], ["--out", out, "--removed", target], ["--out", out, "--merge-map", target]].forEach((outputs) => {
      const result = dedupe(...base, ...outputs, "--force");
      assert.equal(result.code, 2);
      assert.match(result.err, /is a file being read/);
    });
  });
  assert.match(dedupe(...base, "--out", out, "--removed", out).err, /named for two outputs/);
  assert.match(dedupe(...base, "--out", "-").err, /An output needs a file name/);
  assert.deepEqual([fs.readFileSync(input, "utf8"), fs.readFileSync(reviewed, "utf8")], before);

  // An existing file is not replaced without --force, and nothing else is written first.
  const removed = path.join(dir, "removed.csv");
  fs.writeFileSync(removed, "keep me");
  const blocked = dedupe(...base, "--out", out, "--removed", removed);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /removed\.csv already exists\. Use --force/);
  assert.equal(fs.readFileSync(removed, "utf8"), "keep me");
  assert.equal(fs.existsSync(out), false);

  const map = path.join(dir, "map.csv");
  assert.equal(dedupe(...base, "--out", out, "--removed", removed, "--merge-map", map, "--force").code, 0);
  if (process.platform !== "win32") {
    [out, removed, map].forEach((file) => assert.equal(fs.statSync(file).mode & 0o777, 0o600, file));
  }
  assert.deepEqual([fs.readFileSync(input, "utf8"), fs.readFileSync(reviewed, "utf8")], before);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "clean.csv", "link.csv", "map.csv", "removed.csv", "reviewed.csv"]);
  // A settings file still cannot name the decisions file or an output.
  const config = require("../lib/config.js");
  ["decisions", "out", "removed", "mergeMap"].forEach((key) => assert.equal(config.parse(JSON.stringify({ [key]: out })).ok, false, key));
});

test("apply prints no control characters and keeps saved cells safe", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
  // Windows refuses control characters in a file name, so the names are plain there.
  const plain = process.platform === "win32";
  const file = path.join(dir, plain ? "hostile.csv" : `ho${esc}[31mstile.csv`);
  fs.writeFileSync(
    file,
    [
      `ID,Na${esc}[31mme,Email,No${esc}[2Jte`,
      `=1+1,Acme${esc}[2J,a@acme.example,=cmd|calc`,
      `+cmd,Acme\u202e Inc,a@acme.example,@sum${esc}[5m`,
      "@x,Bolt,b@bolt.example,-1+1",
      `-2+3${esc}[31m,Bolt Inc,b@bolt.example,`,
    ].join("\n"),
  );
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", file, "--id", "1", "--out", groups).code, 0);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  const decision = saved.headers.indexOf("Decision");
  saved.rows.forEach((row, index) => (row[decision] = index < 2 ? "merge" : `no${esc}[31m\u202epe`));
  const reviewed = path.join(dir, plain ? "reviewed.csv" : `revie${esc}]0;x\u0007wed.csv`);
  fs.writeFileSync(reviewed, csv.serialize([saved.headers].concat(saved.rows)));
  const out = path.join(dir, plain ? "clean.csv" : `cle${esc}[2Jan.csv`);
  const removed = path.join(dir, "removed.csv");
  const map = path.join(dir, "map.csv");
  const result = dedupe("apply", file, "--decisions", reviewed, "--id", "1", "--out", out, "--removed", removed, "--merge-map", map, "--merge", "--prefer", "4=longest");
  assert.equal(result.code, 0);
  assert.match(result.out, /Merged: 1 group marked "merge"/);
  assert.match(result.out, /2 decisions were not understood/);
  assert.doesNotMatch(result.out + result.err, control);
  [out, removed, map].forEach((name) => {
    csv.parse(fs.readFileSync(name, "utf8")).rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/, name)));
  });
  // The refusals name the files, and are cleaned too.
  const other = path.join(dir, "other.csv");
  fs.writeFileSync(other, `Group key,Decision\ng-${esc}[31mnope,merge\n`);
  const refused = dedupe("apply", file, "--decisions", other, "--out", path.join(dir, "x.csv"));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /0 matched, 1 did not/);
  assert.doesNotMatch(refused.out + refused.err, control);
  assert.doesNotMatch(dedupe("apply", file, "--decisions", file, "--out", path.join(dir, "x.csv")).err, control);
  assert.equal(fs.existsSync(path.join(dir, "x.csv")), false);
});

// ---- Guard against the pattern used by malicious agent skills and packages ----

test("explain, the ignore list and printed Markdown only read and print, and print nothing raw", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const data = path.join(dir, "data.csv");
  fs.writeFileSync(
    data,
    [`Na${esc}[31mme,Email,Phone`, `"<script>a()</script> | \`x\` # ${esc}[2J",a@acme.example,555-010-0100`, `Acme\u202e,A@acme.example,555-010-0100`, "Bolt,,555-010-0100"].join("\n"),
  );
  const list = path.join(dir, "ignore.txt");
  fs.writeFileSync(list, `555-010-0100\n${esc}]0;owned\u0007\n`);
  const before = [fs.readFileSync(data), fs.readFileSync(list)];
  const runs = [
    ["explain", data, "--row", "2", "--ignore-values", list],
    ["explain", data, "--row", "4"],
    ["audit", data, "--ignore-values", list],
    ["audit", data, "--format", "markdown", "--ignore-values", list],
    ["health", data, "--format", "markdown"],
    ["check", data, data, "--ignore-values", list],
  ];
  runs.forEach((argv) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 0, argv.join(" "));
    assert.doesNotMatch(result.out + result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/, argv.join(" "));
    if (argv.includes("markdown")) assert.doesNotMatch(result.out, /[<>]|(^|[^\\])`/, argv.join(" "));
  });
  // The ignore list is an input: no output may be the list, with --force or without.
  ["--out", "--merge-map"].forEach((option) => {
    const refused = dedupe("audit", data, "--id", "1", "--ignore-values", list, option, list, "--force");
    assert.equal(refused.code, 2);
    assert.match(refused.err, /is a file being read/);
  });
  // explain takes no option that saves a file.
  ["--out", "--removed", "--report", "--merge-map"].forEach((option) => {
    assert.equal(dedupe("explain", data, "--row", "2", "--id", "1", option, path.join(dir, "saved.md")).code, 2, option);
  });
  // Nothing was written and nothing that was read has changed.
  assert.deepEqual(fs.readdirSync(dir).sort(), ["data.csv", "ignore.txt"]);
  assert.deepEqual([fs.readFileSync(data), fs.readFileSync(list)], before);
  // A settings file cannot name an ignore list or choose the print format.
  ["ignoreValues", "format", "row", "record"].forEach((key) => {
    const settings = path.join(dir, key + ".json");
    fs.writeFileSync(settings, JSON.stringify({ [key]: "x" }));
    assert.equal(dedupe("audit", data, "--config", settings).code, 2, key);
  });
});

test("no bundled packages, no encoded blobs and no code built from text", () => {
  const { execFileSync } = require("node:child_process");
  const fs = require("node:fs");
  const path = require("node:path");
  const top = path.join(__dirname, "..");
  const tracked = execFileSync("git", ["ls-files"], { cwd: top, encoding: "utf8" }).split("\n").filter(Boolean);
  // A payload hidden in a bundled dependency folder is the common trick. There is no such folder here.
  assert.deepEqual(tracked.filter((file) => /(^|\/)node_modules\//.test(file)), []);
  assert.deepEqual(tracked.filter((file) => /\.(mjs|cjs|exe|dll|bin|sh|ps1|bat|cmd|wasm)$/i.test(file)), []);
  const manifest = JSON.parse(fs.readFileSync(path.join(top, "package.json"), "utf8"));
  ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies"].forEach((key) => assert.equal(manifest[key], undefined, key));
  ["preinstall", "install", "postinstall", "prepare"].forEach((key) => assert.equal((manifest.scripts || {})[key], undefined, key));
  tracked
    .filter((file) => /\.(js|json|md|yml|yaml)$/.test(file) && !file.startsWith("test/"))
    .forEach((file) => {
      const text = fs.readFileSync(path.join(top, file), "utf8");
      assert.doesNotMatch(text, /runInThisContext|runInNewContext|node:vm|require\(["']vm["']\)|new Function|\beval\(/, file);
      assert.doesNotMatch(text, /[A-Za-z0-9+\/]{200,}={0,2}/, file + " holds a long encoded string");
      assert.doesNotMatch(text, /Action-Required/i, file);
    });
});
