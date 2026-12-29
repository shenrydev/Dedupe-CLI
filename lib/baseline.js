// Baseline files. Pure logic: it takes text and returns text or values.
// No files, no dependencies.
//
// A baseline is a list of the duplicate groups one run found, so that a later
// run can report only the groups that are new. It holds one fingerprint per
// group and no record values. A fingerprint is a SHA-256 hash of who the
// members of the group are. The order of the members does not matter.
"use strict";

const FORMAT = "dedupe-baseline";
const VERSION = 1;
const HASH = "sha256";
const KEYED_BY = ["id", "values"];
// How a record is told apart from one with the same ID or values in another
// file of the same run.
//   record: one file was read, and a member is its ID or its values
//   file-and-record: several files were read, and a member also carries the
//             place of its file in the command: 1 for the first file, 2 for
//             the second
// The file says which under "members", and how many files under "sources".
const MEMBERS = ["record", "file-and-record"];
const MAX_FILES_IN_BASELINE = 1000;
const MAX_BASELINE_BYTES = 64 * 1024 * 1024;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const HOW_TO_SAVE = 'Save one with "dedupe audit <file> --write-baseline <file.json>".';

// SHA-256, written out here so the program loads no extra module. The
// constants are the first 32 bits of the fractional parts of the square roots
// (starting values) and cube roots (round values) of the first primes. A test
// compares the result with the one built into Node.
const START = [];
const ROUND = [];
for (let candidate = 2; ROUND.length < 64; candidate++) {
  let prime = true;
  for (let divisor = 2; divisor * divisor <= candidate; divisor++) {
    if (candidate % divisor === 0) prime = false;
  }
  if (!prime) continue;
  const fraction = (number) => Math.floor((number - Math.floor(number)) * 0x100000000);
  if (START.length < 8) START.push(fraction(Math.sqrt(candidate)));
  ROUND.push(fraction(Math.cbrt(candidate)));
}

function rotate(value, bits) {
  return (value >>> bits) | (value << (32 - bits));
}

// bytes: a Uint8Array. Returns 64 lowercase hex characters.
function sha256(bytes) {
  const length = bytes.length;
  const padded = new Uint8Array((((length + 9 + 63) >>> 6) << 6) >>> 0);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, (length * 8) >>> 0);
  const state = START.slice();
  const words = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = words[i - 15];
      const b = words[i - 2];
      const s0 = rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3);
      const s1 = rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const choose = (e & f) ^ (~e & g);
      const t1 = (h + s1 + choose + ROUND[i] + words[i]) >>> 0;
      const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((value, index) => {
      state[index] = (state[index] + value) >>> 0;
    });
  }
  return state.map((value) => value.toString(16).padStart(8, "0")).join("");
}

// identities: one text per member of the group, saying which record it is.
// The members are sorted first, so their order does not matter. Each one is
// written with its length in front, so no value can pass for two members.
function fingerprint(identities) {
  const sorted = identities.map(String).sort();
  const text = `${FORMAT} ${VERSION}\n${sorted.length}\n` + sorted.map((identity) => `${identity.length}:${identity}`).join("\n");
  return sha256(Buffer.from(text, "utf8"));
}

// The text of a baseline file. The fingerprints are sorted and each is listed
// once, so the same groups always give the same file.
// files: how many data files the run read.
function serialize(fingerprints, keyedBy, files) {
  const groups = Array.from(new Set(fingerprints)).sort();
  return JSON.stringify({ format: FORMAT, version: VERSION, hash: HASH, keyedBy, members: membersRule(files), sources: files, groups }, null, 2) + "\n";
}

function membersRule(files) {
  return files > 1 ? "file-and-record" : "record";
}

// What a member of a group is called in a fingerprint.
//   identity: the ID or the values of the record
//   position: the place of its file in the command, counted from 1
//   files: how many data files the run read
// With one file it is the identity alone. With several, the place of the file
// goes in front, so the same ID in two files is two different members.
function member(identity, position, files) {
  return files > 1 ? `file ${position} ${identity}` : String(identity);
}

function fail(message) {
  return { ok: false, message };
}

// Reads the text of a baseline file.
// Returns { ok, keyedBy, members, sources, groups } or { ok: false, message }.
//   groups: a Set of fingerprints
// Only the keys named here are looked at, each with Object.hasOwn. Nothing in
// the file is a path or an option. A key this version does not know is left
// alone, so a later version can add one.
function parse(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\ufeff/, ""));
  } catch {
    return fail(`is not a baseline file. It is not valid JSON. ${HOW_TO_SAVE}`);
  }
  const has = (key) => Object.hasOwn(data, key);
  if (data === null || typeof data !== "object" || Array.isArray(data) || !has("format") || data.format !== FORMAT) {
    return fail(`is not a baseline file. ${HOW_TO_SAVE}`);
  }
  if (!has("version") || !Number.isSafeInteger(data.version) || data.version < 1) {
    return fail(`is a baseline file without a format version this program knows. ${HOW_TO_SAVE}`);
  }
  if (data.version !== VERSION) {
    return fail(
      `was saved in baseline format ${data.version}. This version of dedupe reads format ${VERSION}. Use a newer dedupe, or save a new baseline with --write-baseline.`,
    );
  }
  if (!has("hash") || data.hash !== HASH) return fail(`is a baseline file with a kind of fingerprint this program does not know. ${HOW_TO_SAVE}`);
  if (!has("keyedBy") || typeof data.keyedBy !== "string" || !KEYED_BY.includes(data.keyedBy)) {
    return fail(`is a baseline file that does not say whether its groups go by record ID or by values. ${HOW_TO_SAVE}`);
  }
  if (!has("members") || !has("sources")) {
    return fail(
      "is a baseline file that does not say how many files it was saved from. An earlier build of this version wrote such files. Save a new baseline with --write-baseline.",
    );
  }
  if (typeof data.members !== "string" || !MEMBERS.includes(data.members)) {
    return fail("is a baseline file that tells the files of a run apart in a way this program does not know. Save a new baseline with --write-baseline.");
  }
  if (!Number.isSafeInteger(data.sources) || data.sources < 1 || data.sources > MAX_FILES_IN_BASELINE || membersRule(data.sources) !== data.members) {
    return fail("is a baseline file whose number of files does not fit the way it tells files apart. Save a new baseline with --write-baseline.");
  }
  if (!has("groups") || !Array.isArray(data.groups)) return fail(`is a baseline file with no list of groups. ${HOW_TO_SAVE}`);
  const groups = new Set();
  for (let index = 0; index < data.groups.length; index++) {
    const entry = data.groups[index];
    if (typeof entry !== "string" || !FINGERPRINT.test(entry)) {
      return fail(`is a baseline file with an entry that is not a fingerprint, at place ${index + 1} in its list of groups. ${HOW_TO_SAVE}`);
    }
    groups.add(entry);
  }
  return { ok: true, keyedBy: data.keyedBy, members: data.members, sources: data.sources, groups };
}

module.exports = { fingerprint, serialize, parse, member, membersRule, sha256, FORMAT, VERSION, MAX_BASELINE_BYTES };
