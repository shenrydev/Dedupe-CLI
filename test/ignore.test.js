// --ignore-values names a text file of values that must never link records,
// such as a switchboard number or a shared mailbox.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run } = require("../lib/cli.js");
const csv = require("../lib/csv.js");
const match = require("../lib/match.js");

const sample = path.join(__dirname, "..", "sample", "accounts.csv");
const lastWeek = path.join(__dirname, "..", "sample", "accounts-last-week.csv");
const leads = path.join(__dirname, "..", "sample", "new-leads.csv");

function dedupe(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dedupe-ignore-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(dedupe(...argv, "--json").out);

test("a listed value no longer links records, and the summary counts it", (t) => {
  const list = write(tempDir(t), "ignore.txt", "(555) 010-0105\n");
  const before = json("audit", sample);
  const after = json("audit", sample, "--ignore-values", list);
  // Rows 6 and 11 shared a phone and a name. Without the phone the name alone is left.
  const pair = (data) => data.duplicateGroups.find((group) => group.rows.join() === "6,11");
  assert.equal(pair(before).confidence, "strong");
  assert.deepEqual(pair(before).reasons.map((reason) => reason.type), ["phone", "name"]);
  assert.equal(pair(after).confidence, "review");
  assert.deepEqual(pair(after).reasons.map((reason) => reason.type), ["name"]);
  assert.equal(after.strongGroups, before.strongGroups - 1);
  assert.equal(after.groups, before.groups);
  assert.deepEqual(after.ignoreValues, { file: list, values: 1, found: 1, cells: 2, linesNotUnderstood: 0 });
  assert.equal(before.ignoreValues, undefined);
  // The group key comes from the records, so the list does not change it.
  assert.equal(pair(after).key, pair(before).key);
  const text = dedupe("audit", sample, "--ignore-values", list).out;
  assert.match(text, /Ignored values: 1 of the 1 listed in .*ignore\.txt is in the data, in 2 cells\. A listed value links nothing\./);
  assert.match(text, /Duplicate groups: 7 \(4 strong, 3 to review\)/);
});

test("a group held together only by a listed value is gone", (t) => {
  const dir = tempDir(t);
  const file = write(dir, "front-desk.csv", ["Name,Phone", "Acme Tools,555-010-0100", "Bolt Supply,(555) 010-0100", "Cog Works,555.010.0100 ext 4"].join("\n"));
  assert.equal(json("audit", file).groups, 1);
  const list = write(dir, "ignore.txt", "+1 555 010 0100\r\n");
  const after = json("audit", file, "--ignore-values", list);
  assert.equal(after.groups, 0);
  assert.deepEqual(after.tooCommon, []);
  assert.equal(after.ignoreValues.cells, 3);
  assert.match(dedupe("audit", file, "--ignore-values", list).out, /No duplicates found\./);
});

test("each listed value is cleaned the way its column is", (t) => {
  const dir = tempDir(t);
  const file = write(
    dir,
    "data.csv",
    [
      "Name,Website,Email,Phone,Street,Zip",
      '"Harbor & Pine Logistics, Inc.",https://www.harborpine.example/about,Info@HarborPine.example,+1 (555) 010-0101,"400 Dockside Avenue, Suite 12",33602',
      "The Harbor and Pine Logistics Co,harborpine.example,info@harborpine.example,555.010.0101 x22,400 Dockside Ave Ste 12,33602-1140",
    ].join("\n"),
  );
  const types = (list) => json("audit", file, "--ignore-values", list).duplicateGroups[0].reasons.map((reason) => reason.type);
  assert.deepEqual(json("audit", file).duplicateGroups[0].reasons.map((reason) => reason.type), ["email", "website", "phone", "name", "address"]);
  // One line each, typed another way than either row has it.
  assert.deepEqual(types(write(dir, "email.txt", "INFO@harborpine.EXAMPLE\n")), ["website", "phone", "name", "address"]);
  assert.deepEqual(types(write(dir, "site.txt", "http://www.HarborPine.example/contact?x=1\n")), ["email", "phone", "name", "address"]);
  assert.deepEqual(types(write(dir, "phone.txt", "555 010 0101\n")), ["email", "website", "name", "address"]);
  assert.deepEqual(types(write(dir, "name.txt", "harbor AND pine logistics LLC\n")), ["email", "website", "phone", "address"]);
  assert.deepEqual(types(write(dir, "street.txt", "400 dockside avenue #12\n")), ["email", "website", "phone", "name"]);
  // All of them, with a byte order mark, a note, blank lines and a line that is nothing.
  const all = write(
    dir,
    "all.txt",
    "\ufeff# values that never link\r\n\r\nINFO@harborpine.EXAMPLE\r\nharborpine.example\r\n555 010 0101\r\nHarbor and Pine Logistics\r\n400 Dockside Ave Unit 12\r\n\r\n12\r\n",
  );
  const none = json("audit", file, "--ignore-values", all);
  assert.equal(none.groups, 0);
  assert.deepEqual(none.ignoreValues, { file: all, values: 5, found: 5, cells: 10, linesNotUnderstood: 1 });
  assert.match(dedupe("audit", file, "--ignore-values", all).out, /1 line was not understood as an email, phone number, website, name or street address\./);
});

test("a listed email does not hide its website, and a listed website covers the email domain", (t) => {
  const dir = tempDir(t);
  const file = write(
    dir,
    "mail.csv",
    ["Name,Website,Email", "Acme Tools,acme.example,info@acme.example", "Bolt Supply,acme.example,info@acme.example", "Cog Works,,sales@acme.example"].join("\n"),
  );
  const mailbox = write(dir, "mailbox.txt", "info@acme.example\n");
  const first = json("audit", file, "--ignore-values", mailbox);
  assert.deepEqual(first.duplicateGroups[0].reasons.map((reason) => [reason.type, reason.value]), [["website", "acme.example"]]);
  assert.deepEqual(first.duplicateGroups[0].rows, [2, 3]);
  // With --email-domains the three rows share the domain. Listing the website stops that too.
  assert.deepEqual(json("audit", file, "--email-domains", "--ignore-values", mailbox).duplicateGroups[0].rows, [2, 3, 4]);
  const site = write(dir, "site.txt", "acme.example\n");
  const second = json("audit", file, "--email-domains", "--ignore-values", site);
  assert.deepEqual(second.duplicateGroups[0].reasons.map((reason) => reason.type), ["email"]);
  assert.deepEqual(second.duplicateGroups[0].rows, [2, 3]);
});

test("the list works with check", (t) => {
  const list = write(tempDir(t), "ignore.txt", "billing@harborpine.example\n");
  const before = json("check", sample, leads);
  const after = json("check", sample, leads, "--ignore-values", list);
  assert.equal(before.alreadyInCrm, 4);
  assert.equal(after.alreadyInCrm, 3);
  // Row 4 of the new list matched on that email alone.
  assert.equal(before.rows[2].status, "already in CRM file");
  assert.deepEqual(before.rows[2].reasons.map((reason) => reason.value), ["billing@harborpine.example"]);
  assert.equal(after.rows[2].status, "new");
  assert.deepEqual(after.ignoreValues, { file: list, values: 1, found: 1, cells: 2, linesNotUnderstood: 0 });
  assert.match(dedupe("check", sample, leads, "--ignore-values", list).out, /Ignored values: 1 of the 1 listed in/);
});

test("the list works with clean, apply, trend and explain", (t) => {
  const dir = tempDir(t);
  const list = write(dir, "ignore.txt", "555-010-0105\n");
  // clean: the pair that lost its phone link needs review now, so it stays.
  const cleaned = path.join(dir, "clean.csv");
  const result = json("clean", sample, "--out", cleaned, "--ignore-values", list);
  assert.equal(result.removed, 4);
  assert.equal(result.groupsLeftForReview, 3);
  assert.equal(result.ignoreValues.found, 1);
  assert.equal(csv.parse(fs.readFileSync(cleaned, "utf8")).rows.length, 21);
  assert.equal(json("clean", sample, "--out", path.join(dir, "clean-all.csv")).removed, 5);
  assert.match(dedupe("clean", sample, "--out", path.join(dir, "clean-2.csv"), "--ignore-values", list).out, /Ignored values: 1 of the 1 listed/);

  // apply: a review made with the list is applied with the list.
  const groups = path.join(dir, "groups.csv");
  assert.equal(dedupe("audit", sample, "--out", groups, "--ignore-values", list).code, 0);
  const saved = csv.parse(fs.readFileSync(groups, "utf8"));
  const decision = saved.headers.indexOf("Decision");
  saved.rows.forEach((row) => {
    row[decision] = "merge";
  });
  const reviewed = write(dir, "reviewed.csv", csv.serialize([saved.headers].concat(saved.rows)) + "\r\n");
  const applied = json("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "applied.csv"), "--ignore-values", list);
  assert.equal(applied.groupsMerged, 7);
  assert.equal(applied.removed, 7);
  assert.deepEqual(applied.ignoreValues, { file: list, values: 1, found: 1, cells: 2, linesNotUnderstood: 0 });
  assert.match(
    dedupe("apply", sample, "--decisions", reviewed, "--out", path.join(dir, "applied-2.csv"), "--ignore-values", list).out,
    /Ignored values: 1 of the 1 listed/,
  );

  // trend: the list is read once and used for both exports.
  const trend = json("trend", lastWeek, sample, "--ignore-values", list);
  assert.equal(trend.now.strongGroups, 4);
  assert.equal(trend.ignoreValues.values, 1);
  assert.match(dedupe("trend", lastWeek, sample, "--ignore-values", list).out, /Ignored values: 1 of the 1 listed/);

  // explain: the value is shown as listed, and is no part of the tie.
  const explained = dedupe("explain", sample, "--row", "6", "--ignore-values", list);
  assert.match(explained.out, /Phone\s+5550100105\s+On the ignore list\. Links nothing\./);
  assert.doesNotMatch(explained.out, /Same phone/);
  assert.match(explained.out, /This tie alone is not strong\./);
  const data = json("explain", sample, "--row", "6", "--ignore-values", list);
  assert.equal(data.values.find((item) => item.type === "phone").status, "ignored");
  assert.equal(data.ignoreValues.found, 1);
});

test("the list is only ever read: no output can be the list, and it is never changed", (t) => {
  const dir = tempDir(t);
  const text = "555-010-0105\n";
  const list = write(dir, "ignore.txt", text);
  const runs = [
    ["audit", sample, "--ignore-values", list, "--out", list, "--force"],
    ["audit", sample, "--ignore-values", list, "--report", path.join(dir, ".", "ignore.txt"), "--force"],
    ["audit", sample, "--ignore-values", list, "--id", "1", "--merge-map", list, "--force"],
    ["check", sample, leads, "--ignore-values", list, "--out", list, "--force"],
    ["clean", sample, "--ignore-values", list, "--out", list, "--force"],
    ["clean", sample, "--ignore-values", list, "--out", path.join(dir, "clean.csv"), "--removed", list, "--force"],
  ];
  runs.forEach((argv) => {
    const result = dedupe(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.match(result.err, /is a file being read\. Choose a different name for the output\.|needs a file name that ends in/);
    assert.equal(fs.readFileSync(list, "utf8"), text);
  });
  // Nothing was written anywhere, the cleaned copy named beside the bad output included.
  assert.deepEqual(fs.readdirSync(dir), ["ignore.txt"]);
  // A run that only reads leaves the folder as it was.
  assert.equal(dedupe("audit", sample, "--ignore-values", list).code, 0);
  assert.deepEqual(fs.readdirSync(dir), ["ignore.txt"]);
  assert.equal(fs.readFileSync(list, "utf8"), text);
});

test("an output cannot be a hard link to the list", (t) => {
  const dir = tempDir(t);
  const list = write(dir, "ignore.txt", "555-010-0105\n");
  const link = path.join(dir, "other-name.csv");
  try {
    fs.linkSync(list, link);
  } catch {
    return t.skip("hard links are not allowed here");
  }
  const a = fs.statSync(list, { bigint: true });
  const b = fs.statSync(link, { bigint: true });
  if (a.ino === 0n || a.ino !== b.ino) return t.skip("this file system gives no file numbers");
  const result = dedupe("audit", sample, "--ignore-values", list, "--out", link, "--force");
  assert.equal(result.code, 2);
  assert.match(result.err, /is a file being read/);
  assert.equal(fs.readFileSync(list, "utf8"), "555-010-0105\n");
});

test("a list that is too large, not text, empty, missing or from standard input is refused", (t) => {
  const dir = tempDir(t);
  const big = write(dir, "big.txt", "555-010-0105\n".repeat(90000));
  assert.ok(fs.statSync(big).size > 1024 * 1024);
  const atLimit = write(dir, "limit.txt", "555-010-0105\n" + "#".repeat(1024 * 1024 - 13));
  assert.equal(fs.statSync(atLimit).size, 1024 * 1024);
  const cases = [
    [big, /big\.txt is too large for a list of values to ignore\. The limit is 1 MB\./],
    [write(dir, "binary.txt", Buffer.from([0x35, 0x35, 0x00, 0x35, 0x0a])), /binary\.txt is not a plain text file/],
    [path.join(__dirname, "..", "sample", "accounts.xlsx"), /accounts\.xlsx is not a plain text file/],
    [write(dir, "empty.txt", "\n# only a note\n\n"), /empty\.txt holds no value to ignore/],
    [write(dir, "nothing.txt", "12\n?\n"), /nothing\.txt holds no value to ignore/],
    [path.join(dir, "missing.txt"), /Cannot find .*missing\.txt\./],
    [dir, /is not a file\./],
    ["-", /--ignore-values needs a file name\. It cannot be read from standard input\./],
  ];
  cases.forEach(([list, message]) => {
    const result = dedupe("audit", sample, "--ignore-values", list);
    assert.equal(result.code, 2, String(list));
    assert.match(result.err, message);
    assert.equal(result.out, "");
  });
  assert.equal(dedupe("audit", sample, "--ignore-values", atLimit).code, 0);
  assert.match(dedupe("audit", sample, "--ignore-values").err, /--ignore-values needs a value\./);
  assert.match(dedupe("audit", sample, "--ignore-values", "--json").err, /--ignore-values needs a value, and --json is another option/);
});

test("the list cannot be named in a settings file, and only works where records are matched", (t) => {
  const dir = tempDir(t);
  const list = write(dir, "ignore.txt", "555-010-0105\n");
  const settings = write(dir, "settings.json", JSON.stringify({ ignoreValues: list }));
  const result = dedupe("audit", sample, "--config", settings);
  assert.equal(result.code, 2);
  assert.match(result.err, /"ignoreValues" cannot be set in a settings file\. File names and --force have to be typed on the command line\./);
  ["health", "init"].forEach((command) => {
    const refused = dedupe(command, sample, "--ignore-values", list);
    assert.equal(refused.code, 2);
    assert.match(refused.err, new RegExp(`--ignore-values does not work with "${command}"\\. It works with: audit, check, clean, apply, explain, trend\\.`));
  });
});

test("nothing in the list is printed raw, and a listed word cannot reach program internals", (t) => {
  const esc = "\u001b";
  const dir = tempDir(t);
  const list = write(dir, "ignore.txt", [`Acme${esc}[2J Tools`, `${esc}]0;owned\u0007`, "\u202e555-010-0105", "__proto__", "constructor", "toString"].join("\n"));
  const file = write(dir, "data.csv", ["Name,Phone", "Acme Tools,555-010-0105", "Acme Tools,555-010-0105", "constructor,", "constructor,", "__proto__,", "__proto__,"].join("\n"));
  ["audit", "clean"].forEach((command) => {
    const result = dedupe(command, file, "--ignore-values", list, "--out", path.join(dir, command + ".csv"));
    assert.equal(result.code, 0);
    assert.doesNotMatch(result.out + result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  });
  const data = json("audit", file, "--ignore-values", list);
  // "acme 2j tools" is not "acme tools", so that pair is still found. The two
  // listed names link nothing, and no built-in property was touched.
  assert.deepEqual(data.duplicateGroups.map((group) => group.rows), [[2, 3]]);
  assert.equal(data.ignoreValues.found, 2);
  assert.equal(data.ignoreValues.cells, 4);
  assert.equal({}.polluted, undefined);
});

test("a listed street stops an address link, whatever postal code it is paired with", (t) => {
  const dir = tempDir(t);
  const file = write(
    dir,
    "tower.csv",
    ["Name,Street,Zip", "Acme Tools,1 Market Street,33602", "Bolt Supply,1 Market St.,33602", "Cog Works,1 Market Street,80203", "Dune Works,1 Market St,80203"].join("\n"),
  );
  assert.equal(json("audit", file).groups, 2);
  const after = json("audit", file, "--ignore-values", write(dir, "ignore.txt", "1 Market Street\n"));
  assert.equal(after.groups, 0);
  assert.equal(after.ignoreValues.cells, 4);
});

test("the matcher: options.ignore keeps a value from linking, and leaving it out changes nothing", () => {
  const records = [
    { name: "Acme Tools", phone: "555-010-0100", email: "a@acme.example" },
    { name: "Bolt Supply", phone: "555-010-0100" },
    { name: "Acme Tools", email: "a@acme.example" },
    { name: "Cog Works", phone: "555-010-0177" },
  ];
  const plain = match.findDuplicates(records, { maxShared: 25 });
  assert.deepEqual(match.findDuplicates(records, { maxShared: 25, ignore: undefined }), plain);
  assert.deepEqual(match.findDuplicates(records, { maxShared: 25, ignore: "phone" }), plain);
  assert.deepEqual(match.findDuplicates(records, { maxShared: 25, ignore: () => false }), plain);
  assert.deepEqual(plain.groups[0].members, [0, 1, 2]);
  const asked = [];
  const result = match.findDuplicates(records, {
    ignore: (type, value, index) => {
      asked.push([type, value, index]);
      return type === "phone" && value === "5550100100";
    },
  });
  assert.deepEqual(result.groups.map((group) => group.members), [[0, 2]]);
  assert.deepEqual(result.groups[0].reasons.map((reason) => reason.type), ["email", "name"]);
  assert.deepEqual(result.tooCommon, []);
  // Asked once for each cleaned value of each record, never for an empty one.
  assert.equal(asked.length, 9);
  assert.deepEqual(asked.filter((entry) => entry[0] === "phone"), [
    ["phone", "5550100100", 0],
    ["phone", "5550100100", 1],
    ["phone", "5550100177", 3],
  ]);

  const base = [{ name: "Acme Tools", phone: "555-010-0100" }];
  const incoming = [{ name: "Other", phone: "(555) 010-0100" }, { name: "ACME TOOLS" }];
  const crossPlain = match.crossCheck(base, incoming, {});
  assert.deepEqual(match.crossCheck(base, incoming, { ignore: () => false }), crossPlain);
  assert.deepEqual(crossPlain.rows.map((row) => row.matched), [true, true]);
  const seen = [];
  const cross = match.crossCheck(base, incoming, {
    ignore: (type, value, index) => {
      seen.push(index);
      return type === "phone";
    },
  });
  assert.deepEqual(cross.rows.map((row) => row.matched), [false, true]);
  assert.equal(cross.stats.matched, 1);
  // Base records are counted first, incoming records after them.
  assert.deepEqual(Array.from(new Set(seen)).sort(), [0, 1, 2]);
});

test("the matcher: signalValues gives the cleaned values a record is matched on", () => {
  const record = { name: "The Acme Tools Co.", website: "https://www.acme.example/about", email: "Dana@Acme.example", phone: "+1 (555) 010-0100", firstName: "Dana", lastName: "Whitlock", company: "Acme Tools" };
  assert.deepEqual(match.signalValues(record), [
    { type: "email", label: "Same email", value: "dana@acme.example" },
    { type: "website", label: "Same website", value: "acme.example" },
    { type: "phone", label: "Same phone", value: "5550100100" },
    { type: "name", label: "Same name", value: "acme tools" },
    { type: "person", label: "Same person at the same company", value: "dana whitlock at acme tools" },
  ]);
  assert.deepEqual(match.signalValues(record, { emailDomains: true }).pop(), { type: "emailDomain", label: "Same company email domain", value: "acme.example" });
  assert.deepEqual(match.signalValues({ name: "N/A", phone: "123" }), []);
  assert.deepEqual(match.signalValues({}), []);
  // The same values findDuplicates reports as reasons.
  const found = match.findDuplicates([record, record]);
  assert.deepEqual(found.groups[0].reasons.map((reason) => reason.value), match.signalValues(record).map((item) => item.value));
});
