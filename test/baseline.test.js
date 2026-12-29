// --write-baseline saves one fingerprint for each duplicate group a run found.
// --baseline reads such a file, so a scheduled run reports only the groups
// that are new, and its exit code goes by those.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { run } = require("../lib/cli.js");
const baseline = require("../lib/baseline.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const earlier = path.join(__dirname, "..", "sample", "accounts-last-week.csv");
const ID = ["--id", "Account ID"];

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-baseline-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Saves a baseline of last week's sample, keyed by record ID, and returns its path.
function lastWeek(t, name) {
  const file = path.join(tempDir(t), name || "base.json");
  const result = dedupe("audit", earlier, ...ID, "--write-baseline", file);
  assert.equal(result.code, 0, result.err);
  return file;
}

function valid(groups, more) {
  return JSON.stringify(Object.assign({ format: "dedupe-baseline", version: 1, hash: "sha256", keyedBy: "id", members: "record", sources: 1, groups: groups || [] }, more));
}

// Last week's sample has 6 groups. This week's has 7: 5 of the same ones, 2 new
// ones, and 1 of last week's is gone. "dedupe trend" says the same.

test("the hash is SHA-256, the same as the one built into Node", () => {
  [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70000].forEach((length) => {
    const bytes = randomBytes(length);
    assert.equal(baseline.sha256(bytes), createHash("sha256").update(bytes).digest("hex"), String(length));
  });
  assert.equal(baseline.sha256(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("a fingerprint does not depend on the order of the members, and changes when a member does", () => {
  const print = baseline.fingerprint(["id:001", "id:002", "id:003"]);
  assert.match(print, /^[0-9a-f]{64}$/);
  assert.equal(baseline.fingerprint(["id:003", "id:001", "id:002"]), print);
  assert.notEqual(baseline.fingerprint(["id:001", "id:002"]), print);
  assert.notEqual(baseline.fingerprint(["id:001", "id:002", "id:004"]), print);
  // One member that holds a line break is not two members.
  assert.notEqual(baseline.fingerprint(["a\nb"]), baseline.fingerprint(["a", "b"]));
  assert.notEqual(baseline.fingerprint(["1:a\n1:b"]), baseline.fingerprint(["a", "b"]));
  assert.notEqual(baseline.fingerprint(["ab", "c"]), baseline.fingerprint(["a", "bc"]));
});

test("--write-baseline saves a versioned file of sorted fingerprints and says so", (t) => {
  const file = path.join(tempDir(t), "base.json");
  const result = dedupe("audit", earlier, ...ID, "--write-baseline", file);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.match(result.out, /Saved the baseline to .*base\.json: 6 groups, each as a fingerprint\. It holds no record values\./);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(saved), ["format", "version", "hash", "keyedBy", "members", "sources", "groups"]);
  assert.equal(saved.members, "record");
  assert.equal(saved.sources, 1);
  assert.equal(saved.format, "dedupe-baseline");
  assert.equal(saved.version, 1);
  assert.equal(saved.hash, "sha256");
  assert.equal(saved.keyedBy, "id");
  assert.equal(saved.groups.length, 6);
  saved.groups.forEach((entry) => assert.match(entry, /^[0-9a-f]{64}$/));
  assert.deepEqual(saved.groups.slice().sort(), saved.groups);
  // The audit itself is unchanged by saving a baseline.
  assert.match(result.out, /Duplicate groups: 6 \(5 strong, 1 to review\)/);
});

test("a baseline holds no record values, no IDs, no headers and no file name", (t) => {
  const file = path.join(tempDir(t), "base.json");
  ["id", "values"].forEach((kind) => {
    const args = kind === "id" ? ID : [];
    assert.equal(dedupe("audit", sample, ...args, "--write-baseline", file, "--force").code, 0);
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /^[\s\[\]{}",:a-zB0-9-]+$/);
    const words = new Set();
    fs.readFileSync(sample, "utf8")
      .split(/[\r\n,]+/)
      .forEach((cell) => cell.trim().length >= 3 && words.add(cell.trim().toLowerCase()));
    assert.ok(words.size > 50);
    words.forEach((word) => assert.ok(!text.toLowerCase().includes(word), word));
    assert.doesNotMatch(text, /accounts|sample|example|555/i);
    assert.equal(JSON.parse(text).keyedBy, kind);
  });
});

test("the same groups give the same file, whatever order the rows are in", (t) => {
  const dir = tempDir(t);
  const lines = fs.readFileSync(sample, "utf8").split(/\r?\n/).filter((line) => line !== "");
  const shuffled = path.join(dir, "shuffled.csv");
  fs.writeFileSync(shuffled, [lines[0]].concat(lines.slice(1).reverse()).join("\n") + "\n");
  [ID, []].forEach((args, index) => {
    const a = path.join(dir, `a${index}.json`);
    const b = path.join(dir, `b${index}.json`);
    assert.equal(dedupe("audit", sample, ...args, "--write-baseline", a).code, 0);
    assert.equal(dedupe("audit", shuffled, ...args, "--write-baseline", b).code, 0);
    assert.equal(fs.readFileSync(a, "utf8"), fs.readFileSync(b, "utf8"));
    const again = dedupe("audit", shuffled, ...args, "--baseline", a);
    assert.match(again.out, /Baseline: 0 new groups, 7 known, 0 resolved\./);
  });
});

test("--baseline reports only the new groups, with the new, known and resolved counts", (t) => {
  const base = lastWeek(t);
  const result = dedupe("audit", sample, ...ID, "--baseline", base);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.match(result.out, /New duplicate groups: 2 \(1 strong, 1 to review\)/);
  assert.match(result.out, /Records in a group: 4 \(16\.0% of the file\)/);
  assert.match(result.out, /Baseline: 2 new groups, 5 known, 1 resolved\. Compared with .*base\.json, which holds 6 groups\. Known groups are left out of this result\./);
  assert.deepEqual(result.out.match(/^Group \d+\./gm), ["Group 1.", "Group 2."]);
  assert.match(result.out, /summitrow\.example/);
  assert.match(result.out, /lanternfish\.example/);
  // A known group is not printed.
  const full = dedupe("audit", sample, ...ID);
  assert.equal(full.out.match(/^Group \d+\./gm).length, 7);
});

test("the counts agree with what trend says about the same two exports", (t) => {
  const trend = JSON.parse(dedupe("trend", earlier, sample, ...ID, "--json").out);
  const audit = JSON.parse(dedupe("audit", sample, ...ID, "--baseline", lastWeek(t), "--json").out);
  assert.equal(audit.baseline.newGroups, trend.newGroups);
  assert.equal(audit.baseline.resolvedGroups, trend.resolvedGroups);
  assert.equal(audit.baseline.knownGroups, trend.unchangedGroups);
  assert.deepEqual(audit.duplicateGroups.map((group) => group.key).sort(), trend.new.map((group) => group.key).sort());
});

test("--json carries the counts, and its groups and totals are the new groups only", (t) => {
  const base = lastWeek(t);
  const result = dedupe("audit", sample, ...ID, "--baseline", base, "--json");
  assert.equal(result.code, 0);
  const data = JSON.parse(result.out);
  assert.deepEqual(data.baseline, { file: base, keyedBy: "id", members: "record", sources: 1, groupsInBaseline: 6, newGroups: 2, knownGroups: 5, resolvedGroups: 1 });
  assert.equal(data.groups, 2);
  assert.equal(data.strongGroups, 1);
  assert.equal(data.recordsInGroups, 4);
  assert.equal(data.shareAffected, 16);
  assert.equal(data.duplicateGroups.length, 2);
  assert.equal(data.baselineSaved, undefined);
});

test("--json says what --write-baseline saved", (t) => {
  const file = path.join(tempDir(t), "base.json");
  const data = JSON.parse(dedupe("audit", sample, "--write-baseline", file, "--json").out);
  assert.deepEqual(data.baselineSaved, { out: file, groups: 7, keyedBy: "values", members: "record", sources: 1 });
  assert.equal(data.baseline, undefined);
  assert.equal(data.groups, 7);
});

test("Markdown, printed or saved, and the HTML report carry the three counts", (t) => {
  const base = lastWeek(t);
  const dir = path.dirname(base);
  const printed = dedupe("audit", sample, ...ID, "--baseline", base, "--format", "markdown").out;
  const md = path.join(dir, "report.md");
  const html = path.join(dir, "report.html");
  assert.equal(dedupe("audit", sample, ...ID, "--baseline", base, "--report", md).code, 0);
  assert.equal(dedupe("audit", sample, ...ID, "--baseline", base, "--report", html).code, 0);
  [printed, fs.readFileSync(md, "utf8")].forEach((text) => {
    assert.match(text, /\| New groups, not in the baseline \| 2 \|/);
    assert.match(text, /\| Known groups, in the baseline and left out \| 5 \|/);
    assert.match(text, /\| Resolved groups, in the baseline and not found now \| 1 \|/);
    assert.match(text, /\| Groups in the baseline \| 6 \|/);
    assert.match(text, /\| Duplicate groups \| 2 \|/);
    assert.match(text, /## New duplicate groups/);
    assert.match(text, /Every count and every group below is for new groups only/);
    assert.equal(text.match(/^### Group /gm).length, 2);
  });
  const page = fs.readFileSync(html, "utf8");
  assert.match(page, /New groups, not in the baseline<\/td>\s*<td[^>]*>2</);
  assert.match(page, /Known groups, in the baseline and left out<\/td>\s*<td[^>]*>5</);
  assert.match(page, /Resolved groups, in the baseline and not found now<\/td>\s*<td[^>]*>1</);
  // Without --baseline none of this is in a report.
  assert.doesNotMatch(dedupe("audit", sample, ...ID, "--format", "markdown").out, /baseline/i);
});

test("the exit code goes by the new groups only", (t) => {
  const base = lastWeek(t);
  const dir = path.dirname(base);
  assert.equal(dedupe("audit", sample, ...ID, "--baseline", base, "--fail-on-duplicates").code, 1);
  // 4 of 25 records are in a new group: 16%. Without the baseline it is 56%.
  assert.equal(dedupe("audit", sample, ...ID, "--baseline", base, "--fail-over", "20").code, 0);
  assert.equal(dedupe("audit", sample, ...ID, "--fail-over", "20").code, 3);
  const over = dedupe("audit", sample, ...ID, "--baseline", base, "--fail-over", "10");
  assert.equal(over.code, 3);
  assert.match(over.out, /Over the limit: 16\.00% of records are in a new duplicate group\. --fail-over allows 10%\./);
  // A baseline of this week's export: nothing is new, so nothing fails.
  const now = path.join(dir, "now.json");
  assert.equal(dedupe("audit", sample, ...ID, "--write-baseline", now).code, 0);
  const quiet = dedupe("audit", sample, ...ID, "--baseline", now, "--fail-on-duplicates", "--fail-over", "0");
  assert.equal(quiet.code, 0);
  assert.match(quiet.out, /No new duplicates found\./);
  assert.match(quiet.out, /Baseline: 0 new groups, 7 known, 0 resolved\./);
  assert.doesNotMatch(quiet.out, /^Group \d/m);
  const data = JSON.parse(dedupe("audit", sample, ...ID, "--baseline", now, "--json").out);
  assert.equal(data.groups, 0);
  assert.deepEqual(data.duplicateGroups, []);
});

test("--baseline with --write-baseline saves the new and the known groups, to roll the baseline forward", (t) => {
  const base = lastWeek(t);
  const next = path.join(path.dirname(base), "next.json");
  const result = dedupe("audit", sample, ...ID, "--baseline", base, "--write-baseline", next);
  assert.equal(result.code, 0);
  assert.match(result.out, /Baseline: 2 new groups, 5 known, 1 resolved\./);
  assert.match(result.out, /Saved the baseline to .*next\.json: 7 groups/);
  const alone = path.join(path.dirname(base), "alone.json");
  dedupe("audit", sample, ...ID, "--write-baseline", alone);
  assert.equal(fs.readFileSync(next, "utf8"), fs.readFileSync(alone, "utf8"));
  // The earlier baseline was only read.
  assert.equal(JSON.parse(fs.readFileSync(base, "utf8")).groups.length, 6);
});

test("--out and --merge-map hold the new groups only, and the run says so", (t) => {
  const base = lastWeek(t);
  const dir = path.dirname(base);
  const out = path.join(dir, "groups.csv");
  const map = path.join(dir, "map.csv");
  const result = dedupe("audit", sample, ...ID, "--baseline", base, "--out", out, "--merge-map", map);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved every new group to .*groups\.csv\. Groups in the baseline are not in it\./);
  assert.match(result.out, /Groups in the baseline are not in the merge map\./);
  const rows = fs.readFileSync(out, "utf8").trim().split(/\r?\n/);
  assert.equal(rows.length, 1 + 4);
  assert.equal(fs.readFileSync(map, "utf8").trim().split(/\r?\n/).length, 1 + 2);
});

test("--top and --by work on the new groups", (t) => {
  const base = lastWeek(t);
  const top = dedupe("audit", sample, ...ID, "--baseline", base, "--top", "1");
  assert.match(top.out, /Showing the 1 largest of 2 groups\./);
  const by = JSON.parse(dedupe("audit", sample, ...ID, "--baseline", base, "--by", "City", "--json").out);
  assert.equal(by.by.values.reduce((sum, entry) => sum + entry.inGroups, 0), 4);
});

test("a group skipped with --decisions is not new, not known and not resolved", (t) => {
  const base = lastWeek(t);
  const dir = path.dirname(base);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, ...ID, "--out", groups).code, 0);
  const csv = require("../lib/csv.js");
  const parsed = csv.parse(fs.readFileSync(groups, "utf8"), {});
  const group = parsed.headers.indexOf("Group");
  const decision = parsed.headers.indexOf("Decision");
  // Group 1 is in last week's baseline too. Mark it.
  const edited = [parsed.headers].concat(parsed.rows.map((row) => row.map((cell, index) => (index === decision && row[group] === "1" ? "not a duplicate" : cell))));
  const decisions = path.join(dir, "decisions.csv");
  fs.writeFileSync(decisions, csv.serialize(edited) + "\r\n");
  const result = dedupe("audit", sample, ...ID, "--baseline", base, "--decisions", decisions, "--json");
  const data = JSON.parse(result.out);
  assert.equal(data.skippedByDecision, 1);
  assert.deepEqual(data.baseline, { file: base, keyedBy: "id", members: "record", sources: 1, groupsInBaseline: 6, newGroups: 2, knownGroups: 4, resolvedGroups: 1 });
});

test("several files audited as one set work with a baseline, given in the same order", (t) => {
  const dir = tempDir(t);
  const contacts = path.join(__dirname, "..", "sample", "contacts.csv");
  const base = path.join(dir, "base.json");
  const saved = dedupe("audit", sample, contacts, "--write-baseline", base);
  assert.match(saved.out, /with the same files in the same order and the same --id and matching options/);
  const first = JSON.parse(dedupe("audit", sample, contacts, "--write-baseline", base, "--force", "--json").out);
  assert.ok(first.groups > 0);
  assert.deepEqual(first.baselineSaved, { out: base, groups: first.groups, keyedBy: "values", members: "file-and-record", sources: 2 });
  const file = JSON.parse(fs.readFileSync(base, "utf8"));
  assert.equal(file.members, "file-and-record");
  assert.equal(file.sources, 2);
  const again = JSON.parse(dedupe("audit", sample, contacts, "--baseline", base, "--json").out);
  assert.deepEqual(again.baseline, {
    file: base,
    keyedBy: "values",
    members: "file-and-record",
    sources: 2,
    groupsInBaseline: first.groups,
    newGroups: 0,
    knownGroups: first.groups,
    resolvedGroups: 0,
  });
  // A record is told apart by the place of its file, so the other order makes
  // the groups look new. It never makes a new group look known.
  const swapped = JSON.parse(dedupe("audit", contacts, sample, "--baseline", base, "--json").out);
  assert.equal(swapped.baseline.knownGroups, 0);
  assert.equal(swapped.baseline.newGroups, first.groups);
  assert.equal(swapped.baseline.resolvedGroups, first.groups);
});

// Two exports that number their records the same way: A-1 and A-2 are one
// company in the first file and another company in the second.
function reusedIds(dir) {
  const head = "Account ID,Account Name,Website\n";
  const one = path.join(dir, "east.csv");
  const two = path.join(dir, "west.csv");
  const clean = path.join(dir, "west-clean.csv");
  fs.writeFileSync(one, head + "A-1,Harbor Kite Supply,harborkite.example\nA-2,Harbor Kite Supply Inc,harborkite.example\n");
  fs.writeFileSync(two, head + "A-1,Juniper Lane Bakery,juniperlane.example\nA-2,Juniper Lane Bakery LLC,juniperlane.example\n");
  fs.writeFileSync(clean, head + "A-1,Juniper Lane Bakery,juniperlane.example\nA-2,Quill and Fern Press,quillfern.example\n");
  return { one, two, clean };
}

test("the same IDs in two files are two different groups in a baseline", (t) => {
  const dir = tempDir(t);
  const { one, two, clean } = reusedIds(dir);
  const base = path.join(dir, "base.json");
  // Both files hold a group of A-1 and A-2. The baseline keeps both.
  const saved = dedupe("audit", one, two, ...ID, "--write-baseline", base);
  assert.equal(saved.code, 0, saved.err);
  assert.match(saved.out, /Saved the baseline to .*: 2 groups, each as a fingerprint/);
  assert.equal(JSON.parse(fs.readFileSync(base, "utf8")).groups.length, 2);
  assert.match(dedupe("audit", one, two, ...ID, "--baseline", base).out, /Baseline: 0 new groups, 2 known, 0 resolved\. Compared with .*, which holds 2 groups\./);

  // A baseline from a run where only the first file had the group.
  const earlierBase = path.join(dir, "earlier.json");
  assert.match(dedupe("audit", one, clean, ...ID, "--write-baseline", earlierBase).out, /: 1 group, each as a fingerprint/);
  // The second file now has a group with the same two IDs. It is new.
  const result = dedupe("audit", one, two, ...ID, "--baseline", earlierBase, "--fail-on-duplicates");
  assert.equal(result.code, 1);
  assert.match(result.out, /Baseline: 1 new group, 1 known, 0 resolved\. Compared with .*, which holds 1 group\./);
  assert.match(result.out, /Juniper Lane Bakery/);
  assert.doesNotMatch(result.out, /Harbor Kite/);
  // And when the first file is cleaned up, its group is resolved, not known.
  const after = dedupe("audit", clean, two, ...ID, "--baseline", earlierBase);
  assert.match(after.out, /Baseline: 1 new group, 0 known, 1 resolved\./);
});

test("a baseline from another number of files is refused, in both directions", (t) => {
  const dir = tempDir(t);
  const { one, two } = reusedIds(dir);
  const single = path.join(dir, "single.json");
  const pair = path.join(dir, "pair.json");
  assert.equal(dedupe("audit", one, ...ID, "--write-baseline", single).code, 0);
  assert.equal(dedupe("audit", one, two, ...ID, "--write-baseline", pair).code, 0);
  const more = dedupe("audit", one, two, ...ID, "--baseline", single, "--fail-on-duplicates");
  assert.equal(more.code, 2);
  assert.equal(more.out, "");
  assert.match(more.err, /single\.json was saved from 1 file and this run reads 2\. .*give the same files in the same order, or save a new baseline with --write-baseline\./);
  const fewer = dedupe("audit", one, ...ID, "--baseline", pair);
  assert.equal(fewer.code, 2);
  assert.equal(fewer.out, "");
  assert.match(fewer.err, /pair\.json was saved from 2 files and this run reads 1\./);
  // One file still works as before.
  assert.match(dedupe("audit", one, ...ID, "--baseline", single).out, /Baseline: 0 new groups, 1 known, 0 resolved\./);
});

test("a baseline that does not say how its files are told apart is refused", (t) => {
  const dir = tempDir(t);
  const print = "a".repeat(64);
  const old = JSON.stringify({ format: "dedupe-baseline", version: 1, hash: "sha256", keyedBy: "id", groups: [print] });
  const cases = [
    [old, /does not say how many files it was saved from\. .*Save a new baseline with --write-baseline\./],
    [valid([print], { sources: undefined }), /does not say how many files it was saved from/],
    [valid([print], { members: undefined }), /does not say how many files it was saved from/],
    [valid([print], { members: "base-name" }), /tells the files of a run apart in a way this program does not know/],
    [valid([print], { members: "constructor" }), /in a way this program does not know/],
    [valid([print], { members: ["record"] }), /in a way this program does not know/],
    [valid([print], { members: "file-and-record" }), /number of files does not fit/],
    [valid([print], { members: "record", sources: 2 }), /number of files does not fit/],
    [valid([print], { sources: 0 }), /number of files does not fit/],
    [valid([print], { sources: 1.5 }), /number of files does not fit/],
    [valid([print], { sources: "1" }), /number of files does not fit/],
    [valid([print], { sources: [1] }), /number of files does not fit/],
    [valid([print], { members: "file-and-record", sources: 1e9 }), /number of files does not fit/],
  ];
  cases.forEach(([text, message], index) => {
    const file = path.join(dir, `rule${index}.json`);
    fs.writeFileSync(file, text);
    const result = dedupe("audit", sample, ...ID, "--baseline", file, "--fail-on-duplicates");
    assert.equal(result.code, 2, text);
    assert.match(result.err, message, text);
    assert.equal(result.out, "", text);
  });
});

test("the group keys a decisions file goes by do not change with several files", (t) => {
  const keys = require("../lib/keys.js");
  const csv = require("../lib/csv.js");
  const dir = tempDir(t);
  const { one, two } = reusedIds(dir);
  const data = JSON.parse(dedupe("audit", one, two, ...ID, "--json").out);
  // The key is built from the IDs alone, with nothing about the file in it.
  const key = keys.groupKey(["id:A-1", "id:A-2"]);
  assert.deepEqual(data.duplicateGroups.map((group) => group.key), [key, key]);
  // A groups file saved from several files still skips its groups when passed back.
  const contacts = path.join(__dirname, "..", "sample", "contacts.csv");
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, contacts, "--out", groups).code, 0);
  const parsed = csv.parse(fs.readFileSync(groups, "utf8"), {});
  const decision = parsed.headers.indexOf("Decision");
  assert.ok(decision >= 0);
  const edited = [parsed.headers].concat(parsed.rows.map((row) => row.map((cell, index) => (index === decision ? "not a duplicate" : cell))));
  const decisions = path.join(dir, "decisions.csv");
  fs.writeFileSync(decisions, csv.serialize(edited) + "\r\n");
  const all = JSON.parse(dedupe("audit", sample, contacts, "--json").out).groups;
  const skipped = JSON.parse(dedupe("audit", sample, contacts, "--decisions", decisions, "--json").out);
  assert.ok(all > 0);
  assert.equal(skipped.skippedByDecision, all);
  assert.equal(skipped.groups, 0);
});

test("a file with no duplicates gives an empty baseline, and against it every group is new", (t) => {
  const dir = tempDir(t);
  const clean = path.join(dir, "clean.csv");
  fs.writeFileSync(clean, "Name,Email\nAcme,a@acme.example\nBolt,b@bolt.example\n");
  const base = path.join(dir, "empty.json");
  assert.match(dedupe("audit", clean, "--write-baseline", base).out, /Saved the baseline to .*: 0 groups/);
  assert.deepEqual(JSON.parse(fs.readFileSync(base, "utf8")).groups, []);
  const result = dedupe("audit", sample, "--baseline", base, "--fail-on-duplicates");
  assert.equal(result.code, 1);
  assert.match(result.out, /Baseline: 7 new groups, 0 known, 0 resolved\. Compared with .*, which holds 0 groups\./);
  const none = dedupe("audit", clean, "--baseline", base, "--fail-on-duplicates");
  assert.equal(none.code, 0);
  assert.match(none.out, /No new duplicates found\./);
});

test("without the two options nothing about a baseline is printed and no file is written", (t) => {
  const dir = tempDir(t);
  const copy = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, copy);
  const text = dedupe("audit", copy, ...ID);
  assert.doesNotMatch(text.out, /Baseline:|fingerprint|new duplicate/i);
  const data = JSON.parse(dedupe("audit", copy, ...ID, "--json").out);
  assert.equal(Object.hasOwn(data, "baseline"), false);
  assert.equal(Object.hasOwn(data, "baselineSaved"), false);
  assert.deepEqual(fs.readdirSync(dir), ["accounts.csv"]);
});

test("a baseline that is missing, or is not a file, stops the run with code 2", (t) => {
  const dir = tempDir(t);
  const missing = dedupe("audit", sample, "--baseline", path.join(dir, "none.json"));
  assert.equal(missing.code, 2);
  assert.match(missing.err, /Cannot find .*none\.json\./);
  assert.equal(missing.out, "");
  const folder = dedupe("audit", sample, "--baseline", dir);
  assert.equal(folder.code, 2);
  assert.match(folder.err, /is not a file\./);
  const piped = dedupe("audit", sample, "--baseline", "-");
  assert.equal(piped.code, 2);
  assert.match(piped.err, /--baseline needs a file name\. It cannot be read from standard input\./);
  const forgotten = dedupe("audit", sample, "--baseline", "--json");
  assert.equal(forgotten.code, 2);
  assert.match(forgotten.err, /--baseline needs a value/);
});

test("a malformed baseline stops the run with code 2 and a message, and prints no result", (t) => {
  const dir = tempDir(t);
  const print = "a".repeat(64);
  const cases = [
    ["", /is not a baseline file\. It is not valid JSON\./],
    ["{", /It is not valid JSON\./],
    ["Name,Email\nAcme,a@acme.example\n", /It is not valid JSON\./],
    ["null", /is not a baseline file\./],
    ["42", /is not a baseline file\./],
    ['"dedupe-baseline"', /is not a baseline file\./],
    [JSON.stringify([print]), /is not a baseline file\./],
    [JSON.stringify({ groups: [print] }), /is not a baseline file\./],
    [valid([print], { format: "something-else" }), /is not a baseline file\./],
    [valid([print], { format: ["dedupe-baseline"] }), /is not a baseline file\./],
    [valid([print], { hash: "md5" }), /a kind of fingerprint this program does not know/],
    [valid([print], { hash: undefined }), /a kind of fingerprint this program does not know/],
    [valid([print], { keyedBy: "rows" }), /does not say whether its groups go by record ID or by values/],
    [valid([print], { keyedBy: "constructor" }), /does not say whether/],
    [valid([print], { keyedBy: ["id"] }), /does not say whether/],
    [valid(undefined, { groups: undefined }), /no list of groups/],
    [valid(undefined, { groups: { 0: print, length: 1 } }), /no list of groups/],
    [valid(undefined, { groups: print }), /no list of groups/],
    [valid([print, "A".repeat(64)]), /an entry that is not a fingerprint, at place 2/],
    [valid([print.slice(1)]), /an entry that is not a fingerprint, at place 1/],
    [valid([print + "a"]), /not a fingerprint/],
    [valid([print + "\n"]), /not a fingerprint/],
    [valid([42]), /not a fingerprint/],
    [valid([null]), /not a fingerprint/],
    [valid([[print]]), /not a fingerprint/],
    [valid(["g-0123456789abcdef"]), /not a fingerprint/],
    [valid(["../../../etc/passwd"]), /not a fingerprint/],
  ];
  cases.forEach(([text, message], index) => {
    const file = path.join(dir, `bad${index}.json`);
    fs.writeFileSync(file, text);
    const result = dedupe("audit", sample, ...ID, "--baseline", file, "--fail-on-duplicates");
    assert.equal(result.code, 2, text.slice(0, 80));
    assert.match(result.err, message, text.slice(0, 80));
    assert.equal(result.out, "", text.slice(0, 80));
  });
  // A binary file is refused the same way.
  const binary = path.join(dir, "binary.json");
  fs.writeFileSync(binary, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0xff, 0xfe]));
  assert.match(dedupe("audit", sample, "--baseline", binary).err, /is not a baseline file/);
});

test("a baseline in another format version is refused, and the message names both versions", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "base.json");
  fs.writeFileSync(file, valid(["a".repeat(64)], { version: 2 }));
  const newer = dedupe("audit", sample, ...ID, "--baseline", file);
  assert.equal(newer.code, 2);
  assert.match(newer.err, /was saved in baseline format 2\. This version of dedupe reads format 1\./);
  assert.equal(newer.out, "");
  [0, -1, 1.5, "1", null, true, [1], 1e300, undefined].forEach((version) => {
    fs.writeFileSync(file, valid([], { version }));
    const result = dedupe("audit", sample, ...ID, "--baseline", file);
    assert.equal(result.code, 2, String(version));
    assert.match(result.err, /without a format version this program knows/, String(version));
  });
});

test("a baseline over 64 MB is refused before it is read", (t) => {
  const file = path.join(tempDir(t), "huge.json");
  fs.writeFileSync(file, valid([]));
  // Sets the size without writing the bytes.
  fs.truncateSync(file, baseline.MAX_BASELINE_BYTES + 1);
  const result = dedupe("audit", sample, "--baseline", file);
  assert.equal(result.code, 2);
  assert.match(result.err, /is too large for a baseline file\. The limit is 64 MB\./);
  assert.equal(result.out, "");
});

test("a baseline saved with --id is refused without it, and the other way round", (t) => {
  const byId = lastWeek(t);
  const without = dedupe("audit", sample, "--baseline", byId);
  assert.equal(without.code, 2);
  assert.match(without.err, /was saved with --id, so its groups go by record ID\. Name the same ID column with --id/);
  const byValues = path.join(path.dirname(byId), "values.json");
  assert.equal(dedupe("audit", earlier, "--write-baseline", byValues).code, 0);
  const withId = dedupe("audit", sample, ...ID, "--baseline", byValues);
  assert.equal(withId.code, 2);
  assert.match(withId.err, /was saved without --id, so its groups go by cleaned values\./);
  // Keyed by values on both sides it works.
  assert.match(dedupe("audit", sample, "--baseline", byValues).out, /Baseline: \d+ new groups?, \d+ known, \d+ resolved\./);
});

test("extra keys, a byte order mark and repeated entries are harmless, so a later version can add a key", (t) => {
  const base = lastWeek(t);
  const saved = JSON.parse(fs.readFileSync(base, "utf8"));
  const later = Object.assign({}, saved, { savedOn: "2026-12-29", note: { any: "thing" }, groups: saved.groups.concat(saved.groups) });
  fs.writeFileSync(base, "\ufeff" + JSON.stringify(later));
  const result = dedupe("audit", sample, ...ID, "--baseline", base);
  assert.equal(result.code, 0);
  assert.match(result.out, /Baseline: 2 new groups, 5 known, 1 resolved\. Compared with .*, which holds 6 groups\./);
});

test("nothing in a baseline is used as a path or an option", (t) => {
  const dir = tempDir(t);
  const copy = path.join(dir, "accounts.csv");
  fs.copyFileSync(sample, copy);
  const before = fs.readFileSync(copy, "utf8");
  const target = path.join(dir, "planted.json");
  const base = path.join(dir, "base.json");
  const hostile =
    '{"__proto__": {"force": true, "out": ' +
    JSON.stringify(target) +
    '}, "constructor": {"prototype": {"writeBaseline": ' +
    JSON.stringify(target) +
    "}}, " +
    valid([], { out: target, report: target, writeBaseline: target, file: copy, files: [target], include: "../../planted.json", force: true, failOnDuplicates: true, id: "Account ID" }).slice(1);
  fs.writeFileSync(base, hostile);
  const cwd = fs.readdirSync(process.cwd()).sort();
  const result = dedupe("audit", copy, ...ID, "--baseline", base);
  assert.equal(result.code, 0);
  assert.match(result.out, /Baseline: 7 new groups, 0 known, 0 resolved\./);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "base.json"]);
  assert.deepEqual(fs.readdirSync(process.cwd()).sort(), cwd);
  assert.equal(fs.readFileSync(copy, "utf8"), before);
  assert.equal(fs.readFileSync(base, "utf8"), hostile);
  assert.equal({}.force, undefined);
  assert.equal({}.writeBaseline, undefined);
  // The parser returns only what it checked.
  assert.deepEqual(Object.keys(baseline.parse(hostile)).sort(), ["groups", "keyedBy", "members", "ok", "sources"]);
});

test("--write-baseline never writes over a file being read, with or without --force", (t) => {
  const dir = tempDir(t);
  // An export whose name ends in .json, so only the input check stands in the way.
  const data = path.join(dir, "export.json");
  fs.copyFileSync(sample, data);
  const before = fs.readFileSync(data, "utf8");
  [[], ["--force"]].forEach((force) => {
    const onInput = dedupe("audit", data, "--write-baseline", data, ...force);
    assert.equal(onInput.code, 2);
    assert.match(onInput.err, /is a file being read\. Choose a different name for the output\./);
    assert.equal(fs.readFileSync(data, "utf8"), before);
  });
  // The baseline being read cannot be the one being written.
  const base = path.join(dir, "base.json");
  assert.equal(dedupe("audit", earlier, ...ID, "--write-baseline", base).code, 0);
  const saved = fs.readFileSync(base, "utf8");
  [[], ["--force"]].forEach((force) => {
    const same = dedupe("audit", sample, ...ID, "--baseline", base, "--write-baseline", base, ...force);
    assert.equal(same.code, 2);
    assert.match(same.err, /is a file being read/);
    // Also by another spelling of the same path.
    const spelled = dedupe("audit", sample, ...ID, "--baseline", base, "--write-baseline", path.join(dir, "sub", "..", "base.json"), ...force);
    assert.equal(spelled.code, 2);
    assert.match(spelled.err, /is a file being read/);
  });
  assert.equal(fs.readFileSync(base, "utf8"), saved);
  // A hard link is a second name for the same file.
  const link = path.join(dir, "link.json");
  let linked = true;
  try {
    fs.linkSync(base, link);
  } catch {
    linked = false;
  }
  if (linked && fs.statSync(link, { bigint: true }).ino !== 0n) {
    const result = dedupe("audit", sample, ...ID, "--baseline", base, "--write-baseline", link, "--force");
    assert.equal(result.code, 2);
    assert.match(result.err, /is a file being read/);
    assert.equal(fs.readFileSync(base, "utf8"), saved);
  }
});

test("--write-baseline does not follow a symbolic link onto a file being read", (t) => {
  const dir = tempDir(t);
  const base = path.join(dir, "base.json");
  assert.equal(dedupe("audit", earlier, ...ID, "--write-baseline", base).code, 0);
  const saved = fs.readFileSync(base, "utf8");
  const link = path.join(dir, "link.json");
  try {
    fs.symlinkSync(base, link);
  } catch {
    return t.skip("symbolic links are not available here");
  }
  const result = dedupe("audit", sample, ...ID, "--baseline", base, "--write-baseline", link, "--force");
  assert.equal(result.code, 2);
  assert.match(result.err, /is a file being read/);
  assert.equal(fs.readFileSync(base, "utf8"), saved);
});

test("--write-baseline needs --force to replace a file, needs a .json name, and its own name", (t) => {
  const dir = tempDir(t);
  const base = path.join(dir, "base.json");
  fs.writeFileSync(base, "keep me");
  const exists = dedupe("audit", sample, "--write-baseline", base);
  assert.equal(exists.code, 2);
  assert.match(exists.err, /already exists\. Use --force to replace it\./);
  assert.equal(fs.readFileSync(base, "utf8"), "keep me");
  assert.equal(dedupe("audit", sample, "--write-baseline", base, "--force").code, 0);
  assert.equal(JSON.parse(fs.readFileSync(base, "utf8")).groups.length, 7);

  ["base.csv", "base", "base.json.txt", "-", "base.json "].forEach((name) => {
    const result = dedupe("audit", sample, "--write-baseline", path.join(dir, name));
    assert.equal(result.code, 2, name);
    assert.match(result.err, /--write-baseline needs a file name that ends in \.json/, name);
  });
  const shared = path.join(dir, "both.json");
  const twice = dedupe("audit", sample, "--out", shared, "--write-baseline", shared);
  assert.equal(twice.code, 2);
  assert.match(twice.err, /is named for two outputs/);
  const forgotten = dedupe("audit", sample, "--write-baseline", "--force");
  assert.equal(forgotten.code, 2);
  assert.match(forgotten.err, /--write-baseline needs a value, and --force is another option/);
  assert.deepEqual(fs.readdirSync(dir), ["base.json"]);
});

test("a refused baseline output stops the run before any other file is written", (t) => {
  const dir = tempDir(t);
  const base = path.join(dir, "base.json");
  fs.writeFileSync(base, "keep me");
  const result = dedupe("audit", sample, ...ID, "--out", path.join(dir, "groups.csv"), "--report", path.join(dir, "r.md"), "--write-baseline", base);
  assert.equal(result.code, 2);
  assert.deepEqual(fs.readdirSync(dir), ["base.json"]);
});

test("a saved baseline can be read by its owner only", { skip: process.platform === "win32" }, (t) => {
  const base = lastWeek(t);
  assert.equal(fs.statSync(base).mode & 0o777, 0o600);
});

test("a baseline is not saved from an export that was cut off at --max-rows", (t) => {
  const file = path.join(tempDir(t), "base.json");
  const result = dedupe("audit", sample, "--max-rows", "10", "--write-baseline", file);
  assert.equal(result.code, 2);
  assert.match(result.err, /has more than 10 records, so the baseline would be missing the rest\..*Nothing was written\./);
  assert.equal(fs.existsSync(file), false);
});

test("--baseline is refused when the export was cut off at --max-rows, instead of counting the rest as resolved", (t) => {
  const dir = tempDir(t);
  const base = path.join(dir, "base.json");
  assert.match(dedupe("audit", sample, ...ID, "--write-baseline", base).out, /: 7 groups, each as a fingerprint/);
  const out = path.join(dir, "groups.csv");
  const next = path.join(dir, "next.json");
  const cut = dedupe("audit", sample, ...ID, "--baseline", base, "--max-rows", "10", "--out", out, "--write-baseline", next, "--fail-on-duplicates");
  assert.equal(cut.code, 2);
  assert.equal(cut.out, "");
  assert.match(cut.err, /has more than 10 records, so a comparison with the baseline would count groups in the rest as resolved\. Raise --max-rows to read the whole file\./);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["base.json"]);
  assert.equal(dedupe("audit", sample, ...ID, "--baseline", base, "--max-rows", "10", "--json").code, 2);
  // Any one cut off file of several is enough.
  const contacts = path.join(__dirname, "..", "sample", "contacts.csv");
  const pair = path.join(dir, "pair.json");
  assert.equal(dedupe("audit", contacts, sample, "--write-baseline", pair).code, 0);
  const several = dedupe("audit", contacts, sample, "--baseline", pair, "--max-rows", "20");
  assert.equal(several.code, 2);
  assert.match(several.err, /accounts\.csv has more than 20 records/);
  // A limit the file fits in changes nothing: the sample has 25 records.
  const whole = dedupe("audit", sample, ...ID, "--baseline", base, "--max-rows", "25");
  assert.equal(whole.code, 0);
  assert.match(whole.out, /Baseline: 0 new groups, 7 known, 0 resolved\./);
});

test("the two options only work with audit, and cannot be set in a settings file", (t) => {
  const dir = tempDir(t);
  const base = lastWeek(t);
  ["check", "clean", "trend", "health", "explain", "init", "apply"].forEach((command) => {
    const read = dedupe(command, sample, "--baseline", base);
    assert.equal(read.code, 2, command);
    assert.match(read.err, /--baseline does not work with/, command);
    const write = dedupe(command, sample, "--write-baseline", path.join(dir, "x.json"));
    assert.equal(write.code, 2, command);
    assert.match(write.err, /--write-baseline does not work with/, command);
  });
  ["baseline", "writeBaseline"].forEach((key) => {
    const config = path.join(dir, `${key}.json`);
    fs.writeFileSync(config, JSON.stringify({ [key]: path.join(dir, "planted.json") }));
    const result = dedupe("audit", sample, "--config", config);
    assert.equal(result.code, 2, key);
    assert.match(result.err, new RegExp(`"${key}" cannot be set in a settings file`), key);
  });
  assert.equal(fs.existsSync(path.join(dir, "planted.json")), false);
});

test("the baseline code loads no module and touches no file", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "lib", "baseline.js"), "utf8");
  assert.doesNotMatch(code, /require\(/);
  assert.doesNotMatch(code, /\bfs\b|process\.|Math\.random|Date/);
});
