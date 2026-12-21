const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, serialize, safeCell, detectDelimiter } = require("../lib/csv.js");

test("parses a simple file", () => {
  const result = parse("Name,Website\nAcme,acme.com\nGlobex,globex.com\n");
  assert.equal(result.ok, true);
  assert.deepEqual(result.headers, ["Name", "Website"]);
  assert.deepEqual(result.rows, [
    ["Acme", "acme.com"],
    ["Globex", "globex.com"],
  ]);
});

test("handles quotes, doubled quotes, commas and line breaks inside cells", () => {
  const result = parse('Name,Note\n"Acme, Inc.","She said ""hi""\nthen left"\n');
  assert.deepEqual(result.rows, [["Acme, Inc.", 'She said "hi"\nthen left']]);
});

test("handles Windows line endings and a byte order mark", () => {
  const result = parse("\ufeffName,Phone\r\nAcme,555-0100\r\n");
  assert.deepEqual(result.headers, ["Name", "Phone"]);
  assert.deepEqual(result.rows, [["Acme", "555-0100"]]);
});

test("detects semicolon and tab delimiters", () => {
  assert.equal(detectDelimiter("a;b;c\n1;2;3"), ";");
  assert.equal(detectDelimiter("a\tb\tc\n"), "\t");
  assert.equal(detectDelimiter('"a;b;c",d\n'), ",");
  assert.deepEqual(parse("Name;Site\nAcme;acme.com").rows, [["Acme", "acme.com"]]);
});

test("skips blank lines and pads or trims uneven rows", () => {
  const result = parse("A,B,C\n1\n\n , ,\n1,2,3,4\n");
  assert.deepEqual(result.rows, [
    ["1", "", ""],
    ["1", "2", "3"],
  ]);
});

test("names blank and repeated headers", () => {
  assert.deepEqual(parse("Name,,name\nx,y,z").headers, ["Name", "Column 2", "name (2)"]);
});

test("a file with no trailing line break keeps its last row", () => {
  assert.deepEqual(parse("A,B\n1,2").rows, [["1", "2"]]);
});

test("rejects empty, header-only and binary files", () => {
  assert.equal(parse("").ok, false);
  assert.equal(parse("Name,Website\n").ok, false);
  assert.equal(parse("PK\u0003\u0004\u0000\u0000").ok, false);
  assert.equal(parse(undefined).ok, false);
});

test("stops at the row limit and says so", () => {
  const result = parse("A\n1\n2\n3\n4\n", { maxRows: 2 });
  assert.equal(result.rows.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(parse("A\n1\n2\n", { maxRows: 2 }).truncated, false);
});

test("serialize quotes what needs quoting", () => {
  assert.equal(serialize([["a", "b,c", 'd"e', "f\ng"]]), 'a,"b,c","d""e","f\ng"');
  assert.equal(serialize([["a"], [null, undefined, 3]]), "a\r\n,,3");
});

test("serialize output parses back to the same cells", () => {
  const rows = [
    ["Name", "Note"],
    ["Acme, Inc.", 'said "hi"\nok'],
  ];
  const back = parse(serialize(rows));
  assert.deepEqual([back.headers].concat(back.rows), rows);
});

test("cells that a spreadsheet would run as a formula are neutralized", () => {
  for (const bad of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "\r=1"]) {
    assert.equal(safeCell(bad)[0], "'", bad);
  }
  assert.equal(safeCell("Acme"), "Acme");
  assert.equal(serialize([["=1+1"]]), "'=1+1");
});

test("signed numbers and phone numbers are saved as they were typed", () => {
  for (const fine of ["+1 555 010 0199", "+44 20 7946 0000", "+1 (555) 010-0199", "-40", "-1,250.50", "+7"]) {
    assert.equal(serialize([[fine]]), /[",]/.test(fine) ? '"' + fine + '"' : fine);
  }
  for (const bad of ["+1+1", "-2+3", "-A1", "+SUM(A1)", "-1-cmd|x", "+", "-"]) {
    assert.equal(serialize([[bad]])[0], "'");
  }
});
