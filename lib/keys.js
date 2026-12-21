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

// What a person may type in the Decision column to say a group is fine.
const NOT_A_DUPLICATE = ["not a duplicate", "not duplicate", "not a dupe", "not dupe", "not a dup", "not dup"];

function cleanDecision(value) {
  return String(value === null || value === undefined ? "" : value)
    .toLowerCase()
    .replace(/^'/, "")
    .replace(/[^a-z]+/g, " ")
    .trim();
}

function isNotADuplicate(value) {
  return NOT_A_DUPLICATE.indexOf(cleanDecision(value)) !== -1;
}

// Reads the decisions out of a saved groups file.
// headers, rows: the file as parsed. It needs a "Group key" column and a
// "Decision" column. One "not a duplicate" on any row of a group covers the group.
// Returns { ok, keys, notUnderstood } or { ok: false, message }.
//   keys: a Set of group keys marked not a duplicate
//   notUnderstood: how many filled-in decisions said something else
function readDecisions(headers, rows) {
  const find = (wanted) => headers.findIndex((header) => header.trim().toLowerCase() === wanted);
  const keyColumn = find("group key");
  const decisionColumn = find("decision");
  if (keyColumn === -1 || decisionColumn === -1) {
    return { ok: false, message: 'A decisions file needs a "Group key" column and a "Decision" column. Save one with "dedupe audit --out".' };
  }
  const keys = new Set();
  let notUnderstood = 0;
  rows.forEach((row) => {
    const decision = cleanDecision(row[decisionColumn]);
    if (decision === "") return;
    const key = String(row[keyColumn]).trim();
    if (key !== "" && NOT_A_DUPLICATE.indexOf(decision) !== -1) keys.add(key);
    else notUnderstood++;
  });
  return { ok: true, keys, notUnderstood };
}

module.exports = { groupKey, hash, isNotADuplicate, readDecisions };
