const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const match = require("../lib/match.js");

const contacts = path.join(__dirname, "..", "sample", "contacts.csv");
const accounts = path.join(__dirname, "..", "sample", "accounts.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function write(t, name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-address-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("street addresses are cleaned of case, punctuation and common abbreviations", () => {
  const same = [
    ["100 Main Street", "100 MAIN ST."],
    ["12 North Elm Avenue", "12 N. Elm Ave"],
    ["7 Quarry Road", "7 quarry rd"],
    ["250 Lake Boulevard", "250 Lake Blvd."],
    ["9 Mill Drive", "9 Mill Dr"],
    ["1 O'Brien Lane", "1 OBrien Ln"],
    ["55 Café Court", "55 Cafe Ct"],
    ["PO Box 12", "P.O. Box 12"],
    ["Post Office Box 12", "po box 12"],
  ];
  same.forEach(([a, b]) => {
    assert.notEqual(match.normalizeAddress(a), "", a);
    assert.equal(match.normalizeAddress(a), match.normalizeAddress(b), `${a} / ${b}`);
  });
  assert.equal(match.normalizeAddress("100 Main Street"), "100 main st");
});

test("suite, unit, apartment and # all mean the same part of a building", () => {
  const forms = ["100 Main Street, Suite 200", "100 main st. #200", "100 Main St Ste. 200", "100 Main St, Unit 200", "100 Main St Suite #200", "100 Main St Apt 200", "100 Main St Apartment 200"];
  forms.forEach((form) => assert.equal(match.normalizeAddress(form), "100 main st unit 200", form));
  // A different unit, or no unit, is a different address.
  assert.notEqual(match.normalizeAddress("100 Main St Suite 201"), match.normalizeAddress("100 Main St Suite 200"));
  assert.notEqual(match.normalizeAddress("100 Main St"), match.normalizeAddress("100 Main St Suite 200"));
  assert.notEqual(match.normalizeAddress("100 Main St"), match.normalizeAddress("101 Main St"));
});

test("fillers and lines with no number are not an address", () => {
  ["", "N/A", "unknown", "Main Street", "Head office", null, undefined].forEach((value) => assert.equal(match.normalizeAddress(value), ""));
});

test("postal codes are cleaned", () => {
  assert.equal(match.normalizePostal("33912-1234"), "33912");
  assert.equal(match.normalizePostal(" 33912 "), "33912");
  assert.equal(match.normalizePostal("sw1a 1aa"), "SW1A1AA");
  assert.equal(match.normalizePostal("n/a"), "");
});

test("a shared address needs the same postal code, or the same city when there is none", () => {
  const find = (records) => match.findDuplicates(records).groups;
  assert.equal(find([{ address: "100 Main St", postal: "33912", city: "Tampa" }, { address: "100 Main Street", postal: "33912-0001", city: "TAMPA" }]).length, 1);
  assert.equal(find([{ address: "100 Main St", postal: "33912" }, { address: "100 Main St", postal: "80203" }]).length, 0);
  assert.equal(find([{ address: "100 Main St", postal: "", city: "Tampa" }, { address: "100 Main St", postal: "", city: "tampa" }]).length, 1);
  assert.equal(find([{ address: "100 Main St", postal: "", city: "Tampa" }, { address: "100 Main St", postal: "", city: "Denver" }]).length, 0);
  // The columns exist but this record has neither: the street alone is not enough.
  assert.equal(find([{ address: "100 Main St", postal: "", city: "" }, { address: "100 Main St", postal: "", city: "" }]).length, 0);
  // No city or postal column at all: the cell is taken as the full address.
  assert.equal(find([{ address: "100 Main St, Tampa FL 33912" }, { address: "100 Main St Tampa, FL 33912" }]).length, 1);
});

test("a shared address alone needs review, and counts as its own kind for a strong match", () => {
  const alone = match.findDuplicates([
    { name: "Kestrel Yard Supply", address: "220 Foundry Lane #5", postal: "83702" },
    { name: "Fernhollow Labs", address: "220 Foundry Ln Unit 5", postal: "83702" },
  ]);
  assert.equal(alone.groups.length, 1);
  assert.equal(alone.groups[0].confidence, "review");
  assert.deepEqual(alone.groups[0].reasons.map((reason) => reason.type), ["address"]);
  assert.equal(alone.groups[0].reasons[0].label, "Same address");

  const withName = match.findDuplicates([
    { name: "Kestrel Yard Supply", address: "220 Foundry Lane #5", postal: "83702" },
    { name: "Kestrel Yard Supply Inc", address: "220 Foundry Ln Unit 5", postal: "83702" },
  ]);
  assert.equal(withName.groups[0].confidence, "strong");
});

test("a group joined only by a shared address needs review, however strong its parts are", () => {
  const result = match.findDuplicates([
    { name: "Kestrel Yard Supply", email: "hello@kestrelyard.example", address: "220 Foundry Lane #5", postal: "83702" },
    { name: "Kestrel Yard", email: "hello@kestrelyard.example" },
    { name: "Fernhollow Labs", email: "sam@fernhollow.example", address: "220 Foundry Ln Unit 5", postal: "83702" },
    { name: "Fernhollow", email: "sam@fernhollow.example" },
  ]);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].members.length, 4);
  assert.equal(result.groups[0].confidence, "review");
  // Without the shared building they are two separate strong groups.
  const apart = match.findDuplicates([
    { name: "Kestrel Yard Supply", email: "hello@kestrelyard.example", address: "220 Foundry Lane #5", postal: "83702" },
    { name: "Kestrel Yard", email: "hello@kestrelyard.example" },
    { name: "Fernhollow Labs", email: "sam@fernhollow.example", address: "9 Kiln Road", postal: "83702" },
    { name: "Fernhollow", email: "sam@fernhollow.example" },
  ]);
  assert.deepEqual(apart.groups.map((group) => group.confidence), ["strong", "strong"]);
});

test("address columns are guessed only when the headers leave no doubt", () => {
  assert.deepEqual(match.guessAddressColumns(["Name", "Address", "City", "Postal Code"]), { address: 1, city: 2, postal: 3 });
  assert.deepEqual(match.guessAddressColumns(["Mailing Street", "Mailing City", "Mailing Zip"]), { address: 0, city: 1, postal: 2 });
  assert.deepEqual(match.guessAddressColumns(["Street Address", "Town", "Zip Code"]), { address: 0, city: 1, postal: 2 });
  // Two street columns: not guessed.
  assert.deepEqual(match.guessAddressColumns(["Billing Street", "Shipping Street", "City", "Zip"]), { address: -1, city: -1, postal: -1 });
  // One street column and two city columns: the city that goes with the street.
  assert.deepEqual(match.guessAddressColumns(["Billing Street", "Billing City", "Shipping City"]), { address: 0, city: 1, postal: -1 });
  assert.deepEqual(match.guessAddressColumns(["Address", "Billing City", "Shipping City"]), { address: 0, city: -1, postal: -1 });
  // Headers that only mention an address are not one. A city with no street is not used.
  assert.deepEqual(match.guessAddressColumns(["Email Address", "IP Address", "Web Address", "City"]), { address: -1, city: -1, postal: -1 });
});

test("the report says which address columns were used", () => {
  const result = dedupe("audit", contacts);
  assert.match(result.out, /Mailing Street \(address\), Mailing City \(city\), Mailing Zip \(postal\)/);
  assert.match(result.out, /Duplicate groups: 4 \(2 strong, 2 to review\)/);
  assert.match(result.out, /Needs review\. 2 records\n  Why: Same address: 220 foundry ln unit 5, 83702/);
  // The accounts sample has a City column but no street, so no address is used.
  assert.doesNotMatch(dedupe("audit", accounts).out, /\(city\)|\(address\)/);
});

test("address columns can be named or turned off", (t) => {
  const off = dedupe("audit", contacts, "--address", "none");
  assert.match(off.out, /Duplicate groups: 3 \(1 strong, 2 to review\)/);
  assert.doesNotMatch(off.out, /\(city\)|\(postal\)/);

  const file = write(t, "sites.csv", "Label,Where,Place,Code\nKestrel,220 Foundry Lane #5,Boise,83702\nFernhollow,220 Foundry Ln Unit 5,Boise,83702\nMossbank,15 Tannery Row,Portland,97205\n");
  assert.equal(dedupe("audit", file).code, 2);
  const named = JSON.parse(dedupe("audit", file, "--address", "Where", "--postal", "4", "--json").out);
  assert.equal(named.groups, 1);
  assert.equal(named.strongGroups, 0);
  assert.deepEqual(named.matchedOn, { address: "Where", postal: "Code" });
  const result = dedupe("audit", accounts, "--city", "City");
  assert.equal(result.code, 2);
  assert.match(result.err, /--city needs a street address column/);
});

test("check uses the address too", (t) => {
  const incoming = write(t, "new.csv", "Company,Street,Zip\nSomeone Else,220 Foundry Lane Suite 5,83702\nNobody,1 Nowhere Road,00000\n");
  const data = JSON.parse(dedupe("check", contacts, incoming, "--json").out);
  assert.equal(data.alreadyInCrm, 1);
  assert.equal(data.rows[0].reasons[0].type, "address");
});
