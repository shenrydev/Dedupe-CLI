// Reads and writes CSV text. No dependencies. Works in the browser and in Node.
(function (root) {
  "use strict";

  var DELIMITERS = [",", ";", "\t", "|"];

  // Picks the delimiter that appears most often in the first line, ignoring quoted text.
  function detectDelimiter(text) {
    var counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
    var inQuotes = false;
    for (var i = 0; i < text.length; i++) {
      var char = text[i];
      if (char === '"') inQuotes = !inQuotes;
      else if (!inQuotes && (char === "\n" || char === "\r")) break;
      else if (!inQuotes && counts[char] !== undefined) counts[char]++;
    }
    var best = ",";
    DELIMITERS.forEach(function (delimiter) {
      if (counts[delimiter] > counts[best]) best = delimiter;
    });
    return best;
  }

  // Splits CSV text into rows of cells. Handles quoted cells, doubled quotes,
  // line breaks inside quotes, and both Windows and Unix line endings.
  function parseRows(text, delimiter, maxRows) {
    var rows = [];
    var row = [];
    var cell = "";
    var inQuotes = false;
    var truncated = false;

    function endRow() {
      row.push(cell);
      cell = "";
      var blank = row.every(function (value) {
        return value.trim() === "";
      });
      if (!blank) rows.push(row);
      row = [];
    }

    for (var i = 0; i < text.length; i++) {
      var char = text[i];
      if (inQuotes) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else inQuotes = false;
        } else cell += char;
      } else if (char === '"' && cell === "") inQuotes = true;
      else if (char === delimiter) {
        row.push(cell);
        cell = "";
      } else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i++;
        endRow();
        if (rows.length > maxRows) {
          truncated = true;
          rows.length = maxRows;
          return { rows: rows, truncated: truncated };
        }
      } else cell += char;
    }
    if (cell !== "" || row.length > 0) endRow();
    if (rows.length > maxRows) {
      truncated = true;
      rows.length = maxRows;
    }
    return { rows: rows, truncated: truncated };
  }

  // Turns the first row into unique, non-empty column names.
  // A name that is already there gets a number after it: "Email", "Email (2)".
  // A header that is unique as typed keeps its name, also when it looks like
  // a numbered copy, and the count goes on until the new name is not taken.
  // So "A, A, A (2)" becomes "A, A (3), A (2)", never two columns called "A (2)".
  function cleanHeaders(first) {
    var names = first.map(function (raw, index) {
      return raw.trim() || "Column " + (index + 1);
    });
    // Every name as typed is taken by the first column that has it.
    var taken = new Set();
    names.forEach(function (name) {
      taken.add(name.toLowerCase());
    });
    var used = new Set();
    var counts = new Map();
    return names.map(function (name) {
      var key = name.toLowerCase();
      if (!used.has(key)) {
        used.add(key);
        return name;
      }
      var number = counts.get(key) || 1;
      var candidate;
      do {
        number++;
        candidate = name + " (" + number + ")";
      } while (taken.has(candidate.toLowerCase()));
      counts.set(key, number);
      taken.add(candidate.toLowerCase());
      used.add(candidate.toLowerCase());
      return candidate;
    });
  }

  // Returns { ok, headers, rows, delimiter, truncated } or { ok: false, message }.
  // `maxRows` counts data rows, not the header.
  function parse(text, options) {
    var maxRows = (options && options.maxRows) || 200000;
    if (typeof text !== "string") return { ok: false, message: "That file could not be read as text." };
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    if (text.indexOf("\u0000") !== -1)
      return { ok: false, message: "That does not look like a CSV file. Export it from your CRM as CSV and try again." };

    var delimiter = detectDelimiter(text);
    var parsed = parseRows(text, delimiter, maxRows + 1);
    var table = fromRows(parsed.rows, parsed.truncated);
    if (table.ok) table.delimiter = delimiter;
    return table;
  }

  // Turns rows of cells into a table: the first row becomes the column names
  // and every other row is made the same width. Used for CSV text and for rows
  // read from a spreadsheet file, so both go down the same path.
  // Returns { ok, headers, rows, truncated } or { ok: false, message }.
  function fromRows(all, truncated) {
    if (all.length === 0) return { ok: false, message: "That file is empty." };
    if (all.length === 1) return { ok: false, message: "That file has a header row but no records." };
    var headers = cleanHeaders(all[0]);
    var rows = all.slice(1).map(function (row) {
      var padded = row.slice(0, headers.length);
      while (padded.length < headers.length) padded.push("");
      return padded;
    });
    return { ok: true, headers: headers, rows: rows, truncated: Boolean(truncated) };
  }

  // Spreadsheet programs run a cell as a formula if it starts with one of these
  // characters. A leading apostrophe makes them treat it as plain text instead.
  function safeCell(value) {
    var text = value === null || value === undefined ? "" : String(value);
    // A signed number or a phone number such as "+1 555 010 0199" has nothing
    // in it that a spreadsheet could run, so it is left as it is.
    if (/^[+-]\d[\d,]*(\.\d+)?$/.test(text) || /^\+\d[\d\s().-]*$/.test(text)) return text;
    return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  }

  function quote(text) {
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  // Writes rows as CSV text that is safe to open in a spreadsheet.
  function serialize(rows) {
    return rows
      .map(function (row) {
        return row
          .map(function (value) {
            return quote(safeCell(value));
          })
          .join(",");
      })
      .join("\r\n");
  }

  var api = { parse: parse, fromRows: fromRows, serialize: serialize, safeCell: safeCell, detectDelimiter: detectDelimiter };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DedupeCsv = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
