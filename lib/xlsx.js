// Reads the rows of one sheet from an .xlsx file. No dependencies beyond
// Node's built-in zlib, which is used for one thing: inflating the compressed
// parts of the file in memory.
//
// An .xlsx file is a zip of XML files. A spreadsheet someone sends you is
// untrusted, so this reader is deliberately small and strict:
//   - it takes bytes and returns rows. It never opens, creates or writes a file.
//   - names inside the zip are only ever compared as text. They are never
//     used as paths.
//   - it unpacks only the few parts it needs, each into memory, and stops at
//     a fixed size. A file that would unpack to more is refused.
//   - zip64 files, split archives and encrypted files are refused.
//   - any XML part with a DOCTYPE or an entity declaration is refused, and
//     only the five standard XML entities and numbered characters are decoded.
//     Nothing can expand into more text than was written.
//   - formulas are not calculated and macros are never touched.
"use strict";

const zlib = require("node:zlib");

const LIMITS = Object.freeze({
  // The most zip entries a workbook may have.
  maxEntries: 2000,
  // The most this reader will unpack from one workbook, across all the parts it reads.
  maxUnpackedBytes: 400 * 1024 * 1024,
  // The most cells (rows times columns) it will hold.
  maxCells: 50 * 1000 * 1000,
  // The widest sheet the format allows.
  maxColumns: 16384,
});

// An error whose message is safe to show. Anything else is a bug.
class XlsxError extends Error {}

const NOT_XLSX = "That does not look like an .xlsx file. Save it again as .xlsx or CSV and try again.";
const DAMAGED = "That .xlsx file is damaged or cut short. Save it again from your spreadsheet program and try again.";
const ZIP64 = "That .xlsx file uses the zip64 format for very large files, which is not supported. Save the sheet as CSV instead.";
const ENCRYPTED = "That .xlsx file is password protected. Remove the password, or save the sheet as CSV.";

// True when the bytes start like a zip file, which is what an .xlsx is.
function looksLikeXlsx(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

// Old .xls files and password protected workbooks share this other container format.
function looksLikeOldWorkbook(bytes) {
  return bytes.length >= 8 && bytes.readUInt32BE(0) === 0xd0cf11e0 && bytes.readUInt32BE(4) === 0xa1b11ae1;
}

// Reads the zip's list of entries. Returns a Map from entry name to where its
// data is. Nothing is unpacked here.
function readDirectory(bytes, limits) {
  // The directory sits at the end of the file, after an optional comment.
  let end = -1;
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let at = bytes.length - 22; at >= lowest; at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) {
      end = at;
      break;
    }
  }
  if (end === -1) throw new XlsxError(DAMAGED);
  if (end >= 20 && bytes.readUInt32LE(end - 20) === 0x07064b50) throw new XlsxError(ZIP64);
  const disk = bytes.readUInt16LE(end + 4);
  const startDisk = bytes.readUInt16LE(end + 6);
  const onDisk = bytes.readUInt16LE(end + 8);
  const total = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  const offset = bytes.readUInt32LE(end + 16);
  if (total === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw new XlsxError(ZIP64);
  if (disk !== 0 || startDisk !== 0 || onDisk !== total) throw new XlsxError("That .xlsx file is split across several parts, which is not supported.");
  if (total > limits.maxEntries) {
    throw new XlsxError(`That .xlsx file has ${total} parts inside it. The limit is ${limits.maxEntries}. Save the sheet as CSV instead.`);
  }
  if (offset + size > end) throw new XlsxError(DAMAGED);

  const entries = new Map();
  let at = offset;
  for (let i = 0; i < total; i++) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) throw new XlsxError(DAMAGED);
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20);
    const unpacked = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    if (at + 46 + nameLength + extraLength + commentLength > end) throw new XlsxError(DAMAGED);
    if (flags & 0x0041) throw new XlsxError(ENCRYPTED);
    if (packed === 0xffffffff || unpacked === 0xffffffff || local === 0xffffffff) throw new XlsxError(ZIP64);
    // The name is kept as text to look parts up by. It is never used as a path.
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    // If a name appears twice, which copy a reader takes is ambiguous. Refuse.
    if (entries.has(name)) throw new XlsxError(DAMAGED);
    entries.set(name, { method, packed, unpacked, local });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// Unpacks one entry into memory and returns it as text. budget.left is how
// many more bytes may be unpacked from this workbook.
function readPart(bytes, entries, name, budget) {
  const entry = entries.get(name);
  if (!entry) return null;
  const local = entry.local;
  if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) throw new XlsxError(DAMAGED);
  if (bytes.readUInt16LE(local + 6) & 0x0041) throw new XlsxError(ENCRYPTED);
  const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
  if (start + entry.packed > bytes.length) throw new XlsxError(DAMAGED);
  const tooBig = new XlsxError(
    `That .xlsx file unpacks to more than ${Math.round(budget.max / (1024 * 1024))} MB. Save the sheet as CSV and split it if it is still too large.`,
  );
  if (entry.unpacked > budget.left) throw tooBig;
  const packed = bytes.subarray(start, start + entry.packed);
  let data;
  if (entry.method === 0) {
    data = packed;
  } else if (entry.method === 8) {
    try {
      // maxOutputLength stops a small part that unpacks to a huge one.
      data = zlib.inflateRawSync(packed, { maxOutputLength: Math.max(1, budget.left) });
    } catch (error) {
      if (error && error.code === "ERR_BUFFER_TOO_LARGE") throw tooBig;
      throw new XlsxError(DAMAGED);
    }
  } else {
    throw new XlsxError("That .xlsx file is compressed in a way that is not supported. Save it again from your spreadsheet program.");
  }
  if (data.length > budget.left) throw tooBig;
  if (data.length !== entry.unpacked) throw new XlsxError(DAMAGED);
  budget.left -= data.length;
  const text = data.toString("utf8");
  // No document type and no entity declarations, ever. This is what makes
  // entity expansion attacks impossible: there is nothing to expand.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new XlsxError("That .xlsx file contains a document type declaration, which a real spreadsheet never does. It was not read.");
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// Decodes the five standard XML entities and numbered characters. Any other
// "&name;" is left exactly as written.
function decode(text) {
  if (text.indexOf("&") === -1) return text;
  return text.replace(/&(amp|lt|gt|quot|apos|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/g, (whole, name) => {
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    const code = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return whole;
    return String.fromCodePoint(code);
  });
}

// The attributes of one tag as a plain lookup. No prototype, so an attribute
// name can never reach a built-in property.
function attributes(text) {
  const found = Object.create(null);
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = pattern.exec(text)) !== null) found[match[1]] = decode(match[2] !== undefined ? match[2] : match[3]);
  return found;
}

// Walks every <name ...>body</name> and <name .../> in a piece of XML, in
// order, calling visit(attributeText, body). body is undefined for an empty
// tag. Returning false from visit stops the walk.
//
// This is written to take time in proportion to the size of the text, even
// for text built to be slow: an opening tag never runs past the next "<", and
// a tag with no closing tag ends the walk instead of being retried.
const OPENERS = Object.create(null);
function eachElement(xml, name, visit) {
  if (!OPENERS[name]) OPENERS[name] = "<((?:\\w+:)?)" + name + "\\b([^<>]*)>";
  const open = new RegExp(OPENERS[name], "g");
  let match;
  while ((match = open.exec(xml)) !== null) {
    const attrs = match[2];
    if (attrs.endsWith("/")) {
      if (visit(attrs.slice(0, -1), undefined) === false) return;
      continue;
    }
    const close = "</" + match[1] + name + ">";
    const end = xml.indexOf(close, open.lastIndex);
    if (end === -1) return;
    const body = xml.slice(open.lastIndex, end);
    open.lastIndex = end + close.length;
    if (visit(attrs, body) === false) return;
  }
}

// All the text inside one string item: every <t> joined, leaving out the
// phonetic guide some languages add.
function textOf(xml) {
  let body = xml;
  if (xml.indexOf("rPh") !== -1) {
    body = "";
    let from = 0;
    const open = /<(?:\w+:)?rPh\b/g;
    let match;
    while ((match = open.exec(xml)) !== null) {
      const end = xml.indexOf("rPh>", open.lastIndex);
      body += xml.slice(from, match.index);
      from = end === -1 ? xml.length : end + 4;
      if (end === -1) break;
      open.lastIndex = from;
    }
    body += xml.slice(from);
  }
  let text = "";
  eachElement(body, "t", (attrs, inner) => {
    if (inner !== undefined) text += inner;
  });
  return decode(text);
}

function sharedStrings(xml) {
  const strings = [];
  if (xml === null) return strings;
  eachElement(xml, "si", (attrs, body) => {
    strings.push(body === undefined ? "" : textOf(body));
  });
  return strings;
}

// "A" is 0, "Z" is 25, "AA" is 26. Returns -1 when the reference has no letters.
function columnOf(reference) {
  let column = 0;
  let letters = 0;
  for (let i = 0; i < reference.length; i++) {
    const code = reference.charCodeAt(i) & ~0x20;
    if (code < 65 || code > 90) break;
    column = column * 26 + (code - 64);
    letters++;
  }
  return letters === 0 ? -1 : column - 1;
}

// The sheets of a workbook, in tab order: [{ name, part }].
// part is the name of the zip entry that holds the sheet.
function listSheets(bytes, entries, budget) {
  const workbook = readPart(bytes, entries, "xl/workbook.xml", budget);
  if (workbook === null) throw new XlsxError(NOT_XLSX);
  const targets = Object.create(null);
  const rels = readPart(bytes, entries, "xl/_rels/workbook.xml.rels", budget);
  if (rels !== null) {
    eachElement(rels, "Relationship", (text) => {
      const attrs = attributes(text);
      if (attrs.Id !== undefined && attrs.Target !== undefined) targets[attrs.Id] = attrs.Target;
    });
  }
  const sheets = [];
  eachElement(workbook, "sheet", (text) => {
    const attrs = attributes(text);
    const target = targets[attrs["r:id"]];
    // A target is turned into an entry name by plain text rules. It is only
    // ever looked up in the list of entries, so "../" leads nowhere.
    let part = "xl/worksheets/sheet" + (sheets.length + 1) + ".xml";
    if (typeof target === "string" && target !== "") part = target[0] === "/" ? target.slice(1) : "xl/" + target;
    sheets.push({ name: attrs.name === undefined ? "Sheet " + (sheets.length + 1) : attrs.name, part });
  });
  if (sheets.length === 0) throw new XlsxError("That .xlsx file has no sheets.");
  return sheets;
}

// wanted: undefined for the first sheet, a position such as "2", or a name.
function pickSheet(sheets, wanted) {
  if (wanted === undefined || wanted === null || String(wanted).trim() === "") return sheets[0];
  const text = String(wanted).trim();
  const byName = sheets.find((sheet) => sheet.name.trim().toLowerCase() === text.toLowerCase());
  if (byName) return byName;
  if (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= sheets.length) return sheets[Number(text) - 1];
  throw new XlsxError(`There is no sheet "${text}". The sheets are: ${sheets.map((sheet, index) => `${index + 1} ${sheet.name}`).join(", ")}.`);
}

// What one cell holds, as text.
function cellValue(type, body, strings) {
  if (type === "inlineStr") return textOf(body);
  let inner;
  eachElement(body, "v", (attrs, text) => {
    inner = text === undefined ? "" : text;
    return false;
  });
  if (inner === undefined) return type === undefined || type === "n" ? "" : textOf(body);
  const raw = decode(inner);
  if (type === "s") {
    const index = Number(raw);
    return Number.isInteger(index) && index >= 0 && index < strings.length ? strings[index] : "";
  }
  if (type === "b") return raw.trim() === "1" ? "TRUE" : "FALSE";
  if (type === undefined || type === "n") {
    // "1.5E3" is written as 1500. Dates are stored as day counts and stay numbers.
    const number = Number(raw);
    return raw.trim() !== "" && Number.isFinite(number) ? String(number) : raw;
  }
  return raw;
}

// bytes: the whole .xlsx file. options.sheet: which sheet. options.maxRows:
// how many data rows to read, not counting the header row.
// Returns { ok, rows, truncated, sheet, sheets } or { ok: false, message }.
// rows[0] is the header row. Blank rows are left out, as they are for CSV.
function read(bytes, options) {
  const limits = Object.assign({}, LIMITS, (options && options.limits) || {});
  const maxRows = (options && options.maxRows) || 1000000;
  try {
    if (!looksLikeXlsx(bytes)) throw new XlsxError(NOT_XLSX);
    const entries = readDirectory(bytes, limits);
    const budget = { left: limits.maxUnpackedBytes, max: limits.maxUnpackedBytes };
    const sheets = listSheets(bytes, entries, budget);
    const chosen = pickSheet(sheets, options && options.sheet);
    const strings = sharedStrings(readPart(bytes, entries, "xl/sharedStrings.xml", budget));
    const xml = readPart(bytes, entries, chosen.part, budget);
    if (xml === null) throw new XlsxError(`The sheet "${chosen.name}" could not be found inside the file.`);

    const rows = [];
    let width = -1;
    let truncated = false;
    eachElement(xml, "row", (rowAttrs, rowBody) => {
      if (rowBody === undefined) return true;
      const row = [];
      let blank = true;
      let next = 0;
      eachElement(rowBody, "c", (cellAttrs, cellBody) => {
        const attrs = attributes(cellAttrs);
        let column = attrs.r === undefined ? -1 : columnOf(attrs.r);
        if (column === -1) column = next;
        next = column + 1;
        // Cells past the header row's last column are not part of the table.
        if (column >= limits.maxColumns || (width !== -1 && column >= width)) return;
        const value = cellBody === undefined ? "" : cellValue(attrs.t, cellBody, strings);
        while (row.length < column) row.push("");
        row[column] = value;
        if (blank && value.trim() !== "") blank = false;
      });
      if (blank) return true;
      if (width === -1) width = row.length;
      if (rows.length > maxRows) {
        truncated = true;
        return false;
      }
      rows.push(row);
      if (rows.length * width > limits.maxCells) {
        throw new XlsxError("That sheet has too many cells to read. Save it as CSV and split it.");
      }
      return true;
    });
    return { ok: true, rows, truncated, sheet: chosen.name, sheets: sheets.map((sheet) => sheet.name) };
  } catch (error) {
    if (error instanceof XlsxError) return { ok: false, message: error.message };
    // Reading past the end of a short or broken file.
    if (error instanceof RangeError) return { ok: false, message: DAMAGED };
    throw error;
  }
}

module.exports = { read, looksLikeXlsx, looksLikeOldWorkbook, decode, LIMITS };
