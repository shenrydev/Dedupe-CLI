const test = require("node:test");
const assert = require("node:assert/strict");
const { profile } = require("../lib/health.js");

const headers = ["Name", "Email", "Phone", "Website", "City"];
const rows = [
  ["Acme", "a@acme.example", "555-010-0101", "acme.example", "Tampa"],
  ["Beta", "not-an-email", "000-000-0000", "n/a", ""],
  ["N/A", "", "12", "https://beta.example/x", "unknown"],
  ["Gamma", "G@Gamma.example", "", "just words", "Boise"],
];
const mapping = { name: 0, email: 1, phone: 2, website: 3 };

test("counts filled, empty, and placeholder cells so they add up to the row count", () => {
  for (const column of profile(headers, rows, mapping)) {
    assert.equal(column.filled + column.empty + column.placeholders, rows.length, column.header);
  }
  const city = profile(headers, rows, mapping)[4];
  assert.deepEqual([city.filled, city.empty, city.placeholders], [2, 1, 1]);
  assert.equal(city.fillRate, 50);
});

test("flags emails, phones, and websites that cannot be used", () => {
  const [name, email, phone, website] = profile(headers, rows, mapping);
  assert.equal(name.problems, 0);
  assert.equal(email.problems, 1);
  assert.equal(email.problemLabel, "not a valid email");
  assert.equal(phone.problems, 2);
  assert.equal(website.problems, 1);
  assert.equal(website.placeholders, 1);
});

test("columns that are not mapped get no problem check", () => {
  const columns = profile(headers, rows, { name: -1, email: -1, phone: -1, website: -1 });
  for (const column of columns) {
    assert.equal(column.problems, 0);
    assert.equal(column.kind, "");
  }
});

test("an empty file gives zero rates, not errors", () => {
  assert.equal(profile(headers, [], mapping)[0].fillRate, 0);
});
