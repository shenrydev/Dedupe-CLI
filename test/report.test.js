const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const report = require("../lib/report.js");

const sampleDir = path.join(__dirname, "..", "sample");
const accounts = path.join(sampleDir, "accounts.csv");
const contacts = path.join(sampleDir, "contacts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-report-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A file whose headers and cells try to break out of a report.
const HOSTILE = [
  'Name,Email,"Owner <script>alert(1)</script>"',
  '"<script>alert(""x"")</script>",a@acme.example,"<img src=x onerror=alert(1)>"',
  '"Tom & Jerry\'s ""Best"" | `code` *bold* _it_ [link](http://evil.example) <b>",A@acme.example,"<img src=x onerror=alert(1)>"',
  '"</td></tr></table><script src=//evil.example/x.js></script>",b@bolt.example,"]]> --> &lt; &#60;"',
  '"line one\nline two | still two",B@bolt.example,ok',
].join("\n");

const ALLOWED_TAGS = ["!doctype", "html", "head", "meta", "title", "style", "body", "h1", "h2", "h3", "p", "table", "thead", "tbody", "tr", "th", "td", "footer"];

test("--report writes a Markdown report with the summary, the breakdown and the first groups", (t) => {
  const file = path.join(tempDir(t), "audit.md");
  const result = dedupe("audit", contacts, "--by", "Owner", "--report", file, "--limit", "2");
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved the report to .*audit\.md\./);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^# Duplicate audit\n/);
  assert.match(text, /\| Records \| 12 \|/);
  assert.match(text, /\| Duplicate groups \| 4 \|/);
  assert.match(text, /\| Records in a duplicate group \| 8 \(66\.7%\) \|/);
  assert.match(text, /## Duplicates by Owner\n\n\| Owner \| Records \| In a duplicate group \| Share \|\n\|---\|---:\|---:\|---:\|\n\| Priya Raman \| 5 \| 5 \| 100\.0% \|/);
  assert.match(text, /Showing the first 2 of 4\./);
  assert.match(text, /### Group 2\. Strong match\. 2 records/);
  assert.doesNotMatch(text, /### Group 3\./);
  assert.match(text, /\| row 3 \| Keep \| marcus@northgatedental\.example · 555-010-0132/);
});

test("--report writes one self-contained HTML page", (t) => {
  const file = path.join(tempDir(t), "audit.html");
  assert.equal(dedupe("audit", accounts, contacts, "--report", file).code, 0);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^<!DOCTYPE html>\n<html lang="en">/);
  assert.match(text, /<title>Duplicate audit across files<\/title>/);
  assert.match(text, /<td>Records<\/td><td class="n">37<\/td>/);
  assert.match(text, /<td>accounts\.csv row 2<\/td>/);
  assert.match(text, /Harbor &amp; Pine Logistics/);
  // Nothing is loaded from anywhere, and nothing can run.
  assert.match(text, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.doesNotMatch(text, /<script|<link|<img|<iframe|<object|<embed|<form|<a\s|@import|url\(|\ssrc=|\shref=|\son\w+=/i);
  assert.equal((text.match(/<style>/g) || []).length, 1);
});

test("file content cannot inject markup into the HTML report", (t) => {
  const dir = tempDir(t);
  // Windows refuses < and > in a file name, so the name is plain there.
  const input = path.join(dir, process.platform === "win32" ? "hostile &.csv" : "hostile <b>&.csv");
  fs.writeFileSync(input, HOSTILE);
  const file = path.join(dir, "audit.html");
  assert.equal(dedupe("audit", input, "--by", "3", "--report", file, "--limit", "50").code, 0);
  const text = fs.readFileSync(file, "utf8");
  // Every tag in the page is one the report writes itself.
  for (const found of text.matchAll(/<\/?([^\s>/]+)/g)) assert.ok(ALLOWED_TAGS.includes(found[1].toLowerCase()), `unexpected tag ${found[0]}`);
  assert.doesNotMatch(text, /<script/i);
  assert.match(text, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(text, /Tom &amp; Jerry&#39;s &quot;Best&quot;/);
  assert.match(text, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(text, /Owner &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(text, process.platform === "win32" ? /hostile &amp;\.csv/ : /hostile &lt;b&gt;&amp;\.csv/);
  // Text that was already escaped in the file is escaped again, not trusted.
  assert.match(text, /&amp;lt; &amp;#60;/);
  // Outside the page's own style block there is no quote that could start an attribute.
  const body = text.slice(text.indexOf("<body>"));
  assert.doesNotMatch(body.replace(/ class="n"/g, ""), /["']/);
});

test("file content cannot break a table or inject markup in the Markdown report", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "hostile.csv");
  fs.writeFileSync(input, HOSTILE);
  const file = path.join(dir, "audit.md");
  assert.equal(dedupe("audit", input, "--by", "3", "--report", file, "--limit", "50").code, 0);
  const text = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(text, /[<>]/);
  assert.match(text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(text, /Tom &amp; Jerry's "Best" \\\| \\`code\\` \\\*bold/);
  assert.equal(
    report.escapeMarkdown("| `code` *bold* _it_ [link](http://evil.example) <b> ~~x~~"),
    "\\| \\`code\\` \\*bold\\* \\_it\\_ \\[link\\](http\\://evil.example) &lt;b&gt; \\~\\~x\\~\\~",
  );
  // A bare address is not left to be turned into a live link.
  assert.equal(report.escapeMarkdown("see http://e.example and HTTPS://E.example, www.e.example, mailto:a@e.example"), "see http\\://e.example and HTTPS\\://E.example, www\\.e.example, mailto\\:a@e.example");
  assert.equal(
    report.escapeMarkdown("plain words: not a link"),
    "plain words: not a link",
  );
  // No cell can add a column: every table row has as many unescaped pipes as its header.
  const lines = text.split("\n");
  const pipes = (line) => (line.replace(/\\[\\|]/g, "").match(/\|/g) || []).length;
  lines.forEach((line, index) => {
    if (!/^\|[-:|]+\|$/.test(line)) return;
    const columns = pipes(line);
    assert.equal(pipes(lines[index - 1]), columns);
    for (let i = index + 1; i < lines.length && lines[i].startsWith("|"); i++) assert.equal(pipes(lines[i]), columns, lines[i]);
  });
  // A line break inside a cell does not start a new line in the report.
  assert.match(text, /line one line two \\\| still two/);
  assert.doesNotMatch(text, /^line two/m);
});

test("the escaping helpers", () => {
  assert.equal(report.escapeHtml(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  assert.equal(report.escapeHtml("a\u0000b\u001b[31m\u202ec"), "a b [31m c");
  assert.equal(report.escapeHtml(null), "");
  assert.equal(report.escapeMarkdown("a|b`c\\d<e>&f"), "a\\|b\\`c\\\\d&lt;e&gt;&amp;f");
  assert.equal(report.escapeMarkdown("x\r\n| y"), "x  \\| y");
  assert.equal(report.formatOf("Report.HTML"), "html");
  assert.equal(report.formatOf("notes.md"), "md");
  assert.equal(report.formatOf("report.htm"), "");
  assert.equal(report.formatOf("report.html.exe"), "");
});

test("the report format comes from the file name, and anything else is refused", (t) => {
  const dir = tempDir(t);
  ["report.txt", "report", "report.pdf", "report.htm", "report.html.js", "report.csv"].forEach((name) => {
    const target = path.join(dir, name);
    const result = dedupe("audit", accounts, "--report", target);
    assert.equal(result.code, 2, name);
    assert.match(result.err, /--report needs a file name that ends in \.md or \.html/);
    assert.equal(fs.existsSync(target), false);
  });
  assert.match(dedupe("clean", accounts, "--out", path.join(dir, "c.csv"), "--report", path.join(dir, "r.md")).err, /--report does not work with "clean"/);
});

test("a report goes through the same guarded writer as every other output", { skip: process.platform === "win32" }, (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.md");
  fs.copyFileSync(accounts, input);
  const before = fs.readFileSync(input, "utf8");
  // Never over a file being read, even with --force.
  const onInput = dedupe("audit", input, "--report", input, "--force");
  assert.equal(onInput.code, 2);
  assert.match(onInput.err, /is a file being read/);
  assert.equal(fs.readFileSync(input, "utf8"), before);
  // Never over an existing file without --force.
  const existing = path.join(dir, "existing.html");
  fs.writeFileSync(existing, "keep me");
  const blocked = dedupe("audit", input, "--report", existing);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /already exists\. Use --force/);
  assert.equal(fs.readFileSync(existing, "utf8"), "keep me");
  assert.equal(dedupe("audit", input, "--report", existing, "--force").code, 0);
  // Readable by the owner only.
  const fresh = path.join(dir, "fresh.md");
  dedupe("audit", input, "--report", fresh);
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o600);
});

test("when one output cannot be written, none are", (t) => {
  const dir = tempDir(t);
  const groups = path.join(dir, "groups.csv");
  const existing = path.join(dir, "report.md");
  fs.writeFileSync(existing, "keep me");
  const result = dedupe("audit", accounts, "--out", groups, "--report", existing);
  assert.equal(result.code, 2);
  assert.equal(fs.existsSync(groups), false);
  const same = path.join(dir, "same.md");
  const twice = dedupe("audit", accounts, "--out", same, "--report", same);
  assert.equal(twice.code, 2);
  assert.match(twice.err, /named for two outputs/);
  assert.equal(fs.existsSync(same), false);
});
