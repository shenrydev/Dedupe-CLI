// Works out a first settings file from an export: which columns could be the
// record ID, which guessed columns look doubtful, and the settings to save.
// Pure logic: it takes headers and rows and returns data. It never opens a file.
"use strict";

const match = require("./match.js");

function text(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

// Headers that read like a record ID: "ID", "Account ID", "record_id", "Lead Number", "Key".
const ID_HEADER = /(^|[^a-z])(id|key|number)$/i;

// How to name a column in a settings file so that it is found again: by its
// header text, or by its position when the header would be read as something
// else (a number, the word "none", or the same text as an earlier header).
function columnRef(headers, index) {
  const header = headers[index].trim();
  const first = headers.findIndex((other) => other.trim().toLowerCase() === header.toLowerCase());
  return header === "" || /^\d+$/.test(header) || header.toLowerCase() === "none" || first !== index ? index + 1 : header;
}

// Columns that could be the record ID: at least two values, and no value
// used twice. Empty cells and fillers such as N/A are passed over.
// exclude: a Set of column positions that already have another job.
// Returns [{ column, filled, looksLikeId }], the likeliest first.
function idCandidates(headers, rows, exclude) {
  const found = [];
  headers.forEach((header, column) => {
    if (exclude && exclude.has(column)) return;
    const seen = new Set();
    for (let i = 0; i < rows.length; i++) {
      const value = text(rows[i][column]);
      if (match.isPlaceholder(value)) continue;
      if (seen.has(value)) return;
      seen.add(value);
    }
    if (seen.size >= 2) found.push({ column, filled: seen.size, looksLikeId: ID_HEADER.test(header.trim()) });
  });
  return found.sort((a, b) => Number(b.looksLikeId) - Number(a.looksLikeId) || b.filled - a.filled || a.column - b.column);
}

// The candidate to save as the ID: its header reads like an ID and every
// record has a value. Returns a column position, or -1 when none is that clear.
function likelyId(candidates, records) {
  const sure = candidates.find((candidate) => candidate.looksLikeId && candidate.filled === records);
  return sure ? sure.column : -1;
}

// What a value has to pass to count for a signal, and what to call it.
const KINDS = {
  email: { ok: match.normalizeEmail, many: "email addresses" },
  website: { ok: match.normalizeDomain, many: "websites" },
  phone: { ok: match.normalizePhone, many: "usable phone numbers" },
  address: { ok: (value) => (/\d/.test(value) ? value : ""), many: "street addresses with a number" },
};
// Signals where most values should differ from record to record.
const MOSTLY_UNIQUE = { name: "a name", email: "an email address" };

// Looks at the values under each guessed column and says which guesses look
// wrong. mapping: { signal: column position, or -1 }. dateColumn: position or -1.
// Returns [{ signal, column, why }]. signal is "dateColumn" for the date column.
// Counts are of cells with a real value, so "why" can be shown as it is.
function doubts(headers, rows, mapping, dateColumn) {
  const found = [];
  const count = (number) => number.toLocaleString("en-US");
  const values = (column) => rows.map((row) => text(row[column])).filter((value) => !match.isPlaceholder(value));
  Object.keys(mapping).forEach((signal) => {
    const column = mapping[signal];
    if (!(column >= 0)) return;
    const filled = values(column);
    if (filled.length === 0) {
      found.push({ signal, column, why: "It is empty on every record." });
      return;
    }
    if (Object.hasOwn(KINDS, signal)) {
      const bad = filled.filter((value) => KINDS[signal].ok(value) === "").length;
      if (bad * 2 > filled.length) {
        found.push({ signal, column, why: `${count(bad)} of its ${count(filled.length)} values are not ${KINDS[signal].many}.` });
        return;
      }
    }
    if (Object.hasOwn(MOSTLY_UNIQUE, signal) && filled.length >= 4) {
      const different = new Set(filled.map((value) => value.toLowerCase())).size;
      if (different * 2 < filled.length) {
        found.push({
          signal,
          column,
          why: `It holds ${count(different)} different ${different === 1 ? "value" : "values"} in ${count(filled.length)} filled cells. Most values repeat, so it may not be ${MOSTLY_UNIQUE[signal]}.`,
        });
      }
    }
  });
  if (dateColumn >= 0) {
    const filled = values(dateColumn);
    // A bare number is not a date. An .xlsx file stores its dates that way.
    const unread = filled.filter((value) => /^\d+(\.\d+)?$/.test(value) || isNaN(Date.parse(value))).length;
    if (filled.length === 0) found.push({ signal: "dateColumn", column: dateColumn, why: "It is empty on every record." });
    else if (unread * 2 > filled.length) {
      found.push({ signal: "dateColumn", column: dateColumn, why: `${count(unread)} of its ${count(filled.length)} values could not be read as dates.` });
    }
  }
  return found;
}

// The settings to save, in the form lib/config.js reads.
// signals: the signal names in the order to save them.
// off: signals that were turned off by hand and should stay off.
// Only matching choices are ever saved. There is no key for a file name.
function settings(headers, signals, mapping, off, dateColumn, idColumn) {
  const saved = {};
  signals.forEach((signal) => {
    if (mapping[signal] >= 0) saved[signal] = columnRef(headers, mapping[signal]);
    else if (off.indexOf(signal) !== -1) saved[signal] = "none";
  });
  if (dateColumn >= 0) saved.dateColumn = columnRef(headers, dateColumn);
  if (idColumn >= 0) saved.id = columnRef(headers, idColumn);
  return saved;
}

module.exports = { columnRef, idCandidates, likelyId, doubts, settings };
