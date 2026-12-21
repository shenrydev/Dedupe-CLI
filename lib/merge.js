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

// Lists every merge a bulk merge in a CRM would need: the record that stays
// (the winner) and one record that is merged into it (the loser), by record ID.
// groups: [{ members, keeper }], members and keeper being row positions.
// ids: the record ID of every row of the file, by row position. "" for none.
//
// A merge by ID is only safe when the ID points at one record. So a group is
// left out when one of its IDs is on more than one row of the file, and a
// single merge is left out when the winner or the loser has no ID.
//
// Returns { pairs, emptyId, sharedId }.
//   pairs:    [{ group, winner, loser, winnerId, loserId }]  group is a position in groups
//   emptyId:  how many merges were left out for a missing ID
//   sharedId: how many groups were left out for an ID that is not unique
function mergeMap(groups, ids) {
  const uses = new Map();
  ids.forEach((id) => {
    if (id !== "") uses.set(id, (uses.get(id) || 0) + 1);
  });
  const pairs = [];
  let emptyId = 0;
  let sharedId = 0;
  groups.forEach((group, position) => {
    if (group.members.some((member) => uses.get(ids[member]) > 1)) {
      sharedId++;
      return;
    }
    const winnerId = ids[group.keeper];
    group.members.forEach((member) => {
      if (member === group.keeper) return;
      if (winnerId === "" || ids[member] === "") emptyId++;
      else pairs.push({ group: position, winner: group.keeper, loser: member, winnerId, loserId: ids[member] });
    });
  });
  return { pairs, emptyId, sharedId };
}

module.exports = { mergeRows, conflictedCells, mergeMap };
