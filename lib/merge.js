// Merges the rows of a duplicate group into the record that is kept.
// Pure logic: no files, no dependencies.
"use strict";

function text(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function sameText(column, a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

// kept: the row that stays. others: the rows it replaces, in file order.
// options.isEmpty(value): true for an empty cell or a filler such as N/A.
// options.same(column, a, b): true when two values mean the same thing.
// options.ignore: a Set of column positions that are expected to differ, such
//   as a record ID. They are never filled over and never counted as conflicts.
//
// An empty cell on the kept row takes the first real value found in the other
// rows. Where the kept row already has a real value and another row has a
// different one, the kept value stays and the difference is a conflict.
//
// Returns { row, filled, conflicts }. The kept row itself is not changed.
//   filled:    [{ column, from, value }]        from is a position in others
//   conflicts: [{ column, from, kept, other }]
function mergeRows(kept, others, options) {
  const isEmpty = (options && options.isEmpty) || ((value) => value === "");
  const same = (options && options.same) || sameText;
  const ignore = (options && options.ignore) || new Set();
  const row = kept.slice();
  const filled = [];
  const conflicts = [];
  for (let column = 0; column < row.length; column++) {
    if (ignore.has(column)) continue;
    let current = text(row[column]);
    let empty = isEmpty(current);
    others.forEach((other, from) => {
      const value = text(other[column]);
      if (isEmpty(value)) return;
      if (empty) {
        row[column] = other[column];
        current = value;
        empty = false;
        filled.push({ column, from, value });
      } else if (value !== current && !same(column, current, value)) {
        conflicts.push({ column, from, kept: current, other: value });
      }
    });
  }
  return { row, filled, conflicts };
}

// How many cells of one merged record had a conflict. Two removed rows that
// both disagree with the kept value in one column are one conflicted cell.
function conflictedCells(conflicts) {
  return new Set(conflicts.map((conflict) => conflict.column)).size;
}

module.exports = { mergeRows, conflictedCells };
