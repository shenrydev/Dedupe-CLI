// --format markdown prints the result of audit and health as Markdown, to
// paste into a ticket or a document. Everything from the file is escaped.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const report = require("../lib/report.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n"), lines: out };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-format-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

// Cells and headers that try to break out of a table, start a heading, add a
// link, a code span, emphasis or HTML, or start a new line.
const HOSTILE = [
  'Name,Email,"Owner | `x` <b>[a](http://evil.example)","# Heading"',
  '"<script>alert(1)</script>",a@acme.example,"# Owned","| a | b |"',
  '"<script>alert(1)</script>",A@acme.example,"## Also owned","```"',
  '"# Top | `code` *bold* _it_ [link](http://evil.example) ![img](http://evil.example/x.png)",b@bolt.example,"line one\n# line two | still two","<img src=x onerror=a()>"',
  '"# Top | `code` *bold* _it_ [link](http://evil.example) ![img](http://evil.example/x.png)",B@bolt.example,"> quote\r\n- item\r\n1. item\r\n---","~~~"',
  '"\\| ends with a backslash \\",c@cog.example,"<!-- comment -->","&lt;b&gt; &#60;"',
  '"\\| ends with a backslash \\",C@cog.example,"=====","<a href=""javascript:a()"">x</a>"',
].join("\n");

// The checks every Markdown output has to pass, whatever the file held.
// ownHeadings: the heading lines the report itself is allowed to have.
function assertSafeMarkdown(text, ownHeadings) {
  const lines = text.split("\n");
  // No raw HTML and no entity that was trusted from the file.
  assert.doesNotMatch(text, /[<>]/);
  // With every escaped character taken out, nothing is left that could start
  // a code span, a link, an image, emphasis or a strike-through.
  const bare = text.replace(/\\[\s\S]/g, "");
  assert.doesNotMatch(bare, /[`[\]*_~]/);
  // A # is only ever the start of one of the report's own headings.
  lines.forEach((line) => {
    const rest = line.replace(/\\[\s\S]/g, "");
    if (rest.includes("#")) assert.match(line, ownHeadings, line);
  });
  // No line starts a list, a quote, a rule or an underlined heading. The one
  // rule is the report's own, right above its last line.
  const rule = lines.lastIndexOf("---");
  assert.equal(rule, lines.length - 3);
  lines.forEach((line, index) => {
    if (index !== rule) assert.doesNotMatch(line, /^\s*([-+>=]|\d+\.)/, line);
  });
  // No cell can add a column or a row: every table row has as many unescaped
  // pipes as its header, and a table line starts and ends with a pipe.
  const pipes = (line) => (line.replace(/\\[\s\S]/g, "").match(/\|/g) || []).length;
  let tables = 0;
  lines.forEach((line, index) => {
    if (pipes(line) > 0) assert.match(line, /^\|.*\|$/, line);
    if (!/^\|[-:|]+\|$/.test(line)) return;
    tables++;
    const columns = pipes(line);
    assert.equal(pipes(lines[index - 1]), columns, lines[index - 1]);
    for (let i = index + 1; i < lines.length && lines[i].startsWith("|"); i++) assert.equal(pipes(lines[i]), columns, lines[i]);
  });
  // No control character, so nothing can move the cursor when it is printed.
  assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  return tables;
}

const AUDIT_HEADINGS = /^(# Duplicate audit( across files)?|## Summary|## Duplicates by .*|## Duplicate groups|### Group \d+\. (Strong match|Needs review)\. \d+ records)$/;
const HEALTH_HEADINGS = /^(# Column health|## Columns)$/;

test("audit --format markdown prints the audit as a Markdown report and nothing else", () => {
  const result = dedupe("audit", sample, "--format", "markdown");
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.equal(result.lines[0], "# Duplicate audit");
  assert.match(result.out, /^File: .*accounts\.csv \(25 records\)\. Matched on: Account Name \(name\), Website \(website\), Billing Email \(email\), Phone \(phone\)$/m);
  assert.match(result.out, /^\| Measure \| Value \|\n\|---\|---:\|\n\| Records \| 25 \|\n\| Duplicate groups \| 7 \|\n\| Strong matches \| 5 \|\n\| Groups that need review \| 2 \|$/m);
  assert.match(result.out, /^### Group 1\. Strong match\. 2 records$/m);
  assert.match(result.out, /^\| row 2 \| Keep \| Harbor &amp; Pine Logistics · /m);
  assert.match(result.out, /^### Group 7\. Needs review\. 2 records$/m);
  assert.match(result.lines[result.lines.length - 1], /^Made on \d{4}-\d\d-\d\d by dedupe \d+\.\d+\.\d+, on the machine that holds the export\./);
  // Every printed entry is one line, so a line break cannot be smuggled in.
  result.lines.forEach((line) => assert.doesNotMatch(line, /[\r\n]/));
  assert.equal(assertSafeMarkdown(result.out, AUDIT_HEADINGS), 8);
  // It is the same report --report saves in a .md file.
  assert.equal(dedupe("audit", sample, "--format", "md").out, result.out);
  assert.equal(dedupe("audit", sample, "--format=Markdown").out, result.out);
});

test("audit --format markdown keeps the other options: the breakdown, the limit, the exit code and saved files", (t) => {
  const dir = tempDir(t);
  const result = dedupe("audit", sample, "--format", "markdown", "--by", "City", "--limit", "2", "--fail-on-duplicates", "--out", path.join(dir, "groups.csv"));
  assert.equal(result.code, 1);
  assert.match(result.out, /^## Duplicates by City$/m);
  assert.match(result.out, /^\| City \| Records \| In a duplicate group \| Share \|$/m);
  assert.match(result.out, /^Showing the first 2 of 7\.$/m);
  assert.doesNotMatch(result.out, /### Group 3\./);
  // Only the report is printed. The saved file is still written.
  assert.doesNotMatch(result.out, /Saved every group/);
  assert.ok(fs.existsSync(path.join(dir, "groups.csv")));
  // A settings file does not add a line in front of the report.
  const settings = write(dir, "settings.json", JSON.stringify({ limit: 1 }));
  const withSettings = dedupe("audit", sample, "--format", "markdown", "--config", settings);
  assert.equal(withSettings.lines[0], "# Duplicate audit");
  assert.doesNotMatch(withSettings.out, /Settings:/);
  assert.match(dedupe("audit", sample, "--format", "text", "--config", settings).out, /^Settings: /);
  // The list of ignored values is named in the report.
  const list = write(dir, "ignore.txt", "555-010-0105\n");
  assert.match(dedupe("audit", sample, "--format", "markdown", "--ignore-values", list).out, /^Ignored values: 1 of the 1 listed in .* is in the data, in 2 cells\. A listed value links nothing\.$/m);
});

test("health --format markdown prints one table of the columns", () => {
  const result = dedupe("health", sample, "--format", "markdown");
  assert.equal(result.code, 0);
  assert.equal(result.lines[0], "# Column health");
  assert.match(result.out, /^File: .*accounts\.csv \(25 records\)$/m);
  assert.match(result.out, /^\| Column \| Filled \| Empty \| Fillers \| Problems \|\n\|---\|---:\|---:\|---:\|---\|$/m);
  assert.match(result.out, /^\| Account Name \| 92\.0% \| 0 \| 2 \|  \|$/m);
  assert.match(result.out, /^\| Phone \| 80\.0% \| 5 \| 0 \| 1 not a usable phone number \|$/m);
  assert.match(result.out, /^\| Billing Email \| 68\.0% \| 8 \| 0 \| none \|$/m);
  assert.equal(assertSafeMarkdown(result.out, HEALTH_HEADINGS), 1);
  // The same numbers as the JSON result.
  const data = JSON.parse(dedupe("health", sample, "--json").out);
  data.columns.forEach((column) => {
    assert.ok(result.out.includes(`| ${column.header} | ${column.fillRate.toFixed(1)}% | ${column.empty} | ${column.placeholders} |`), column.header);
  });
  assert.equal(dedupe("health", sample, "--format", "text").out, dedupe("health", sample).out);
});

test("hostile cells and headers cannot inject Markdown or HTML into the audit", (t) => {
  const file = write(tempDir(t), "hostile.csv", HOSTILE);
  const result = dedupe("audit", file, "--format", "markdown", "--by", "3", "--limit", "50");
  assert.equal(result.code, 0);
  const tables = assertSafeMarkdown(result.out, AUDIT_HEADINGS);
  // The summary, the breakdown and one table for each of the three groups.
  assert.equal(tables, 5);
  assert.match(result.out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(result.out, /\\# Top \\\| \\`code\\` \\\*bold\\\* \\_it\\_ \\\[link\\\]\(h/);
  // The hostile header is escaped in the section heading and in the table.
  assert.match(result.out, /^## Duplicates by Owner \\\| \\`x\\` &lt;b&gt;\\\[a\\\]\(http\\:\/\/evil\.example\)$/m);
  // A line break inside a cell does not start a new line, so "# line two" stays inside its cell.
  assert.match(result.out, /line one \\# line two \\\| still two/);
  assert.doesNotMatch(result.out, /^#+ (line two|Owned|Also owned|Top)/m);
  // A backslash from the file is escaped, so it cannot unescape the pipe after it.
  assert.match(result.out, /\\\\\\\| ends with a backslash \\\\ /);
  // An entity typed in the file is shown as typed, not decoded by the viewer.
  assert.doesNotMatch(result.out, /&(?!amp;|lt;|gt;)/);
});

test("hostile cells and headers cannot inject Markdown or HTML into the health report", (t) => {
  const file = write(tempDir(t), "hostile.csv", HOSTILE);
  const result = dedupe("health", file, "--format", "markdown");
  assert.equal(result.code, 0);
  assert.equal(assertSafeMarkdown(result.out, HEALTH_HEADINGS), 1);
  assert.match(result.out, /^\| Owner \\\| \\`x\\` &lt;b&gt;\\\[a\\\]\(http\\:\/\/evil\.example\) \| /m);
  assert.match(result.out, /^\| \\# Heading \| /m);
  // Four columns in the file, four rows in the table, and no more.
  assert.equal(result.lines.filter((line) => line.startsWith("| ")).length, 5);
});

test("a hostile file name or sheet name is escaped as well", { skip: process.platform === "win32" }, (t) => {
  const dir = tempDir(t);
  const file = write(dir, "# a `b` [c](d) _e_.csv", "Name,Email\nAcme,a@acme.example\nAcme,a@acme.example\n");
  ["audit", "health"].forEach((command) => {
    const result = dedupe(command, file, "--format", "markdown");
    assert.equal(result.code, 0);
    assertSafeMarkdown(result.out, command === "audit" ? AUDIT_HEADINGS : HEALTH_HEADINGS);
    assert.match(result.out, /\\# a \\`b\\` \\\[c\\\]\(d\) \\_e\\_\.csv/);
  });
});

test("the Markdown escaping covers every character that could start markup", () => {
  assert.equal(report.escapeMarkdown("# heading"), "\\# heading");
  assert.equal(report.escapeMarkdown("a # b ## c"), "a \\# b \\#\\# c");
  assert.equal(report.escapeMarkdown("| ` * _ [ ] ~ # \\"), "\\| \\` \\* \\_ \\[ \\] \\~ \\# \\\\");
  assert.equal(report.escapeMarkdown("<b>&amp;</b>"), "&lt;b&gt;&amp;amp;&lt;/b&gt;");
  assert.equal(report.escapeMarkdown("one\ntwo\r\nthree\u2028four"), "one two  three four");
  assert.equal(report.escapeMarkdown("\u001b[31mred\u202e"), "[31mred".replace("[", "\\["));
});

test("--format mistakes stop with a message and exit code 2", (t) => {
  const dir = tempDir(t);
  const cases = [
    [["audit", sample, "--format", "html"], /--format must be text, markdown or jsonl\./],
    [["health", sample, "--format", "csv"], /--format must be text, markdown or jsonl\./],
    [["audit", sample, "--format", "markdown", "--json"], /--format markdown and --json are two ways to print the result\. Use one of them\./],
    [["health", sample, "--format", "markdown", "--json"], /--format markdown and --json are two ways to print the result/],
    [["audit", sample, "--format"], /--format needs a value\./],
    [["clean", sample, "--out", path.join(dir, "x.csv"), "--format", "markdown"], /--format does not work with "clean"\. It works with: audit, health, diff\./],
    [["check", sample, sample, "--format", "markdown"], /--format does not work with "check"/],
    [["trend", sample, sample, "--format", "markdown"], /--format does not work with "trend"/],
  ];
  cases.forEach(([argv, message]) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, message);
    assert.equal(result.out, "");
  });
  assert.deepEqual(fs.readdirSync(dir), []);
  // --format text with --json is plain JSON, as before.
  assert.equal(JSON.parse(dedupe("audit", sample, "--format", "text", "--json").out).groups, 7);
  // The format cannot come from a settings file.
  const settings = write(dir, "settings.json", JSON.stringify({ format: "markdown" }));
  assert.match(dedupe("audit", sample, "--config", settings).err, /key that is not allowed: "format"/);
});
