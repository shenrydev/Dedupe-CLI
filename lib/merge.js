// Merges the rows of a duplicate group into the record that is kept.
// Pure logic: no files, no dependencies.
"use strict";

function text(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

// The largest or smallest number in a list of any length. Math.max(...list)
// passes every item as an argument, which fails on a very long list.
function largest(numbers) {
  return numbers.reduce((most, number) => (number > most ? number : most), -Infinity);
}

function smallest(numbers) {
  return numbers.reduce((least, number) => (number < least ? number : least), Infinity);
}

function sameText(column, a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

// The keep rules a column can be given with --prefer. A fixed list: a rule
// name is only ever looked up here, with Object.hasOwn.
const PREFER_RULES = Object.freeze({
  kept: "the kept record's value (what happens without a rule)",
  longest: "the longest value",
  newest: "the value from the record with the newest date",
  oldest: "the value from the record with the oldest date",
  "most-common": "the value most of the records agree on",
  "filled-first": "the first value that is not empty, in file order",
});

// The rule a text names, in any letter case, or "" when it names none.
function ruleNamed(value) {
  const rule = typeof value === "string" ? value.trim().toLowerCase() : "";
  return Object.hasOwn(PREFER_RULES, rule) ? rule : "";
}

// Reads one "column=rule" choice. A column name may itself contain "=", so
// the text is split at the last one.
// Returns { ok: true, column, rule } or { ok: false, message }.
function parsePrefer(value) {
  const entry = typeof value === "string" ? value : "";
  const cut = entry.lastIndexOf("=");
  const column = cut === -1 ? "" : entry.slice(0, cut).trim();
  const typed = cut === -1 ? "" : entry.slice(cut + 1).trim();
  const allowed = `The rules are: ${Object.keys(PREFER_RULES).join(", ")}.`;
  if (column === "" || typed === "") return { ok: false, message: `It needs <column>=<rule>, such as "Phone=longest". ${allowed}` };
  const rule = ruleNamed(typed);
  if (rule === "") return { ok: false, message: `"${typed}" is not a rule. ${allowed}` };
  return { ok: true, column, rule };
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
// options.prefer: a Map of column position to keep rule, for columns whose
//   value is chosen across the whole group and not taken from the kept row.
//   A rule wins over options.ignore, so a date column can be given a rule.
// options.dateColumn: the column that dates a record, for newest and oldest.
// options.keptAt: how many of the others come before the kept row in the
//   file. It puts the kept row in its place for "in file order". Default 0.
//
// A rule settles a column when it points at one value. It does not when the
// column is empty on every row, when no row with a value has a date that can
// be read (newest, oldest), when some of those rows have a date that can be
// read and some do not (newest, oldest: the row that cannot be dated may be
// the one the rule is after), or when two different values tie (longest,
// most-common, or the same date). The kept row's own value wins a tie between
// values that mean the same. A column a rule does not settle is merged the
// usual way, so the difference is still reported as a conflict.
//
// Returns { row, filled, conflicts, settled, unread }. The kept row itself is not changed.
//   filled:    [{ column, from, value }]        from is a position in others.
//              With a rule, the entry also has { rule }.
//   conflicts: [{ column, from, kept, other }]
//   settled:   [{ column, rule, from, value, replaced }]  from is -1 when the
//              kept row's own value was chosen. replaced is the different
//              value the kept row held before, or "".
//   unread:    [{ column, rule, from }]  a newest or oldest rule that settled
//              nothing because only some dates could be read. from lists the
//              rows whose date could not be read, the kept row being -1.
function mergeRows(kept, others, options) {
  const isEmpty = (options && options.isEmpty) || ((value) => value === "");
  const same = (options && options.same) || sameText;
  const ignore = (options && options.ignore) || new Set();
  const prefer = (options && options.prefer) || new Map();
  const dateColumn = options && options.dateColumn >= 0 ? options.dateColumn : -1;
  const keptAt = Math.min(Math.max((options && options.keptAt) || 0, 0), others.length);
  const row = kept.slice();
  const filled = [];
  const conflicts = [];
  const settled = [];
  const unread = [];

  // The rows of the group in file order, the kept row being -1.
  const order = others.map((other, from) => from);
  order.splice(keptAt, 0, -1);
  const rowOf = (from) => (from === -1 ? kept : others[from]);
  const alike = (column, a, b) => a === b || same(column, a, b);
  // One value out of a tie, or null when the tied values differ.
  const oneOf = (column, tied) =>
    tied.every((candidate) => alike(column, tied[0].value, candidate.value)) ? tied.find((candidate) => candidate.from === -1) || tied[0] : null;

  // The value a rule chooses for a column, as { from, value }, or null.
  function choose(rule, column) {
    const candidates = order.map((from) => ({ from, value: text(rowOf(from)[column]) })).filter((candidate) => !isEmpty(candidate.value));
    if (candidates.length === 0) return null;
    if (rule === "filled-first") return candidates[0];
    if (rule === "longest") {
      const most = largest(candidates.map((candidate) => candidate.value.length));
      return oneOf(column, candidates.filter((candidate) => candidate.value.length === most));
    }
    if (rule === "newest" || rule === "oldest") {
      if (dateColumn === -1) return null;
      const dated = candidates
        .map((candidate) => Object.assign({ when: Date.parse(text(rowOf(candidate.from)[dateColumn])) }, candidate))
        .filter((candidate) => !isNaN(candidate.when));
      if (dated.length === 0) return null;
      // A record whose date cannot be read may be the newest or the oldest.
      // Picking among the rest could take the wrong record's value, so the
      // rule settles nothing and the rows are named.
      if (dated.length < candidates.length) {
        const known = new Set(dated.map((candidate) => candidate.from));
        unread.push({ column, rule, from: candidates.filter((candidate) => !known.has(candidate.from)).map((candidate) => candidate.from) });
        return null;
      }
      const times = dated.map((candidate) => candidate.when);
      const best = rule === "newest" ? largest(times) : smallest(times);
      return oneOf(column, dated.filter((candidate) => candidate.when === best));
    }
    if (rule === "most-common") {
      const kinds = [];
      candidates.forEach((candidate) => {
        const kind = kinds.find((entry) => alike(column, entry[0].value, candidate.value));
        if (kind) kind.push(candidate);
        else kinds.push([candidate]);
      });
      const most = largest(kinds.map((kind) => kind.length));
      const top = kinds.filter((kind) => kind.length === most);
      return top.length === 1 ? oneOf(column, top[0]) : null;
    }
    return null;
  }

  for (let column = 0; column < row.length; column++) {
    const rule = prefer.get(column);
    if (rule !== undefined && rule !== "kept") {
      const chosen = choose(rule, column);
      if (chosen) {
        const before = text(row[column]);
        if (chosen.from !== -1) {
          row[column] = others[chosen.from][column];
          if (isEmpty(before)) filled.push({ column, from: chosen.from, value: chosen.value, rule });
        }
        const replaced = chosen.from !== -1 && !isEmpty(before) && before !== chosen.value ? before : "";
        settled.push({ column, rule, from: chosen.from, value: chosen.value, replaced });
        continue;
      }
    }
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
  return { row, filled, conflicts, settled, unread };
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

module.exports = { mergeRows, conflictedCells, mergeMap, parsePrefer, ruleNamed, PREFER_RULES };
