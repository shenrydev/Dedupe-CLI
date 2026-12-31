// Group keys and decisions. Pure logic: no files, no dependencies.
//
// A group key is a short label for "this exact set of records". It is built
// from who the members are, not from where they sit in the file, so the same
// group gets the same key next week even if the rows have moved.
"use strict";

// A small, fast text hash (FNV-1a, run twice with different starting values).
// It only has to tell groups apart. It is not used for anything secret.
function hash(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995) + (b >>> 13);
  }
  a ^= b >>> 15;
  const hex = (number) => (number >>> 0).toString(16).padStart(8, "0");
  return hex(a) + hex(b);
}

// identities: one text per member of the group, saying which record it is.
// The order of the members does not matter. Adding or removing a member
// changes the key, so a group that has changed is looked at again.
function groupKey(identities) {
  const sorted = identities.slice().sort();
  return "g-" + hash(sorted.length + "\n" + sorted.join("\n"));
}

// What may stand in a Decision column, and what it means. "" is no decision
// yet. The words are the ones the browser auditor saves, plus what a person
// may type by hand. A fixed list: a word is only ever looked up here, with
// Object.hasOwn.
const DECISION_WORDS = Object.freeze({
  merge: "merge",
  undecided: "",
  "not a duplicate": "not",
  "not duplicate": "not",
  "not a dupe": "not",
  "not dupe": "not",
  "not a dup": "not",
  "not dup": "not",
});

function cleanDecision(value) {
  return String(value === null || value === undefined ? "" : value)
    .toLowerCase()
    .replace(/^'/, "")
    .replace(/[^a-z]+/g, " ")
    .trim();
}

// What a Decision cell says: "merge", "not", "" for none, or null when it
// holds something that is not one of the words.
function decisionOf(value) {
  const typed = cleanDecision(value);
  if (typed === "") return "";
  return Object.hasOwn(DECISION_WORDS, typed) ? DECISION_WORDS[typed] : null;
}

function isNotADuplicate(value) {
  return decisionOf(value) === "not";
}

const NEEDS_COLUMNS = 'A decisions file needs a "Group key" column and a "Decision" column. Save one with "dedupe audit --out".';

function columnNamed(headers, wanted) {
  return headers.findIndex((header) => String(header).trim().toLowerCase() === wanted);
}

// Reads the decisions out of a saved groups file.
// headers, rows: the file as parsed. It needs a "Group key" column and a
// "Decision" column. One "not a duplicate" on any row of a group covers the group.
// Returns { ok, keys, notUnderstood } or { ok: false, message }.
//   keys: a Set of group keys marked not a duplicate
//   notUnderstood: how many filled-in decisions said something else. "Merge"
//     and "Undecided" are understood. They just do not skip a group.
function readDecisions(headers, rows) {
  const keyColumn = columnNamed(headers, "group key");
  const decisionColumn = columnNamed(headers, "decision");
  if (keyColumn === -1 || decisionColumn === -1) return { ok: false, message: NEEDS_COLUMNS };
  const keys = new Set();
  let notUnderstood = 0;
  rows.forEach((row) => {
    const decision = decisionOf(row[decisionColumn]);
    if (decision === "") return;
    const key = String(row[keyColumn]).trim();
    if (key === "" || decision === null) notUnderstood++;
    else if (decision === "not") keys.add(key);
  });
  return { ok: true, keys, notUnderstood };
}

// The header of the column in which a reviewer names the record to keep.
const KEEP_RECORD = "Keep record";
// A second column of one name is numbered when a file is read: "Keep record (2)".
const KEEP_RECORD_NAME = /^keep record( \(\d+\))?$/;

// Where the reviewer's "Keep record" column is in a reviewed file, or -1.
// It is the last column of that name. When the export has columns of that
// name too, the reviewed file has to hold one more than the export does.
function keepRecordColumn(headers, dataHeaders) {
  const named = (list) => list.map((header, column) => (KEEP_RECORD_NAME.test(String(header).trim().toLowerCase()) ? column : -1)).filter((column) => column !== -1);
  const found = named(headers);
  return found.length > named(dataHeaders || []).length ? found[found.length - 1] : -1;
}

// Reads a reviewed file for "dedupe apply": every group key in it, and what
// was decided for each. The file is a groups file from "audit --out" (one row
// per record, so a key repeats) or a decisions file from the browser auditor
// (one row per group).
// Returns { ok, keys, decisions, keepRows, keepPicks, notUnderstood } or { ok: false, message }.
//   keys: a Set of every group key in the file, decided or not
//   decisions: a Map from group key to "merge" or "not". When the rows of one
//     group disagree, "not" wins, so a group in doubt is left alone.
//   keepRows: a Map from group key to the row the file says would be kept,
//     where the file says so
//   keepPicks: a Map from group key to what a person typed in the "Keep
//     record" column for that group: [{ value, line }], each different text
//     once, line being the row of the reviewed file. A group with nothing
//     typed is not in it. Empty when the file has no such column.
//   notUnderstood: how many filled-in decisions were not one of the words.
//     Those rows decide nothing.
// dataHeaders: the column names of the export, when known. A groups file
//   holds every column of the export, so an export with a column of its own
//   called "Keep record" is not taken for the reviewer's column.
function readReview(headers, rows, dataHeaders) {
  const keyColumn = columnNamed(headers, "group key");
  const decisionColumn = columnNamed(headers, "decision");
  if (keyColumn === -1 || decisionColumn === -1) return { ok: false, message: NEEDS_COLUMNS };
  const keepColumn = columnNamed(headers, "row to keep");
  const actionColumn = columnNamed(headers, "suggested action");
  const rowColumn = columnNamed(headers, "row in file");
  const rowNumber = (value) => (/^\d+$/.test(String(value).trim()) ? Number(String(value).trim()) : 0);
  const pickColumn = keepRecordColumn(headers, dataHeaders);
  const keys = new Set();
  const decisions = new Map();
  const keepRows = new Map();
  const keepPicks = new Map();
  let notUnderstood = 0;
  rows.forEach((row, index) => {
    const key = String(row[keyColumn]).trim();
    const decision = decisionOf(row[decisionColumn]);
    if (key === "") {
      if (decision !== "") notUnderstood++;
      return;
    }
    keys.add(key);
    if (decision === null) notUnderstood++;
    else if (decision !== "" && decisions.get(key) !== "not") decisions.set(key, decision);
    let keepRow = 0;
    if (keepColumn !== -1) keepRow = rowNumber(row[keepColumn]);
    else if (actionColumn !== -1 && rowColumn !== -1 && /(^|: )keep$/i.test(String(row[actionColumn]).trim())) keepRow = rowNumber(row[rowColumn]);
    if (keepRow > 0 && !keepRows.has(key)) keepRows.set(key, keepRow);
    const picked = pickColumn === -1 ? "" : String(row[pickColumn] === undefined ? "" : row[pickColumn]).trim();
    if (picked !== "") {
      const typed = keepPicks.get(key) || [];
      if (!typed.some((entry) => entry.value === picked)) typed.push({ value: picked, line: index + 2 });
      keepPicks.set(key, typed);
    }
  });
  return { ok: true, keys, decisions, keepRows, keepPicks, notUnderstood };
}

module.exports = { groupKey, hash, isNotADuplicate, decisionOf, readDecisions, readReview, keepRecordColumn, DECISION_WORDS, KEEP_RECORD };
