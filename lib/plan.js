// The merge plan: for each duplicate group, why one record is the one to
// keep, and for each column what would happen if the others were merged into
// it. Pure logic: no files, no dependencies. It reads rows and returns text.
"use strict";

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

module.exports = { whyKept, fieldPlan, rowsInWords };
