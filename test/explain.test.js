// "dedupe explain" says why one record is, or is not, in a duplicate group.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const contacts = path.join(__dirname, "..", "sample", "contacts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-explain-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("explain shows the group a row is in, the row it is tied to and the cleaned values that matched", () => {
  const result = dedupe("explain", sample, "--row", "4");
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  assert.match(result.out, /Row 4: Harbor and Pine Logistics, Inc\./);
  assert.match(result.out, /Row 4 is in a duplicate group\. Strong match\. 2 records\. Group key g-[0-9a-f]+\./);
  assert.match(result.out, /Rows in the group: 2, 4/);
  assert.match(result.out, /Suggested action for this row: merge into row 2/);
  assert.match(result.out, /Tied to row 2: Harbor & Pine Logistics/);
  assert.match(result.out, /Same website: harborpine\.example/);
  assert.match(result.out, /Same phone: 5550100101/);
  assert.match(result.out, /Same name: harbor and pine logistics/);
  assert.match(result.out, /This tie alone is strong: two kinds of value agree\./);
});

test("explain says plainly when a row is in no group", () => {
  const result = dedupe("explain", sample, "--row", "3");
  assert.equal(result.code, 0);
  assert.match(result.out, /Row 3 is not in any duplicate group\./);
  assert.match(result.out, /Email\s+ap@northgatedental\.example\s+On no other row\./);
  assert.doesNotMatch(result.out, /Tied to row/);
  const data = JSON.parse(dedupe("explain", sample, "--row", "3", "--json").out);
  assert.equal(data.inGroup, false);
  assert.equal(data.group, null);
  assert.deepEqual(data.ties, []);
  assert.ok(data.values.every((item) => item.status === "not shared"));
});

test("explain --json names the group, the ties and each matched value", () => {
  const data = JSON.parse(dedupe("explain", sample, "--row", "5", "--json").out);
  assert.equal(data.row, 5);
  assert.equal(data.inGroup, true);
  assert.deepEqual(data.group.rows, [5, 8]);
  assert.equal(data.group.keepRow, 5);
  assert.equal(data.group.confidence, "strong");
  assert.equal(data.ties.length, 1);
  assert.equal(data.ties[0].row, 8);
  assert.equal(data.ties[0].strong, true);
  assert.deepEqual(
    data.ties[0].matches.map((item) => [item.type, item.value]),
    [
      ["email", "finance@brightwell.example"],
      ["website", "brightwell.example"],
      ["name", "brightwell analytics"],
    ],
  );
  // The phone on row 5 is on no other row, so it is listed but is not part of the tie.
  assert.deepEqual(data.values.find((item) => item.type === "phone"), { type: "phone", label: "Same phone", value: "5550100104", status: "not shared", records: 1 });
  // The group is the one audit reports, with the same key.
  const audit = JSON.parse(dedupe("audit", sample, "--json").out);
  assert.ok(audit.duplicateGroups.some((group) => group.key === data.group.key));
});

test("a record can be named by its ID, and that gives the same answer as its row", () => {
  const byRow = dedupe("explain", sample, "--id", "Account ID", "--row", "4", "--json");
  const byId = dedupe("explain", sample, "--id", "Account ID", "--record", "A-1003", "--json");
  assert.equal(byId.code, 0);
  assert.equal(byId.out, byRow.out);
  assert.equal(JSON.parse(byId.out).id, "A-1003");
  assert.match(dedupe("explain", sample, "--id", "1", "--record", " A-1003 ").out, /Row 4 \(Account ID A-1003\)/);
});

test("in every pair the sample holds, the tie is strong exactly when the matcher calls the group strong", () => {
  [sample, contacts].forEach((file) => {
    const audit = JSON.parse(dedupe("audit", file, "--json").out);
    const pairs = audit.duplicateGroups.filter((group) => group.rows.length === 2);
    assert.ok(pairs.length > 0);
    pairs.forEach((group) => {
      const data = JSON.parse(dedupe("explain", file, "--row", String(group.rows[0]), "--json").out);
      assert.equal(data.group.key, group.key);
      assert.equal(data.ties.length, 1);
      assert.equal(data.ties[0].row, group.rows[1]);
      assert.equal(data.ties[0].strong, group.confidence === "strong", `${path.basename(file)} row ${group.rows[0]}`);
    });
  });
});

test("a row joined through another row is listed apart from the rows it is tied to", (t) => {
  const file = write(
    tempDir(t),
    "chain.csv",
    ["Name,Phone", "Acme Tools,", "Acme Tools,555-010-0141", "Bolt Supply,555-010-0141", "Cog Works,555-010-0177"].join("\n"),
  );
  const data = JSON.parse(dedupe("explain", file, "--row", "2", "--json").out);
  assert.deepEqual(data.group.rows, [2, 3, 4]);
  assert.equal(data.group.confidence, "review");
  assert.deepEqual(data.ties, [{ row: 3, strong: false, matches: [{ type: "name", label: "Same name", value: "acme tools" }] }]);
  assert.deepEqual(data.rowsNotTiedDirectly, [4]);
  const text = dedupe("explain", file, "--row", "2").out;
  assert.match(text, /This tie alone is not strong\. A strong tie needs the same email, or two kinds of value that agree\./);
  assert.match(text, /Row 4 shares no value with row 2\. It is in the group through another row: Bolt Supply/);
  // The middle row is tied to both.
  const middle = JSON.parse(dedupe("explain", file, "--row", "3", "--json").out);
  assert.deepEqual(middle.ties.map((tie) => tie.row), [2, 4]);
  assert.deepEqual(middle.rowsNotTiedDirectly, []);
});

test("a strong tie inside a group that needs review is explained", (t) => {
  const file = write(
    tempDir(t),
    "mixed.csv",
    ["Name,Phone,Email", "Acme Tools,555-010-0141,a@acme.example", "Acme Tools,555-010-0141,", "Bolt Supply,,a@acme.example", "Dune Works,555-010-0141,"].join("\n"),
  );
  const result = dedupe("explain", file, "--row", "2");
  assert.match(result.out, /Needs review\. 4 records/);
  assert.match(result.out, /Tied to row 3[\s\S]*This tie alone is strong: two kinds of value agree\./);
  assert.match(result.out, /Tied to row 4[\s\S]*This tie alone is strong: the email is the same\./);
  assert.match(result.out, /Tied to row 5[\s\S]*This tie alone is not strong\./);
  assert.match(result.out, /The group as a whole needs review/);
});

test("explain says when a value is too common to link anything", (t) => {
  const lines = ["Name,Phone"];
  for (let i = 0; i < 30; i++) lines.push(`Company ${String.fromCharCode(65 + (i % 26))}${i} Works,555-010-0100`);
  const file = write(tempDir(t), "common.csv", lines.join("\n"));
  const result = dedupe("explain", file, "--row", "2");
  assert.match(result.out, /Phone\s+5550100100\s+On 30 rows, more than --max-shared 25\. Too common to link anything\./);
  assert.match(result.out, /Row 2 is not in any duplicate group\./);
  const data = JSON.parse(dedupe("explain", file, "--row", "2", "--json").out);
  assert.deepEqual(data.values.find((item) => item.type === "phone"), { type: "phone", label: "Same phone", value: "5550100100", status: "too common", records: 30 });
  // With a higher limit the same value links the row.
  assert.match(dedupe("explain", file, "--row", "2", "--max-shared", "40").out, /Row 2 is in a duplicate group\. Needs review\. 30 records/);
});

test("explain shows a similar name as the tie when --close-names made the link", (t) => {
  const file = write(tempDir(t), "close.csv", ["Name,City", "Brightwell Analytics,Austin", "Brightwel Analytics,Austin", "Other Company,Reno"].join("\n"));
  assert.match(dedupe("explain", file, "--row", "2").out, /Row 2 is not in any duplicate group\./);
  const result = dedupe("explain", file, "--row", "2", "--close-names");
  assert.match(result.out, /Name\s+brightwell analytics\s+One typed character from a name on another row\. Links this row\./);
  assert.match(result.out, /Tied to row 3: Brightwel Analytics/);
  assert.match(result.out, /Similar name: brightwell analytics \/ brightwel analytics/);
  assert.match(result.out, /This tie alone is not strong\./);
  const data = JSON.parse(dedupe("explain", file, "--row", "3", "--close-names", "--json").out);
  assert.equal(data.ties[0].matches[0].type, "closeName");
  assert.equal(data.ties[0].strong, false);
});

test("a row with nothing usable in its matching columns is explained too", (t) => {
  const file = write(tempDir(t), "empty.csv", ["Name,Email", "N/A,not-an-email", "Acme,a@acme.example"].join("\n"));
  const result = dedupe("explain", file, "--row", "2");
  assert.equal(result.code, 0);
  assert.match(result.out, /Cleaned values on this row: none\./);
  assert.match(result.out, /Row 2 is not in any duplicate group\./);
});

test("explain mistakes stop with a message and exit code 2", (t) => {
  const dir = tempDir(t);
  const twice = write(dir, "twice.csv", ["ID,Name", "7,Acme", "7,Bolt", "8,Cog"].join("\n"));
  const cases = [
    [["explain", sample], /explain needs one record to look at/],
    [["explain", sample, "--row", "4", "--id", "1", "--record", "A-1003"], /not both/],
    [["explain", sample, "--record", "A-1003"], /--record needs --id <column>/],
    [["explain", sample, "--row", "1"], /--row must be 2 or more\. Row 1 holds the column names/],
    [["explain", sample, "--row", "0"], /--row must be 2 or more/],
    [["explain", sample, "--row", "four"], /--row must be a whole number\./],
    [["explain", sample, "--row", "27"], /has no row 27\. Its records are on rows 2 to 26\./],
    [["explain", sample, "--id", "Account ID", "--record", "A-9999"], /No record has "A-9999" in the Account ID column\./],
    [["explain", twice, "--id", "ID", "--record", "7"], /"7" is in the ID column on 2 rows: 2, 3\. Use --row to pick one\./],
    [["explain", sample, contacts, "--row", "2"], /Usage: dedupe explain/],
    [["explain", "--row", "2"], /Usage: dedupe explain/],
    [["explain", sample, "--row", "2", "--out", path.join(dir, "x.csv")], /explain only prints\. It does not save a file\./],
    [["explain", sample, "--row", "2", "--removed", path.join(dir, "x.csv")], /explain only prints/],
    [["explain", sample, "--row", "2", "--report", path.join(dir, "x.md")], /--report does not work with "explain"/],
    [["explain", sample, "--row", "2", "--merge-map", path.join(dir, "x.csv"), "--id", "1"], /--merge-map does not work with "explain"/],
    [["explain", sample, "--row", "2", "--decisions", twice], /--decisions does not work with "explain"/],
    [["audit", sample, "--row", "2"], /--row does not work with "audit"\. It works with: explain\./],
    [["clean", sample, "--record", "x", "--out", path.join(dir, "x.csv")], /--record does not work with "clean"/],
  ];
  cases.forEach(([argv, message]) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, message);
    assert.equal(result.out, "");
  });
  // Nothing was written by any of them.
  assert.deepEqual(fs.readdirSync(dir), ["twice.csv"]);
});

test("explain reads the settings file, standard input and .xlsx like the other commands", (t) => {
  const dir = tempDir(t);
  const settings = write(dir, "settings.json", JSON.stringify({ id: "Account ID", phone: "none" }));
  const result = dedupe("explain", sample, "--config", settings, "--record", "A-1003");
  assert.equal(result.code, 0);
  assert.match(result.out, /Row 4 \(Account ID A-1003\)/);
  assert.doesNotMatch(result.out, /Same phone/);
  const out = [];
  const code = run(["explain", "-", "--row", "4", "--json"], { out: (line) => out.push(line), err: () => {}, stdin: () => fs.readFileSync(sample) });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out.join("\n")).group.rows, [2, 4]);
  const book = JSON.parse(dedupe("explain", path.join(__dirname, "..", "sample", "accounts.xlsx"), "--row", "4", "--json").out);
  assert.deepEqual(book.group.rows, [2, 4]);
});

test("explain prints no terminal control characters and writes nothing", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const text = [
    `I${esc}[31mD,Na${esc}[31mme,Email`,
    `7${esc}[2J,Acme${esc}[2J${esc}[31m,a@acme.example`,
    `8\u202e,Acme\u0007\u202e,A@acme.example`,
    `9,Bolt${esc}]0;owned\u0007,b@bolt.example`,
  ].join("\n");
  const file = write(dir, "hostile.csv", text);
  const before = fs.readFileSync(file);
  [
    ["explain", file, "--row", "2"],
    ["explain", file, "--row", "3", "--id", "1"],
    ["explain", file, "--row", "4"],
    ["explain", file, "--id", "1", "--record", `no${esc}[31mpe\u202e`],
    ["explain", file, "--id", `no${esc}[31mpe`, "--record", "7"],
  ].forEach((argv, index) => {
    const result = dedupe(...argv);
    assert.equal(result.code, index < 3 ? 0 : 2, String(index));
    assert.doesNotMatch(result.out + result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/, String(index));
  });
  assert.deepEqual(fs.readdirSync(dir), ["hostile.csv"]);
  assert.deepEqual(fs.readFileSync(file), before);
});
