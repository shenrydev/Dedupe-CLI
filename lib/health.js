// Measures how complete and how clean each column is. No dependencies.
// Works in the browser and in Node.

(function (root) {
  "use strict";

  var match = typeof module !== "undefined" && module.exports ? require("./match.js") : root.DedupeMatch;

  // What counts as a value that cannot be used, for each kind of column.
  var CHECKS = {
    email: { problem: "not a valid email", ok: match.normalizeEmail },
    website: { problem: "not a valid website", ok: match.normalizeDomain },
    phone: { problem: "not a usable phone number", ok: match.normalizePhone },
  };

  // headers: column names. rows: arrays of cells.
  // mapping: { name, website, email, phone } column positions, or -1 for unused.
  // Returns one entry per column:
  //   { header, kind, filled, empty, placeholders, problems, problemLabel, fillRate }
  // "filled" counts cells with a real value. Placeholders such as "N/A" count
  // as neither filled nor empty, so the three always add up to the row count.
  function profile(headers, rows, mapping) {
    var kindByColumn = {};
    Object.keys(mapping || {}).forEach(function (kind) {
      if (mapping[kind] >= 0) kindByColumn[mapping[kind]] = kind;
    });

    var columns = headers.map(function (header, index) {
      var kind = kindByColumn[index] || "";
      return {
        header: header,
        kind: kind,
        filled: 0,
        empty: 0,
        placeholders: 0,
        problems: 0,
        problemLabel: CHECKS[kind] ? CHECKS[kind].problem : "",
        fillRate: 0,
      };
    });

    rows.forEach(function (row) {
      columns.forEach(function (column, index) {
        var value = row[index] === null || row[index] === undefined ? "" : String(row[index]).trim();
        if (value === "") {
          column.empty++;
        } else if (match.isPlaceholder(value)) {
          column.placeholders++;
        } else {
          column.filled++;
          var check = CHECKS[column.kind];
          if (check && check.ok(value) === "") column.problems++;
        }
      });
    });

    columns.forEach(function (column) {
      column.fillRate = rows.length === 0 ? 0 : (column.filled / rows.length) * 100;
    });
    return columns;
  }

  var api = { profile: profile };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DedupeHealth = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
