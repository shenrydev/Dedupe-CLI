const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const config = require("../lib/config.js");
const init = require("../lib/init.js");

const sampleDir = path.join(__dirname, "..", "sample");
const sample = path.join(sampleDir, "accounts.csv");
const contacts = path.join(sampleDir, "contacts.csv");
const leads = path.join(sampleDir, "new-leads.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-init-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

// A file whose guesses are mostly wrong, with headers that are awkward to name.
const ODD = [
  "Record Number,Account Name,Email,Phone,Website,Created On,2024,none,Notes,notes",
  "1,Customer,sales,n/a,x,soon,a,b,p,p",
  "2,Customer,sales,call me,y,later,c,d,q,q",
  "3,Prospect,info,555-010-0101,z,2020-01-01,e,f,r,r",
  "4,Prospect,a@a.example,,w,never,g,h,s,s",
  "5,Customer,b@b.example,,v,,i,j,t,t",
].join("\n");

test("columnRef names a column by header, or by position when the header would be misread", () => {
  const headers = ["Name", "2024", "none", "Notes", "notes", " Email "];
  assert.equal(init.columnRef(headers, 0), "Name");
  assert.equal(init.columnRef(headers, 1), 2);
  assert.equal(init.columnRef(headers, 2), 3);
  assert.equal(init.columnRef(headers, 3), "Notes");
  assert.equal(init.columnRef(headers, 4), 5);
  assert.equal(init.columnRef(headers, 5), "Email");
});

test("idCandidates lists columns where no value is used twice", () => {
  const headers = ["Account ID", "Name", "Ref", "Half", "Owner"];
  const rows = [
    ["A-1", "Acme", "x1", "h1", "Ann"],
    ["A-2", "Acme", "x2", "", "Ann"],
    ["A-3", "Bolt", "x3", "N/A", "Bo"],
    ["A-4", "Cog", "x4", "h2", "Cy"],
  ];
  assert.deepEqual(init.idCandidates(headers, rows), [
    { column: 0, filled: 4, looksLikeId: true },
    { column: 2, filled: 4, looksLikeId: false },
    { column: 3, filled: 2, looksLikeId: false },
  ]);
  // A column that already has a job is passed over.
  assert.deepEqual(init.idCandidates(headers, rows, new Set([0])).map((candidate) => candidate.column), [2, 3]);
  assert.equal(init.likelyId(init.idCandidates(headers, rows), 4), 0);
  // No header reads like an ID, or the one that does has a gap: none is chosen.
  assert.equal(init.likelyId(init.idCandidates(headers, rows, new Set([0])), 4), -1);
  assert.equal(init.likelyId([{ column: 0, filled: 3, looksLikeId: true }], 4), -1);
  // One value is not enough to tell.
  assert.deepEqual(init.idCandidates(["ID"], [["1"], [""]]), []);
  ["ID", "id", "Account ID", "record_id", "Lead Number", "Key", "Contact Id"].forEach((header) =>
    assert.equal(init.idCandidates([header], [["1"], ["2"]])[0].looksLikeId, true, header),
  );
  ["Paid", "Valid", "Monkey", "Idea"].forEach((header) => assert.equal(init.idCandidates([header], [["1"], ["2"]])[0].looksLikeId, false, header));
});

test("doubts says which guessed columns do not hold what they were guessed to hold", () => {
  const headers = ["Type", "Email", "Web", "Phone", "Street", "Created", "Blank"];
  const rows = [
    ["Customer", "sales", "foo", "555-010-0101", "Main Street", "soon", ""],
    ["Customer", "info", "acme.example", "call", "Suite B", "45000", ""],
    ["Prospect", "a@a.example", "bar", "555-010-0102", "1 Elm St", "2020-01-01", "n/a"],
    ["Customer", "office", "baz", "555-010-0103", "North Road", "", ""],
    ["Customer", "b@b.example", "", "", "", "", ""],
  ];
  const mapping = { name: 0, email: 1, website: 2, phone: 3, address: 4, company: 6, city: -1 };
  assert.deepEqual(init.doubts(headers, rows, mapping, 5), [
    { signal: "name", column: 0, why: "It holds 2 different values in 5 filled cells. Most values repeat, so it may not be a name." },
    { signal: "email", column: 1, why: "3 of its 5 values are not email addresses." },
    { signal: "website", column: 2, why: "3 of its 4 values are not websites." },
    { signal: "address", column: 4, why: "3 of its 4 values are not street addresses with a number." },
    { signal: "company", column: 6, why: "It is empty on every record." },
    { signal: "dateColumn", column: 5, why: "2 of its 3 values could not be read as dates." },
  ]);
  // Columns that hold what they should raise nothing.
  const good = [["Acme", "a@a.example"], ["Bolt", "b@b.example"], ["Cog", "c@c.example"], ["Acme", "a@a.example"]];
  assert.deepEqual(init.doubts(["Name", "Email"], good, { name: 0, email: 1 }, -1), []);
});

test("settings holds the guessed columns, with none for a signal that was turned off", () => {
  const headers = ["ID", "Name", "2024", "Created"];
  const signals = ["name", "website", "email"];
  assert.deepEqual(init.settings(headers, signals, { name: 1, website: -1, email: 2 }, ["website"], 3, 0), {
    name: "Name",
    website: "none",
    email: 3,
    dateColumn: "Created",
    id: "ID",
  });
  assert.deepEqual(init.settings(headers, signals, { name: -1, website: -1, email: -1 }, [], -1, -1), {});
});

test("init prints the guesses for the sample file and saves nothing without --out", (t) => {
  const dir = tempDir(t);
  const before = fs.readdirSync(process.cwd());
  const result = dedupe("init", sample);
  assert.equal(result.code, 0);
  assert.match(result.out, /^File: .*accounts\.csv \(25 records\)/);
  assert.match(result.out, /Columns guessed for matching\n {2}--name {8}Account Name\n {2}--website {5}Website\n {2}--email {7}Billing Email\n {2}--phone {7}Phone\n {2}--first-name {2}not found/);
  assert.match(result.out, /Date column, for --keep oldest and newest: Created Date/);
  assert.match(result.out, /Could be the record ID, because no value is used twice: Account ID\n/);
  assert.match(result.out, /Record ID, for --id: Account ID/);
  assert.match(result.out, /Doubtful guesses: none/);
  assert.match(result.out, /Settings\n {2}\{\n {4}"name": "Account Name",\n/);
  assert.match(result.out, /Nothing was saved\. Add --out <settings\.json>/);
  assert.deepEqual(fs.readdirSync(process.cwd()), before);
  assert.deepEqual(fs.readdirSync(dir), []);
  const json = JSON.parse(dedupe("init", sample, "--json").out);
  assert.equal(json.records, 25);
  assert.equal(json.out, null);
  assert.deepEqual(json.settings, { name: "Account Name", website: "Website", email: "Billing Email", phone: "Phone", dateColumn: "Created Date", id: "Account ID" });
  assert.deepEqual(json.idCandidates, [{ column: "Account ID", filled: 25, looksLikeId: true }]);
});

test("init on a contact file finds the person and address columns", () => {
  const json = JSON.parse(dedupe("init", contacts, "--json").out);
  assert.deepEqual(json.columns, {
    name: null,
    website: null,
    email: "Email",
    phone: "Phone",
    firstName: "First Name",
    lastName: "Last Name",
    company: "Company",
    address: "Mailing Street",
    city: "Mailing City",
    postal: "Mailing Zip",
  });
  assert.equal(json.dateColumn, null);
  assert.equal(json.idColumn, "Contact ID");
  // A file with no ID column says so and saves no ID.
  const result = dedupe("init", leads);
  assert.match(result.out, /Record ID, for --id: not chosen\./);
  assert.equal(Object.hasOwn(JSON.parse(dedupe("init", leads, "--json").out).settings, "id"), false);
});

test("the settings file init writes gives the same choices when read back with --config", (t) => {
  const dir = tempDir(t);
  const odd = write(dir, "odd.csv", ODD);
  const cases = [
    [sample],
    [contacts],
    [leads],
    [path.join(sampleDir, "accounts.xlsx")],
    [odd],
    [odd, "--id", "7"],
    [odd, "--name", "none", "--email", "Notes", "--date-column", "8"],
    [odd, "--name", "10", "--website", "none", "--phone", "none"],
    [contacts, "--address", "none", "--company", "none"],
  ];
  cases.forEach((argv, index) => {
    const label = String(index);
    const saved = path.join(dir, `settings-${index}.json`);
    const shown = JSON.parse(dedupe("init", ...argv, "--json").out);
    const result = dedupe("init", ...argv, "--out", saved);
    assert.equal(result.code, 0, label + result.err);
    assert.match(result.out, /Saved the settings to .*\.json\. Use them with --config/);
    const text = fs.readFileSync(saved, "utf8");
    // What was saved is what was shown.
    assert.deepEqual(JSON.parse(text), shown.settings, label);
    // lib/config.js reads it, and every choice comes back as it was saved.
    const parsed = config.parse(text);
    assert.equal(parsed.ok, true, label + parsed.message);
    assert.deepEqual(Object.assign({}, parsed.options), Object.fromEntries(Object.keys(shown.settings).map((key) => [key, String(shown.settings[key])])), label);
    Object.keys(parsed.options).forEach((key) => assert.ok(Object.hasOwn(config.KEYS, key), key));
    // Read back with --config and nothing else typed, init lands on the same columns.
    const again = JSON.parse(dedupe("init", argv[0], "--config", saved, "--json").out);
    assert.deepEqual(again.columns, shown.columns, label);
    assert.equal(again.dateColumn, shown.dateColumn, label);
    assert.equal(again.idColumn, shown.idColumn, label);
    assert.deepEqual(again.settings, shown.settings, label);
    // And an audit with the file matches on those same columns.
    const audit = JSON.parse(dedupe("audit", argv[0], "--config", saved, "--json").out);
    const expected = Object.fromEntries(Object.keys(shown.columns).filter((signal) => shown.columns[signal] !== null).map((signal) => [signal, shown.columns[signal]]));
    assert.deepEqual(audit.matchedOn, expected, label);
  });
  // With no choices typed, the saved file changes nothing about what an audit finds.
  const plain = JSON.parse(dedupe("audit", sample, "--json").out);
  const viaFile = JSON.parse(dedupe("audit", sample, "--config", path.join(dir, "settings-0.json"), "--json").out);
  assert.deepEqual(viaFile.matchedOn, plain.matchedOn);
  assert.equal(viaFile.groups, plain.groups);
  assert.deepEqual(viaFile.duplicateGroups.map((group) => group.rows), plain.duplicateGroups.map((group) => group.rows));
});

test("init says which guesses look doubtful and how to turn each one off", (t) => {
  const dir = tempDir(t);
  const odd = write(dir, "odd.csv", ODD);
  const result = dedupe("init", odd);
  assert.equal(result.code, 0);
  assert.match(result.out, /Doubtful guesses\n/);
  assert.match(result.out, / {2}--name {9}Account Name: It holds 2 different values in 5 filled cells\. Most values repeat, so it may not be a name\.\n {17}To turn it off, add --name none, or set "name" to "none" in the settings file\./);
  assert.match(result.out, /--website {6}Website: 4 of its 4 values are not websites\./);
  assert.match(result.out, /--email {8}Email: 3 of its 5 values are not email addresses\./);
  assert.match(result.out, /--date-column {2}Created On: 3 of its 4 values could not be read as dates\.\n {17}Name another column with --date-column\./);
  assert.match(result.out, /Could be the record ID, because no value is used twice: Record Number, 2024, none, Notes, notes \(2\)/);
  const json = JSON.parse(dedupe("init", odd, "--json").out);
  assert.deepEqual(json.doubtful.map((doubt) => doubt.option), ["--name", "--website", "--email", "--date-column"]);
  // Turning the doubtful ones off is carried into the settings, and they stay off when read back.
  const saved = path.join(dir, "settings.json");
  const off = dedupe("init", odd, "--name", "none", "--website", "none", "--email", "none", "--out", saved);
  assert.equal(off.code, 0);
  assert.match(off.out, /--name {8}turned off/);
  assert.match(off.out, /Doubtful guesses\n {2}--date-column/);
  assert.deepEqual(JSON.parse(fs.readFileSync(saved, "utf8")), { name: "none", website: "none", email: "none", phone: "Phone", dateColumn: "Created On", id: "Record Number" });
  assert.deepEqual(JSON.parse(dedupe("audit", odd, "--config", saved, "--json").out).matchedOn, { phone: "Phone" });
});

test("init mistakes", (t) => {
  const dir = tempDir(t);
  assert.match(dedupe("init").err, /Usage: dedupe init <file\.csv> \[--out <settings\.json>\]/);
  assert.match(dedupe("init", sample, contacts).err, /Usage: dedupe init/);
  assert.match(dedupe("init", sample, "--out", path.join(dir, "settings.txt")).err, /init --out needs a file name that ends in \.json\./);
  assert.match(dedupe("init", sample, "--out", path.join(dir, "settings")).err, /ends in \.json/);
  assert.match(dedupe("init", sample, "--name", "Nope").err, /No column called "Nope"/);
  assert.match(dedupe("init", sample, "--id", "Nope").err, /--id: no column called "Nope"/);
  assert.match(dedupe("init", sample, "--merge-map", path.join(dir, "m.csv")).err, /--merge-map does not work with "init"/);
  assert.match(dedupe("init", sample, "--prefer", "Phone=longest").err, /--prefer does not work with "init"/);
  assert.match(dedupe("init", path.join(dir, "missing.csv")).err, /Cannot find/);
  assert.match(dedupe("nope", sample).err, /The commands are audit, apply, check, clean, diff, explain, health, init and trend\./);
  // A file with nothing to match on is described, but there is nothing to save.
  const plain = write(dir, "plain.csv", "A,B\n1,2\n3,4\n");
  const described = dedupe("init", plain);
  assert.equal(described.code, 0);
  assert.match(described.out, /No column to match on could be guessed/);
  assert.match(described.out, /Settings\n {2}\{\}/);
  const refused = dedupe("init", plain, "--out", path.join(dir, "settings.json"));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /There is nothing to save/);
  assert.deepEqual(fs.readdirSync(dir), ["plain.csv"]);
});

test("init reads standard input and .xlsx like the other commands", () => {
  const out = [];
  const code = run(["init", "-", "--json"], { out: (line) => out.push(line), err: () => {}, stdin: () => fs.readFileSync(sample) });
  assert.equal(code, 0);
  assert.equal(JSON.parse(out.join("\n")).settings.id, "Account ID");
  const book = dedupe("init", path.join(sampleDir, "accounts.xlsx"));
  assert.match(book.out, /accounts\.xlsx, sheet "Accounts" \(25 records\)/);
});
