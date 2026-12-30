// --format jsonl prints one JSON object for each duplicate group, one on
// each line, for another program to read.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run } = require("../lib/cli.js");

const root = path.join(__dirname, "..");
const sample = path.join(root, "sample", "accounts.csv");
const contacts = path.join(root, "sample", "contacts.csv");
const workbook = path.join(root, "sample", "accounts.xlsx");
const earlier = path.join(root, "sample", "accounts-last-week.csv");
const ID = ["--id", "Account ID"];
const KEYS = ["group", "key", "confidence", "size", "reasons", "keep", "records"];
const PLACE_KEYS = ["file", "sheet", "row", "id"];
const RECORD_KEYS = ["file", "sheet", "row", "id", "action", "fields"];
const REASON_KEYS = ["type", "label", "value", "count"];

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-jsonl-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

// Every line is one JSON object with exactly the documented keys, in order.
function groupsOf(lines) {
  return lines.map((line) => {
    assert.doesNotMatch(line, /[\r\n]/);
    const group = JSON.parse(line);
    assert.deepEqual(Object.keys(group), KEYS);
    assert.deepEqual(Object.keys(group.keep), PLACE_KEYS);
    group.records.forEach((record) => assert.deepEqual(Object.keys(record), RECORD_KEYS));
    group.reasons.forEach((reason) => assert.deepEqual(Object.keys(reason), REASON_KEYS));
    assert.equal(group.size, group.records.length);
    assert.equal(group.records.filter((record) => record.action === "keep").length, 1);
    assert.ok(group.records.every((record) => record.action === "keep" || record.action === "merge"));
    const kept = group.records.find((record) => record.action === "keep");
    assert.deepEqual(group.keep, { file: kept.file, sheet: kept.sheet, row: kept.row, id: kept.id });
    return group;
  });
}

test("audit --format jsonl prints one group on each line and nothing else", () => {
  const result = dedupe("audit", sample, ...ID, "--format", "jsonl");
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.equal(result.out.length, 7);
  const groups = groupsOf(result.out);
  assert.deepEqual(groups.map((group) => group.group), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(groups.map((group) => group.confidence), ["strong", "strong", "strong", "strong", "strong", "review", "review"]);
  assert.deepEqual(groups[0], {
    group: 1,
    key: "g-04c7cf5487efd667",
    confidence: "strong",
    size: 2,
    reasons: [
      { type: "website", label: "Same website", value: "harborpine.example", count: 2 },
      { type: "phone", label: "Same phone", value: "5550100101", count: 2 },
      { type: "name", label: "Same name", value: "harbor and pine logistics", count: 2 },
    ],
    keep: { file: sample, sheet: null, row: 2, id: "A-1001" },
    records: [
      {
        file: sample,
        sheet: null,
        row: 2,
        id: "A-1001",
        action: "keep",
        fields: {
          "Account ID": "A-1001",
          "Account Name": "Harbor & Pine Logistics",
          Website: "https://www.harborpine.example",
          Phone: "(555) 010-0101",
          "Billing Email": "billing@harborpine.example",
          City: "Tampa",
          "Created Date": "2020-06-12",
        },
      },
      {
        file: sample,
        sheet: null,
        row: 4,
        id: "A-1003",
        action: "merge",
        fields: {
          "Account ID": "A-1003",
          "Account Name": "Harbor and Pine Logistics, Inc.",
          Website: "harborpine.example/contact",
          Phone: "555.010.0101",
          "Billing Email": "",
          City: "Tampa",
          "Created Date": "2022-04-06",
        },
      },
    ],
  });
  // The same groups, keys and rows as --json and as the saved groups file.
  const json = JSON.parse(dedupe("audit", sample, ...ID, "--json").out.join("\n"));
  assert.deepEqual(groups.map((group) => [group.key, group.confidence, group.keep.row, group.records.map((record) => record.row)]), json.duplicateGroups.map((group) => [group.key, group.confidence, group.keepRow, group.rows]));
  // "JSONL" in any letter case, and --limit does not cut the lines.
  assert.deepEqual(dedupe("audit", sample, ...ID, "--format=JSONL", "--limit", "1").out, result.out);
});

test("the keys are the same on every line whatever the options, and null where there is nothing to say", () => {
  const plain = groupsOf(dedupe("audit", sample, "--format", "jsonl").out);
  assert.ok(plain.every((group) => group.keep.id === null && group.records.every((record) => record.id === null && record.sheet === null)));
  // A workbook names its sheet.
  const book = groupsOf(dedupe("audit", workbook, ...ID, "--format", "jsonl").out);
  assert.equal(book.length, 7);
  assert.ok(book.every((group) => typeof group.keep.sheet === "string" && group.keep.sheet !== ""));
  // Several files: every record says which file it is in, and has that file's own columns.
  const several = groupsOf(dedupe("audit", sample, contacts, "--format", "jsonl").out);
  const mixed = several.find((group) => new Set(group.records.map((record) => record.file)).size === 2);
  assert.ok(mixed);
  assert.ok(Object.hasOwn(mixed.records.find((record) => record.file === contacts).fields, "Contact ID"));
  assert.ok(Object.hasOwn(mixed.records.find((record) => record.file === sample).fields, "Account ID"));
  // --keep changes which record says "keep".
  const newest = groupsOf(dedupe("audit", sample, "--format", "jsonl", "--keep", "newest").out);
  assert.equal(newest[0].keep.row, 4);
});

test("the exit codes are the ones audit always gives", (t) => {
  const dir = tempDir(t);
  assert.equal(dedupe("audit", sample, "--format", "jsonl").code, 0);
  assert.equal(dedupe("audit", sample, "--format", "jsonl", "--fail-on-duplicates").code, 1);
  assert.equal(dedupe("audit", sample, "--format", "jsonl", "--fail-over", "10").code, 3);
  assert.equal(dedupe("audit", sample, "--format", "jsonl", "--fail-over", "90", "--fail-on-duplicates").code, 1);
  // No duplicates: no lines, and code 0 also with --fail-on-duplicates.
  const none = dedupe("audit", write(dir, "none.csv", "Name,Email\nA,a@a.example\nB,b@b.example\n"), "--format", "jsonl", "--fail-on-duplicates");
  assert.deepEqual([none.code, none.out, none.err], [0, [], ""]);
  // A run that cannot start prints no line of JSON and gives code 2.
  const missing = dedupe("audit", path.join(dir, "nope.csv"), "--format", "jsonl");
  assert.deepEqual([missing.code, missing.out], [2, []]);
  assert.match(missing.err, /^Cannot find /);
});

test("--top, --baseline and --decisions choose the groups, as they do for every other output", (t) => {
  const dir = tempDir(t);
  const top = groupsOf(dedupe("audit", sample, contacts, "--format", "jsonl", "--top", "2").out);
  assert.equal(top.length, 2);
  assert.ok(top[0].size >= top[1].size);
  const base = path.join(dir, "base.json");
  assert.equal(dedupe("audit", earlier, ...ID, "--write-baseline", base).code, 0);
  const fresh = dedupe("audit", sample, ...ID, "--format", "jsonl", "--baseline", base, "--fail-on-duplicates");
  assert.equal(fresh.code, 1);
  assert.equal(groupsOf(fresh.out).length, 2);
  // A settings file adds no line of its own.
  const settings = write(dir, "settings.json", JSON.stringify({ id: "Account ID", keep: "newest" }));
  const withSettings = groupsOf(dedupe("audit", sample, "--format", "jsonl", "--config", settings).out);
  assert.equal(withSettings.length, 7);
  assert.equal(withSettings[0].keep.id, "A-1003");
});

test("with --out the lines are saved to the file, through the guarded writer, and the usual text is printed", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input, "utf8");
  const out = path.join(dir, "groups.jsonl");
  const result = dedupe("audit", input, ...ID, "--format", "jsonl", "--out", out, "--limit", "1");
  assert.equal(result.code, 0, result.err);
  const text = fs.readFileSync(out, "utf8");
  assert.ok(text.endsWith("\n"));
  assert.doesNotMatch(text, /\r|\ufeff/);
  const groups = groupsOf(text.split("\n").slice(0, -1));
  assert.equal(groups.length, 7);
  // The same lines as on standard output.
  assert.deepEqual(text.split("\n").slice(0, -1), dedupe("audit", input, ...ID, "--format", "jsonl").out);
  const printed = result.out.join("\n");
  assert.match(printed, /Duplicate groups: 7 \(5 strong, 2 to review\)/);
  assert.match(printed, /Saved every group to .*groups\.jsonl, one JSON object on each line\./);
  assert.doesNotMatch(printed, /Decision column|^\{/m);
  if (process.platform !== "win32") assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  // --bom is for spreadsheets. A JSON Lines file never starts with one.
  assert.equal(dedupe("audit", input, "--format", "jsonl", "--out", out, "--force", "--bom").code, 0);
  assert.equal(fs.readFileSync(out, "utf8")[0], "{");
  // Not over the input, not over an existing file, not into a missing folder.
  assert.match(dedupe("audit", input, "--format", "jsonl", "--out", input, "--force").err, /is a file being read/);
  assert.match(dedupe("audit", input, "--format", "jsonl", "--out", out).err, /already exists\. Use --force/);
  assert.match(dedupe("audit", input, "--format", "jsonl", "--out", path.join(dir, "nodir", "g.jsonl")).err, /does not exist\. Nothing was written\./);
  assert.equal(fs.readFileSync(input, "utf8"), before);
  // No duplicates: an empty file.
  const empty = path.join(dir, "empty.jsonl");
  assert.equal(dedupe("audit", write(dir, "none.csv", "Name,Email\nA,a@a.example\nB,b@b.example\n"), "--format", "jsonl", "--out", empty).code, 0);
  assert.equal(fs.readFileSync(empty, "utf8"), "");
});

test("hostile cells and headers stay inside their JSON strings, one group per line", (t) => {
  const dir = tempDir(t);
  const nasty = 'line\nbreak \u2028 sep \u2029 para \u001b[31mred \u009b2J \u202e flipped \u007f "quote" \\ back';
  const file = write(
    dir,
    "hostile.csv",
    ['Name,Email,"__proto__",constructor,"new\nline",=FORMULA', `Acme,a@acme.example,"${nasty.replace(/"/g, '""')}",x,one,"=1+1"`, 'ACME,a@acme.example,{"group":99},y,two,@cmd', ""].join("\r\n"),
  );
  const result = dedupe("audit", file, "--format", "jsonl");
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out.length, 1);
  const line = result.out[0];
  // Nothing a terminal or a line reader would act on is in the line as typed.
  assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  assert.match(line, /\\u2028/);
  assert.match(line, /\\u009b/);
  const [group] = groupsOf([line]);
  // A JSON reader gives back the cell exactly as it was in the file.
  assert.equal(group.records[0].fields.__proto__, nasty);
  assert.ok(Object.hasOwn(group.records[0].fields, "__proto__"));
  assert.equal(group.records[1].fields.__proto__, '{"group":99}');
  assert.equal(group.records[0].fields.constructor, "x");
  assert.equal(group.records[0].fields["new\nline"], "one");
  // JSON is not a spreadsheet file, so a formula is left as typed.
  assert.equal(group.records[0].fields["=FORMULA"], "=1+1");
  assert.equal(group.group, 1);
  assert.equal({}.group, undefined);
});

test("--format jsonl mistakes stop with a message and exit code 2", (t) => {
  const dir = tempDir(t);
  [
    [["audit", sample, "--format", "jsonl", "--json"], /^--format jsonl and --json are two ways to print the result\. Use one of them\.$/],
    [["health", sample, "--format", "jsonl"], /^--format jsonl works with "audit"\. It prints one line for each duplicate group\.$/],
    [["audit", sample, "--format", "ndjson"], /^--format must be text, markdown or jsonl\.$/],
    [["clean", sample, "--out", path.join(dir, "x.csv"), "--format", "jsonl"], /--format does not work with "clean"/],
    [["trend", sample, sample, "--format", "jsonl"], /--format does not work with "trend"/],
  ].forEach(([argv, message]) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, message);
    assert.deepEqual(result.out, []);
  });
  assert.equal(fs.readdirSync(dir).length, 0);
  const settings = write(dir, "settings.json", JSON.stringify({ format: "jsonl" }));
  assert.match(dedupe("audit", sample, "--config", settings).err, /key that is not allowed: "format"/);
});

test("the real program writes the lines to standard output, ready for a pipe", () => {
  const bin = path.join(root, "bin", "dedupe.js");
  const result = spawnSync(process.execPath, [bin, "audit", "-", "--format", "jsonl", "--fail-on-duplicates"], { input: fs.readFileSync(sample), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  const lines = result.stdout.split("\n");
  assert.equal(lines.pop(), "");
  const groups = groupsOf(lines);
  assert.equal(groups.length, 7);
  assert.equal(groups[0].keep.file, "standard input");
});
