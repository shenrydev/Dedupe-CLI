const test = require("node:test");
const assert = require("node:assert/strict");
const {
  findDuplicates,
  guessColumns,
  crossCheck,
  isFreeEmailDomain,
  normalizeName,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
} = require("../lib/match.js");

test("company names lose case, punctuation, legal endings and a leading 'the'", () => {
  for (const variant of ["Acme Inc.", "ACME, Incorporated", "The Acme Company", "acme co", "Acme Corp LLC"]) {
    assert.equal(normalizeName(variant), "acme", variant);
  }
  assert.equal(normalizeName("Harbor & Pine Logistics"), "harbor and pine logistics");
  assert.equal(normalizeName("Café Société"), "cafe societe");
  assert.equal(normalizeName("O'Neil's"), "oneils");
});

test("a name that is only a legal word or 'the' is kept, not erased", () => {
  assert.equal(normalizeName("The Company"), "company");
  assert.equal(normalizeName("Co"), "co");
});

test("placeholder values are never a signal", () => {
  for (const junk of ["", "  ", "N/A", "unknown", "TEST", "-", null, undefined]) {
    assert.equal(normalizeName(junk), "", String(junk));
    assert.equal(normalizeDomain(junk), "", String(junk));
  }
});

test("websites reduce to a bare domain", () => {
  for (const variant of [
    "acme.com",
    "www.acme.com",
    "https://www.Acme.com/",
    "http://acme.com/about?ref=1#top",
    "acme.com:8080/x",
    "https://user@acme.com",
  ]) {
    assert.equal(normalizeDomain(variant), "acme.com", variant);
  }
  assert.equal(normalizeDomain("shop.acme.co.uk"), "shop.acme.co.uk");
  assert.equal(normalizeDomain("not a website"), "");
  assert.equal(normalizeDomain("localhost"), "");
});

test("emails are lowercased and must look like emails", () => {
  assert.equal(normalizeEmail(" Jo@Acme.COM "), "jo@acme.com");
  assert.equal(normalizeEmail("jo at acme"), "");
  assert.equal(normalizeEmail("jo@acme"), "");
});

test("phone numbers reduce to digits", () => {
  for (const variant of ["+1 (555) 010-0199", "555.010.0199", "1-555-010-0199", "555 010 0199 ext. 22"]) {
    assert.equal(normalizePhone(variant), "5550100199", variant);
  }
  assert.equal(normalizePhone("12345"), "");
  assert.equal(normalizePhone("000-000-0000"), "");
  assert.equal(normalizePhone(""), "");
});

test("records sharing two kinds of signal form a strong group", () => {
  const result = findDuplicates([
    { name: "Acme Inc.", website: "https://www.acme.com" },
    { name: "Globex", website: "globex.com" },
    { name: "ACME, Incorporated", website: "acme.com/about" },
  ]);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].members, [0, 2]);
  assert.equal(result.groups[0].confidence, "strong");
  assert.deepEqual(result.groups[0].reasons.map((r) => r.type).sort(), ["name", "website"]);
});

test("an exact email match is strong on its own", () => {
  const result = findDuplicates([
    { name: "Jo Park", email: "jo@acme.com" },
    { name: "Joanna Park", email: "JO@ACME.COM" },
  ]);
  assert.equal(result.groups[0].confidence, "strong");
});

test("a single shared name is flagged for review, not as strong", () => {
  const result = findDuplicates([
    { name: "John Smith", email: "john@acme.com" },
    { name: "John Smith", email: "jsmith@globex.com" },
  ]);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].confidence, "review");
});

test("links chain: A matches B on name, B matches C on phone", () => {
  const result = findDuplicates([
    { name: "Acme", phone: "555-010-0101" },
    { name: "Acme Inc", phone: "555-010-0199" },
    { name: "Acme West", phone: "(555) 010-0199" },
  ]);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].members, [0, 1, 2]);
});

test("records with nothing in common are not grouped", () => {
  const result = findDuplicates([
    { name: "Acme", website: "acme.com" },
    { name: "Globex", website: "globex.com" },
    { name: "", website: "" },
    { name: "N/A", website: "n/a" },
  ]);
  assert.equal(result.groups.length, 0);
  assert.equal(result.stats.shareAffected, 0);
});

test("a value shared by too many records is set aside instead of merging them all", () => {
  const records = [];
  for (let i = 0; i < 30; i++) records.push({ name: "Branch " + i, phone: "555-010-0100" });
  const result = findDuplicates(records, { maxShared: 25 });
  assert.equal(result.groups.length, 0);
  assert.deepEqual(result.tooCommon, [{ type: "phone", label: "Same phone", value: "5550100100", count: 30 }]);
});

test("stats add up", () => {
  const result = findDuplicates([
    { email: "a@x.com" },
    { email: "a@x.com" },
    { email: "a@x.com" },
    { email: "b@x.com" },
    { email: "b@x.com" },
    { email: "c@x.com" },
  ]);
  assert.deepEqual(result.stats, {
    records: 6,
    groups: 2,
    strongGroups: 2,
    recordsInGroups: 5,
    extraRecords: 3,
    shareAffected: (5 / 6) * 100,
  });
  assert.deepEqual(result.groups.map((g) => g.members.length), [3, 2]);
});

test("empty input is fine", () => {
  const result = findDuplicates([]);
  assert.equal(result.groups.length, 0);
  assert.equal(result.stats.shareAffected, 0);
});

test("handles a large file quickly", () => {
  const records = [];
  for (let i = 0; i < 100000; i++) {
    records.push({ name: "Company " + (i % 90000), website: "site" + i + ".example", phone: "" });
  }
  const start = Date.now();
  const result = findDuplicates(records);
  assert.equal(result.groups.length, 10000);
  assert.ok(Date.now() - start < 5000);
});

test("column guesses read common CRM headers", () => {
  const none = { firstName: -1, lastName: -1, company: -1 };
  assert.deepEqual(guessColumns(["Id", "Account Name", "Website", "Phone", "Billing City"]), {
    name: 1,
    website: 2,
    email: -1,
    phone: 3,
    ...none,
  });
  assert.deepEqual(guessColumns(["First Name", "Email Address", "Mobile Phone", "Company"]), {
    name: 3,
    website: -1,
    email: 1,
    phone: 2,
    ...none,
  });
  assert.deepEqual(guessColumns(["a", "b"]), { name: -1, website: -1, email: -1, phone: -1, ...none });
});

test("a contact file maps first name, last name, and company, and leaves the name column unused", () => {
  assert.deepEqual(guessColumns(["Contact ID", "First Name", "Last Name", "Company", "Email", "Phone"]), {
    name: -1,
    website: -1,
    email: 4,
    phone: 5,
    firstName: 1,
    lastName: 2,
    company: 3,
  });
  assert.equal(guessColumns(["First Name", "Last Name", "Email"]).name, -1);
});

test("the same person at the same company is a match, whatever the formatting", () => {
  const result = findDuplicates([
    { firstName: "José", lastName: "O'Neil", company: "Harbor & Pine Logistics, Inc." },
    { firstName: "jose", lastName: "ONeil", company: "Harbor and Pine Logistics" },
    { firstName: "Jose", lastName: "ONeil", company: "Brightwell Analytics" },
  ]);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].members, [0, 1]);
  assert.equal(result.groups[0].reasons[0].type, "person");
  assert.equal(result.groups[0].confidence, "review");
});

test("a person's company can come from a work email or a website, never from a free mailbox", () => {
  const groups = (a, b) => findDuplicates([a, b]).groups.length;
  const jane = { firstName: "Jane", lastName: "Doe" };
  assert.equal(groups({ ...jane, email: "jane@acme.example" }, { ...jane, email: "j.doe@acme.example" }), 1);
  assert.equal(groups({ ...jane, website: "acme.example" }, { ...jane, website: "https://www.acme.example/team" }), 1);
  assert.equal(groups({ ...jane, email: "jane1@gmail.com" }, { ...jane, email: "jane2@gmail.com" }), 0);
  assert.equal(groups(jane, jane), 0);
  assert.equal(groups({ firstName: "Jane", company: "Acme" }, { firstName: "Jane", company: "Acme" }), 0);
});

test("a person match plus a second signal is a strong match", () => {
  const result = findDuplicates([
    { firstName: "Jane", lastName: "Doe", company: "Acme", phone: "555-010-0142" },
    { firstName: "Jane", lastName: "Doe", company: "Acme Inc", phone: "(555) 010 0142" },
  ]);
  assert.equal(result.groups[0].confidence, "strong");
});

test("free mail providers are recognised, including country versions", () => {
  for (const domain of ["gmail.com", "Yahoo.com", "yahoo.co.uk", "hotmail.fr", "proton.me"]) assert.ok(isFreeEmailDomain(domain), domain);
  for (const domain of ["acme.example", "outlooksystems.example", ""]) assert.ok(!isFreeEmailDomain(domain), domain);
});

test("email domain matching is off unless asked for, and skips free mailboxes", () => {
  const records = [
    { email: "ap@brightwell.example" },
    { email: "sales@brightwell.example" },
    { email: "one@gmail.com" },
    { email: "two@gmail.com" },
  ];
  assert.equal(findDuplicates(records).groups.length, 0);
  const result = findDuplicates(records, { emailDomains: true });
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].members, [0, 1]);
  assert.equal(result.groups[0].reasons[0].label, "Same company email domain");
});

test("a shared email domain never makes a strong match, even with a matching website", () => {
  const result = findDuplicates(
    [
      { email: "ap@brightwell.example", website: "brightwell.example" },
      { email: "sales@brightwell.example", website: "www.brightwell.example" },
    ],
    { emailDomains: true },
  );
  assert.equal(result.groups[0].confidence, "review");
});

test("a free mail provider in the website column is ignored, not reported as too common", () => {
  const records = [];
  for (let i = 0; i < 40; i++) records.push({ website: "gmail.com" });
  const result = findDuplicates(records);
  assert.equal(result.groups.length, 0);
  assert.equal(result.tooCommon.length, 0);
});

test("a second list is checked against the first", () => {
  const base = [
    { name: "Harbor & Pine Logistics", website: "harborpine.example", email: "ops@harborpine.example" },
    { name: "Brightwell Analytics", phone: "555-010-0105" },
  ];
  const incoming = [
    { name: "Harbor and Pine Logistics, Inc." },
    { name: "New Company", phone: "+1 (555) 010-0105" },
    { name: "Nobody Yet", email: "hi@nobody.example" },
    { name: "", email: "" },
  ];
  const result = crossCheck(base, incoming);
  assert.deepEqual(result.rows.map((row) => row.matched), [true, true, false, false]);
  assert.deepEqual(result.rows.map((row) => row.baseIndex), [0, 1, -1, -1]);
  assert.equal(result.rows[0].reasons[0].label, "Same name");
  assert.deepEqual(result.stats, { incoming: 4, matched: 2, fresh: 2, shareMatched: 50 });
});

test("the cross check ignores values that are too common in the first list", () => {
  const base = [];
  for (let i = 0; i < 30; i++) base.push({ phone: "555-010-0100", name: "Branch " + i });
  const result = crossCheck(base, [{ phone: "555 010 0100" }, { name: "Branch 3" }]);
  assert.deepEqual(result.rows.map((row) => row.matched), [false, true]);
});

test("the cross check can use company email domains when asked", () => {
  const base = [{ email: "ap@brightwell.example" }];
  const incoming = [{ email: "new.person@brightwell.example" }, { email: "x@gmail.com" }];
  assert.equal(crossCheck(base, incoming).stats.matched, 0);
  assert.equal(crossCheck(base, incoming, { emailDomains: true }).stats.matched, 1);
});

test("close names are off unless asked for", () => {
  const records = [{ name: "Lanternfish Media" }, { name: "Lantern Fish Media" }];
  assert.equal(findDuplicates(records).groups.length, 0);
  assert.equal(findDuplicates(records, { closeNames: true }).groups.length, 1);
});

test("close names catch spacing, one wrong letter, and swapped letters", () => {
  const groups = (a, b) => findDuplicates([{ name: a }, { name: b }], { closeNames: true }).groups;
  assert.equal(groups("Lantern Fish Media", "Lanternfish Media").length, 1);
  assert.equal(groups("Brightwell Analytics", "Brightwel Analytics").length, 1);
  assert.equal(groups("Brightwell Analytics", "Brightwall Analytics").length, 1);
  assert.equal(groups("Recieve Logistics", "Receive Logistics").length, 1);
  assert.equal(groups("Xrightwell Analytics", "Brightwell Analytics").length, 1);
});

test("close names leave short names, numbered names, and bigger differences alone", () => {
  const groups = (a, b) => findDuplicates([{ name: a }, { name: b }], { closeNames: true }).groups;
  assert.equal(groups("Acme", "Acne").length, 0);
  assert.equal(groups("Store 12 Outlet", "Store 13 Outlet").length, 0);
  assert.equal(groups("Harbor Logistics", "Harbour Logistix").length, 0);
  assert.equal(groups("Northgate Dental", "Southgate Dental").length, 0);
});

test("a similar name alone never makes a strong match", () => {
  const alone = findDuplicates([{ name: "Lanternfish" }, { name: "Lantern Fish" }], { closeNames: true });
  assert.equal(alone.groups[0].confidence, "review");
  assert.equal(alone.groups[0].reasons[0].label, "Similar name");
  const withPhone = findDuplicates(
    [
      { name: "Lanternfish", phone: "555-010-0111" },
      { name: "Lantern Fish", phone: "555 010 0111" },
    ],
    { closeNames: true },
  );
  assert.equal(withPhone.groups[0].confidence, "review");
});

test("close names stay fast on a large file", () => {
  const records = [];
  for (let i = 0; i < 100000; i++) records.push({ name: `Harbor Pine Holdings ${i % 70000} group` });
  const started = Date.now();
  findDuplicates(records, { closeNames: true });
  assert.ok(Date.now() - started < 5000);
});

const { chooseKeepers, guessDateColumn } = require("../lib/match.js");

test("the keeper is the most complete record, with ties going to the first", () => {
  const rows = [
    ["A", "", "", ""],
    ["A", "a.example", "555-010-0101", "N/A"],
    ["A", "a.example", "", "Tampa"],
    ["B", "", "", ""],
    ["B", "", "", ""],
  ];
  const groups = [{ members: [0, 1, 2] }, { members: [3, 4] }];
  assert.deepEqual(chooseKeepers(groups, rows), [1, 3]);
});

test("the keeper can be the oldest or newest by a date column", () => {
  const rows = [
    ["A", "2024-03-01", "x", "y"],
    ["A", "2021-06-15", "", ""],
    ["A", "", "x", "y"],
  ];
  const groups = [{ members: [0, 1, 2] }];
  assert.deepEqual(chooseKeepers(groups, rows, { rule: "oldest", dateColumn: 1 }), [1]);
  assert.deepEqual(chooseKeepers(groups, rows, { rule: "newest", dateColumn: 1 }), [0]);
});

test("the keeper falls back to completeness when no date can be read", () => {
  const rows = [
    ["A", "soon", ""],
    ["A", "", "x"],
  ];
  assert.deepEqual(chooseKeepers([{ members: [0, 1] }], rows, { rule: "oldest", dateColumn: 1 }), [0]);
  assert.deepEqual(chooseKeepers([{ members: [0, 1] }], rows, { rule: "oldest", dateColumn: -1 }), [0]);
});

test("guesses the date column from its header", () => {
  assert.equal(guessDateColumn(["Name", "Last Modified Date", "Created Date"]), 2);
  assert.equal(guessDateColumn(["Name", "Email"]), -1);
});

test("a column is not taken as the company name just because its header says name", () => {
  const guess = guessColumns(["Email", "Lead Owner Name", "Campaign Name"]);
  assert.equal(guess.name, -1);
  assert.equal(guessColumns(["Email", "Business Name"]).name, 1);
});

// ---- Fixes from the code review ----

test("a chain of single shared values is not a strong match", () => {
  const engine = require("../lib/match.js");
  // Two records share a name, and one of them shares a switchboard number with a third company.
  const chain = engine.findDuplicates(
    [
      { name: "Acme", phone: "555-010-0101" },
      { name: "Acme", phone: "555-010-0199" },
      { name: "Globex", phone: "555-010-0199" },
    ],
    {},
  );
  assert.equal(chain.groups.length, 1);
  assert.equal(chain.groups[0].confidence, "review");
  // An email tie to one record and a phone tie to another is still a chain.
  const mixed = engine.findDuplicates(
    [
      { name: "Bolt", email: "a@bolt.example" },
      { name: "Bolt Works", email: "a@bolt.example", phone: "555-010-0150" },
      { name: "Cog", phone: "555-010-0150" },
    ],
    {},
  );
  assert.equal(mixed.groups[0].members.length, 3);
  assert.equal(mixed.groups[0].confidence, "review");
  // One pair that agrees on two kinds of value is strong, and so is a shared email.
  const pair = engine.findDuplicates([{ name: "Acme", phone: "555-010-0101" }, { name: "Acme", phone: "555-010-0101" }], {});
  assert.equal(pair.groups[0].confidence, "strong");
  const email = engine.findDuplicates([{ name: "A", email: "x@acme.example" }, { name: "B", email: "X@acme.example" }], {});
  assert.equal(email.groups[0].confidence, "strong");
  // Three records that each agree with the next on two kinds are strong all the way through.
  const through = engine.findDuplicates(
    [
      { name: "Acme", phone: "555-010-0101", website: "" },
      { name: "Acme", phone: "555-010-0101", website: "acme.example" },
      { name: "Acme", phone: "", website: "acme.example" },
    ],
    {},
  );
  assert.equal(through.groups[0].confidence, "strong");
});

test("names in other scripts are compared on their own letters, not on a legal ending", () => {
  const engine = require("../lib/match.js");
  assert.notEqual(engine.normalizeName("\u6771\u4eac\u96fb\u529b Co"), engine.normalizeName("\u5927\u962a\u30ac\u30b9 Co"));
  assert.equal(engine.normalizeName("\u6771\u4eac\u96fb\u529b Co"), engine.normalizeName("\u6771\u4eac\u96fb\u529b"));
  assert.notEqual(engine.normalizeName("\u0420\u043e\u043c\u0430\u0448\u043a\u0430 LLC"), engine.normalizeName("\u041b\u044e\u0442\u0438\u043a LLC"));
  const found = engine.findDuplicates(
    [
      { name: "\u6771\u4eac\u96fb\u529b Co" },
      { name: "\u5927\u962a\u30ac\u30b9 Co" },
      { name: "\u0420\u043e\u043c\u0430\u0448\u043a\u0430 LLC" },
      { name: "\u041b\u044e\u0442\u0438\u043a LLC" },
      { name: "\u6771\u4eac\u96fb\u529b" },
    ],
    {},
  );
  assert.equal(found.groups.length, 1);
  assert.deepEqual(found.groups[0].members, [0, 4]);
  // Accents still fold, as before.
  assert.equal(engine.normalizeName("Caf\u00e9 M\u00fcller GmbH"), "cafe muller");
});
