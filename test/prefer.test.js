const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run, parseArgs } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const config = require("../lib/config.js");
const match = require("../lib/match.js");
const { mergeRows, parsePrefer, ruleNamed, PREFER_RULES } = require("../lib/merge.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-prefer-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
  return file;
}

function table(file) {
  return csv.parse(fs.readFileSync(file, "utf8"));
}

// Merges with one rule on column 1. Column 0 is a name, column 2 a date.
function withRule(rule, kept, others, more) {
  return mergeRows(kept, others, Object.assign({ isEmpty: match.isPlaceholder, prefer: new Map([[1, rule]]), dateColumn: 2 }, more));
}

test("the rules are a fixed list, and a rule name is read in any letter case", () => {
  assert.deepEqual(Object.keys(PREFER_RULES), ["kept", "longest", "newest", "oldest", "most-common", "filled-first"]);
  assert.ok(Object.isFrozen(PREFER_RULES));
  assert.equal(ruleNamed(" Longest "), "longest");
  assert.equal(ruleNamed("MOST-COMMON"), "most-common");
  ["", "shortest", "constructor", "__proto__", "toString", "hasOwnProperty", null, undefined, 3, {}].forEach((value) => assert.equal(ruleNamed(value), ""));
});

test("parsePrefer splits column=rule at the last equals sign", () => {
  assert.deepEqual(parsePrefer("Phone=longest"), { ok: true, column: "Phone", rule: "longest" });
  assert.deepEqual(parsePrefer(" Billing Email = Filled-First "), { ok: true, column: "Billing Email", rule: "filled-first" });
  // A header can hold an equals sign of its own.
  assert.deepEqual(parsePrefer("A=B=newest"), { ok: true, column: "A=B", rule: "newest" });
  assert.deepEqual(parsePrefer("Margin = Price - Cost=kept"), { ok: true, column: "Margin = Price - Cost", rule: "kept" });
  ["Phone", "", "=", "=longest", "Phone=", "  =  ", null, undefined, 7].forEach((value) => {
    const parsed = parsePrefer(value);
    assert.equal(parsed.ok, false, String(value));
    assert.match(parsed.message, /It needs <column>=<rule>.*The rules are: kept, longest, newest, oldest, most-common, filled-first\./);
  });
  ["Phone=shortest", "Phone=__proto__", "Phone=constructor"].forEach((value) => {
    const parsed = parsePrefer(value);
    assert.equal(parsed.ok, false, value);
    assert.match(parsed.message, /is not a rule\. The rules are: kept, longest, newest, oldest, most-common, filled-first\./);
  });
});

test("without a rule, and with the kept rule, mergeRows does what it did before", () => {
  const kept = ["Acme", "Tampa", "2020-01-01"];
  const others = [["Acme", "Denver", "2021-01-01"]];
  const plain = mergeRows(kept, others, { isEmpty: match.isPlaceholder });
  const ruled = withRule("kept", kept, others);
  assert.deepEqual(plain.settled, []);
  assert.deepEqual(ruled, plain);
  assert.deepEqual(plain.conflicts.map((conflict) => conflict.column), [1, 2]);
});

test("longest takes the longest value and reports no conflict for that column", () => {
  const kept = ["Acme", "Tampa", ""];
  const merged = withRule("longest", kept, [["Acme", "Tampa Bay", ""], ["Acme", "TPA", ""]]);
  assert.deepEqual(merged.row, ["Acme", "Tampa Bay", ""]);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.settled, [{ column: 1, rule: "longest", from: 0, value: "Tampa Bay", replaced: "Tampa" }]);
  assert.deepEqual(merged.filled, []);
  // The kept row passed in is not changed.
  assert.deepEqual(kept, ["Acme", "Tampa", ""]);
  // The kept value wins when it is the longest.
  const own = withRule("longest", ["Acme", "Tampa Bay", ""], [["Acme", "Tampa", ""]]);
  assert.deepEqual(own.settled, [{ column: 1, rule: "longest", from: -1, value: "Tampa Bay", replaced: "" }]);
  assert.deepEqual(own.conflicts, []);
});

test("a tie between different values is not settled, so it stays a conflict", () => {
  const merged = withRule("longest", ["Acme", "Tampa", ""], [["Acme", "Boise", ""]]);
  assert.deepEqual(merged.row, ["Acme", "Tampa", ""]);
  assert.deepEqual(merged.settled, []);
  assert.deepEqual(merged.conflicts, [{ column: 1, from: 0, kept: "Tampa", other: "Boise" }]);
  // A tie between values that mean the same is settled, and the kept row's own text stays.
  const same = withRule("longest", ["Acme", "Tampa", ""], [["Acme", "TAMPA", ""]]);
  assert.deepEqual(same.settled, [{ column: 1, rule: "longest", from: -1, value: "Tampa", replaced: "" }]);
  assert.deepEqual(same.conflicts, []);
});

test("newest and oldest take the value from the record with that date", () => {
  const kept = ["Acme", "Tampa", "2021-06-01"];
  const others = [["Acme", "Denver", "2019-03-01"], ["Acme", "Boise", "2023-09-01"], ["Acme", "", "2024-01-01"]];
  const newest = withRule("newest", kept, others);
  // The newest record has no value here, so the newest record that has one is used.
  assert.equal(newest.row[1], "Boise");
  assert.deepEqual(newest.settled, [{ column: 1, rule: "newest", from: 1, value: "Boise", replaced: "Tampa" }]);
  assert.deepEqual(newest.conflicts.filter((conflict) => conflict.column === 1), []);
  const oldest = withRule("oldest", kept, others);
  assert.equal(oldest.row[1], "Denver");
  assert.equal(oldest.settled[0].from, 0);
  // A record with a date that cannot be read may be the oldest, so it is not
  // passed over: the rule settles nothing, and the row is named.
  const unread = withRule("oldest", kept, [["Acme", "Denver", "long ago"]]);
  assert.equal(unread.row[1], "Tampa");
  assert.deepEqual(unread.settled, []);
  assert.deepEqual(unread.unread, [{ column: 1, rule: "oldest", from: [0] }]);
  assert.deepEqual(unread.conflicts.filter((conflict) => conflict.column === 1), [{ column: 1, from: 0, kept: "Tampa", other: "Denver" }]);
});

test("newest and oldest do not settle a column when no date can be read", () => {
  const merged = withRule("newest", ["Acme", "Tampa", ""], [["Acme", "Denver", "soon"]]);
  assert.equal(merged.row[1], "Tampa");
  assert.deepEqual(merged.settled, []);
  assert.deepEqual(merged.conflicts.filter((conflict) => conflict.column === 1), [{ column: 1, from: 0, kept: "Tampa", other: "Denver" }]);
  // No date column at all.
  const none = withRule("newest", ["Acme", "Tampa", "2020-01-01"], [["Acme", "Denver", "2021-01-01"]], { dateColumn: -1 });
  assert.deepEqual(none.settled, []);
  // Two different values on the same date.
  const tie = withRule("newest", ["Acme", "Tampa", "2020-01-01"], [["Acme", "Denver", "2020-01-01"]]);
  assert.deepEqual(tie.settled, []);
  assert.equal(tie.row[1], "Tampa");
});

test("most-common takes the value most records agree on", () => {
  const merged = withRule("most-common", ["Acme", "Tampa", ""], [["Acme", "Denver", ""], ["Acme", "denver", ""], ["Acme", "N/A", ""]]);
  assert.equal(merged.row[1], "Denver");
  assert.deepEqual(merged.settled, [{ column: 1, rule: "most-common", from: 0, value: "Denver", replaced: "Tampa" }]);
  assert.deepEqual(merged.conflicts, []);
  // Values that mean the same are counted together, and the kept row's text is the one used.
  const phones = mergeRows(["Acme", "(555) 010-0101"], [["Acme", "555-010-0199"], ["Acme", "555.010.0101"]], {
    isEmpty: match.isPlaceholder,
    same: (column, a, b) => match.normalizePhone(a) === match.normalizePhone(b),
    prefer: new Map([[1, "most-common"]]),
  });
  assert.deepEqual(phones.settled, [{ column: 1, rule: "most-common", from: -1, value: "(555) 010-0101", replaced: "" }]);
  // One vote each is a tie, so nothing is settled.
  const tie = withRule("most-common", ["Acme", "Tampa", ""], [["Acme", "Denver", ""]]);
  assert.deepEqual(tie.settled, []);
  assert.equal(tie.conflicts.length, 1);
});

test("filled-first takes the first value in file order, wherever the kept row sits", () => {
  const others = [["Acme", "Denver", ""], ["Acme", "Boise", ""]];
  // The kept row is first in the file.
  assert.equal(withRule("filled-first", ["Acme", "Tampa", ""], others).row[1], "Tampa");
  // The kept row is last in the file.
  const last = withRule("filled-first", ["Acme", "Tampa", ""], others, { keptAt: 2 });
  assert.equal(last.row[1], "Denver");
  assert.deepEqual(last.settled, [{ column: 1, rule: "filled-first", from: 0, value: "Denver", replaced: "Tampa" }]);
  // The first row in the file has nothing there.
  const skip = withRule("filled-first", ["Acme", "Tampa", ""], [["Acme", "unknown", ""], ["Acme", "Boise", ""]], { keptAt: 1 });
  assert.equal(skip.row[1], "Tampa");
  assert.deepEqual(skip.conflicts, []);
});

test("a rule that fills an empty kept cell is counted as filled, with the rule", () => {
  const merged = withRule("longest", ["Acme", "", ""], [["Acme", "TPA", ""], ["Acme", "Tampa", ""]]);
  assert.equal(merged.row[1], "Tampa");
  assert.deepEqual(merged.filled, [{ column: 1, from: 1, value: "Tampa", rule: "longest" }]);
  assert.deepEqual(merged.settled, [{ column: 1, rule: "longest", from: 1, value: "Tampa", replaced: "" }]);
  assert.deepEqual(merged.conflicts, []);
  // A column that is empty on every row is left as it is.
  const empty = withRule("longest", ["Acme", "", ""], [["Acme", "n/a", ""]]);
  assert.deepEqual(empty.row, ["Acme", "", ""]);
  assert.deepEqual(empty.settled, []);
});

test("a rule wins over the ignore list, and other ignored columns stay untouched", () => {
  const merged = mergeRows(["1", "Acme", "2021-01-01"], [["2", "Acme Inc", "2019-01-01"]], {
    isEmpty: match.isPlaceholder,
    ignore: new Set([0, 2]),
    prefer: new Map([[2, "oldest"]]),
    dateColumn: 2,
  });
  assert.deepEqual(merged.row, ["1", "Acme", "2019-01-01"]);
  assert.deepEqual(merged.conflicts, [{ column: 1, from: 0, kept: "Acme", other: "Acme Inc" }]);
});

test("--prefer can be given more than once, with a space or an equals sign", () => {
  assert.deepEqual(parseArgs(["--prefer", "Phone=longest", "--prefer=City=most-common", "--prefer", "A=B=kept"]).options, {
    prefer: ["Phone=longest", "City=most-common", "A=B=kept"],
  });
  assert.throws(() => parseArgs(["--prefer"]), /--prefer needs a value/);
  assert.throws(() => parseArgs(["--prefer", "--merge"]), /--prefer needs a value/);
});

test("clean --merge --prefer chooses values by rule in the sample file", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  const removed = path.join(dir, "removed.csv");
  const base = ["clean", sample, "--merge", "--keep", "oldest", "--id", "Account ID"];
  const plain = dedupe(...base, "--out", path.join(dir, "plain.csv"), "--removed", path.join(dir, "plain-removed.csv"));
  assert.match(plain.out, /Conflicts: 1 cell where rows held different values\. The kept record's value stayed\. By column: Phone 1/);
  assert.doesNotMatch(plain.out, /Keep rules/);
  assert.equal(table(path.join(dir, "plain-removed.csv")).headers.includes("Chosen by rule"), false);

  const result = dedupe(...base, "--out", out, "--removed", removed, "--prefer", "Account Name=longest", "--prefer", "phone=newest");
  assert.equal(result.code, 0);
  assert.match(result.out, /Conflicts: 0\n/);
  assert.match(result.out, /Keep rules: Account Name longest, Phone newest\. 6 cells on kept records took a different value from a replaced row\./);
  const cleaned = table(out);
  const first = cleaned.rows.find((row) => row[0] === "A-1001");
  assert.equal(first[1], "Harbor and Pine Logistics, Inc.");
  assert.equal(first[3], "555.010.0101");
  // Columns without a rule are as they were, and so are the record ID and the date.
  assert.equal(first[2], "https://www.harborpine.example");
  assert.equal(first[6], "2020-06-12");
  const quill = cleaned.rows.find((row) => row[0] === "A-1006");
  assert.equal(quill[3], "555-010-0199");
  const saved = table(removed);
  assert.deepEqual(saved.headers.slice(0, 5), ["Row in file", "Kept row", "Copied to kept row", "Conflicts", "Chosen by rule"]);
  const loser = saved.rows.find((row) => row[5] === "A-1003");
  assert.equal(loser[3], "");
  assert.equal(loser[4], "Account Name: this row's value was taken (longest); Phone: this row's value was taken (newest)");

  const json = JSON.parse(dedupe(...base, "--out", out, "--force", "--prefer", "Phone=newest", "--json").out);
  assert.deepEqual(json.prefer, [{ column: "Phone", rule: "newest", replaced: 3 }]);
  assert.equal(json.conflicts, 0);
  assert.equal(Object.hasOwn(JSON.parse(dedupe(...base, "--out", out, "--force", "--json").out), "prefer"), false);
});

test("the removed rows file says which rule chose a value over a row's own", (t) => {
  const dir = tempDir(t);
  const file = write(
    dir,
    "cities.csv",
    ["ID,Name,Email,City,Created", "1,Acme,a@acme.example,Tampa,2020-01-01", "2,Acme,a@acme.example,Denver,2021-01-01", "3,Acme,a@acme.example,Denver,2022-01-01", "4,Acme,a@acme.example,tampa,2023-01-01"].join("\n"),
  );
  const removed = path.join(dir, "removed.csv");
  const result = dedupe("clean", file, "--out", path.join(dir, "clean.csv"), "--removed", removed, "--merge", "--keep", "oldest", "--id", "ID", "--prefer", "City=filled-first");
  assert.equal(result.code, 0);
  assert.match(result.out, /Conflicts: 0\n/);
  assert.match(result.out, /Keep rules: City filled-first\. 0 cells on kept records took a different value/);
  const saved = table(removed);
  const notes = saved.rows.map((row) => row[saved.headers.indexOf("Chosen by rule")]);
  // Rows 3 and 4 held another city. Row 5 holds the same city in another letter case.
  assert.deepEqual(notes, ['City: "Tampa" was chosen (filled-first)', 'City: "Tampa" was chosen (filled-first)', ""]);
  // A tie is not settled: it stays a conflict, and the kept value stays.
  const tie = dedupe("clean", file, "--out", path.join(dir, "tie.csv"), "--merge", "--keep", "oldest", "--id", "ID", "--prefer", "City=most-common");
  assert.match(tie.out, /Conflicts: 1 cell where rows held different values\. The kept record's value stayed\. By column: City 1/);
  assert.equal(table(path.join(dir, "tie.csv")).rows[0][3], "Tampa");
  // The newest record's city, by the guessed date column.
  const newest = dedupe("clean", file, "--out", path.join(dir, "newest.csv"), "--merge", "--keep", "oldest", "--id", "ID", "--prefer", "City=newest");
  assert.equal(newest.code, 0);
  assert.equal(table(path.join(dir, "newest.csv")).rows[0][3], "tampa");
});

test("--prefer refuses an unknown rule or column with the list of what is allowed", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "clean.csv");
  const base = ["clean", sample, "--out", out, "--merge", "--id", "Account ID"];
  const rule = dedupe(...base, "--prefer", "Phone=shortest");
  assert.equal(rule.code, 2);
  assert.equal(rule.err, '--prefer Phone=shortest: "shortest" is not a rule. The rules are: kept, longest, newest, oldest, most-common, filled-first.');
  const column = dedupe(...base, "--prefer", "Fax=longest");
  assert.equal(column.code, 2);
  assert.equal(
    column.err,
    '--prefer: no column called "Fax". The columns are: Account ID, Account Name, Website, Phone, Billing Email, City, Created Date.',
  );
  assert.match(dedupe(...base, "--prefer", "Phone").err, /--prefer Phone: It needs <column>=<rule>, such as "Phone=longest"\. The rules are:/);
  assert.match(dedupe(...base, "--prefer", "Phone=longest", "--prefer", "4=newest").err, /--prefer names Phone twice\. Give each column one rule\./);
  // The record ID is never given a rule, by name or by position.
  ["Account ID=longest", "1=filled-first", "account id=kept"].forEach((entry) => {
    const result = dedupe(...base, "--prefer", entry);
    assert.equal(result.code, 2, entry);
    assert.match(result.err, /--prefer cannot give a rule to the --id column/);
  });
  // It needs --merge, and it only works with clean.
  assert.match(dedupe("clean", sample, "--out", out, "--prefer", "Phone=longest").err, /--prefer needs --merge/);
  assert.match(dedupe("audit", sample, "--prefer", "Phone=longest").err, /--prefer on audit needs --merge-plan\./);
  // Newest and oldest need a date column.
  const undated = write(dir, "undated.csv", "Name,Email,City\nAcme,a@acme.example,Tampa\nAcme,a@acme.example,Denver\n");
  assert.match(dedupe("clean", undated, "--out", out, "--merge", "--prefer", "City=newest").err, /--prefer City=newest needs a date column\. Name it with --date-column\./);
  assert.deepEqual(fs.readdirSync(dir), ["undated.csv"]);
});

test("a column whose header holds an equals sign can be given a rule", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "equals.csv", "Name,Email,Tier=Level\nAcme,a@acme.example,Gold\nAcme,a@acme.example,Platinum\n");
  const out = path.join(dir, "clean.csv");
  const result = dedupe("clean", file, "--out", out, "--merge", "--prefer", "Tier=Level=longest");
  assert.equal(result.code, 0);
  assert.match(result.out, /Keep rules: Tier=Level longest\. 1 cell on kept records/);
  assert.equal(table(out).rows[0][2], "Platinum");
  assert.equal(dedupe("clean", file, "--out", out, "--force", "--merge", "--prefer=Tier=Level=longest").code, 0);
});

test("a settings file can hold keep rules, and the command line wins for a column", (t) => {
  const dir = tempDir(t);
  const parsed = config.parse(JSON.stringify({ prefer: { Phone: "Longest", "Tier=Level": "kept", 6: "most-common" } }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.options.prefer.slice().sort(), ["6=most-common", "Phone=longest", "Tier=Level=kept"]);
  [{ prefer: "Phone=longest" }, { prefer: ["Phone=longest"] }, { prefer: { Phone: "shortest" } }, { prefer: { Phone: 1 } }, { prefer: { " ": "longest" } }, { prefer: null }, { prefer: { Phone: "constructor" } }].forEach(
    (value) => {
      const bad = config.parse(JSON.stringify(value));
      assert.equal(bad.ok, false, JSON.stringify(value));
      assert.match(bad.message, /"prefer" must be an object of column names and keep rules, such as \{ "Phone": "longest" \}\. The rules are: kept, longest/);
    },
  );
  const settings = write(dir, "settings.json", { id: "Account ID", keep: "oldest", prefer: { "Account Name": "longest", Phone: "newest" } });
  const out = path.join(dir, "clean.csv");
  const saved = dedupe("clean", sample, "--out", out, "--merge", "--config", settings);
  assert.equal(saved.code, 0);
  assert.match(saved.out, /Keep rules: Account Name longest, Phone newest\./);
  // A rule typed for Phone replaces the file's rule for Phone. The file's rule for the name stays.
  const typed = dedupe("clean", sample, "--out", out, "--force", "--merge", "--config", settings, "--prefer", "Phone=kept");
  assert.match(typed.out, /Keep rules: Account Name longest, Phone kept\./);
  assert.match(typed.out, /Conflicts: 1 cell .* By column: Phone 1/);
  // Saved rules are for merging. Other commands, and clean without --merge, run as before.
  assert.equal(dedupe("audit", sample, "--config", settings).code, 0);
  const unmerged = dedupe("clean", sample, "--out", out, "--force", "--config", settings);
  assert.equal(unmerged.code, 0);
  assert.doesNotMatch(unmerged.out, /Keep rules/);
  // A rule in the file for a column that is not there is refused, as is one for the ID.
  const missing = write(dir, "missing.json", { prefer: { Fax: "longest" } });
  assert.match(dedupe("clean", sample, "--out", out, "--force", "--merge", "--config", missing).err, /--prefer: no column called "Fax"/);
  const onId = write(dir, "id.json", { id: "Account ID", prefer: { "Account ID": "longest" } });
  assert.match(dedupe("clean", sample, "--out", out, "--force", "--merge", "--config", onId).err, /cannot give a rule to the --id column/);
});
