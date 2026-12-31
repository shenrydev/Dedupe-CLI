// The merge plan: for each duplicate group, why one record is the one to
// keep, and for each column what would happen if the others were merged into
// it. Pure logic: no files, no dependencies. It reads rows and returns text.
"use strict";

const baseline = require("./baseline.js");

function text(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

// A few row numbers in words: "row 4", "rows 4 and 9", "rows 4, 9, 12 and 2 more".
function rowsInWords(numbers) {
  if (numbers.length === 1) return `row ${numbers[0]}`;
  if (numbers.length <= 3) return `rows ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  return `rows ${numbers.slice(0, 3).join(", ")} and ${numbers.length - 3} more`;
}

// Which record of a group is kept, and why, in words. It follows the rule of
// --keep step by step, the same steps the matcher takes:
//   oldest, newest: the record with the oldest or newest date that can be
//     read in the date column. When no date in the group can be read, the
//     rule falls back to "complete".
//   complete: the record with the most filled cells. A filler such as N/A
//     does not count as filled.
//   A tie at any step goes to the record that comes first in the file.
// members: row positions, in file order. rows: the rows of the file.
// options: { rule, dateColumn, dateHeader, isEmpty(value), rowNumber(member) }
// Returns { keeper, why }.
function whyKept(members, rows, options) {
  const rule = options.rule || "complete";
  const rowNumber = options.rowNumber || ((member) => member + 2);
  const isEmpty = options.isEmpty || ((value) => value === "");
  const tiedWith = (winner, tied) => rowsInWords(tied.filter((member) => member !== winner).map(rowNumber));
  let before = "";
  if (rule === "oldest" || rule === "newest") {
    const header = options.dateHeader === undefined ? "the date column" : options.dateHeader;
    const dated = [];
    if (options.dateColumn >= 0) {
      members.forEach((member) => {
        const value = text(rows[member][options.dateColumn]);
        const when = value === "" ? NaN : Date.parse(value);
        if (!isNaN(when)) dated.push({ member, value, when });
      });
    }
    if (dated.length > 0) {
      let best = dated[0];
      dated.forEach((entry) => {
        if (rule === "oldest" ? entry.when < best.when : entry.when > best.when) best = entry;
      });
      const tied = dated.filter((entry) => entry.when === best.when).map((entry) => entry.member);
      const label = rule === "oldest" ? "Oldest" : "Newest";
      return {
        keeper: best.member,
        why:
          tied.length > 1
            ? `${label} date in ${header} (${best.value}), tied with ${tiedWith(best.member, tied)}. First in the file`
            : `${label} date in ${header}: ${best.value}`,
      };
    }
    before = `No date could be read in ${header}. `;
  }
  const filled = (member) => rows[member].reduce((sum, cell) => sum + (isEmpty(text(cell)) ? 0 : 1), 0);
  const counts = members.map((member) => ({ member, filled: filled(member) }));
  let best = counts[0];
  counts.forEach((entry) => {
    if (entry.filled > best.filled) best = entry;
  });
  const tied = counts.filter((entry) => entry.filled === best.filled).map((entry) => entry.member);
  const of = `${best.filled} of ${rows[best.member].length}`;
  return {
    keeper: best.member,
    why: before + (tied.length > 1 ? `Tied on filled cells (${of}) with ${tiedWith(best.member, tied)}. First in the file` : `Most filled cells: ${of}`),
  };
}

// What a merge would do to each column of the kept record, from the result
// of merge.mergeRows. Only the columns where something happens are listed.
// kept: the kept row. others: the rows it would replace, in file order.
// merged: what merge.mergeRows(kept, others, options) returned.
// options: { isEmpty(value), same(column, a, b) }, the ones given to mergeRows.
// Returns [{ column, action, keptValue, planned, from, rule, conflict, others }]
//   action: "Fill"    the kept record's cell is empty and takes a value
//           "Keep"    the kept record's value stays, and other rows differ
//           "Replace" a keep rule chose another row's value over the kept one
//   from: the position in others the planned value comes from, or -1 when it
//         is the kept record's own
//   rule: the keep rule that chose the value, or ""
//   conflict: true when two different real values are left for a person to
//         settle. A column a keep rule settled is not a conflict.
//   others: [{ from, value }] the different values the other rows hold
//   unread: only when a newest or oldest rule settled nothing because some
//         dates could not be read: the rows with such a date, as positions
//         in others, the kept record being -1
function fieldPlan(kept, others, merged, options) {
  const isEmpty = (options && options.isEmpty) || ((value) => value === "");
  const same = (options && options.same) || ((column, a, b) => a.toLowerCase() === b.toLowerCase());
  const byColumn = new Map();
  const entryFor = (column) => {
    if (!byColumn.has(column)) {
      byColumn.set(column, { column, action: "", keptValue: text(kept[column]), planned: text(kept[column]), from: -1, rule: "", conflict: false, others: [] });
    }
    return byColumn.get(column);
  };
  merged.filled.forEach((cell) => {
    const entry = entryFor(cell.column);
    entry.action = "Fill";
    entry.planned = cell.value;
    entry.from = cell.from;
    if (cell.rule) entry.rule = cell.rule;
  });
  merged.conflicts.forEach((conflict) => {
    const entry = entryFor(conflict.column);
    if (entry.action === "") entry.action = "Keep";
    entry.conflict = true;
    entry.others.push({ from: conflict.from, value: conflict.other });
  });
  merged.settled.forEach((choice) => {
    const entry = entryFor(choice.column);
    entry.rule = choice.rule;
    entry.planned = choice.value;
    entry.from = choice.from;
    if (choice.from !== -1 && entry.action === "" && choice.replaced !== "") entry.action = "Replace";
    // The real values the rule passed over.
    entry.others = [];
    others.forEach((row, from) => {
      const value = text(row[choice.column]);
      if (from === choice.from || isEmpty(value) || value === choice.value || same(choice.column, value, choice.value)) return;
      entry.others.push({ from, value });
    });
    if (entry.action === "") {
      if (entry.others.length === 0) byColumn.delete(choice.column);
      else entry.action = "Keep";
    }
  });
  // A newest or oldest rule that settled nothing because a date could not be
  // read. The column is listed only when something is left to look at.
  (merged.unread || []).forEach((entry) => {
    const field = byColumn.get(entry.column);
    if (!field) return;
    field.rule = entry.rule;
    field.unread = entry.from;
  });
  return Array.from(byColumn.values()).sort((a, b) => a.column - b.column);
}

// A short fingerprint of one group of a plan: which row is kept, which rows
// are merged into it, and every cell of those rows as the file held them
// when the plan was made, under the column names of the file. A plan is
// applied to a file only where this still comes out the same, so a plan can
// never be applied to rows that have changed or moved, or to another file.
// It starts with a letter so a spreadsheet program does not read it as a number.
// headers: the column names of the file. keepRow, mergeRows: row numbers in
// the file, the first record being row 2. rowAt(row): the cells of a row.
function checkOf(headers, keepRow, mergeRows, rowAt) {
  const merged = mergeRows.slice().sort((a, b) => a - b);
  const cells = (row) => rowAt(row).map((cell) => (cell === null || cell === undefined ? "" : String(cell)));
  const text = JSON.stringify(["dedupe-merge-plan", 1, headers.map(String), keepRow, merged, cells(keepRow), merged.map(cells)]);
  return "p-" + baseline.sha256(Buffer.from(text, "utf8")).slice(0, 16);
}

// The columns a plan has to have to be applied.
const PLAN_COLUMNS = ["Keep row", "Merge rows", "Field", "Planned value", "Check"];
const HOW_TO_SAVE = 'Save one with "dedupe audit <file> --merge-plan <plan.csv>".';

// A saved cell that starts like a formula carries a leading '. This gives the
// cell without it. guarded(text): the text as a saved file would hold it.
function unguarded(value, guarded) {
  return value.startsWith("'") && guarded(value.slice(1)) === value ? value.slice(1) : value;
}

// Reads a merge plan a person has edited.
// headers, rows: the plan file as parsed.
// Returns { ok, groups } or { ok: false, message }.
//   groups: [{ line, number, key, match, keepRow, mergeRows, check, fields }]
//     in the order of the file. line is the first row of the group in the
//     plan file. fields: [{ line, field, planned, fromRow, conflict }] for
//     the rows of the plan that name a column.
// Only the columns named here are read, each found by its name. A group is
// the rows of the plan with one "Keep row". Its rows have to agree on the
// rows to merge and on the check, and no row of the file may be in two groups.
function readPlan(headers, rows) {
  const at = (name) => headers.findIndex((header) => String(header).trim().toLowerCase() === name.toLowerCase());
  const missing = PLAN_COLUMNS.filter((name) => at(name) === -1);
  if (missing.length === 1 && missing[0] === "Check") {
    return {
      ok: false,
      message:
        'is a merge plan without a "Check" column, so it cannot be checked against the file. Plans saved before version 0.9.0 have none, and so does a plan whose column was deleted. ' +
        HOW_TO_SAVE,
    };
  }
  if (missing.length > 0) return { ok: false, message: `is not a merge plan. It has no column called ${missing.map((name) => `"${name}"`).join(", ")}. ${HOW_TO_SAVE}` };
  const cell = (row, name) => {
    const column = at(name);
    return column === -1 || row[column] === null || row[column] === undefined ? "" : String(row[column]).trim();
  };
  const rowNumber = (value) => (/^\d{1,15}$/.test(value) && Number(value) >= 2 ? Number(value) : 0);
  const groups = [];
  const byKeepRow = new Map();
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const line = index + 2;
    const keepRow = rowNumber(cell(row, "Keep row"));
    if (keepRow === 0) return { ok: false, message: `has no row number under "Keep row" on row ${line}. Every row of a plan names the record to keep by its row in the file.` };
    const mergeText = cell(row, "Merge rows");
    const mergeRows = mergeText.split(/[;,\s]+/).filter((part) => part !== "").map(rowNumber);
    if (mergeRows.length === 0 || mergeRows.includes(0) || mergeRows.includes(keepRow) || new Set(mergeRows).size !== mergeRows.length) {
      return { ok: false, message: `has a "Merge rows" cell on row ${line} that is not a list of other rows of the file, such as "4; 9".` };
    }
    const check = cell(row, "Check");
    let group = byKeepRow.get(keepRow);
    if (!group) {
      group = { line, number: cell(row, "Group"), key: cell(row, "Group key"), match: cell(row, "Match"), keepRow, mergeRows, check, fields: [] };
      byKeepRow.set(keepRow, group);
      groups.push(group);
    } else if (group.check !== check || group.mergeRows.slice().sort().join(";") !== mergeRows.slice().sort().join(";")) {
      return { ok: false, message: `has rows ${group.line} and ${line} that keep the same record, row ${keepRow} of the file, but do not agree under "Merge rows" or "Check". The rows of one group have to say the same there.` };
    }
    const field = cell(row, "Field");
    if (field !== "") group.fields.push({ line, field, planned: cell(row, "Planned value"), fromRow: cell(row, "From row"), conflict: cell(row, "Conflict").toLowerCase() === "yes" });
  }
  if (groups.length === 0) return { ok: false, message: `is a merge plan with no rows, so there is nothing to apply.` };
  const taken = new Map();
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    const members = [group.keepRow].concat(group.mergeRows);
    for (let position = 0; position < members.length; position++) {
      if (taken.has(members[position])) {
        return { ok: false, message: `names row ${members[position]} of the file in two groups, on rows ${taken.get(members[position])} and ${group.line} of the plan. A record can be in one group only.` };
      }
      taken.set(members[position], group.line);
    }
  }
  return { ok: true, groups };
}

module.exports = { whyKept, fieldPlan, rowsInWords, checkOf, readPlan, unguarded, PLAN_COLUMNS };
