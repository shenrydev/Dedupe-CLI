const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const xlsx = require("../lib/xlsx.js");

const sampleDir = path.join(__dirname, "..", "sample");
const accounts = path.join(sampleDir, "accounts.csv");
const workbook = path.join(sampleDir, "accounts.xlsx");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-xlsx-"));
  // Windows will not remove a folder while the process is still inside it.
  t.after(() => {
    if (!path.relative(dir, process.cwd()).startsWith("..")) process.chdir(os.tmpdir());
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// ---- A tiny zip writer, so the tests can build .xlsx files in memory. ----

function crc32(bytes) {
  let crc = ~0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

// entries: [{ name, data, store, flags, method, unpacked }]. The last four are
// for building broken or hostile files. options.comment, options.totalEntries.
function zip(entries, options) {
  const parts = [];
  const directory = [];
  let offset = 0;
  entries.forEach((entry) => {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const packed = entry.store ? data : zlib.deflateRawSync(data);
    const method = entry.method !== undefined ? entry.method : entry.store ? 0 : 8;
    const unpacked = entry.unpacked !== undefined ? entry.unpacked : data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags || 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(unpacked, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags || 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(unpacked, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += 30 + name.length + packed.length;
  });
  const directoryBytes = Buffer.concat(directory);
  const comment = Buffer.from((options && options.comment) || "", "utf8");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const total = options && options.totalEntries !== undefined ? options.totalEntries : entries.length;
  end.writeUInt16LE(total, 8);
  end.writeUInt16LE(total, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat(parts.concat([directoryBytes, end, comment]));
}

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const columnName = (index) => (index >= 26 ? columnName(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));

// rows: arrays of cells. A string is stored as a shared string, a number as a
// number, a boolean as a boolean, { inline: "x" } as an inline string, and
// null or "" is left out, the way a spreadsheet program leaves out empty cells.
function sheetXml(rows) {
  const strings = [];
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          if (value === null || value === undefined || value === "") return "";
          if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
          if (typeof value === "boolean") return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
          if (typeof value === "object") return `<c r="${ref}" t="inlineStr"><is><t>${esc(value.inline)}</t></is></c>`;
          let index = strings.indexOf(value);
          if (index === -1) index = strings.push(value) - 1;
          return `<c r="${ref}" t="s"><v>${index}</v></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`, strings };
}

// sheets: [{ name, rows }] or one array of rows. overrides: entry name to
// replacement content, for building hostile files.
function makeXlsx(sheets, overrides) {
  if (Array.isArray(sheets[0])) sheets = [{ name: "Sheet1", rows: sheets }];
  const strings = [];
  const entries = [];
  sheets.forEach((sheet, index) => {
    const built = sheetXml(sheet.rows);
    // Each sheet's string positions are shifted to their place in the shared list.
    const shifted = built.xml.replace(/t="s"><v>(\d+)<\/v>/g, (whole, position) => `t="s"><v>${Number(position) + strings.length}</v>`);
    built.strings.forEach((text) => strings.push(text));
    entries.push({ name: `xl/worksheets/sheet${index + 1}.xml`, data: shifted });
  });
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const all = [
    {
      name: "[Content_Types].xml",
      data:
        head +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
        sheets
          .map((sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join("") +
        "</Types>",
    },
    {
      name: "_rels/.rels",
      data:
        head +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>",
    },
    {
      name: "xl/workbook.xml",
      data:
        head +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        sheets.map((sheet, index) => `<sheet name="${esc(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("") +
        "</sheets></workbook>",
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        head +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (sheet, index) =>
              `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
          )
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
        "</Relationships>",
    },
    {
      name: "xl/sharedStrings.xml",
      data: head + `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((text) => `<si><t xml:space="preserve">${esc(text)}</t></si>`).join("")}</sst>`,
    },
  ].concat(entries);
  Object.keys(overrides || {}).forEach((name) => {
    const existing = all.find((entry) => entry.name === name);
    if (existing) Object.assign(existing, overrides[name]);
    else all.push(Object.assign({ name }, overrides[name]));
  });
  return zip(all);
}

const PEOPLE = [
  ["Name", "Email", "Phone", "Active", "Seats"],
  ["Acme Inc", "a@acme.example", 5550100101, true, 12],
  ["ACME", "A@acme.example", { inline: "(555) 010-0101" }, false, 1.5],
  ["Bolt & Sons <Ltd>", "b@bolt.example", "", true, null],
];

// ---- Reading ----

test("reads shared strings, inline strings, numbers and booleans from the first sheet", () => {
  const book = xlsx.read(makeXlsx(PEOPLE));
  assert.equal(book.ok, true);
  assert.equal(book.sheet, "Sheet1");
  assert.deepEqual(book.rows, [
    ["Name", "Email", "Phone", "Active", "Seats"],
    ["Acme Inc", "a@acme.example", "5550100101", "TRUE", "12"],
    ["ACME", "A@acme.example", "(555) 010-0101", "FALSE", "1.5"],
    ["Bolt & Sons <Ltd>", "b@bolt.example", "", "TRUE"],
  ]);
});

test("the checked-in sample workbook gives the same audit as the CSV it was made from", () => {
  const fromCsv = JSON.parse(dedupe("audit", accounts, "--json").out);
  const fromXlsx = JSON.parse(dedupe("audit", workbook, "--json").out);
  assert.equal(fromXlsx.records, 25);
  assert.equal(fromXlsx.sheet, "Accounts");
  ["groups", "strongGroups", "recordsInGroups", "extraRecords", "matchedOn", "tooCommon"].forEach((key) => assert.deepEqual(fromXlsx[key], fromCsv[key], key));
  assert.deepEqual(fromXlsx.duplicateGroups, fromCsv.duplicateGroups);
  const text = dedupe("audit", workbook);
  assert.match(text.out, /File: .*accounts\.xlsx, sheet "Accounts"/);
  assert.match(text.out, /Duplicate groups: 7 \(5 strong, 2 to review\)/);
  assert.match(dedupe("health", workbook).out, /Billing Email\s+68\.0%/);
});

test("every command takes an .xlsx file, and the outputs are still CSV", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "people.xlsx");
  fs.writeFileSync(file, makeXlsx(PEOPLE));
  const before = fs.readFileSync(file);
  const audit = JSON.parse(dedupe("audit", file, "--json").out);
  assert.equal(audit.groups, 1);
  assert.equal(audit.strongGroups, 1);
  const out = path.join(dir, "clean.csv");
  assert.equal(dedupe("clean", file, "--out", out, "--merge").code, 0);
  const cleaned = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(cleaned.headers, ["Name", "Email", "Phone", "Active", "Seats"]);
  assert.equal(cleaned.rows.length, 2);
  assert.equal(JSON.parse(dedupe("check", accounts, file, "--json").out).incoming, 3);
  assert.equal(JSON.parse(dedupe("trend", file, file, "--json").out).unchangedGroups, 1);
  // The workbook is never changed, and can never be the output.
  assert.equal(dedupe("clean", file, "--out", file, "--force").code, 2);
  assert.deepEqual(fs.readFileSync(file), before);
});

test("an .xlsx file can be piped in, and is recognised by its content", () => {
  const out = [];
  const code = run(["audit", "-", "--json"], { out: (line) => out.push(line), err: () => {}, stdin: () => makeXlsx(PEOPLE) });
  assert.equal(code, 0);
  assert.equal(JSON.parse(out.join("\n")).groups, 1);
});

test("--sheet picks a sheet by name or by position", (t) => {
  const file = path.join(tempDir(t), "book.xlsx");
  fs.writeFileSync(
    file,
    makeXlsx([
      { name: "Notes", rows: [["About"], ["This workbook is made up."]] },
      { name: "Leads & Co", rows: PEOPLE },
      { name: "2", rows: [["Name", "Email"], ["Cog", "c@cog.example"]] },
    ]),
  );
  assert.equal(dedupe("audit", file).code, 2);
  assert.equal(JSON.parse(dedupe("audit", file, "--sheet", "leads & co", "--json").out).records, 3);
  assert.equal(JSON.parse(dedupe("audit", file, "--sheet=3", "--json").out).sheet, "2");
  // A sheet whose name is a number wins over the position.
  assert.equal(JSON.parse(dedupe("audit", file, "--sheet", "2", "--json").out).records, 1);
  const missing = dedupe("audit", file, "--sheet", "Nope");
  assert.equal(missing.code, 2);
  assert.match(missing.err, /There is no sheet "Nope"\. The sheets are: 1 Notes, 2 Leads & Co, 3 2\./);
});

test("blank rows are skipped, gaps are kept, and --max-rows applies", (t) => {
  const rows = [[], ["Name", "", "Email"], [], ["Acme", null, "a@acme.example"], ["", "", ""], ["Bolt", "x", "b@bolt.example", "past the header"]];
  const book = xlsx.read(makeXlsx(rows));
  assert.deepEqual(book.rows, [["Name", "", "Email"], ["Acme", "", "a@acme.example"], ["Bolt", "x", "b@bolt.example"]]);
  const table = csv.fromRows(book.rows, book.truncated);
  assert.deepEqual(table.headers, ["Name", "Column 2", "Email"]);
  const limited = xlsx.read(makeXlsx(PEOPLE), { maxRows: 2 });
  assert.equal(limited.rows.length, 3);
  assert.equal(limited.truncated, true);
  const file = path.join(tempDir(t), "people.xlsx");
  fs.writeFileSync(file, makeXlsx(PEOPLE));
  assert.match(dedupe("audit", file, "--max-rows", "2").out, /Only the first 2 records were read/);
  assert.match(dedupe("audit", path.join(sampleDir, "..", "test", "xlsx.test.js").replace(/\.js$/, ".xlsx")).err, /Cannot find/);
});

test("other ways a spreadsheet program writes cells are read too", () => {
  const head = '<?xml version="1.0"?>';
  const sheet =
    head +
    '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
    '<x:row><x:c t="inlineStr"><x:is><x:r><x:t>Na</x:t></x:r><x:r><x:t xml:space="preserve">me </x:t></x:r></x:is></x:c><x:c t="str"><x:f>A1</x:f><x:v>Email</x:v></x:c><x:c><x:v>Big</x:v></x:c></x:row>' +
    "<x:row><x:c t='s'><x:v>0</x:v></x:c><x:c t=\"s\"><x:v>1</x:v></x:c><x:c><x:v>1.5E3</x:v></x:c></x:row>" +
    '<x:row><x:c r="A3" t="e"><x:v>#N/A</x:v></x:c><x:c r="C3" t="s"><x:v>99</x:v></x:c><x:c r="B3" t="d"><x:v>2024-01-02</x:v></x:c></x:row>' +
    "</x:sheetData></x:worksheet>";
  const strings = head + "<sst><si><t>Tom &amp; Jerry&apos;s &#233;clair &#x1F600; &lt;b&gt; &quot;q&quot;</t></si><si><r><t>a@</t></r><r><t>acme.example</t></r><rPh><t>IGNORED</t></rPh></si></sst>";
  const book = xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: sheet }, "xl/sharedStrings.xml": { data: strings } }));
  assert.deepEqual(book.rows, [
    ["Name ", "Email", "Big"],
    ['Tom & Jerry\'s éclair 😀 <b> "q"', "a@acme.example", "1500"],
    ["#N/A", "2024-01-02", ""],
  ]);
  // A workbook with no shared strings part and a stored (not compressed) sheet.
  const stored = zip(
    [
      { name: "xl/workbook.xml", data: '<workbook><sheets><sheet name="Only" sheetId="1"/></sheets></workbook>', store: true },
      { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row><c t="inlineStr"><is><t>Name</t></is></c></row><row><c><v>7</v></c></row></sheetData></worksheet>', store: true },
    ],
    { comment: "made by a test" },
  );
  assert.deepEqual(xlsx.read(stored).rows, [["Name"], ["7"]]);
});

test("dates stored as day counts are left as numbers", () => {
  const book = xlsx.read(makeXlsx([["Name", "Created"], ["Acme", 45292]]));
  assert.deepEqual(book.rows[1], ["Acme", "45292"]);
});

// ---- Hostile and broken files ----

test("only the five standard entities are decoded, and a DOCTYPE is refused outright", () => {
  assert.equal(xlsx.decode("&amp;&lt;&gt;&quot;&apos;&#65;&#x42;"), "&<>\"'AB");
  assert.equal(xlsx.decode("&lol; &nbsp; &#0; &#xD800; &#99999999; &amp;lt;"), "&lol; &nbsp; &#0; &#xD800; &#99999999; &lt;");
  const head = '<?xml version="1.0"?>';
  const bomb =
    head +
    '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]>' +
    "<sst><si><t>&lol3;</t></si></sst>";
  ["xl/sharedStrings.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/_rels/workbook.xml.rels"].forEach((part) => {
    const book = xlsx.read(makeXlsx(PEOPLE, { [part]: { data: bomb } }));
    assert.equal(book.ok, false, part);
    assert.match(book.message, /document type declaration/);
  });
  const external = head + '<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><sst><si><t>&xxe;</t></si></sst>';
  assert.equal(xlsx.read(makeXlsx(PEOPLE, { "xl/sharedStrings.xml": { data: external } })).ok, false);
  // An entity that was never declared stays as plain text and expands to nothing.
  const undeclared = head + "<sst><si><t>&xxe; &lol3;</t></si><si><t>e</t></si></sst>";
  const rows = xlsx.read(makeXlsx([["Name"], ["x"]], { "xl/sharedStrings.xml": { data: undeclared } })).rows;
  assert.deepEqual(rows, [["&xxe; &lol3;"], ["e"]]);
});

test("a file that unpacks to more than the limit is refused", () => {
  assert.equal(xlsx.LIMITS.maxUnpackedBytes, 400 * 1024 * 1024);
  // 8 MB of the same letter packs down to a few KB.
  const big = '<worksheet><sheetData><row><c t="inlineStr"><is><t>' + "A".repeat(8 * 1024 * 1024) + "</t></is></c></row></sheetData></worksheet>";
  const file = makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: big } });
  assert.ok(file.length < 100 * 1024);
  const book = xlsx.read(file, { limits: { maxUnpackedBytes: 1024 * 1024 } });
  assert.equal(book.ok, false);
  assert.match(book.message, /unpacks to more than 1 MB/);
  // The same file that lies about its unpacked size is still stopped.
  const lying = xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: big, unpacked: 100 } }), { limits: { maxUnpackedBytes: 1024 * 1024 } });
  assert.equal(lying.ok, false);
  const lyingUnderLimit = xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: big, unpacked: 100 } }));
  assert.equal(lyingUnderLimit.ok, false);
  assert.match(lyingUnderLimit.message, /damaged/);
  // The limit covers all the parts together, not each on its own.
  const small = xlsx.read(makeXlsx(PEOPLE), { limits: { maxUnpackedBytes: 600 } });
  assert.equal(small.ok, false);
});

test("too many zip entries, too many cells, zip64, split and encrypted files are refused", () => {
  const many = [];
  for (let i = 0; i < xlsx.LIMITS.maxEntries + 1; i++) many.push({ name: `junk/${i}.xml`, data: "", store: true });
  const crowded = xlsx.read(zip(many));
  assert.equal(crowded.ok, false);
  assert.match(crowded.message, /has 2001 parts inside it\. The limit is 2000/);

  const cells = xlsx.read(makeXlsx(PEOPLE), { limits: { maxCells: 10 } });
  assert.equal(cells.ok, false);
  assert.match(cells.message, /too many cells/);

  const good = makeXlsx(PEOPLE);
  const end = good.length - 22;
  const zip64Counts = Buffer.from(good);
  zip64Counts.writeUInt16LE(0xffff, end + 8);
  zip64Counts.writeUInt16LE(0xffff, end + 10);
  const zip64Offset = Buffer.from(good);
  zip64Offset.writeUInt32LE(0xffffffff, end + 16);
  const locator = Buffer.concat([good.subarray(0, end), Buffer.from([0x50, 0x4b, 0x06, 0x07]), Buffer.alloc(16), good.subarray(end)]);
  [zip64Counts, zip64Offset, locator].forEach((bytes, index) => {
    const book = xlsx.read(bytes);
    assert.equal(book.ok, false, String(index));
    assert.match(book.message, /zip64/, String(index));
  });
  const zip64Entry = xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: "x", unpacked: 0xffffffff } }));
  assert.match(zip64Entry.message, /zip64/);

  const split = Buffer.from(good);
  split.writeUInt16LE(1, end + 4);
  assert.match(xlsx.read(split).message, /split across several parts/);

  [0x0001, 0x0040].forEach((flags) => {
    const locked = xlsx.read(makeXlsx(PEOPLE, { "xl/sharedStrings.xml": { data: "secret", flags } }));
    assert.equal(locked.ok, false);
    assert.match(locked.message, /password protected/);
  });
  const odd = xlsx.read(makeXlsx(PEOPLE, { "xl/workbook.xml": { data: "x", method: 14 } }));
  assert.match(odd.message, /compressed in a way that is not supported/);
});

test("entry names are never used as paths, and nothing is written to disk", (t) => {
  const dir = tempDir(t);
  const inside = path.join(dir, "inside");
  fs.mkdirSync(inside);
  const before = process.cwd();
  process.chdir(inside);
  t.after(() => process.chdir(before));
  const evil = "<worksheet><sheetData><row><c t=\"inlineStr\"><is><t>Name</t></is></c></row><row><c t=\"inlineStr\"><is><t>from outside</t></is></c></row></sheetData></worksheet>";
  const escapeTargets = ["../../../outside.xml", "/etc/passwd", "..\\..\\outside.xml", "file:///etc/passwd", path.join(dir, "outside.xml")];
  fs.writeFileSync(path.join(dir, "outside.xml"), evil);
  escapeTargets.forEach((target) => {
    const rels = `<Relationships><Relationship Id="rId1" Target="${esc(target)}"/></Relationships>`;
    const file = makeXlsx(PEOPLE, {
      "xl/_rels/workbook.xml.rels": { data: rels },
      "../outside-entry.txt": { data: "dropped" },
      "/tmp/dedupe-absolute-entry.txt": { data: "dropped" },
      "xl/../../dropped.txt": { data: "dropped" },
    });
    const book = xlsx.read(file);
    // The target names no entry in the zip, so the sheet is simply not found.
    // The file on disk with that name is never opened.
    assert.equal(book.ok, false, target);
    assert.match(book.message, /could not be found inside the file/);
    const saved = path.join(inside, "hostile.xlsx");
    fs.writeFileSync(saved, file);
    assert.equal(dedupe("audit", saved).code, 2);
    fs.rmSync(saved);
  });
  // A target that is the name of a real entry works, wherever it points inside the zip.
  const moved = makeXlsx(PEOPLE, {
    "xl/_rels/workbook.xml.rels": { data: '<Relationships><Relationship Id="rId1" Target="/odd/place.xml"/></Relationships>' },
    "odd/place.xml": { data: evil },
  });
  assert.deepEqual(xlsx.read(moved).rows, [["Name"], ["from outside"]]);
  assert.deepEqual(fs.readdirSync(inside), []);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["inside", "outside.xml"]);
  assert.equal(fs.existsSync("/tmp/dedupe-absolute-entry.txt"), false);
});

test("broken, cut short and look-alike files are refused with a clear message", (t) => {
  const dir = tempDir(t);
  const good = makeXlsx(PEOPLE);
  for (let length = 0; length < good.length; length += 97) {
    const book = xlsx.read(good.subarray(0, length));
    assert.equal(book.ok, false, `cut at ${length}`);
  }
  // Every single-byte change either reads or is refused. It never throws.
  for (let at = 0; at < good.length; at += 13) {
    const bent = Buffer.from(good);
    bent[at] ^= 0xff;
    const book = xlsx.read(bent);
    assert.equal(typeof book.ok, "boolean");
  }
  assert.match(xlsx.read(Buffer.from("Name,Email\nA,a@a.example\n")).message, /does not look like an \.xlsx file/);
  assert.match(xlsx.read(zip([{ name: "hello.txt", data: "hi" }])).message, /does not look like an \.xlsx file/);
  assert.match(xlsx.read(zip([{ name: "xl/workbook.xml", data: "<workbook/>" }])).message, /has no sheets/);
  const twice = zip([{ name: "xl/workbook.xml", data: "<workbook/>" }, { name: "xl/workbook.xml", data: "<workbook/>" }]);
  assert.match(xlsx.read(twice).message, /damaged/);

  const renamed = path.join(dir, "really-a-csv.xlsx");
  fs.writeFileSync(renamed, "Name,Email\nAcme,a@acme.example\n");
  assert.match(dedupe("audit", renamed).err, /does not look like an \.xlsx file/);
  const old = path.join(dir, "old.xls");
  fs.writeFileSync(old, Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]));
  assert.match(dedupe("audit", old).err, /old \.xls file or a password protected workbook/);
  const cut = path.join(dir, "cut.xlsx");
  fs.writeFileSync(cut, good.subarray(0, good.length - 40));
  const result = dedupe("audit", cut);
  assert.equal(result.code, 2);
  assert.match(result.err, /damaged or cut short/);
});

test("text built to make the reader slow does not", () => {
  const open = "<row><c><v>".repeat(200000);
  const started = Date.now();
  const book = xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: "<worksheet><sheetData>" + open } }));
  const tags = "<row ".repeat(200000) + "<c ".repeat(200000) + "<si".repeat(200000);
  xlsx.read(makeXlsx(PEOPLE, { "xl/worksheets/sheet1.xml": { data: tags }, "xl/sharedStrings.xml": { data: "<sst>" + "<si><t>".repeat(200000) } }));
  assert.equal(book.ok, true);
  assert.deepEqual(book.rows, []);
  assert.ok(Date.now() - started < 5000, "took too long");
});

test("control characters and formulas from a workbook are made safe like any other input", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "hostile.xlsx");
  fs.writeFileSync(file, makeXlsx([["Name", "Email"], ["=HYPERLINK(\"http://evil.example\")", "a@acme.example"], ["Acme\u001b[2J\u202e", "A@acme.example"]]));
  const result = dedupe("audit", file);
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  const out = path.join(dir, "groups.csv");
  dedupe("audit", file, "--out", out);
  csv.parse(fs.readFileSync(out, "utf8")).rows.forEach((row) => row.forEach((cell) => assert.doesNotMatch(cell, /^[=+\-@\t\r]/)));
});
