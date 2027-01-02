// Compares two exports of one list by a record ID column: which records were
// added, which were removed, and which changed, with the fields that changed.
// Pure logic: no files, and nothing from outside this folder. It reads rows
// and returns values.
"use strict";

const csv = require("./csv.js");
const plan = require("./plan.js");

// A cell as it is compared: the spaces around it left off, and the leading '
// read through where it is the one a saved file gives a formula-like cell.
// So "'=A1" in a file this tool saved is "=A1", the cell it was saved from.
// An apostrophe that a saved file would not have added stays part of the text.
function text(value) {
  const typed = value === null || value === undefined ? "" : String(value).trim();
  return plan.unguarded(typed, csv.safeCell).trim();
}

// before, now: { headers, rows, idColumn }.
// options.noId(value): true for an ID cell that names no record, such as an
//   empty cell or a filler. Default: an empty cell.
//
// A record is known by the text of its ID cell, with the spaces around it
// left off. A record with no ID cannot be paired, and neither can one whose
// ID is on more than one row of either file, so those rows are counted and
// left out. A column is paired with the column of the same name in the other
// file, in any letter case and at any place, and the leading ' of a saved
// file is read through in a column name as in a cell. A column that is in one file
// only is listed, and is not a changed field on every row. Cells are compared
// as text, with the spaces around them left off and nothing else changed,
// but for the leading ' a saved file puts before a cell that starts with
// =, +, - or @: that cell is compared, and given back, without it. IDs too.
// Where a record sits in its file does not matter.
//
// Returns {
//   idField:   the name of the ID column of the newer file, without the guard
//   columns:   { compared, added, removed }  column names. added: in the
//              newer file only. removed: in the earlier file only. compared
//              names are without the guard. The others are as in their file.
//   added:     [{ id, rowNow, row }]         row is a position in now.rows
//   removed:   [{ id, rowBefore, row }]      row is a position in before.rows
//   changed:   [{ id, rowBefore, rowNow, changes: [{ field, before, now }] }]
//   unchanged: how many records are in both files with no field changed
//   fieldsChanged: how many cells differ, over all changed records
//   notCompared: { before: { noId, repeated }, now: { noId, repeated },
//                  repeatedIds }  rows left out, and the IDs on several rows
// }
// Row numbers count the header as row 1, so the first record is row 2.
function compare(before, now, options) {
  const noId = (options && options.noId) || ((value) => value === "");
  // A column name is read like a cell: "'@handle" in a saved file is the
  // column "@handle" of the export it was saved from.
  const nameOf = (header) => text(header).toLowerCase();

  // Each column of the newer file, with its place in the earlier one.
  const placeBefore = new Map();
  before.headers.forEach((header, column) => {
    if (column !== before.idColumn && !placeBefore.has(nameOf(header))) placeBefore.set(nameOf(header), column);
  });
  const pairs = [];
  const added = [];
  const paired = new Set();
  now.headers.forEach((header, column) => {
    if (column === now.idColumn) return;
    const other = placeBefore.get(nameOf(header));
    if (other === undefined || paired.has(other)) {
      added.push(String(header));
      return;
    }
    paired.add(other);
    pairs.push({ field: text(header), before: other, now: column });
  });
  const removedColumns = before.headers.filter((header, column) => column !== before.idColumn && !paired.has(column)).map(String);

  // Where each ID is, and which IDs are on more than one row of a file.
  const index = (side) => {
    const rows = new Map();
    const repeated = new Set();
    let none = 0;
    side.rows.forEach((row, position) => {
      const id = text(row[side.idColumn]);
      if (noId(id)) none++;
      else if (rows.has(id)) repeated.add(id);
      else rows.set(id, position);
    });
    return { rows, repeated, none };
  };
  const was = index(before);
  const is = index(now);
  const repeatedIds = new Set([...was.repeated, ...is.repeated]);
  const rowsWith = (side, ids) => side.rows.reduce((sum, row) => sum + (ids.has(text(row[side.idColumn])) ? 1 : 0), 0);

  const result = {
    idField: text(now.headers[now.idColumn]),
    columns: { compared: pairs.map((pair) => pair.field), added, removed: removedColumns },
    added: [],
    removed: [],
    changed: [],
    unchanged: 0,
    fieldsChanged: 0,
    notCompared: {
      before: { noId: was.none, repeated: rowsWith(before, repeatedIds) },
      now: { noId: is.none, repeated: rowsWith(now, repeatedIds) },
      repeatedIds: Array.from(repeatedIds),
    },
  };
  is.rows.forEach((position, id) => {
    if (repeatedIds.has(id)) return;
    const earlier = was.rows.get(id);
    if (earlier === undefined) {
      result.added.push({ id, rowNow: position + 2, row: position });
      return;
    }
    const changes = [];
    for (let at = 0; at < pairs.length; at++) {
      const old = text(before.rows[earlier][pairs[at].before]);
      const current = text(now.rows[position][pairs[at].now]);
      if (old !== current) changes.push({ field: pairs[at].field, before: old, now: current });
    }
    if (changes.length === 0) result.unchanged++;
    else {
      result.changed.push({ id, rowBefore: earlier + 2, rowNow: position + 2, changes });
      result.fieldsChanged += changes.length;
    }
  });
  was.rows.forEach((position, id) => {
    if (!repeatedIds.has(id) && !is.rows.has(id)) result.removed.push({ id, rowBefore: position + 2, row: position });
  });
  return result;
}

module.exports = { compare, text };
