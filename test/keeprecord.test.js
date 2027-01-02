// apply can take the record to keep in each group from the reviewed file: a
// "Keep record" column that names a row of the group or a record ID. An empty
// cell goes by --keep. A value that is not in the group stops the run.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const keys = require("../lib/keys.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const ID = ["--id", "Account ID"];

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-keep-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function table(file) {
  return csv.parse(fs.readFileSync(file, "utf8"));
}

let serial = 0;

// Saves the groups of a file and fills in the review. marks is a list of
// { row, decision, keep }: row is the "Row in file" of the record whose line
// is typed on. edit(headers, rows) can change the file further.
function review(dir, marks, options) {
  const from = (options && options.file) || sample;
  const groups = path.join(dir, `groups-${++serial}.csv`);
  assert.equal(dedupe("audit", from, "--out", groups, ...((options && options.audit) || ID)).code, 0);
  const saved = table(groups);
  const at = (name) => saved.headers.lastIndexOf(name);
  marks.forEach((mark) => {
    const row = saved.rows.find((cells) => cells[at("Row in file")] === String(mark.row));
    assert.ok(row, `row ${mark.row}`);
    if (mark.decision !== undefined) row[at("Decision")] = mark.decision;
    if (mark.keep !== undefined) row[row.length - 1] = mark.keep;
  });
  let rows = [saved.headers].concat(saved.rows);
  if (options && options.edit) rows = options.edit(rows);
  const file = path.join(dir, `reviewed-${++serial}.csv`);
  fs.writeFileSync(file, csv.serialize(rows) + "\r\n");
  return file;
}

// The groups of the sample, by the rows of their records:
// 2+4, 5+8, 6+11, 7+16, 9+14 are strong. 12+20 and one more need review.
const ALL_STRONG = [2, 5, 6, 7, 9].map((row) => ({ row, decision: "merge" }));

test("audit --out ends with an empty Keep record column for the reviewer", (t) => {
  const dir = tempDir(t);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups, ...ID).code, 0);
  const saved = table(groups);
  assert.equal(saved.headers[saved.headers.length - 1], "Keep record");
  assert.equal(keys.KEEP_RECORD, "Keep record");
  // Every column that was there before is still where it was.
  assert.deepEqual(saved.headers.slice(0, 8), ["Group", "Match", "Why", "Suggested action", "Row in file", "Group key", "Decision", "Account ID"]);
  assert.deepEqual(saved.headers.slice(7, -1), table(sample).headers);
  saved.rows.forEach((row) => assert.equal(row[row.length - 1], ""));
});

test("the reviewer names the record to keep by ID, by row, or by a bare row number", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, [
    { row: 4, decision: "merge", keep: "A-1003" },
    { row: 5, decision: "merge", keep: "row 8" },
    { row: 6, decision: "merge", keep: "11" },
    { row: 7, decision: "merge" },
  ]);
  const out = path.join(dir, "clean.csv");
  const map = path.join(dir, "map.csv");
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--merge-map", map, "--removed", removed, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.equal(result.err, "");
  assert.match(result.out, /Merged: 4 groups marked "merge"/);
  assert.match(result.out, /Removed: 4 duplicate rows, keeping the record named in the decisions file in 3 groups and the most complete record in the other$/m);
  assert.doesNotMatch(result.out, /record kept is on another row/);
  // The merge map, the removed rows and the cleaned copy all follow the reviewer.
  const pairs = table(map).rows.map((row) => `${row[0]}<${row[1]}`);
  assert.deepEqual(pairs, ["A-1003<A-1001", "A-1007<A-1004", "A-1010<A-1005", "A-1006<A-1015"]);
  assert.deepEqual(table(removed).rows.map((row) => `${row[0]}>${row[1]}`), ["2>4", "5>8", "6>11", "16>7"]);
  const ids = table(out).rows.map((row) => row[0]);
  ["A-1003", "A-1007", "A-1010", "A-1006"].forEach((id) => assert.ok(ids.includes(id), id));
  ["A-1001", "A-1004", "A-1005", "A-1015"].forEach((id) => assert.equal(ids.includes(id), false, id));
  assert.equal(ids.length, 21);

  const json = JSON.parse(dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--force", "--json", ...ID).out);
  assert.equal(json.groupsKeptByReview, 3);
  assert.equal(json.groupsMerged, 4);
  assert.equal(json.keepRowDiffers, 0);
});

test("with --merge the named record is the one that is filled, and its own values stay", (t) => {
  const dir = tempDir(t);
  // Row 4 has no email. Row 2, which --keep would pick, has one.
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: "row 4" }]);
  const out = path.join(dir, "clean.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--merge", ...ID);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /keeping the record named in the decisions file in the group$/m);
  const saved = table(out);
  const kept = saved.rows.find((row) => row[0] === "A-1003");
  const cell = (name) => kept[saved.headers.indexOf(name)];
  assert.equal(cell("Account Name"), "Harbor and Pine Logistics, Inc.");
  assert.equal(cell("Phone"), "555.010.0101");
  assert.equal(cell("Billing Email"), "billing@harborpine.example");
  assert.equal(saved.rows.some((row) => row[0] === "A-1001"), false);
});

test("an empty Keep record cell goes by --keep, and a file from before the column gives the same result", (t) => {
  const dir = tempDir(t);
  const blank = review(dir, ALL_STRONG);
  // The same review as 0.8.0 saved it: no Keep record column.
  const old = review(dir, ALL_STRONG, { edit: (rows) => rows.map((row) => row.slice(0, -1)) });
  assert.equal(table(old).headers.includes("Keep record"), false);
  const files = {};
  const printed = {};
  [["blank", blank], ["old", old]].forEach(([name, reviewed]) => {
    ["complete", "oldest", "newest"].forEach((rule) => {
      const out = path.join(dir, `${name}-${rule}.csv`);
      const removed = path.join(dir, `${name}-${rule}-removed.csv`);
      const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--removed", removed, "--merge", "--keep", rule, ...ID);
      assert.equal(result.code, 0, result.err);
      files[`${name}-${rule}`] = fs.readFileSync(out, "utf8") + fs.readFileSync(removed, "utf8");
      printed[`${name}-${rule}`] = result.out.split("\n").filter((line) => !line.includes(dir)).join("\n");
      assert.match(result.out, new RegExp(`keeping the ${rule === "complete" ? "most complete" : rule} record in each group$`, "m"));
    });
  });
  ["complete", "oldest", "newest"].forEach((rule) => {
    assert.equal(files[`old-${rule}`], files[`blank-${rule}`]);
    assert.equal(printed[`old-${rule}`], printed[`blank-${rule}`]);
    // And both are what clean writes for the same groups.
    const out = path.join(dir, `clean-${rule}.csv`);
    const removed = path.join(dir, `clean-${rule}-removed.csv`);
    assert.equal(dedupe("clean", sample, "--out", out, "--removed", removed, "--merge", "--keep", rule, ...ID).code, 0);
    assert.equal(fs.readFileSync(out, "utf8") + fs.readFileSync(removed, "utf8"), files[`old-${rule}`]);
  });
  const json = JSON.parse(dedupe("apply", sample, "--decisions", old, "--out", path.join(dir, "j.csv"), "--json", ...ID).out);
  assert.equal(json.groupsKeptByReview, 0);
});

test("a keep value that is not in the group stops the run with code 2 and writes nothing", (t) => {
  const dir = tempDir(t);
  const refused = (marks, pattern, ...extra) => {
    const reviewed = review(dir, marks, extra.includes("no-id") ? { audit: [] } : undefined);
    const out = path.join(dir, `out-${++serial}.csv`);
    const removed = path.join(dir, `removed-${serial}.csv`);
    const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out, "--removed", removed, ...(extra.includes("no-id") ? [] : ID));
    assert.equal(result.code, 2, result.out);
    assert.equal(result.out, "");
    assert.match(result.err, /names a record that cannot be kept/);
    assert.match(result.err, /Nothing was written/);
    assert.match(result.err, pattern);
    assert.equal(fs.existsSync(out), false);
    assert.equal(fs.existsSync(removed), false);
    return result;
  };
  // The ID of a record in another group.
  refused([{ row: 5, decision: "merge", keep: "A-1001" }], /"A-1001", typed on row \d+ of that file, is not a record of the group\. Its records are on rows 5 and 8, with the IDs "A-1004", "A-1007"\./);
  // A row of another group, and a row that is not in the file.
  refused([{ row: 5, decision: "merge", keep: "row 2" }], /"row 2", typed on row \d+ of that file, is not a row of the group/);
  refused([{ row: 5, decision: "merge", keep: "9999" }], /is not a record of the group/);
  refused([{ row: 5, decision: "merge", keep: "row 0" }], /is not a row of the group/);
  // Anything that is not a row or an ID.
  refused([{ row: 5, decision: "merge", keep: "the good one" }], /"the good one"/);
  refused([{ row: 5, decision: "merge", keep: "keep" }], /is not a record of the group/);
  // Two rows of one group that name two different records.
  refused([{ row: 5, decision: "merge", keep: "A-1004" }, { row: 8, keep: "row 8" }], /name 2 different records to keep, on rows 5 and 8\. Name one\./);
  // A bad value is refused also when its group is not marked merge.
  refused([{ row: 2, decision: "merge" }, { row: 5, keep: "A-1001" }], /g-3ca1da095eeacb9f/);
  refused([{ row: 2, decision: "merge" }, { row: 5, decision: "not a duplicate", keep: "row 99" }], /is not a row of the group/);
  // An ID cannot be looked up without --id.
  refused([{ row: 2, decision: "merge", keep: "A-1001" }], /To name a record by its ID, name the ID column with --id\./, "no-id");
});

test("the same record named two ways is one choice, and a leading apostrophe from a spreadsheet is read through", (t) => {
  const dir = tempDir(t);
  const reviewed = review(dir, [
    { row: 2, decision: "merge", keep: "'A-1003" },
    { row: 4, keep: "ROW  4" },
    { row: 5, decision: "merge", keep: " A-1007 " },
  ]);
  const map = path.join(dir, "map.csv");
  const result = dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "out.csv"), "--merge-map", map, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /keeping the record named in the decisions file in each group$/m);
  assert.deepEqual(table(map).rows.map((row) => `${row[0]}<${row[1]}`), ["A-1003<A-1001", "A-1007<A-1004"]);
});

test("a number that is both an ID in the group and a row of the group is refused, and so is an ID on two of its records", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "numbers.csv");
  // Rows 2 and 3 are one group. The ID on row 2 is "3", the number of the other row.
  fs.writeFileSync(file, ["Id,Name,Email", "3,Acorn Ltd,a@acorn.example", "77,Acorn Limited,a@acorn.example", "5,Birch,b@birch.example", "5,Birch Co,b@birch.example"].join("\r\n") + "\r\n");
  const attempt = (marks) => {
    const reviewed = review(dir, marks, { file, audit: ["--id", "Id"] });
    const out = path.join(dir, `out-${++serial}.csv`);
    return Object.assign(dedupe("apply", file, "--decisions", reviewed, "--out", out, "--id", "Id"), { file: out });
  };
  const both = attempt([{ row: 2, decision: "merge", keep: "3" }]);
  assert.equal(both.code, 2);
  assert.match(both.err, /"3", typed on row 2 of that file, is the ID of the record on row 2 and also the number of row 3\. Write "row 2" or "row 3"\./);
  assert.equal(fs.existsSync(both.file), false);
  // Said with "row", it is plain. So is the other ID, which is no row of the group.
  assert.equal(attempt([{ row: 2, decision: "merge", keep: "row 3" }]).code, 0);
  const byId = attempt([{ row: 2, decision: "merge", keep: "77" }]);
  assert.equal(byId.code, 0, byId.err);
  assert.deepEqual(table(byId.file).rows.map((row) => row[0]), ["77", "5", "5"]);
  const twice = attempt([{ row: 4, decision: "merge", keep: "5" }]);
  assert.equal(twice.code, 2);
  assert.match(twice.err, /"5", typed on row \d+ of that file, is the ID of 2 records of the group, on rows 4 and 5\. Name the row, such as "row 4"\./);
  const byRow = attempt([{ row: 4, decision: "merge", keep: "row 5" }]);
  assert.equal(byRow.code, 0, byRow.err);
  assert.deepEqual(table(byRow.file).rows.map((row) => row[1]), ["Acorn Ltd", "Acorn Limited", "Birch Co"]);
});

test("an export with a column of its own called Keep record is not taken for the reviewer's column", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "own.csv");
  fs.writeFileSync(file, ["Id,Name,Email,Keep record", "1,Acorn Ltd,a@acorn.example,yes", "2,Acorn Limited,a@acorn.example,no"].join("\r\n") + "\r\n");
  const options = { file, audit: ["--id", "Id"] };
  // A groups file from before the column: the export's own column is its last one.
  const old = review(dir, [{ row: 2, decision: "merge" }], Object.assign({ edit: (rows) => rows.map((row) => row.slice(0, -1)) }, options));
  assert.equal(table(old).headers[table(old).headers.length - 1], "Keep record");
  const first = path.join(dir, "first.csv");
  const plain = dedupe("apply", file, "--decisions", old, "--out", first, "--id", "Id");
  assert.equal(plain.code, 0, plain.err);
  assert.match(plain.out, /keeping the most complete record in each group$/m);
  assert.deepEqual(table(first).rows, [["1", "Acorn Ltd", "a@acorn.example", "yes"]]);
  // A groups file saved now has both, and the reviewer's is the last.
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: "row 3" }], options);
  assert.deepEqual(table(reviewed).headers.slice(-2), ["Keep record", "Keep record (2)"]);
  const second = path.join(dir, "second.csv");
  assert.equal(dedupe("apply", file, "--decisions", reviewed, "--out", second, "--id", "Id").code, 0);
  assert.deepEqual(table(second).rows, [["2", "Acorn Limited", "a@acorn.example", "no"]]);
  assert.equal(keys.keepRecordColumn(["Group key", "Decision", "Keep record"], ["Keep record"]), -1);
  assert.equal(keys.keepRecordColumn(["Group key", "Decision", "Keep record", "KEEP RECORD (2)"], ["Keep record"]), 3);
  assert.equal(keys.keepRecordColumn(["Group key", "Decision"], []), -1);
});

test("a decisions file with one row per group can carry a Keep record column too", (t) => {
  const dir = tempDir(t);
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups, ...ID).code, 0);
  const saved = table(groups);
  const keyOf = (row) => saved.rows.find((cells) => cells[4] === String(row))[5];
  const rows = [
    ["Group", "Group key", "Decision", "Match", "Why", "Row to keep", "Rows in group", "Keep record"],
    [1, keyOf(2), "Merge", "Strong match", "", 2, "2; 4", "A-1003"],
    [2, keyOf(5), "Merge", "Strong match", "", 5, "5; 8", ""],
  ];
  const file = path.join(dir, "decisions.csv");
  fs.writeFileSync(file, csv.serialize(rows) + "\r\n");
  const map = path.join(dir, "map.csv");
  const result = dedupe("apply", sample, "--decisions", file, "--out", path.join(dir, "out.csv"), "--merge-map", map, ...ID);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /keeping the record named in the decisions file in 1 group and the most complete record in the other$/m);
  assert.deepEqual(table(map).rows.map((row) => `${row[0]}<${row[1]}`), ["A-1003<A-1001", "A-1004<A-1007"]);
});

test("a hostile keep value is only ever compared, and is never printed raw", (t) => {
  const dir = tempDir(t);
  ["__proto__", "constructor", "=HYPERLINK(\"http://x.example\")", "\u001b[31mred\u001b[0m\u0007", "\u202egnp.exe", "row 1e3", "row -4", "4.0", "0x4", "../../etc/passwd", "x".repeat(5000)].forEach((value) => {
    const reviewed = review(dir, [{ row: 2, decision: "merge", keep: value }]);
    const out = path.join(dir, `out-${++serial}.csv`);
    const result = dedupe("apply", sample, "--decisions", reviewed, "--out", out, ...ID);
    assert.equal(result.code, 2, value.slice(0, 20));
    assert.doesNotMatch(result.err, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    assert.ok(result.err.length < 1500, "the message stays short");
    assert.equal(fs.existsSync(out), false);
  });
});

test("readReview lists what was typed for each group, each text once, with the row it is on", () => {
  const headers = ["Group key", "Decision", "Name", "Keep record"];
  const rows = [
    ["g-1", "merge", "a", "A-1"],
    ["g-1", "", "b", "A-1"],
    ["g-1", "", "c", " row 4 "],
    ["g-2", "merge", "d", ""],
    ["", "", "e", "A-9"],
  ];
  const read = keys.readReview(headers, rows, ["Name"]);
  assert.equal(read.ok, true);
  assert.deepEqual(Array.from(read.keepPicks), [["g-1", [{ value: "A-1", line: 2 }, { value: "row 4", line: 4 }]]]);
  // Without the column there is nothing to go by.
  assert.equal(keys.readReview(headers.slice(0, 3), rows.map((row) => row.slice(0, 3))).keepPicks.size, 0);
  // A short row does not break the read.
  assert.equal(keys.readReview(headers, [["g-1", "merge"]]).keepPicks.size, 0);
});

// A row number says where a record was when the groups file was saved. When
// the export has been sorted since, the same number is another record.
function swappable(dir) {
  const head = "Id,Name,Email,Notes";
  const acorn = "3,Acorn Ltd,a@acorn.example,first";
  const limited = "77,Acorn Limited,a@acorn.example,second";
  const birch = "5,Birch,b@birch.example,third";
  const a = path.join(dir, "a.csv");
  const b = path.join(dir, "b.csv");
  fs.writeFileSync(a, [head, acorn, limited, birch].join("\r\n") + "\r\n");
  fs.writeFileSync(b, [head, limited, acorn, birch].join("\r\n") + "\r\n");
  return { a, b };
}

test("a row typed in Keep record is refused when the export has moved and that row now holds another record", (t) => {
  const dir = tempDir(t);
  const { a, b } = swappable(dir);
  const withId = { file: a, audit: ["--id", "Id"] };
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: "row 3" }], withId);
  const key = table(reviewed).rows[0][5];
  assert.match(key, /^g-[0-9a-f]{16}$/);
  // On the export the review was made on, row 3 is the record the file shows.
  const same = path.join(dir, "same.csv");
  const fine = dedupe("apply", a, "--decisions", reviewed, "--out", same, "--id", "Id");
  assert.equal(fine.code, 0, fine.err);
  assert.deepEqual(table(same).rows.map((row) => row[0]), ["77", "5"]);
  // Rows 2 and 3 have changed places. Row 3 is now the record the reviewer did not choose.
  const refuse = (file, decisions, ...id) => {
    const out = path.join(dir, `moved-${++serial}.csv`);
    const removed = path.join(dir, `moved-removed-${serial}.csv`);
    const result = dedupe("apply", file, "--decisions", decisions, "--out", out, "--removed", removed, ...id);
    assert.equal(result.code, 2, result.out);
    assert.equal(result.out, "");
    assert.match(result.err, /names a record that cannot be kept, in 1 group\. Nothing was written\./);
    assert.equal(fs.existsSync(out), false);
    assert.equal(fs.existsSync(removed), false);
    return result;
  };
  const moved = refuse(b, reviewed, "--id", "Id");
  assert.ok(moved.err.includes(`Group key ${key}: "row 3", typed on row 2 of that file, names row 3, and row 3 of the export does not match the record that file shows on row 3.`), moved.err);
  assert.match(moved.err, /The export may have changed or been sorted since the groups file was saved, or a spreadsheet program may have reformatted the groups file when it saved it\. Name the record by its ID from the --id column, or save the groups file again with "dedupe audit --out" and review that\./);
  // A bare row number is a row too.
  const bare = refuse(b, review(dir, [{ row: 3, decision: "merge", keep: "2" }], withId), "--id", "Id");
  assert.match(bare.err, /"2", typed on row 3 of that file, names row 2, and row 2 of the export does not match the record that file shows on row 2\./);
  // Without an ID column the record is known by its cells.
  const noId = { file: a, audit: [] };
  const plain = review(dir, [{ row: 2, decision: "merge", keep: "row 3" }], noId);
  assert.equal(dedupe("apply", a, "--decisions", plain, "--out", path.join(dir, "plain.csv")).code, 0);
  assert.match(refuse(b, plain).err, /names row 3, and row 3 of the export does not match the record that file shows on row 3\./);
  // The check covers a group that is not marked merge, like every other check of the column.
  refuse(b, review(dir, [{ row: 2, keep: "row 2" }], withId), "--id", "Id");
});

test("a record ID typed in Keep record still names its record after the export is sorted", (t) => {
  const dir = tempDir(t);
  const { a, b } = swappable(dir);
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: "77" }], { file: a, audit: ["--id", "Id"] });
  [a, b].forEach((file, index) => {
    const out = path.join(dir, `by-id-${index}.csv`);
    const result = dedupe("apply", file, "--decisions", reviewed, "--out", out, "--id", "Id");
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /keeping the record named in the decisions file in the group$/m);
    assert.deepEqual(table(out).rows.map((row) => row[0]).sort(), ["5", "77"]);
  });
});

test("a typed row is not checked against cells a saved file guards, and a groups file that no longer shows the row is refused", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "guarded.csv");
  // The ID and a note start like a formula, so the groups file holds them with a leading '.
  fs.writeFileSync(file, ["Id,Name,Email,Notes", "-3,Acorn Ltd,a@acorn.example,=first", "@77,Acorn Limited,a@acorn.example, +second "].join("\r\n") + "\r\n");
  const options = { file, audit: ["--id", "Id"] };
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: "row 3" }], options);
  assert.equal(table(reviewed).rows[1][7], "'@77");
  const out = path.join(dir, "out.csv");
  const result = dedupe("apply", file, "--decisions", reviewed, "--out", out, "--id", "Id");
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(table(out).rows.map((row) => row[0]), ["'@77"]);
  // The reviewer deleted the line of row 3, so what was on it cannot be confirmed.
  const cut = review(dir, [{ row: 2, decision: "merge", keep: "row 3" }], Object.assign({ edit: (rows) => rows.filter((row) => row[4] !== "3") }, options));
  const gone = dedupe("apply", file, "--decisions", cut, "--out", path.join(dir, "cut.csv"), "--id", "Id");
  assert.equal(gone.code, 2);
  assert.match(gone.err, /"row 3", typed on row 2 of that file, names row 3, and that file does not show row 3 in this group, so the record cannot be confirmed\./);
  assert.equal(fs.existsSync(path.join(dir, "cut.csv")), false);
});

test("a decisions file with one row per group keeps its Keep record column when the export has a column of that name", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "own.csv");
  fs.writeFileSync(file, ["Id,Name,Email,Keep record", "1,Acorn Ltd,a@acorn.example,yes", "2,Acorn Limited,a@acorn.example,no"].join("\r\n") + "\r\n");
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", file, "--out", groups, "--id", "Id").code, 0);
  const key = table(groups).rows[0][5];
  const decide = (keep) => {
    const decisions = path.join(dir, `decisions-${++serial}.csv`);
    fs.writeFileSync(decisions, csv.serialize([["Group key", "Decision", "Keep record"], [key, "merge", keep]]) + "\r\n");
    const out = path.join(dir, `out-${serial}.csv`);
    return Object.assign(dedupe("apply", file, "--decisions", decisions, "--out", out, "--id", "Id"), { file: out });
  };
  const bad = decide("row 99");
  assert.equal(bad.code, 2, bad.out);
  assert.match(bad.err, /"row 99", typed on row 2 of that file, is not a row of the group/);
  assert.equal(fs.existsSync(bad.file), false);
  const good = decide("row 3");
  assert.equal(good.code, 0, good.err);
  assert.match(good.out, /keeping the record named in the decisions file in the group$/m);
  assert.deepEqual(table(good.file).rows, [["2", "Acorn Limited", "a@acorn.example", "no"]]);
  // The rule of one more than the export is for a file that carries the export's columns.
  assert.equal(keys.keepRecordColumn(["Group key", "Decision", "Keep record"], ["Id", "Name", "Email", "Keep record"]), 2);
  assert.equal(keys.keepRecordColumn(["Group key", "Decision", "Id", "Name", "Email", "Keep record"], ["Id", "Name", "Email", "Keep record"]), -1);
});

// Saves the groups of an export, types one Keep record value, and applies the
// result to another file. Returns the run, and the file it would have written.
function typedRow(dir, lines, moved, options) {
  const a = path.join(dir, `typed-a-${++serial}.csv`);
  const b = path.join(dir, `typed-b-${serial}.csv`);
  fs.writeFileSync(a, lines.join("\r\n") + "\r\n");
  fs.writeFileSync(b, moved.join("\r\n") + "\r\n");
  const id = (options && options.id) || [];
  const reviewed = review(dir, [{ row: 2, decision: "merge", keep: (options && options.keep) || "row 2" }], { file: a, audit: id, edit: options && options.edit });
  const apply = (file) => {
    const out = path.join(dir, `typed-out-${++serial}.csv`);
    return Object.assign(dedupe("apply", file, "--decisions", reviewed, "--out", out, ...id), { file: out });
  };
  return { same: apply(a), moved: apply(b), reviewed };
}

const REFUSED = /names row 2, and row 2 of the export does not match the record that file shows on row 2\. The export may have changed or been sorted since the groups file was saved, or a spreadsheet program may have reformatted the groups file when it saved it\. Name the record by its ID from the --id column, or save the groups file again with "dedupe audit --out" and review that\./;

test("a typed row is checked when a column name of the export starts like a formula, and refused when the export's columns cannot be found", (t) => {
  const dir = tempDir(t);
  const head = "Name,Website,@handle";
  const inc = "Acme Inc,acme.example,@acme";
  const plain = "Acme,acme.example,";
  const zed = "Zed,zed.example,";
  const runs = typedRow(dir, [head, inc, plain, zed], [head, plain, inc, zed]);
  // The groups file holds the column name with the guard.
  assert.ok(table(runs.reviewed).headers.includes("'@handle"));
  assert.equal(runs.same.code, 0, runs.same.err);
  assert.deepEqual(table(runs.same.file).rows.map((row) => row[0]), ["Acme Inc", "Zed"]);
  // Rows 2 and 3 changed places: row 2 is now the record the reviewer did not choose.
  assert.equal(runs.moved.code, 2, runs.moved.out);
  assert.equal(runs.moved.out, "");
  assert.match(runs.moved.err, REFUSED);
  assert.equal(fs.existsSync(runs.moved.file), false);
  // The module: a guarded name is the name it was saved from, on both sides.
  const groupsHead = ["Group", "Match", "Why", "Suggested action", "Row in file", "Group key", "Decision"];
  assert.deepEqual(keys.exportColumns(groupsHead.concat(["Name", "Website", "'@handle", "Keep record"]), ["Name", "Website", "@handle"]), [7, 8, 9]);
  assert.deepEqual(keys.exportColumns(["Row in file", "Group key", "Decision", "'=Total", "'-Id", "'+x", "Keep record"], ["-Id", "=Total", "+x"]), [4, 3, 5]);
  assert.deepEqual(keys.exportColumns(["Group key", "Decision", "'@handle"], ["'@handle"]), [2]);
  // A groups file that shows rows but not the columns of the export cannot confirm a typed row.
  const renamed = typedRow(dir, [head, inc, plain, zed], [head, plain, inc, zed], { edit: (rows) => [rows[0].map((name) => (name === "Website" ? "Site" : name))].concat(rows.slice(1)) });
  [renamed.same, renamed.moved].forEach((result) => {
    assert.equal(result.code, 2, result.out);
    assert.equal(result.out, "");
    assert.match(result.err, /"row 2", typed on row 2 of that file, names row 2, and that file does not hold every column of the export by its name, so the record cannot be confirmed\. Name the record by its ID from the --id column, or save the groups file again with "dedupe audit --out" and review that\./);
    assert.equal(fs.existsSync(result.file), false);
  });
  const seen = keys.readReview(groupsHead.concat(["Name", "Site", "Keep record"]), [["1", "", "", "", "2", "g-1", "merge", "A", "a.example", "row 2"]], ["Name", "Website"]);
  assert.deepEqual([seen.seen.columns, seen.seen.rows.size], [null, 0]);
  // A decisions file with one row for each group shows no rows at all, as before.
  assert.equal(keys.readReview(["Group key", "Decision", "Keep record"], [["g-1", "merge", "row 2"]], ["Name", "Website"]).seen, null);
});

test("a typed row is not confirmed by an ID that is a filler or that is on several rows", (t) => {
  const dir = tempDir(t);
  const head = "Id,Name,Website,Notes";
  const filler = typedRow(dir, [head, "N/A,Acme Inc,acme.example,first", "N/A,Acme,acme.example,second"], [head, "N/A,Acme,acme.example,second", "N/A,Acme Inc,acme.example,first"], { id: ["--id", "Id"] });
  assert.equal(filler.same.code, 0, filler.same.err);
  assert.deepEqual(table(filler.same.file).rows, [["N/A", "Acme Inc", "acme.example", "first"]]);
  assert.equal(filler.moved.code, 2, filler.moved.out);
  assert.match(filler.moved.err, REFUSED);
  assert.equal(fs.existsSync(filler.moved.file), false);
  // One ID pasted down the column is not an ID either.
  const pasted = typedRow(dir, [head, "7,Acme Inc,acme.example,first", "7,Acme,acme.example,second", "7,Zed,zed.example,third"], [head, "7,Acme,acme.example,second", "7,Acme Inc,acme.example,first", "7,Zed,zed.example,third"], { id: ["--id", "Id"] });
  assert.equal(pasted.same.code, 0, pasted.same.err);
  assert.deepEqual(table(pasted.same.file).rows.map((row) => row[3]), ["first", "third"]);
  assert.equal(pasted.moved.code, 2, pasted.moved.out);
  assert.match(pasted.moved.err, REFUSED);
  // A real ID next to a filler: the row with the filler is known by its values.
  const mixed = typedRow(dir, [head, "N/A,Acme Inc,acme.example,first", "A-2,Acme,acme.example,second"], [head, "A-2,Acme,acme.example,second", "N/A,Acme Inc,acme.example,first"], { id: ["--id", "Id"] });
  assert.equal(mixed.same.code, 0, mixed.same.err);
  assert.equal(mixed.moved.code, 2, mixed.moved.out);
  assert.match(mixed.moved.err, REFUSED);
});

test("a groups file a spreadsheet program reformatted is still applied, and a record that moved is still refused", (t) => {
  const dir = tempDir(t);
  const head = "Name,Website,Zip,Since,Notes";
  const one = "Acme Inc,acme.example,02134,2026-01-05,first ";
  const two = "Acme Holdings,acme.example,02134,2026-02-06,second";
  const zed = "Zed,zed.example,90210,2026-03-07,third";
  // What a spreadsheet program does to a file it opens and saves again.
  const resaved = (rows) =>
    rows.map((row, index) =>
      index === 0 ? row : row.map((cell) => (cell === "02134" ? "2134" : cell === "2026-01-05" ? "1/5/2026" : cell === "2026-02-06" ? "2/6/2026" : String(cell).trim().replace(/^Acme Inc$/, "ACME  INC."))),
    );
  const runs = typedRow(dir, [head, one, two, zed], [head, two, one, zed], { edit: resaved });
  assert.ok(fs.readFileSync(runs.reviewed, "utf8").includes("ACME  INC.,acme.example,2134,1/5/2026,first,"));
  assert.equal(runs.same.code, 0, runs.same.err);
  assert.match(runs.same.out, /keeping the record named in the decisions file in the group$/m);
  assert.deepEqual(table(runs.same.file).rows.map((row) => row[4]), ["first ", "third"]);
  // The two records changed places.
  assert.equal(runs.moved.code, 2, runs.moved.out);
  assert.match(runs.moved.err, REFUSED);
  assert.equal(fs.existsSync(runs.moved.file), false);
  // Two records with the same matched values are told apart by the cells in which they differ: here Notes.
  const twin = "Acme Inc,acme.example,02134,2026-01-05,second";
  const twins = typedRow(dir, [head, one, twin, zed], [head, twin, one, zed], { edit: resaved });
  assert.equal(twins.same.code, 0, twins.same.err);
  assert.deepEqual(table(twins.same.file).rows.map((row) => row[4]), ["first ", "third"]);
  assert.equal(twins.moved.code, 2, twins.moved.out);
  assert.match(twins.moved.err, REFUSED);
  // The limit: where such twins differ only in a cell the spreadsheet program rewrote, the row cannot be confirmed.
  const other = "Acme Inc.,acme.example,02135,2026-01-05,first";
  const limit = typedRow(dir, [head, one, other, zed], [head, one, other, zed], { edit: (rows) => rows.map((row, index) => (index === 0 ? row : row.map((cell) => (/^0213\d$/.test(cell) ? cell.slice(1) : cell)))) });
  assert.equal(limit.same.code, 2, limit.same.out);
  assert.match(limit.same.err, REFUSED);
  // Rows that are the same in every cell are one record twice: either may be named.
  const copy = typedRow(dir, [head, one, one, zed], [head, one, one, zed], { edit: resaved });
  assert.equal(copy.same.code, 0, copy.same.err);
  // With an ID column in use the ID decides, whatever happened to the other cells.
  const withId = typedRow(dir, ["Id," + head, "A-1," + one, "A-2," + two], ["Id," + head, "A-2," + two, "A-1," + one], { id: ["--id", "Id"], edit: resaved });
  assert.equal(withId.same.code, 0, withId.same.err);
  assert.equal(withId.moved.code, 2, withId.moved.out);
  assert.match(withId.moved.err, REFUSED);
});
