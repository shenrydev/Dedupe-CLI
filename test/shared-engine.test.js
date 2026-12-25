// The matching engine, lib/match.js, is one file shared byte for byte with two other
// repositories: crm-dedupe-auditor (match.js) and gtmmcpserver (lib/match.js).
// It must be changed in all three together, and this hash, which is the same
// constant in all three, changed with it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const SHARED_ENGINE_SHA256 = "4322a6b5946f3dcd32ba38e8a9a6a0c22cad2eec1c435d824bde3838ec3d54cd";
const file = path.join(__dirname, "..", ...["lib", "match.js"]);

test("the matching engine is the exact file the other two repositories carry", () => {
  // Line endings are made the same first, so a Windows checkout gives the same hash.
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), SHARED_ENGINE_SHA256);
});

test("the shared engine loads in Node and as a plain script, with the same functions", () => {
  const inNode = require(file);
  const scope = {};
  scope.self = scope;
  require("node:vm").runInNewContext(fs.readFileSync(file, "utf8"), scope);
  assert.deepEqual(Object.keys(scope.DedupeMatch).sort(), Object.keys(inNode).sort());
  assert.deepEqual(Object.keys(inNode).sort(), [
    "chooseKeepers",
    "crossCheck",
    "findDuplicates",
    "groupTies",
    "guessAddressColumns",
    "guessColumns",
    "guessDateColumn",
    "identityOf",
    "isFreeEmailDomain",
    "isPlaceholder",
    "normalizeAddress",
    "normalizeDomain",
    "normalizeEmail",
    "normalizeName",
    "normalizePersonName",
    "normalizePhone",
    "normalizePostal",
    "signalValues",
    "strongTie",
  ]);
});

test("the shared engine says which records each reason ties, and when a tie is strong", () => {
  const match = require(file);
  const records = [
    { name: "Acme Inc", phone: "(555) 010-0101", email: "a@acme.example" },
    { name: "ACME", phone: "555.010.0101", email: "b@acme.example" },
    { name: "Other", phone: "555-010-0101" },
    { name: "Alone", phone: "555-010-0199" },
  ];
  const found = match.findDuplicates(records, {});
  assert.equal(found.groups.length, 1);
  assert.deepEqual(match.groupTies(found.groups[0], records, {}), [
    { type: "phone", label: "Same phone", value: "5550100101", members: [0, 1, 2] },
    { type: "name", label: "Same name", value: "acme", members: [0, 1] },
  ]);
  // An ignored value ties nothing.
  const noPhone = { ignore: (type) => type === "phone" };
  const fewer = match.findDuplicates(records, noPhone);
  assert.deepEqual(match.groupTies(fewer.groups[0], records, noPhone), [{ type: "name", label: "Same name", value: "acme", members: [0, 1] }]);
  // A similar name ties the records with either spelling.
  const close = [{ name: "Lantern Fish" }, { name: "Lanternfish" }];
  const similar = match.findDuplicates(close, { closeNames: true });
  assert.deepEqual(match.groupTies(similar.groups[0], close, { closeNames: true })[0].members, [0, 1]);
  assert.equal(match.strongTie(["email"]), true);
  assert.equal(match.strongTie(["phone", "name"]), true);
  assert.equal(match.strongTie(["phone"]), false);
  assert.equal(match.strongTie(["name", "closeName", "emailDomain"]), false);
  assert.equal(match.strongTie([]), false);
});
