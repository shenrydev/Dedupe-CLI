const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const { mergeMap } = require("../lib/merge.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const contacts = path.join(__dirname, "..", "sample", "contacts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-map-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

function table(file) {
  return csv.parse(fs.readFileSync(file, "utf8"));
}

test("mergeMap pairs each record that is merged away with the record that stays", () => {
  const groups = [
    { members: [0, 2, 3], keeper: 2 },
    { members: [1, 4], keeper: 1 },
  ];
  const map = mergeMap(groups, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(map, {
    pairs: [
      { group: 0, winner: 2, loser: 0, winnerId: "c", loserId: "a" },
      { group: 0, winner: 2, loser: 3, winnerId: "c", loserId: "d" },
      { group: 1, winner: 1, loser: 4, winnerId: "b", loserId: "e" },
    ],
    emptyId: 0,
    sharedId: 0,
  });
});

test("mergeMap leaves out a merge when the winner or the loser has no ID", () => {
  // A loser without an ID: only that merge is left out.
  const loser = mergeMap([{ members: [0, 1, 2], keeper: 0 }], ["a", "", "c"]);
  assert.deepEqual(loser.pairs, [{ group: 0, winner: 0, loser: 2, winnerId: "a", loserId: "c" }]);
  assert.equal(loser.emptyId, 1);
  // A winner without an ID: nothing can be merged into it.
  const winner = mergeMap([{ members: [0, 1, 2], keeper: 0 }], ["", "b", "c"]);
  assert.deepEqual(winner.pairs, []);
  assert.equal(winner.emptyId, 2);
  assert.equal(winner.sharedId, 0);
});

test("mergeMap leaves out a whole group when one of its IDs is on more than one row", () => {
  // Two members of one group share an ID.
  const inside = mergeMap([{ members: [0, 1, 2], keeper: 0 }, { members: [3, 4], keeper: 3 }], ["a", "b", "b", "d", "e"]);
  assert.deepEqual(inside.pairs, [{ group: 1, winner: 3, loser: 4, winnerId: "d", loserId: "e" }]);
  assert.equal(inside.sharedId, 1);
  assert.equal(inside.emptyId, 0);
  // The ID of a member is also on a row outside the group.
  const outside = mergeMap([{ members: [0, 1], keeper: 0 }], ["a", "b", "b"]);
  assert.deepEqual(outside.pairs, []);
  assert.equal(outside.sharedId, 1);
  // IDs are compared as typed. Letter case can matter in a record ID.
  assert.equal(mergeMap([{ members: [0, 1], keeper: 0 }], ["a", "A"]).pairs.length, 1);
  // Two empty IDs are missing IDs, not a shared one.
  assert.deepEqual(mergeMap([{ members: [0, 1], keeper: 0 }], ["", ""]), { pairs: [], emptyId: 1, sharedId: 0 });
});

test("clean --merge-map saves one row for each record that was merged away", (t) => {
  const dir = tempDir(t);
  const map = path.join(dir, "map.csv");
  const result = dedupe("clean", sample, "--out", path.join(dir, "clean.csv"), "--merge-map", map, "--id", "Account ID");
  assert.equal(result.code, 0);
  assert.match(result.out, /Merge map: 5 rows saved to .*map\.csv/);
  assert.doesNotMatch(result.out, /Left out of the merge map/);
  const saved = table(map);
  assert.deepEqual(saved.headers, ["Winner ID", "Loser ID", "Group key", "Match", "Winner row", "Loser row"]);
  assert.equal(saved.rows.length, 5);
  assert.deepEqual(saved.rows[0].slice(0, 2).concat(saved.rows[0].slice(3)), ["A-1001", "A-1003", "Strong match", "2", "4"]);
  saved.rows.forEach((row) => {
    assert.match(row[2], /^g-[0-9a-f]{16}$/);
    assert.equal(row[3], "Strong match");
  });
  // Every loser is a row that clean removed, and every winner is still in the cleaned copy.
  const cleaned = table(path.join(dir, "clean.csv")).rows.map((row) => row[0]);
  saved.rows.forEach((row) => {
    assert.ok(cleaned.includes(row[0]), row[0]);
    assert.ok(!cleaned.includes(row[1]), row[1]);
  });
});

test("clean --merge-map holds review groups only with --include-possible", (t) => {
  const dir = tempDir(t);
  const map = path.join(dir, "map.csv");
  const result = dedupe("clean", sample, "--out", path.join(dir, "clean.csv"), "--merge-map", map, "--id", "1", "--include-possible", "--json");
  assert.equal(result.code, 0);
  const data = JSON.parse(result.out);
  assert.deepEqual(data.mergeMap, { out: map, rows: 7, reviewRows: 2, leftOutEmptyId: 0, leftOutSharedId: 0 });
  assert.equal(data.removed, 7);
  assert.equal(table(map).rows.filter((row) => row[3] === "Needs review").length, 2);
  // Without --merge-map the JSON has no such key.
  const plain = JSON.parse(dedupe("clean", sample, "--out", path.join(dir, "clean2.csv"), "--json").out);
  assert.equal(Object.hasOwn(plain, "mergeMap"), false);
});

test("audit --merge-map holds every group and says which need review", (t) => {
  const dir = tempDir(t);
  const map = path.join(dir, "map.csv");
  const result = dedupe("audit", sample, "--merge-map", map, "--id", "Account ID");
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved the merge map to .*map\.csv: 7 rows/);
  assert.match(result.out, /2 rows are from groups that need review\. Read the Match column/);
  const saved = table(map);
  assert.deepEqual(saved.rows.map((row) => row[3]).sort(), ["Needs review", "Needs review", "Strong match", "Strong match", "Strong match", "Strong match", "Strong match"]);
  // The keys are the ones the saved groups file uses.
  const groups = path.join(dir, "groups.csv");
  dedupe("audit", sample, "--id", "Account ID", "--out", groups);
  const parsed = table(groups);
  const keys = new Set(parsed.rows.map((row) => row[parsed.headers.indexOf("Group key")]));
  saved.rows.forEach((row) => assert.ok(keys.has(row[2]), row[2]));
  const json = JSON.parse(dedupe("audit", sample, "--merge-map", path.join(dir, "map2.csv"), "--id", "Account ID", "--json").out);
  assert.equal(json.mergeMap.rows, 7);
  assert.equal(json.mergeMap.reviewRows, 2);
});

test("a group marked not a duplicate is not in the merge map", (t) => {
  const dir = tempDir(t);
  const groups = path.join(dir, "groups.csv");
  dedupe("audit", sample, "--id", "Account ID", "--out", groups);
  const parsed = table(groups);
  const decision = parsed.headers.indexOf("Decision");
  const key = parsed.rows[0][parsed.headers.indexOf("Group key")];
  parsed.rows[0][decision] = "not a duplicate";
  fs.writeFileSync(groups, csv.serialize([parsed.headers].concat(parsed.rows)));
  const map = path.join(dir, "map.csv");
  assert.equal(dedupe("audit", sample, "--id", "Account ID", "--decisions", groups, "--merge-map", map).code, 0);
  const saved = table(map);
  assert.equal(saved.rows.length, 6);
  assert.ok(saved.rows.every((row) => row[2] !== key));
});

test("--merge-map is refused without --id, and says why", (t) => {
  const dir = tempDir(t);
  const map = path.join(dir, "map.csv");
  ["audit", "clean"].forEach((command) => {
    const result = dedupe(command, sample, "--out", path.join(dir, "out.csv"), "--merge-map", map);
    assert.equal(result.code, 2);
    assert.match(result.err, /--merge-map needs --id <column>\. A bulk merge in your CRM is done by record ID/);
  });
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.match(dedupe("audit", sample, "--merge-map", map, "--id", "Nope").err, /--id: no column called "Nope"/);
  // It works on one list, and only on audit and clean.
  assert.match(dedupe("audit", sample, contacts, "--merge-map", map, "--id", "1").err, /--merge-map works on one file at a time/);
  assert.match(dedupe("trend", sample, sample, "--merge-map", map, "--id", "1").err, /--merge-map does not work with "trend"\. It works with: audit, clean, apply\./);
  assert.match(dedupe("check", sample, sample, "--merge-map", map).err, /--merge-map does not work with "check"/);
  assert.match(dedupe("audit", sample, "--id", "1", "--merge-map").err, /--merge-map needs a value/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("rows with no ID and groups with a shared ID are left out, counted and reported", (t) => {
  const dir = tempDir(t);
  const file = write(
    dir,
    "ids.csv",
    [
      "ID,Name,Email",
      "1,Acme,a@acme.example",
      ",Acme Inc,a@acme.example",
      "3,Acme LLC,a@acme.example",
      "4,Bolt,b@bolt.example",
      "4,Bolt Inc,b@bolt.example",
      "6,Cog,c@cog.example",
      "7,Cog Inc,c@cog.example",
      "N/A,Dyne,d@dyne.example",
      "N/A,Dyne Inc,d@dyne.example",
      "7,Elm,e@elm.example",
    ].join("\n"),
  );
  const map = path.join(dir, "map.csv");
  const result = dedupe("audit", file, "--id", "ID", "--merge-map", map);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved the merge map to .*map\.csv: 1 row,/);
  assert.match(
    result.out,
    /Left out of the merge map: 2 merges where a record has no ID, 2 groups where an ID is on more than one row\. A merge by ID is not safe for those\./,
  );
  // Only the merge of record 3 into record 1 is safe. ID 4 is on two rows of one
  // group, ID 7 is on a row outside its group, and N/A is a filler, not an ID.
  assert.deepEqual(table(map).rows.map((row) => row.slice(0, 2).concat(row.slice(4))), [["1", "3", "2", "4"]]);
  const cleaned = dedupe("clean", file, "--id", "ID", "--out", path.join(dir, "clean.csv"), "--merge-map", path.join(dir, "map2.csv"), "--json");
  assert.deepEqual(JSON.parse(cleaned.out).mergeMap, { out: path.join(dir, "map2.csv"), rows: 1, reviewRows: 0, leftOutEmptyId: 2, leftOutSharedId: 2 });
});

test("a file with no duplicates gives a merge map with only its header row", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "none.csv", "ID,Name,Email\n1,Acme,a@acme.example\n2,Bolt,b@bolt.example\n");
  const map = path.join(dir, "map.csv");
  const result = dedupe("clean", file, "--id", "ID", "--out", path.join(dir, "clean.csv"), "--merge-map", map);
  assert.equal(result.code, 0);
  assert.match(result.out, /Merge map: 0 rows saved/);
  assert.equal(fs.readFileSync(map, "utf8"), "Winner ID,Loser ID,Group key,Match,Winner row,Loser row\r\n");
});
