const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");

const sampleDir = path.join(__dirname, "..", "sample");
const accounts = path.join(sampleDir, "accounts.csv");
const contacts = path.join(sampleDir, "contacts.csv");
const leads = path.join(sampleDir, "new-leads.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-multi-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

test("audit reads several files as one set and says where each record came from", () => {
  const result = dedupe("audit", accounts, contacts, leads, "--limit", "20");
  assert.equal(result.code, 0);
  assert.match(result.out, /^Files: 3/);
  assert.match(result.out, /accounts\.csv \(25 records\)\n    Matching on: Account Name \(name\)/);
  assert.match(result.out, /contacts\.csv \(12 records\)\n    Matching on: Email \(email\)/);
  assert.match(result.out, /new-leads\.csv \(8 records\)\n    Matching on: Company \(name\)/);
  assert.match(result.out, /Records: 45/);
  assert.match(result.out, /Duplicate groups: 12 \(5 strong, 7 to review\)/);
  assert.match(result.out, /Records in a group: 33 \(73\.3% of all records\)/);
  // A lead that matches an existing contact is caught, and each line names its file.
  assert.match(result.out, /contacts\.csv row 8\s+keep\s+lucia@mossbank\.example/);
  assert.match(result.out, /new-leads\.csv row 6\s+merge\s+Mossbank Studio/);
  assert.match(result.out, /accounts\.csv row 17\s+keep\s+Vireo Health Partners/);
  assert.match(result.out, /contacts\.csv row 13\s+merge\s+info@vireohealth\.example/);
});

test("one file still reports exactly as before", () => {
  const result = dedupe("audit", accounts);
  assert.match(result.out, /^File: /);
  assert.match(result.out, /\n  row 2       keep   Harbor & Pine Logistics/);
  assert.match(result.out, /56\.0% of the file/);
});

test("multi-file JSON names the file and row of every record", () => {
  const data = JSON.parse(dedupe("audit", accounts, contacts, leads, "--json").out);
  assert.equal(data.file, undefined);
  assert.deepEqual(data.files.map((file) => file.records), [25, 12, 8]);
  assert.equal(data.files[1].matchedOn.address, "Mailing Street");
  assert.equal(data.records, 45);
  assert.equal(data.groups, 12);
  const vireo = data.duplicateGroups.find((group) => group.reasons.some((reason) => reason.value === "info@vireohealth.example"));
  assert.deepEqual(vireo.rows, [{ file: accounts, row: 17 }, { file: contacts, row: 13 }]);
  assert.deepEqual(vireo.keepRow, { file: accounts, row: 17 });
});

test("multi-file --out adds a File column and holds the columns of every file", (t) => {
  const out = path.join(tempDir(t), "groups.csv");
  assert.equal(dedupe("audit", accounts, contacts, leads, "--out", out).code, 0);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 8), ["Group", "Match", "Why", "Suggested action", "File", "Row in file", "Group key", "Decision"]);
  // Phone is in all three files and appears once.
  assert.equal(saved.headers.filter((header) => header === "Phone").length, 1);
  ["Account Name", "First Name", "Mailing Zip", "Work Email", "Source"].forEach((header) => assert.ok(saved.headers.includes(header), header));
  assert.equal(saved.rows.length, 33);
  assert.deepEqual(Array.from(new Set(saved.rows.map((row) => row[4]))).sort(), ["accounts.csv", "contacts.csv", "new-leads.csv"]);
  const lead = saved.rows.find((row) => row[4] === "new-leads.csv" && row[5] === "6");
  assert.equal(lead[saved.headers.indexOf("Company")], "Mossbank Studio");
  assert.equal(lead[saved.headers.indexOf("Account Name")], "");
  // The lead and the contact share one phone number and nothing else, so the group needs review.
  assert.equal(lead[3], "Review first: Merge into contacts.csv row 8");
});

test("a named column applies to whichever files have that header", (t) => {
  const dir = tempDir(t);
  const a = write(dir, "a.csv", "Label,Contact\nAcme,a@acme.example\nBolt,b@bolt.example\n");
  const b = write(dir, "b.csv", "Company,Email\nAcme Inc,A@ACME.example\nCog,c@cog.example\n");
  // "Contact" is only in the first file. The second file's columns are guessed.
  const data = JSON.parse(dedupe("audit", a, b, "--email", "Contact", "--name", "Label", "--json").out);
  assert.equal(data.groups, 1);
  assert.deepEqual(data.files[0].matchedOn, { name: "Label", email: "Contact" });
  assert.deepEqual(data.files[1].matchedOn, { name: "Company", email: "Email" });
  const nowhere = dedupe("audit", accounts, contacts, "--email", "Nope");
  assert.equal(nowhere.code, 2);
  assert.match(nowhere.err, /No column called "Nope" in any of the files/);
  assert.match(dedupe("audit", a, b, "--email", "Contact", "--by", "Nope").err, /--by: no column called "Nope" in any of the files/);
});

test("--keep by date uses each file's own date column", (t) => {
  const dir = tempDir(t);
  const a = write(dir, "a.csv", "Name,Email,Created Date\nAcme,a@acme.example,2022-01-01\n");
  const b = write(dir, "b.csv", "Signed Up,Company,Email\n2020-01-01,Acme Inc,a@acme.example\n");
  const oldest = JSON.parse(dedupe("audit", a, b, "--keep", "oldest", "--date-column", "Created Date", "--json").out);
  // Only the first file has that header, so its record is the only one with a date.
  assert.deepEqual(oldest.duplicateGroups[0].keepRow, { file: a, row: 2 });
  const c = write(dir, "c.csv", "Created Date,Company,Email\n2020-01-01,Acme Inc,a@acme.example\n");
  const guessed = JSON.parse(dedupe("audit", a, c, "--keep", "oldest", "--json").out);
  assert.deepEqual(guessed.duplicateGroups[0].keepRow, { file: c, row: 2 });
});

test("files with the same name are told apart by their path", (t) => {
  const dir = tempDir(t);
  const a = write(dir, "one/export.csv", "Name,Email\nAcme,a@acme.example\n");
  const b = write(dir, "two/export.csv", "Name,Email\nAcme Inc,a@acme.example\n");
  const result = dedupe("audit", a, b);
  assert.match(result.out, /one[\\/]export\.csv row 2/);
  assert.match(result.out, /two[\\/]export\.csv row 2/);
});

test("files with the same name in long paths are still told apart", (t) => {
  const dir = tempDir(t);
  const deep = "a-folder-with-a-long-name/".repeat(4);
  const a = write(dir, deep + "one/export.csv", "Name,Email\nAcme,a@acme.example\n");
  const b = write(dir, deep + "two/export.csv", "Name,Email\nAcme Inc,a@acme.example\n");
  const result = dedupe("audit", a, b);
  assert.match(result.out, /…\S*one[\\/]export\.csv row 2/);
  assert.match(result.out, /…\S*two[\\/]export\.csv row 2/);
});

test("one of several files can be standard input, and the same file twice is caught", () => {
  const out = [];
  const code = run(["audit", accounts, "-", "--json"], { out: (line) => out.push(line), err: () => {}, stdin: () => fs.readFileSync(contacts) });
  assert.equal(code, 0);
  assert.equal(JSON.parse(out.join("\n")).files[1].file, "standard input");
  const err = [];
  const twice = run(["audit", "-", "-"], { out: () => {}, err: (line) => err.push(line), stdin: () => fs.readFileSync(contacts) });
  assert.equal(twice, 2);
  assert.match(err.join("\n"), /can be used for one file only/);
});

test("clean stays single-file and says so", (t) => {
  const out = path.join(tempDir(t), "clean.csv");
  const result = dedupe("clean", accounts, contacts, "--out", out);
  assert.equal(result.code, 2);
  assert.match(result.err, /clean works on one file at a time/);
  assert.equal(fs.existsSync(out), false);
  assert.match(dedupe("audit", ...new Array(21).fill(accounts)).err, /at most 20 files/);
});

test("an output can never replace any of the files being audited", (t) => {
  const dir = tempDir(t);
  const a = write(dir, "a.csv", fs.readFileSync(accounts, "utf8"));
  const b = write(dir, "b.csv", fs.readFileSync(contacts, "utf8"));
  [a, b].forEach((target) => {
    const before = fs.readFileSync(target, "utf8");
    const result = dedupe("audit", a, b, "--out", target, "--force");
    assert.equal(result.code, 2);
    assert.match(result.err, /is a file being read/);
    assert.equal(fs.readFileSync(target, "utf8"), before);
  });
});
