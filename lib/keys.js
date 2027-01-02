// Group keys and decisions. Pure logic: no files, and nothing from outside
// this folder.
//
// A group key is a short label for "this exact set of records". It is built
// from who the members are, not from where they sit in the file, so the same
// group gets the same key next week even if the rows have moved.
"use strict";

const csv = require("./csv.js");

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

// Where each column of the export is in a reviewed file: a list with one
// column of the reviewed file for each column of the export, or null when
// the reviewed file does not carry them all.
// A groups file from "audit --out" holds them in one run, right after "Row in
// file", "Group key" and "Decision". There a name may have gained or lost a
// number, such as "Decision (2)", because a second column of one name is
// numbered when a file is read. Any other file has to hold each by its name.
// A saved file puts a leading ' before a name that starts with =, +, - or @,
// as before any such cell. That guard is read through on both sides, so the
// column "@handle" of an export is the column "'@handle" of its groups file.
function exportColumns(headers, dataHeaders) {
  if (!dataHeaders || dataHeaders.length === 0) return null;
  const unguarded = (name) => (name.startsWith("'") && csv.safeCell(name.slice(1)) === name ? name.slice(1).trim() : name);
  const nameOf = (header) => unguarded(String(header).trim()).toLowerCase();
  const base = (header) => nameOf(header).replace(/ \(\d+\)$/, "");
  const decision = columnNamed(headers, "decision");
  if (decision >= 2 && nameOf(headers[decision - 1]) === "group key" && nameOf(headers[decision - 2]) === "row in file" && headers.length > decision + dataHeaders.length) {
    const inARun = dataHeaders.every((header, column) => {
      const there = headers[decision + 1 + column];
      return nameOf(there) === nameOf(header) || base(there) === base(header);
    });
    if (inARun) return dataHeaders.map((header, column) => decision + 1 + column);
  }
  const taken = new Set();
  const places = dataHeaders.map((header) => {
    const place = headers.findIndex((there, column) => !taken.has(column) && nameOf(there) === nameOf(header));
    taken.add(place);
    return place;
  });
  return places.includes(-1) ? null : places;
}

// Where the reviewer's "Keep record" column is in a reviewed file, or -1.
// It is the last column of that name. When the export has columns of that
// name too and the reviewed file carries the export's columns, as a groups
// file does, the reviewed file has to hold one more than the export does.
// A reviewed file without the export's columns, such as a decisions file
// with one row for each group, has no column of the export in it, so its
// column of that name is the reviewer's.
function keepRecordColumn(headers, dataHeaders) {
  const named = (list) => list.map((header, column) => (KEEP_RECORD_NAME.test(String(header).trim().toLowerCase()) ? column : -1)).filter((column) => column !== -1);
  const found = named(headers);
  if (found.length === 0) return -1;
  const own = exportColumns(headers, dataHeaders) === null ? 0 : named(dataHeaders || []).length;
  return found.length > own ? found[found.length - 1] : -1;
}

// Reads a reviewed file for "dedupe apply": every group key in it, and what
// was decided for each. The file is a groups file from "audit --out" (one row
// per record, so a key repeats) or a decisions file from the browser auditor
// (one row per group).
// Returns { ok, keys, decisions, keepRows, keepPicks, seen, notUnderstood } or { ok: false, message }.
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
//   seen: what the file shows of each record, when it has a "Row in file"
//     column and carries the columns of the export: { columns, rows }.
//     columns: for each column of the export, its column in this file.
//     rows: a Map from group key to a Map from the "Row in file" number to
//     the cells of that line. null for a file with no "Row in file" column,
//     such as a decisions file with one row for each group. columns is null,
//     and rows is empty, for a file that has that column and does not hold
//     every column of the export: it lists records and cannot show them.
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
  const carried = rowColumn === -1 ? null : exportColumns(headers, dataHeaders);
  const seen = rowColumn === -1 ? null : { columns: carried, rows: new Map() };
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
    if (seen !== null && seen.columns !== null && rowNumber(row[rowColumn]) > 0) {
      if (!seen.rows.has(key)) seen.rows.set(key, new Map());
      const lines = seen.rows.get(key);
      if (!lines.has(rowNumber(row[rowColumn]))) lines.set(rowNumber(row[rowColumn]), row);
    }
    const picked = pickColumn === -1 ? "" : String(row[pickColumn] === undefined ? "" : row[pickColumn]).trim();
    if (picked !== "") {
      const typed = keepPicks.get(key) || [];
      if (!typed.some((entry) => entry.value === picked)) typed.push({ value: picked, line: index + 2 });
      keepPicks.set(key, typed);
    }
  });
  return { ok: true, keys, decisions, keepRows, keepPicks, seen, notUnderstood };
}

module.exports = { groupKey, hash, isNotADuplicate, decisionOf, readDecisions, readReview, keepRecordColumn, exportColumns, DECISION_WORDS, KEEP_RECORD };
