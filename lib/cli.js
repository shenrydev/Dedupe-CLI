// The command line program. No dependencies and no network access:
// it reads the files you name, prints a report, and writes only where you ask.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const csv = require("./csv.js");
const match = require("./match.js");
const health = require("./health.js");
const merge = require("./merge.js");
const plan = require("./plan.js");
const baseline = require("./baseline.js");
const config = require("./config.js");
const diff = require("./diff.js");
const init = require("./init.js");
const keys = require("./keys.js");
const report = require("./report.js");
const xlsx = require("./xlsx.js");
const { version } = require("../package.json");

const MAX_FILE_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_ROWS = 1000000;
const MAX_FILES = 20;
const MAX_IGNORE_BYTES = 1024 * 1024;
// The most --max-shared can be. The matcher notes every pair of records that
// share a value, in one table that holds 16,777,216 entries at most. A value
// on 2,000 records is 1,999,000 pairs, which leaves room for eight such
// values. One value on 5,793 records or more would fill the table alone.
const MAX_SHARED_LIMIT = 2000;
const MAX_PAIRS = 16777216;
const STDIN_LABEL = "standard input";
const SIGNALS = ["name", "website", "email", "phone", "firstName", "lastName", "company", "address", "city", "postal"];

const VALUE_OPTIONS = {
  "--out": "out",
  "--report": "report",
  "--config": "config",
  "--decisions": "decisions",
  "--baseline": "baseline",
  "--write-baseline": "writeBaseline",
  "--id": "id",
  "--row": "row",
  "--record": "record",
  "--ignore-values": "ignoreValues",
  "--format": "format",
  "--sheet": "sheet",
  "--by": "by",
  "--removed": "removed",
  "--merge-map": "mergeMap",
  "--merge-plan": "mergePlan",
  "--plan": "plan",
  "--keep": "keep",
  "--date-column": "dateColumn",
  "--max-shared": "maxShared",
  "--max-rows": "maxRows",
  "--limit": "limit",
  "--top": "top",
  "--fail-over": "failOver",
  "--name": "name",
  "--website": "website",
  "--email": "email",
  "--phone": "phone",
  "--first-name": "firstName",
  "--last-name": "lastName",
  "--company": "company",
  "--address": "address",
  "--city": "city",
  "--postal": "postal",
};
// Options that can be given more than once. Each use adds to a list.
const LIST_OPTIONS = {
  "--prefer": "prefer",
};
const FLAG_OPTIONS = {
  "--close-names": "closeNames",
  "--email-domains": "emailDomains",
  "--json": "json",
  "--fail-on-duplicates": "failOnDuplicates",
  "--fail-on-change": "failOnChange",
  "--include-possible": "includePossible",
  "--merge": "merge",
  "--new-only": "newOnly",
  "--bom": "bom",
  // The earlier name for --bom. It still works.
  "--excel": "bom",
  "--force": "force",
  "--help": "help",
  "-h": "help",
  "--version": "version",
  "-v": "version",
};

const HELP = `dedupe ${version}
Find duplicate records in a CRM export. Runs on your machine. Sends nothing anywhere.

Usage
  dedupe audit <file.csv>               Report duplicate groups
  dedupe audit <a.csv> <b.csv> ...      Audit several files as one set, such as accounts,
                                        contacts and leads. Each file keeps its own columns.
  dedupe check <crm.csv> <new.csv>      Which rows of a new list are already in the CRM file
  dedupe clean <file.csv> --out <file>  Write a copy with duplicate rows removed
  dedupe apply <file.csv> --decisions <reviewed.csv> --out <file>
                                        Write the cleaned copy from a reviewed groups file:
                                        only the groups marked "merge" are merged
  dedupe apply <file.csv> --plan <merge-plan.csv> --out <file>
                                        Write the merged copy from a merge plan you edited:
                                        each kept record takes the planned values
  dedupe diff <before.csv> <now.csv> --id <column>
                                        Compare two exports by record ID: the records added,
                                        removed and changed, with the fields that changed
  dedupe explain <file.csv> --row <n>   Why one record is, or is not, in a duplicate group:
                                        the rows it is tied to and the cleaned values that matched
  dedupe health <file.csv>              How complete and clean each column is
  dedupe init <file.csv>                Show the columns that would be guessed, the ones that
                                        look doubtful, and the settings file that would hold them
  dedupe trend <before.csv> <now.csv>   Compare two exports of the same list: which duplicate
                                        groups are new, and which were resolved

  A file can be CSV or .xlsx. Use - in place of a file to read standard input:
  cat export.csv | dedupe audit -

Matching
  --name, --website, --email, --phone <column>
  --first-name, --last-name, --company <column>
                        Column to use, by header text or position (1 is the first column).
                        Columns are guessed from the headers when you leave these out.
                        Use "none" to turn a guessed column off.
  --address, --city, --postal <column>
                        Street address, city and postal code columns. A shared address
                        is paired with the postal code, or the city when there is none.
                        On its own it only ever means "needs review".
  --close-names         Also link names that are one typed character apart
  --email-domains       Also link records whose emails share a company domain
  --max-shared <n>      Ignore a value shared by more than n records (default 25,
                        at most 2,000)
  --ignore-values <file>
                        audit, check, clean, apply, explain, trend: a text file with one
                        value on each line that must never link records, such as a
                        switchboard number or a shared mailbox. Each value is cleaned
                        the way its column is. The file is only read. Limit 1 MB.
  --id <column>         The record ID column. Gives each group a key that stays the same
                        between exports, and keeps the ID out of merge conflicts.
                        --merge-map needs it. diff needs it: records are paired by it.
  --row <n>             explain: the record to look at, by its row in the file. Row 1
                        holds the column names, so the first record is row 2.
  --record <value>      explain: the record to look at, by its value in the --id column
  --decisions <file>    audit, clean, trend: skip groups marked "not a duplicate" in a saved
                        groups file. Type that in the Decision column of a file saved
                        with "audit --out", then pass the file back here.
                        apply: the reviewed file to act on (required). A group marked
                        "merge" is merged. One marked "not a duplicate", or left
                        empty, is left alone and counted. A groups file from
                        "audit --out" and a decisions file from the browser auditor
                        both work. If no group key in it belongs to a group in
                        the file, nothing is written.
                        To choose the record to keep in a group yourself, type its
                        row, such as "row 4", or its record ID in the "Keep record"
                        column, on any row of the group. An empty cell goes by --keep.
                        A value that is not a record of the group stops the run.
  --plan <file>         apply: a merge plan saved with "audit --merge-plan" that you have
                        edited. In place of --decisions. The rows under "Merge rows"
                        are merged into the row under "Keep row", and the kept record
                        takes each "Planned value". No matching is run. Each group is
                        applied only when its "Check" still fits the file: when a
                        row of a group has changed or moved, the run stops with
                        code 2 and nothing is written. Edit the planned values.
                        Leave "Keep row", "Merge rows" and "Check" as they are. To
                        leave a group out, delete its rows from the plan.
  --baseline <file>     audit: report only the groups that are not in a baseline file saved
                        by an earlier run. The counts, the groups, every saved file and
                        the exit code then cover the new groups only. One line says how
                        many groups are new, known and resolved. The file is only read.
  --write-baseline <file.json>
                        audit: save a baseline of the groups this run found, for a later
                        run to compare with. It holds one fingerprint (a SHA-256 hash)
                        for each group and no record values. With --baseline as well,
                        it holds the new and the known groups. Use the same --id and
                        matching options on every run. With several files, give them
                        in the same order on every run.

Which record to keep
  --keep <rule>         complete (default), oldest or newest
  --date-column <col>   Date column for oldest and newest. Guessed when left out.
  --prefer <col>=<rule> clean, apply, with --merge, and audit with --merge-plan: choose one
                        column's value across the whole group, not from the kept
                        record. Can be given once per column.
                        Rules: kept (default), longest, newest, oldest, most-common,
                        filled-first. Newest and oldest go by the date column.
                        A column a rule settles is not reported as a conflict.

Output
  --by <column>         audit: also count duplicates for each value of a column, such as
                        the record owner or the lead source
  --out <file>          audit: save every group as CSV, with a Decision column and a
                        Keep record column to fill in.
                        check: save the checked list.
                        clean, apply: where the cleaned copy goes (required).
                        diff: save every difference as CSV, or as JSON Lines with
                        --format jsonl.
                        init: save the settings, in a file that ends in .json.
  --removed <file>      clean, apply: also save the rows that were removed
  --merge-map <file>    clean, apply, audit: save one row per record to merge away, with
                        the ID of the record it goes into, for a bulk merge in your CRM.
                        Needs --id. clean and apply list the groups they acted on. audit
                        lists every group, and the Match column says which need review.
  --merge-plan <file>   audit: save a plan for a merge, as CSV. For each group it names the
                        record to keep and why, and for each column what a merge would
                        do: fill an empty cell from another row, or keep a value that
                        other rows disagree with, which is flagged as a conflict. It
                        follows --keep, --date-column and --prefer. It only writes the
                        plan. The file you read is never changed. The last column,
                        "Check", is a fingerprint of the rows of each group, for
                        "apply --plan".
  --report <file>       audit, trend: save a report to share. The file name picks the format:
                        .md for Markdown, .html for one self-contained web page.
  --new-only            check: with --out, save only the rows that are not in the CRM file
  --include-possible    clean: also remove rows from groups that need review
  --merge               clean, apply: fill empty cells on the kept record from the rows
                        it replaces
  --json                Print the result as JSON
  --format <text|markdown|jsonl|csv>
                        audit, health: markdown prints the result as a Markdown report to
                        paste into a ticket or a document. Everything from the file is escaped.
                        audit: jsonl prints one JSON object for each duplicate group, one
                        on each line, and nothing else, for another program to read. With
                        --out the lines are saved to that file and the usual text is
                        printed. The README lists the keys.
                        diff: text, csv or jsonl. csv prints one line for each added
                        record, each removed record and each changed field. jsonl
                        prints one JSON object for each record that differs.
  --limit <n>           Groups or rows to print (default 10). diff: records to print
                        in each of the three lists.
  --top <n>             audit: print only the n largest groups, by number of records, with
                        a line saying how many were left out. Also limits the groups
                        in --json, in Markdown and in a saved report. Used in place of
                        --limit. --out and --merge-map still save every group.
  --bom                 Start saved files with a byte order mark so spreadsheets read accents
  --force               Allow --out, --removed, --merge-map, --merge-plan, --report and
                        --write-baseline to replace a file that exists. An output is never a file being read, also
                        through a symbolic link or a hard link to it.

Other
  --sheet <name or n>   For .xlsx files: the sheet to read, by name or position.
                        The first sheet is read when you leave this out.
  --config <file.json>  Load saved matching and printing choices. See the README for the keys.
                        Options typed on the command line win over the file.
                        "dedupe init <file> --out <file.json>" writes one for you.
  --max-rows <n>        Read at most n records (default 1,000,000)
  --fail-on-duplicates  Exit with code 1 when duplicates are found. For scripts and CI.
                        trend, and audit with --baseline: exit with code 1 only when
                        there are new groups.
  --fail-on-change      diff: exit with code 1 when a record was added, removed or changed,
                        or a column is in one of the two files only.
  --fail-over <percent> audit: exit with code 3 when more than this share of the records
                        is in a duplicate group. A number from 0 to 100, such as 5 or 2.5.
                        For a scheduled job or a CI step that should stop on a dirty export.
  -h, --help            Show this help
  -v, --version         Show the version

Exit codes: 0 done, 1 duplicates found with --fail-on-duplicates, or a difference found
by diff with --fail-on-change, 2 could not run,
3 the share of records in duplicate groups is over --fail-over.`;

// An error whose message is meant for the person at the keyboard.
class UsageError extends Error {}

// True for text that is one of the options, with or without "=value" after it.
function isOption(text) {
  const name = text.startsWith("--") && text.includes("=") ? text.slice(0, text.indexOf("=")) : text;
  return Object.hasOwn(VALUE_OPTIONS, name) || Object.hasOwn(LIST_OPTIONS, name) || Object.hasOwn(FLAG_OPTIONS, name);
}

function parseArgs(argv) {
  const options = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline = null;
    if (arg.startsWith("--") && arg.includes("=")) {
      inline = arg.slice(arg.indexOf("=") + 1);
      arg = arg.slice(0, arg.indexOf("="));
    }
    const list = Object.hasOwn(LIST_OPTIONS, arg);
    if (list || Object.hasOwn(VALUE_OPTIONS, arg)) {
      const value = inline !== null ? inline : argv[++i];
      if (value === undefined) throw new UsageError(`${arg} needs a value.`);
      // "--out --force" is a forgotten value, not a file called --force.
      if (inline === null && isOption(value)) {
        throw new UsageError(`${arg} needs a value, and ${value.split("=")[0]} is another option. For a value that starts with dashes, write ${arg}=<value>.`);
      }
      if (list) options[LIST_OPTIONS[arg]] = (options[LIST_OPTIONS[arg]] || []).concat([value]);
      else options[VALUE_OPTIONS[arg]] = value;
    } else if (Object.hasOwn(FLAG_OPTIONS, arg)) {
      if (inline !== null) throw new UsageError(`${arg} does not take a value.`);
      options[FLAG_OPTIONS[arg]] = true;
    } else if (arg.startsWith("-") && arg !== "-") {
      throw new UsageError(`Unknown option ${show(arg, 40)}. Run "dedupe --help" to see the options.`);
    } else {
      positional.push(arg);
    }
  }
  return { options, positional };
}

// Text from a file is never printed raw. Control characters could move the
// cursor, recolor the terminal or hide text, so they become spaces.
function show(value, max) {
  const text = String(value === null || value === undefined ? "" : value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim();
  return max && text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function wholeNumber(value, label, min) {
  if (!/^\d+$/.test(String(value))) throw new UsageError(`${label} must be a whole number.`);
  const number = Number(value);
  if (number < min) throw new UsageError(`${label} must be ${min} or more.`);
  return number;
}

// Reads a named file into memory after checking it is a file of a sane size.
// Every file the program reads is remembered, so nothing can be saved over it.
function readInput(file, session, maxBytes, tooBig) {
  let stat;
  // A file that is there but cannot be opened is "could not run" (exit 2),
  // the same as a file that is not there.
  const cannotRead = (error) => new UsageError(`Cannot read ${show(file, 200)}: ${show(error.code || "unknown error", 40)}. Check that you are allowed to read it.`);
  try {
    stat = fs.statSync(file);
  } catch (error) {
    if (error.code && error.code !== "ENOENT" && error.code !== "ENOTDIR") throw cannotRead(error);
    throw new UsageError(`Cannot find ${show(file, 200)}.`);
  }
  if (!stat.isFile()) throw new UsageError(`${show(file, 200)} is not a file.`);
  if (stat.size > maxBytes) throw new UsageError(`${show(file, 200)} ${tooBig}`);
  session.inputs.push(file);
  try {
    return fs.readFileSync(file);
  } catch (error) {
    throw cannotRead(error);
  }
}

// A file argument of "-" means standard input. It can be used once per run.
function readStdin(session) {
  if (session.stdinUsed) throw new UsageError('"-" (standard input) can be used for one file only.');
  session.stdinUsed = true;
  const bytes = session.stdin ? session.stdin(MAX_FILE_BYTES) : null;
  if (bytes === null || bytes === undefined) {
    throw new UsageError('"-" reads from standard input, but nothing was piped in. Try: dedupe audit - < file.csv');
  }
  if (bytes.length > MAX_FILE_BYTES) throw new UsageError(`${STDIN_LABEL} is over 200 MB. Split it and run each part.`);
  return bytes;
}

// Loads the settings file named with --config. It is read only when named.
// It cannot hold a file path or --force, so it can never cause a write.
function loadConfig(file, session) {
  if (file === "-") throw new UsageError("--config needs a file name. It cannot be read from standard input.");
  const bytes = readInput(file, session, config.MAX_CONFIG_BYTES, "is too large for a settings file. The limit is 64 KB.");
  const parsed = config.parse(bytes.toString("utf8"));
  if (!parsed.ok) throw new UsageError(`${show(file, 200)}: ${show(parsed.message, 600)}`);
  return parsed.options;
}

function loadCsv(file, options, session) {
  const fromStdin = file === "-";
  const label = fromStdin ? STDIN_LABEL : file;
  const bytes = fromStdin ? readStdin(session) : readInput(file, session, MAX_FILE_BYTES, "is over 200 MB. Split it and run each part.");
  const maxRows = options.maxRows === undefined ? DEFAULT_MAX_ROWS : wholeNumber(options.maxRows, "--max-rows", 1);
  let parsed;
  let sheet = null;
  if (xlsx.looksLikeXlsx(bytes)) {
    // An .xlsx file is read in memory and its rows go down the same path as CSV rows.
    const book = xlsx.read(bytes, { sheet: options.sheet, maxRows });
    if (!book.ok) throw new UsageError(`${show(label, 200)}: ${show(book.message, 400)}`);
    parsed = csv.fromRows(book.rows, book.truncated);
    sheet = book.sheet;
  } else if (xlsx.looksLikeOldWorkbook(bytes)) {
    parsed = { ok: false, message: "That is an old .xls file or a password protected workbook. Save it as .xlsx or CSV, without a password, and try again." };
  } else if (/\.xls[xm]$/i.test(file)) {
    parsed = { ok: false, message: "That does not look like an .xlsx file. Save it again as .xlsx or CSV and try again." };
  } else {
    parsed = csv.parse(bytes.toString("utf8"), { maxRows });
  }
  if (!parsed.ok) throw new UsageError(`${show(label, 200)}: ${parsed.message}`);
  // shown: the name to print, cleaned for the terminal, with the sheet for a workbook.
  const shown = show(label, 200) + (sheet === null ? "" : `, sheet "${show(sheet, 60)}"`);
  return { file: label, sheet, shown, headers: parsed.headers, rows: parsed.rows, truncated: parsed.truncated, maxRows };
}

// Finds a column by header text (any letter case) or by position, 1 being the first.
function findColumn(headers, wanted) {
  const text = String(wanted).trim();
  if (/^\d+$/.test(text)) {
    const position = Number(text);
    return position >= 1 && position <= headers.length ? position - 1 : -1;
  }
  return headers.findIndex((header) => header.trim().toLowerCase() === text.toLowerCase());
}

// lenient: used when two files share the options. A header missing from one
// file falls back to that file's guess.
function buildMapping(headers, options, lenient) {
  const mapping = Object.assign(match.guessColumns(headers), match.guessAddressColumns(headers));
  const missing = [];
  SIGNALS.forEach((signal) => {
    const wanted = options[signal];
    if (wanted === undefined) return;
    if (String(wanted).trim().toLowerCase() === "none") {
      mapping[signal] = -1;
      return;
    }
    const index = findColumn(headers, wanted);
    if (index === -1) missing.push(wanted);
    else mapping[signal] = index;
  });
  if (missing.length > 0 && !lenient) {
    throw new UsageError(
      `No column called ${missing.map((name) => `"${show(name, 60)}"`).join(", ")}. The columns are: ${headers
        .map((header) => show(header, 40))
        .join(", ")}.`,
    );
  }
  // City and postal code only mean something next to a street address.
  if (!(mapping.address >= 0)) {
    const alone = ["city", "postal"].filter((signal) => options[signal] !== undefined && mapping[signal] >= 0);
    if (alone.length > 0 && !lenient) throw new UsageError(`--${alone[0]} needs a street address column. Name it with --address.`);
    mapping.city = mapping.postal = -1;
  }
  const used = SIGNALS.filter((signal) => mapping[signal] >= 0);
  const person = mapping.firstName >= 0 && mapping.lastName >= 0;
  const usable = ["name", "website", "email", "phone", "address"].some((signal) => mapping[signal] >= 0) || person;
  if (!usable) {
    throw new UsageError(
      `Could not tell which columns to match on. Name them with --name, --website, --email, --phone or --address. The columns are: ${headers
        .map((header) => show(header, 40))
        .join(", ")}.`,
    );
  }
  return { mapping, used, missing };
}

function toRecords(rows, mapping) {
  return rows.map((row) => {
    const record = {};
    SIGNALS.forEach((signal) => {
      if (mapping[signal] >= 0) record[signal] = row[mapping[signal]];
    });
    return record;
  });
}

// ignored: the list from --ignore-values, or null.
function matchOptions(options, ignored) {
  const chosen = {
    closeNames: Boolean(options.closeNames),
    emailDomains: Boolean(options.emailDomains),
    maxShared: options.maxShared === undefined ? 25 : wholeNumber(options.maxShared, "--max-shared", 2),
  };
  if (chosen.maxShared > MAX_SHARED_LIMIT) {
    throw new UsageError(
      `--max-shared must be ${count(MAX_SHARED_LIMIT)} or less. The matcher holds every pair of records that share a value, and a value on more records than that makes more pairs than fit in memory. A value on that many records is a default, not a sign of a duplicate.`,
    );
  }
  if (ignored) chosen.ignore = ignored.ignore;
  return chosen;
}

// Finds the duplicate groups, and stops with a plain message when the records
// share more values than the matcher can hold. It keeps one entry for every
// pair of records that share a name, website, phone, person or address.
function findGroups(records, chosen, ignored) {
  const tooMany = () =>
    new UsageError(
      `Too many records share a value for the matcher to hold every pair of them. It can hold ${count(MAX_PAIRS)} pairs. Lower --max-shared (it is ${count(chosen.maxShared)}), or list the most common values in an --ignore-values file. Nothing was written.`,
    );
  // One kind of value makes at most this many pairs. Only a run that could
  // go over the top is counted, so an ordinary run pays nothing for this.
  if ((records.length * (chosen.maxShared - 1)) / 2 > MAX_PAIRS) {
    const byKind = new Map();
    records.forEach((record) => {
      match.signalValues(record, chosen).forEach((item) => {
        // A shared email is strong by itself, so no pairs are kept for it.
        if (item.type === "email" || item.type === "emailDomain") return;
        if (ignored && ignored.has(item.type, item.value)) return;
        let values = byKind.get(item.type);
        if (!values) byKind.set(item.type, (values = new Map()));
        values.set(item.value, (values.get(item.value) || 0) + 1);
      });
    });
    byKind.forEach((values) => {
      let pairs = 0;
      values.forEach((members) => {
        if (members >= 2 && members <= chosen.maxShared) pairs += (members * (members - 1)) / 2;
      });
      if (pairs > MAX_PAIRS) throw tooMany();
    });
  }
  try {
    return match.findDuplicates(records, chosen);
  } catch (error) {
    // Several kinds of value that each fit can still be too many together.
    if (error instanceof RangeError && /Map maximum size/.test(error.message)) throw tooMany();
    throw error;
  }
}

// One line of an ignore list, cleaned the way the column it would sit in is
// cleaned. An email is only an email. Digits and phone punctuation are only a
// phone number. Anything else is tried as a website, a name and a street address.
function cleanIgnored(line) {
  const email = match.normalizeEmail(line);
  if (email !== "") return [{ type: "email", value: email }];
  if (!/[^\d\s()+.\/-]/.test(line.replace(/(ext|x)\.?\s*\d+\s*$/i, ""))) {
    const phone = match.normalizePhone(line);
    return phone === "" ? [] : [{ type: "phone", value: phone }];
  }
  return [
    ["website", match.normalizeDomain],
    ["name", match.normalizeName],
    ["address", match.normalizeAddress],
  ]
    .map(([type, cleaner]) => ({ type, value: cleaner(line) }))
    .filter((item) => item.value !== "");
}

// Reads the list named with --ignore-values: one value on each line that must
// never link records, such as a switchboard number or a shared mailbox.
// It is an input like any other. It goes through readInput, so nothing can be
// saved over it, and it holds values to compare and nothing else, so it can
// never cause a write. It is read once per run.
function loadIgnoreValues(options, session) {
  if (options.ignoreValues === undefined) return null;
  if (session.ignored) return session.ignored;
  const file = options.ignoreValues;
  if (file === "-") throw new UsageError("--ignore-values needs a file name. It cannot be read from standard input.");
  const bytes = readInput(file, session, MAX_IGNORE_BYTES, "is too large for a list of values to ignore. The limit is 1 MB.");
  if (bytes.includes(0)) {
    throw new UsageError(`${show(file, 200)} is not a plain text file. --ignore-values takes a text file with one value on each line.`);
  }
  const sets = { email: new Set(), website: new Set(), phone: new Set(), name: new Set(), address: new Set() };
  const entries = [];
  let notUnderstood = 0;
  bytes
    .toString("utf8")
    .replace(/^\ufeff/, "")
    .split(/\r\n|\r|\n/)
    .forEach((raw) => {
      const line = raw.trim();
      // A line that starts with # is a note for people.
      if (line === "" || line.startsWith("#")) return;
      const cleaned = cleanIgnored(line);
      if (cleaned.length === 0) {
        notUnderstood++;
        return;
      }
      cleaned.forEach((item) => sets[item.type].add(item.value));
      entries.push(cleaned);
    });
  if (entries.length === 0) {
    throw new UsageError(
      `${show(file, 200)} holds no value to ignore. Put one email, phone number, website, name or street address on each line.`,
    );
  }
  const keyOf = (type, value) => type + "\n" + value;
  // The key of the listed value that a cleaned value from a record matches, or "".
  const listed = (type, value) => {
    // A listed website also covers the same domain in an email address.
    const kind = type === "emailDomain" ? "website" : type;
    if (!Object.hasOwn(sets, kind)) return "";
    // A street is matched together with its postal code or city, after a comma. The street is what is listed.
    const cleaned = kind === "address" ? value.split(", ")[0] : value;
    return sets[kind].has(cleaned) ? keyOf(kind, cleaned) : "";
  };
  const hits = new Map();
  session.ignored = {
    file,
    shown: show(file, 200),
    notUnderstood,
    has: (type, value) => listed(type, value) !== "",
    // Given to the matcher. Counts each cell it keeps from linking.
    ignore: (type, value) => {
      const key = listed(type, value);
      if (key === "") return false;
      hits.set(key, (hits.get(key) || 0) + 1);
      return true;
    },
    summary: () => ({
      file,
      values: entries.length,
      found: entries.filter((cleaned) => cleaned.some((item) => hits.has(keyOf(item.type, item.value)))).length,
      cells: Array.from(hits.values()).reduce((sum, cells) => sum + cells, 0),
      linesNotUnderstood: notUnderstood,
    }),
  };
  return session.ignored;
}

// One line saying how many listed values were found and kept from linking.
function ignoredNote(ignored) {
  const summary = ignored.summary();
  let note = `Ignored values: ${count(summary.found)} of the ${count(summary.values)} listed in ${ignored.shown} ${summary.found === 1 ? "is" : "are"} in the data, in ${plural(summary.cells, "cell", "cells")}. A listed value links nothing.`;
  if (summary.linesNotUnderstood > 0) {
    note += ` ${plural(summary.linesNotUnderstood, "line was", "lines were")} not understood as an email, phone number, website, name or street address.`;
  }
  return note;
}

// The formats "diff" prints. The other commands print text, markdown or jsonl.
const DIFF_FORMATS = ["text", "csv", "jsonl"];

// How the result is printed: "text", or "markdown" with --format markdown.
// kinds: the formats the command prints, when it is not the usual three.
function printFormat(options, kinds) {
  if (options.format === undefined) return "text";
  const typed = String(options.format).trim().toLowerCase();
  const format = typed === "md" ? "markdown" : typed;
  const allowed = kinds || ["text", "markdown", "jsonl"];
  if (!allowed.includes(format)) throw new UsageError(`--format must be ${allowed.slice(0, -1).join(", ")} or ${allowed[allowed.length - 1]}.`);
  if (format === "text") return "text";
  if (options.json) throw new UsageError(`--format ${format} and --json are two ways to print the result. Use one of them.`);
  return format;
}

// One line of JSON Lines output. JSON.stringify already writes line breaks
// and the other low control characters as escapes. The characters it leaves
// as they are, and that a terminal or a line reader could act on, are written
// as escapes too: the high control characters, the two Unicode line breaks
// and the text-direction marks. A JSON reader gives back the same text.
function jsonLine(value) {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

// One duplicate group as an object for --format jsonl. The keys are the same
// on every line, whatever the options: a key with nothing to say holds null.
// number: the group's number in the full list, as in a file saved with --out.
function groupObject(found, group, number) {
  const { rows, sourceOf } = found;
  const place = (member) => {
    const data = sourceOf(member);
    return {
      file: data.file,
      sheet: data.sheet,
      row: member - data.offset + 2,
      id: data.idColumn >= 0 ? String(rows[member][data.idColumn]).trim() : null,
    };
  };
  return {
    group: number,
    key: group.key,
    confidence: group.confidence,
    size: group.members.length,
    reasons: group.reasons.map((reason) => ({ type: reason.type, label: reason.label, value: reason.value, count: reason.count })),
    keep: place(group.keeper),
    records: group.members.map((member) =>
      Object.assign(place(member), {
        action: member === group.keeper ? "keep" : "merge",
        fields: Object.fromEntries(sourceOf(member).headers.map((header, column) => [header, rows[member][column]])),
      }),
    ),
  };
}

// Prints a report as Markdown. The report code escapes every piece of text.
function printMarkdown(model, io) {
  const lines = report.render(model, "md").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  lines.forEach((line) => io.out(line));
}

function describeMapping(headers, used, mapping) {
  return used.map((signal) => `${show(headers[mapping[signal]], 40)} (${signal})`).join(", ");
}

function why(reasons) {
  return reasons.map((reason) => `${reason.label}: ${reason.value}`).join("; ");
}

// The cells that identify a record, for one printed line.
function rowLabel(row, mapping, used, joiner) {
  const seen = new Set();
  return used
    .map((signal) => mapping[signal])
    .filter((index) => !seen.has(index) && seen.add(index))
    .map((index) => show(row[index], 36))
    .filter((cell) => cell !== "")
    .join(joiner || " | ");
}

// The largest number a list gives, and at least "least". A loop, because
// Math.max(...list) passes every item as an argument and fails on a list of
// a hundred thousand or more.
function largestOf(list, pick, least) {
  let most = least;
  for (let index = 0; index < list.length; index++) {
    const number = pick(list[index]);
    if (number > most) most = number;
  }
  return most;
}

function count(number) {
  return number.toLocaleString("en-US");
}

function plural(number, one, many) {
  return `${count(number)} ${number === 1 ? one : many}`;
}

// Never writes over a file being read, also through a symbolic link or a hard
// link to it, and never replaces a file unless told to.
// Saved files hold customer records, so only the owner can read them.
// This is the only place the program writes to disk.
function guardOutput(target, session, others) {
  if (target === "-") throw new UsageError('An output needs a file name. "-" is only for reading standard input.');
  const resolved = path.resolve(target);
  const samePath = (other) => {
    if (path.resolve(other) === resolved) return true;
    try {
      if (fs.realpathSync(other) === fs.realpathSync(resolved)) return true;
    } catch {}
    // A hard link is a second name for the same file, so the two paths differ
    // but the file is one. The file system tells them apart by device and
    // file number. Where it gives no file number (0), the checks above stand.
    try {
      const a = fs.statSync(other, { bigint: true });
      const b = fs.statSync(resolved, { bigint: true });
      return a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
    } catch {
      return false;
    }
  };
  if (session.inputs.some(samePath)) {
    throw new UsageError(`${show(target, 200)} is a file being read. Choose a different name for the output.`);
  }
  if (session.outputs.concat(others || []).some(samePath)) {
    throw new UsageError(`${show(target, 200)} is named for two outputs. Give each output its own name.`);
  }
  return resolved;
}

// Checks every output before the first one is written, so a run that cannot
// finish writes nothing at all.
function checkOutputs(targets, session, options) {
  const named = targets.filter((target) => target !== undefined);
  named.forEach((target, index) => {
    const resolved = guardOutput(target, session, named.slice(0, index));
    const cannot = (why) => new UsageError(`Cannot write ${show(target, 200)}: ${why}. Nothing was written.`);
    // The folder has to be there and has to take a new file. Without this an
    // earlier output would be written before a later one failed.
    const folder = path.dirname(resolved);
    let parent = null;
    try {
      parent = fs.statSync(folder);
    } catch {}
    if (parent === null) throw cannot(`the folder ${show(folder, 200)} does not exist`);
    if (!parent.isDirectory()) throw cannot(`${show(folder, 200)} is not a folder`);
    try {
      fs.accessSync(folder, fs.constants.W_OK);
    } catch {
      throw cannot(`the folder ${show(folder, 200)} cannot be written to`);
    }
    let existing = null;
    try {
      existing = fs.statSync(resolved);
    } catch {}
    if (existing === null) return;
    if (existing.isDirectory()) throw cannot("it is a folder");
    if (!options.force) throw new UsageError(`${show(target, 200)} already exists. Use --force to replace it.`);
    try {
      fs.accessSync(resolved, fs.constants.W_OK);
    } catch {
      throw cannot("the file that is there cannot be replaced");
    }
  });
}

function saveFile(target, text, session, options) {
  const resolved = guardOutput(target, session);
  try {
    fs.writeFileSync(resolved, text, { flag: options.force ? "w" : "wx", mode: 0o600 });
    // A file that was replaced keeps its old permissions, so set them again.
    if (options.force) fs.chmodSync(resolved, 0o600);
  } catch (error) {
    if (error.code === "EEXIST") throw new UsageError(`${show(target, 200)} already exists. Use --force to replace it.`);
    throw new UsageError(`Could not write ${show(target, 200)}: ${error.code || "unknown error"}.`);
  }
  session.outputs.push(target);
}

// Every CSV the program saves goes through the safe serializer.
function saveCsv(target, rows, session, options) {
  saveFile(target, (options.bom ? "\ufeff" : "") + csv.serialize(rows) + "\r\n", session, options);
}

// The share allowed by --fail-over, as a number from 0 to 100, or null.
function failOverOf(options) {
  if (options.failOver === undefined) return null;
  const text = String(options.failOver).trim();
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(text) || Number(text) > 100) {
    throw new UsageError("--fail-over must be a number from 0 to 100, such as 5 or 2.5. Leave out the percent sign.");
  }
  return Number(text);
}

// True when the share of records in duplicate groups is above the allowed
// share. A share that only differs by rounding inside the machine is not over.
function isOver(stats, allowed) {
  return allowed !== null && stats.shareAffected - allowed > 1e-9;
}

// One line saying how the share compares with --fail-over.
// fresh: true with --baseline, when the share counts new groups only.
function failOverNote(stats, allowed, fresh) {
  const share = `${stats.shareAffected.toFixed(2)}% of records are in a ${fresh ? "new duplicate" : "duplicate"} group`;
  return isOver(stats, allowed)
    ? `Over the limit: ${share}. --fail-over allows ${allowed}%.`
    : `Within the limit: ${share}. --fail-over allows ${allowed}%.`;
}

function limitOf(options) {
  return options.limit === undefined ? 10 : wholeNumber(options.limit, "--limit", 0);
}

// The number given with --top, or null.
function topOf(options) {
  return options.top === undefined ? null : wholeNumber(options.top, "--top", 1);
}

// The groups to print, each with its number in the full list, which is also
// its number in a file saved with --out.
// With --top: the largest groups by number of records. Groups of the same size
// keep their order. Without it: the first groups, as many as --limit says.
function pickGroups(groups, options) {
  const numbered = groups.map((group, index) => ({ group, number: index + 1 }));
  const top = topOf(options);
  if (top === null) return { top, total: groups.length, shown: numbered.slice(0, limitOf(options)), leftOut: 0, leftOutRecords: 0 };
  const sorted = numbered.slice().sort((a, b) => b.group.members.length - a.group.members.length || a.number - b.number);
  const rest = sorted.slice(top);
  return {
    top,
    total: groups.length,
    shown: sorted.slice(0, top),
    leftOut: rest.length,
    leftOutRecords: rest.reduce((sum, entry) => sum + entry.group.members.length, 0),
  };
}

// The first groups of a list, for the commands that have no --top.
function firstGroups(groups, limit) {
  return { top: null, total: groups.length, shown: groups.slice(0, limit).map((group, index) => ({ group, number: index + 1 })), leftOut: 0, leftOutRecords: 0 };
}

// One line saying what --top showed and what it left out.
function topNote(picked) {
  if (picked.leftOut === 0) return `Showing all ${plural(picked.total, "group", "groups")}, largest first.`;
  return `Showing the ${count(picked.shown.length)} largest of ${count(picked.total)} groups. Left out: ${plural(picked.leftOut, "group", "groups")} with ${plural(picked.leftOutRecords, "record", "records")}.`;
}

// Finds a column that an option names, in each of the files. With one file it
// has to be there. With several, at least one file has to have it.
// Returns one position per file, or -1 where that file does not have it.
function columnInEach(sources, wanted, option) {
  if (wanted === undefined) return sources.map(() => -1);
  const found = sources.map((data) => findColumn(data.headers, wanted));
  if (found.every((index) => index === -1)) {
    throw new UsageError(
      sources.length > 1
        ? `${option}: no column called "${show(wanted, 60)}" in any of the files.`
        : `${option}: no column called "${show(wanted, 60)}". The columns are: ${sources[0].headers.map((header) => show(header, 40)).join(", ")}.`,
    );
  }
  return found;
}

// The share and counts for a list of groups.
function groupStats(groups, records) {
  const inGroups = groups.reduce((sum, group) => sum + group.members.length, 0);
  return {
    records,
    groups: groups.length,
    strongGroups: groups.filter((group) => group.confidence === "strong").length,
    recordsInGroups: inGroups,
    extraRecords: inGroups - groups.length,
    shareAffected: records === 0 ? 0 : (inGroups / records) * 100,
  };
}

// Loads the decisions file named with --decisions: a saved groups file in
// which a person has typed "not a duplicate" beside the groups that are fine.
function loadDecisions(options, session) {
  if (options.decisions === undefined) return null;
  const data = loadCsv(options.decisions, options, session);
  const read = keys.readDecisions(data.headers, data.rows);
  if (!read.ok) throw new UsageError(`${data.shown}: ${read.message}`);
  return { file: data.file, keys: read.keys, notUnderstood: read.notUnderstood };
}

// Whether groups are told apart by record ID or by cleaned values. A baseline
// saved one way cannot be compared the other way.
function keyedBy(options) {
  return options.id === undefined ? "values" : "id";
}

// Checks --baseline and --write-baseline, and reads the baseline file named
// with --baseline. It is an input like any other. It goes through readInput,
// so nothing can be saved over it. It holds fingerprints and nothing else:
// nothing in it is a path or an option, so it can never cause a write.
// Returns null when neither option was given.
// files: how many data files this run reads.
function loadBaseline(options, session, files) {
  const target = options.writeBaseline;
  if (target !== undefined && !/\.json$/i.test(target)) {
    throw new UsageError("--write-baseline needs a file name that ends in .json, such as baseline.json.");
  }
  const file = options.baseline;
  if (file === undefined) return target === undefined ? null : { read: null };
  if (file === "-") throw new UsageError("--baseline needs a file name. It cannot be read from standard input.");
  const bytes = readInput(file, session, baseline.MAX_BASELINE_BYTES, "is too large for a baseline file. The limit is 64 MB.");
  const parsed = baseline.parse(bytes.toString("utf8"));
  if (!parsed.ok) throw new UsageError(`${show(file, 200)} ${show(parsed.message, 400)}`);
  if (parsed.keyedBy !== keyedBy(options)) {
    throw new UsageError(
      parsed.keyedBy === "id"
        ? `${show(file, 200)} was saved with --id, so its groups go by record ID. Name the same ID column with --id, or every group would look new.`
        : `${show(file, 200)} was saved without --id, so its groups go by cleaned values. Leave out --id, or save a new baseline with --id and --write-baseline.`,
    );
  }
  // With several files a member of a group carries the place of its file, so
  // a baseline from another number of files could never match, or could match
  // the wrong group. It is refused instead of being counted wrongly.
  if (parsed.sources !== files) {
    throw new UsageError(
      `${show(file, 200)} was saved from ${plural(parsed.sources, "file", "files")} and this run reads ${count(files)}. ` +
        "With several files a record is told apart by the place of its file in the command, so give the same files in the same order, or save a new baseline with --write-baseline.",
    );
  }
  return { read: { file, shown: show(file, 200), keyedBy: parsed.keyedBy, members: parsed.members, sources: parsed.sources, groups: parsed.groups } };
}

// Compares the groups found with the baseline, and leaves only the new groups
// in the result, so everything printed, everything saved and the exit code
// cover the new groups only.
//   new: a group that is not in the baseline
//   known: a group that is in it
//   resolved: a group in the baseline that this run did not find at all
// A group skipped with --decisions is none of the three.
// Also collects the fingerprint of every group the run reports, for --write-baseline.
function compareBaseline(found, loaded) {
  if (loaded === null) return null;
  const print = (group) => baseline.fingerprint(group.members.map(found.baselineIdentityOf));
  const prints = new Map(found.result.groups.map((group) => [group, print(group)]));
  const compared = { read: loaded.read, toSave: Array.from(prints.values()), saved: null };
  if (loaded.read === null) return compared;
  const inFile = loaded.read.groups;
  const stillThere = new Set(Array.from(prints.values()).filter((value) => inFile.has(value)));
  (found.decisions ? found.decisions.skipped : []).forEach((group) => {
    const value = print(group);
    if (inFile.has(value)) stillThere.add(value);
  });
  const fresh = found.result.groups.filter((group) => !inFile.has(prints.get(group)));
  compared.counts = {
    inBaseline: inFile.size,
    fresh: fresh.length,
    known: found.result.groups.length - fresh.length,
    resolved: inFile.size - stillThere.size,
  };
  found.result.groups = fresh;
  found.result.stats = groupStats(fresh, found.result.stats.records);
  return compared;
}

// One line saying how many records could not be told apart by their ID.
function idsNotUsedNote(number) {
  return `ID column: ${plural(number, "record holds", "records hold")} a filler or an ID that is on more than one row. They are told apart by their cleaned values.`;
}

// One line with the three counts.
function baselineNote(compared) {
  const { fresh, known, resolved, inBaseline } = compared.counts;
  return `Baseline: ${plural(fresh, "new group", "new groups")}, ${count(known)} known, ${count(resolved)} resolved. Compared with ${compared.read.shown}, which holds ${plural(inBaseline, "group", "groups")}. Known groups are left out of this result.`;
}

// Loads the files, finds the duplicate groups across all of them, picks the
// record to keep in each group, and leaves out groups a person has already
// marked as not a duplicate.
// loaded: decisions already read by an earlier call, so the file is read once.
function analyse(files, options, session, loaded) {
  const sources = files.map((file) => loadCsv(file, options, session));
  const several = sources.length > 1;
  let offset = 0;
  sources.forEach((data) => {
    const built = buildMapping(data.headers, options, several);
    data.mapping = built.mapping;
    data.used = built.used;
    data.missing = built.missing;
    data.offset = offset;
    offset += data.rows.length;
  });
  if (several) {
    // A column named on the command line has to exist in at least one file.
    const nowhere = sources[0].missing.filter((name) => sources.every((data) => data.missing.includes(name)));
    if (nowhere.length > 0) throw new UsageError(`No column called "${show(nowhere[0], 60)}" in any of the files.`);
    const names = sources.map((data) => path.basename(data.file));
    sources.forEach((data, index) => {
      data.name = names.indexOf(names[index]) === names.lastIndexOf(names[index]) ? names[index] : data.file;
    });
  }
  columnInEach(sources, options.id, "--id").forEach((index, position) => {
    sources[position].idColumn = index;
  });

  // Which record to keep.
  const rule = options.keep === undefined ? "complete" : String(options.keep).toLowerCase();
  if (!["complete", "oldest", "newest"].includes(rule)) throw new UsageError("--keep must be complete, oldest or newest.");
  if (options.dateColumn !== undefined) {
    columnInEach(sources, options.dateColumn, "--date-column").forEach((index, position) => {
      sources[position].dateColumn = index;
    });
  } else {
    sources.forEach((data) => {
      data.dateColumn = rule === "complete" ? -1 : match.guessDateColumn(data.headers);
    });
    if (rule !== "complete" && sources.every((data) => data.dateColumn === -1)) {
      throw new UsageError(`--keep ${rule} needs a date column. Name it with --date-column.`);
    }
  }

  const rows = several ? [].concat(...sources.map((data) => data.rows)) : sources[0].rows;
  const records = several
    ? [].concat(...sources.map((data) => toRecords(data.rows, data.mapping)))
    : toRecords(sources[0].rows, sources[0].mapping);
  // Which file a record came from.
  const sourceOf = several
    ? (index) => {
        let position = sources.length - 1;
        while (sources[position].offset > index) position--;
        return sources[position];
      }
    : () => sources[0];
  // Where a record is, in words: "row 4", or "contacts.csv row 4" with several files.
  const where = (index) => {
    const data = sourceOf(index);
    const row = index - data.offset + 2;
    if (!several) return `row ${row}`;
    // A long path keeps its end, because that is the part that tells two files apart.
    const name = show(data.name);
    return `${name.length > 60 ? "…" + name.slice(-59) : name} row ${row}`;
  };

  const ignored = loadIgnoreValues(options, session);
  const result = findGroups(records, matchOptions(options, ignored), ignored);
  const keepers = match.chooseKeepers(result.groups, rows, {
    rule,
    dateColumn: sources[0].dateColumn,
    dateColumnOf: several ? (index) => sourceOf(index).dateColumn : undefined,
  });
  // An ID tells a record apart only when it is a real value that is on one
  // row of its file. A filler such as N/A, or an ID pasted down a column, is
  // on many records, so two different groups would get the same key and the
  // same baseline fingerprint. Such a record goes by its cleaned values, the
  // way a record with an empty ID does. The merge map leaves the same IDs out.
  const idUses = sources.map((data) => {
    const uses = new Map();
    if (data.idColumn >= 0) {
      data.rows.forEach((row) => {
        const id = String(row[data.idColumn]).trim();
        uses.set(id, (uses.get(id) || 0) + 1);
      });
    }
    return uses;
  });
  const usableId = (index) => {
    const data = sourceOf(index);
    if (!(data.idColumn >= 0)) return "";
    const id = String(rows[index][data.idColumn]).trim();
    return match.isPlaceholder(id) || idUses[sources.indexOf(data)].get(id) > 1 ? "" : id;
  };
  const identity = (index) => {
    const id = usableId(index);
    return id !== "" ? "id:" + id : "values:" + match.identityOf(records[index]);
  };
  // How many records have something in the ID column that is not used as an ID.
  let idsNotUsed = 0;
  sources.forEach((data) => {
    if (!(data.idColumn >= 0)) return;
    for (let index = data.offset; index < data.offset + data.rows.length; index++) {
      if (String(rows[index][data.idColumn]).trim() !== "" && usableId(index) === "") idsNotUsed++;
    }
  });
  result.groups.forEach((group, index) => {
    group.keeper = keepers[index];
    group.key = keys.groupKey(group.members.map(identity));
  });

  const read = loaded === undefined ? loadDecisions(options, session) : loaded;
  const decisions = read ? Object.assign({ skipped: [] }, read) : null;
  if (decisions) {
    decisions.skipped = result.groups.filter((group) => decisions.keys.has(group.key));
    result.groups = result.groups.filter((group) => !decisions.keys.has(group.key));
    result.stats = groupStats(result.groups, records.length);
  }
  return {
    sources,
    several,
    data: sources[0],
    rows,
    result,
    keeper: { rule, dateColumn: sources[0].dateColumn },
    sourceOf,
    where,
    decisions,
    loadedDecisions: read,
    ignored,
    identityOf: identity,
    idsNotUsed,
    // The baseline alone also tells apart the same ID in two files. The group
    // keys above stay as they are, so decisions files keep matching.
    baselineIdentityOf: (index) => baseline.member(identity(index), sources.indexOf(sourceOf(index)) + 1, sources.length),
  };
}

const BY_LIMIT = 20;

// Counts records and duplicates for each value of one column, such as the
// owner or the lead source. Sorted so the value with the most duplicates is first.
function breakdownBy(found, options) {
  if (options.by === undefined) return null;
  const { sources, rows, result } = found;
  const columns = columnInEach(sources, options.by, "--by");
  const inGroup = new Set();
  result.groups.forEach((group) => group.members.forEach((member) => inGroup.add(member)));
  const byValue = new Map();
  let notCounted = 0;
  sources.forEach((data, position) => {
    const column = columns[position];
    if (column === -1) {
      notCounted += data.rows.length;
      return;
    }
    for (let index = data.offset; index < data.offset + data.rows.length; index++) {
      const value = String(rows[index][column]).trim() || "(empty)";
      let entry = byValue.get(value);
      if (!entry) byValue.set(value, (entry = { value, records: 0, inGroups: 0 }));
      entry.records++;
      if (inGroup.has(index)) entry.inGroups++;
    }
  });
  const values = Array.from(byValue.values()).sort(
    (a, b) => b.inGroups - a.inGroups || b.records - a.records || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
  );
  values.forEach((entry) => {
    entry.share = Number(((entry.inGroups / entry.records) * 100).toFixed(2));
  });
  const first = columns.findIndex((column) => column !== -1);
  return { column: sources[first].headers[columns[first]], values, notCounted };
}

function reportFormat(options) {
  if (options.report === undefined) return "";
  const format = report.formatOf(options.report);
  if (format === "") throw new UsageError("--report needs a file name that ends in .md or .html.");
  return format;
}

function today() {
  const now = new Date();
  const two = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

function reportFooter() {
  return `Made on ${today()} by dedupe ${version}, on the machine that holds the export. Matches are suggestions. Look before you merge or delete.`;
}

// The breakdown from --by as a report section.
function bySection(by) {
  const top = by.values.slice(0, BY_LIMIT);
  const lines = [];
  if (by.values.length > BY_LIMIT) lines.push(`The ${BY_LIMIT} values with the most duplicates, of ${count(by.values.length)}.`);
  if (by.notCounted > 0) lines.push(`${plural(by.notCounted, "record is", "records are")} in a file without that column and not counted here.`);
  return {
    heading: `Duplicates by ${show(by.column, 60)}`,
    level: 2,
    lines,
    table: {
      headers: [show(by.column, 60), "Records", "In a duplicate group", "Share"],
      numbers: [false, true, true, true],
      rows: top.map((entry) => [show(entry.value, 80), count(entry.records), count(entry.inGroups), entry.share.toFixed(1) + "%"]),
    },
  };
}

// The picked groups as report sections: why each matched, and its records.
function groupSections(found, picked, heading) {
  const { rows, sourceOf, where } = found;
  const sections = [];
  const lines = [];
  if (picked.total === 0) lines.push("None.");
  else if (picked.top !== null) lines.push(topNote(picked));
  else if (picked.total > picked.shown.length) lines.push(`Showing the first ${count(picked.shown.length)} of ${count(picked.total)}.`);
  sections.push({ heading, level: 2, lines });
  picked.shown.forEach(({ group, number }) => {
    sections.push({
      heading: `Group ${number}. ${matchLabel(group)}. ${plural(group.members.length, "record", "records")}`,
      level: 3,
      lines: [`Why: ${show(why(group.reasons), 400)}`],
      table: {
        headers: ["Where", "Suggested action", "Record"],
        rows: group.members.map((member) => {
          const data = sourceOf(member);
          return [where(member), member === group.keeper ? "Keep" : "Merge", rowLabel(rows[member], data.mapping, data.used, " \u00b7 ")];
        }),
      },
    });
  });
  return sections;
}

function auditReport(found, by, options) {
  const { sources, several, result, keeper, decisions } = found;
  const stats = result.stats;
  const lines = sources.map(
    (data) => `File: ${data.shown} (${plural(data.rows.length, "record", "records")}). Matched on: ${describeMapping(data.headers, data.used, data.mapping)}`,
  );
  sources.forEach((data) => {
    if (data.truncated) lines.push(`${data.shown}: ${truncatedNote(data)}`);
  });
  if (found.ignored) lines.push(ignoredNote(found.ignored));
  if (found.idsNotUsed > 0) lines.push(idsNotUsedNote(found.idsNotUsed));
  const base = found.baseline || null;
  if (base) lines.push(`Compared with the baseline ${base.read.shown}. Every count and every group below is for new groups only: the ones that are not in the baseline.`);
  const summary = [
    ["Records", count(stats.records)],
    ["Duplicate groups", count(stats.groups)],
    ["Strong matches", count(stats.strongGroups)],
    ["Groups that need review", count(stats.groups - stats.strongGroups)],
    ["Records in a duplicate group", `${count(stats.recordsInGroups)} (${stats.shareAffected.toFixed(1)}%)`],
    ["Extra records if every group were merged", count(stats.extraRecords)],
  ];
  if (decisions) summary.push(['Groups skipped as "not a duplicate"', count(decisions.skipped.length)]);
  if (base) {
    summary.push(["New groups, not in the baseline", count(base.counts.fresh)]);
    summary.push(["Known groups, in the baseline and left out", count(base.counts.known)]);
    summary.push(["Resolved groups, in the baseline and not found now", count(base.counts.resolved)]);
    summary.push(["Groups in the baseline", count(base.counts.inBaseline)]);
  }
  const allowed = failOverOf(options);
  if (allowed !== null) summary.push(["Share allowed by --fail-over", `${allowed}% (${isOver(stats, allowed) ? "over" : "within"} the limit)`]);
  summary.push(["Record kept in each group", keeper.rule === "complete" ? "The most complete" : `The ${keeper.rule}`]);
  const sections = [{ heading: "Summary", level: 2, table: { headers: ["Measure", "Value"], numbers: [false, true], rows: summary } }];
  if (by) sections.push(bySection(by));
  groupSections(found, pickGroups(result.groups, options), base ? "New duplicate groups" : "Duplicate groups").forEach((section) => sections.push(section));
  return { title: several ? "Duplicate audit across files" : "Duplicate audit", lines, sections, footer: reportFooter() };
}

// One line saying how many groups were left out because of the decisions file.
function decisionsNote(decisions) {
  let note = `Skipped: ${plural(decisions.skipped.length, "group", "groups")} marked "not a duplicate" in ${show(decisions.file, 200)}`;
  if (decisions.notUnderstood > 0) {
    note += `. ${plural(decisions.notUnderstood, "other decision was", "other decisions were")} not understood and ignored. Type "not a duplicate".`;
  }
  return note;
}

// How "clean --merge" compares two cells. A phone number typed two ways is the
// same value, not a conflict. The record ID named with --id and the date
// column used to pick the record to keep are expected to differ, so they are
// left alone.
function mergeRules(mapping, keeper, idColumn) {
  const cleaners = new Map();
  const cleanerFor = {
    name: match.normalizeName,
    company: match.normalizeName,
    website: match.normalizeDomain,
    email: match.normalizeEmail,
    phone: match.normalizePhone,
  };
  Object.keys(cleanerFor).forEach((signal) => {
    if (mapping[signal] >= 0) cleaners.set(mapping[signal], cleanerFor[signal]);
  });
  const ignore = new Set();
  if (keeper.dateColumn >= 0) ignore.add(keeper.dateColumn);
  if (idColumn >= 0) ignore.add(idColumn);
  return {
    isEmpty: match.isPlaceholder,
    ignore,
    same: (column, a, b) => {
      if (a.toLowerCase() === b.toLowerCase()) return true;
      const cleaner = cleaners.get(column);
      if (!cleaner) return false;
      const cleaned = cleaner(a);
      return cleaned !== "" && cleaned === cleaner(b);
    },
  };
}

// Reads the keep rules from --prefer and from the settings file into one rule
// per column. A rule typed on the command line wins over the file's rule for
// that column. Returns null when there are none.
function keepRules(data, options) {
  if (options.prefer === undefined && options.preferSaved === undefined) return null;
  const rules = new Map();
  [options.preferSaved, options.prefer].forEach((entries) => {
    const seen = new Set();
    (entries || []).forEach((entry) => {
      const parsed = merge.parsePrefer(entry);
      if (!parsed.ok) throw new UsageError(`--prefer ${show(entry, 80)}: ${show(parsed.message, 300)}`);
      const column = findColumn(data.headers, parsed.column);
      if (column === -1) {
        throw new UsageError(
          `--prefer: no column called "${show(parsed.column, 60)}". The columns are: ${data.headers.map((header) => show(header, 40)).join(", ")}.`,
        );
      }
      if (column === data.idColumn) {
        throw new UsageError("--prefer cannot give a rule to the --id column. A record ID is never copied from one record to another.");
      }
      if (seen.has(column)) throw new UsageError(`--prefer names ${show(data.headers[column], 60)} twice. Give each column one rule.`);
      seen.add(column);
      rules.set(column, parsed.rule);
    });
  });
  // Newest and oldest go by the date column, guessed when it was not named.
  const dateColumn = data.dateColumn >= 0 ? data.dateColumn : match.guessDateColumn(data.headers);
  const dated = Array.from(rules).find(([, rule]) => rule === "newest" || rule === "oldest");
  if (dated && dateColumn === -1) {
    throw new UsageError(`--prefer ${show(data.headers[dated[0]], 60)}=${dated[1]} needs a date column. Name it with --date-column.`);
  }
  return { rules, dateColumn, columns: Array.from(rules, ([column, rule]) => ({ column, rule, replaced: 0, unreadGroups: 0, unreadRows: [] })) };
}

// A saved file that stands for the whole export is not written from part of it.
function refusePartial(data, what) {
  if (!data.truncated) return;
  throw new UsageError(
    `${data.shown} has more than ${count(data.maxRows)} records, so ${what} would be missing the rest. Raise --max-rows to read the whole file. Nothing was written.`,
  );
}

function truncatedNote(data) {
  return data.truncated ? `Only the first ${count(data.maxRows)} records were read. Raise --max-rows to read more.` : "";
}

function matchLabel(group) {
  return group.confidence === "strong" ? "Strong match" : "Needs review";
}

// --merge-map pairs records by ID, so it is refused without an ID column.
function wantsMergeMap(options) {
  if (options.mergeMap === undefined) return false;
  if (options.id === undefined) {
    throw new UsageError(
      "--merge-map needs --id <column>. A bulk merge in your CRM is done by record ID, so the map has to name each record by its ID.",
    );
  }
  return true;
}

// Saves the merge map: one row for each record that would be merged away,
// with the ID of the record it goes into. groups: the groups to include.
function saveMergeMap(found, groups, io, options) {
  const { data, rows } = found;
  // A filler such as N/A is not an ID.
  const ids = rows.map((row) => {
    const id = String(row[data.idColumn]).trim();
    return match.isPlaceholder(id) ? "" : id;
  });
  const map = merge.mergeMap(groups, ids);
  const saved = [["Winner ID", "Loser ID", "Group key", "Match", "Winner row", "Loser row"]];
  map.pairs.forEach((pair) => {
    const group = groups[pair.group];
    saved.push([pair.winnerId, pair.loserId, group.key, matchLabel(group), pair.winner + 2, pair.loser + 2]);
  });
  saveCsv(options.mergeMap, saved, io, options);
  return {
    rows: map.pairs.length,
    reviewRows: map.pairs.filter((pair) => groups[pair.group].confidence !== "strong").length,
    leftOutEmptyId: map.emptyId,
    leftOutSharedId: map.sharedId,
  };
}

// What the merge map could not include, in one line. "" when it holds everything.
function mergeMapLeftOut(map) {
  const parts = [];
  if (map.leftOutEmptyId > 0) parts.push(`${plural(map.leftOutEmptyId, "merge", "merges")} where a record has no ID`);
  if (map.leftOutSharedId > 0) parts.push(`${plural(map.leftOutSharedId, "group", "groups")} where an ID is on more than one row`);
  return parts.length === 0 ? "" : `Left out of the merge map: ${parts.join(", ")}. A merge by ID is not safe for those.`;
}

// Saves the merge plan: for each group the record to keep and why, and one
// row for each column where a merge would do something. It is worked out by
// the code that "clean --merge" runs, so the plan and a later merge agree.
// Nothing is merged here. groups: the groups to include. keep: the keep
// rules, or null.
function saveMergePlan(found, groups, keep, session, options) {
  const { data, rows, keeper } = found;
  const mergeOptions = mergeRules(data.mapping, keeper, data.idColumn);
  if (keep) Object.assign(mergeOptions, { prefer: keep.rules, dateColumn: keep.dateColumn });
  const idOf = (member) => (data.idColumn >= 0 ? String(rows[member][data.idColumn]).trim() : "");
  const saved = [
    ["Group", "Group key", "Match", "Records", "Keep row", "Keep ID", "Why kept", "Merge rows", "Field", "Action", "Kept value", "Planned value", "From row", "From ID", "Rule", "Conflict", "Other values", "Check"],
  ];
  const totals = { groups: groups.length, rows: 0, fills: 0, conflicts: 0, replaced: 0, groupsWithConflicts: 0, groupsWithNothing: 0, rulesNotSettled: 0 };
  groups.forEach((group, position) => {
    const others = group.members.filter((member) => member !== group.keeper);
    const reason = plan.whyKept(group.members, rows, {
      rule: keeper.rule,
      dateColumn: keeper.dateColumn,
      dateHeader: keeper.dateColumn >= 0 ? data.headers[keeper.dateColumn] : undefined,
      isEmpty: match.isPlaceholder,
    });
    // Members are in file order. keptAt puts the kept row in its place among them.
    mergeOptions.keptAt = others.filter((member) => member < group.keeper).length;
    const otherRows = others.map((member) => rows[member]);
    const merged = merge.mergeRows(rows[group.keeper], otherRows, mergeOptions);
    const fields = plan.fieldPlan(rows[group.keeper], otherRows, merged, mergeOptions);
    const lead = [
      position + 1,
      group.key,
      matchLabel(group),
      group.members.length,
      group.keeper + 2,
      idOf(group.keeper),
      // The matcher chose the record. The words are checked against its choice.
      reason.keeper === group.keeper ? reason.why : `Chosen by --keep ${keeper.rule}`,
      others.map((member) => member + 2).join("; "),
    ];
    // The last column: a fingerprint of the rows of the group as they are
    // now. "apply --plan" acts on a group only where it still fits.
    const check = plan.checkOf(data.headers, group.keeper + 2, others.map((member) => member + 2), (row) => rows[row - 2]);
    if (fields.length === 0) {
      totals.groupsWithNothing++;
      saved.push(lead.concat(["", "None", "", "", "", "", "", "No", "", check]));
    }
    if (fields.some((field) => field.conflict)) totals.groupsWithConflicts++;
    fields.forEach((field) => {
      if (field.action === "Fill") totals.fills++;
      if (field.action === "Replace") totals.replaced++;
      if (field.conflict) totals.conflicts++;
      if (field.unread) totals.rulesNotSettled++;
      const rowOf = (from) => (from === -1 ? group.keeper : others[from]) + 2;
      saved.push(
        lead.concat([
          data.headers[field.column],
          field.action,
          field.keptValue,
          field.planned,
          field.from === -1 ? "" : others[field.from] + 2,
          field.from === -1 ? "" : idOf(others[field.from]),
          field.unread ? `${field.rule}: settled nothing, the date on ${plan.rowsInWords(field.unread.map(rowOf))} could not be read` : field.rule,
          field.conflict ? "Yes" : "No",
          field.others.map((other) => `row ${others[other.from] + 2}: ${other.value}`).join("; "),
          check,
        ]),
      );
    });
  });
  totals.rows = saved.length - 1;
  saveCsv(options.mergePlan, saved, session, options);
  return totals;
}

function audit(positional, options, io) {
  if (positional.length < 1) throw new UsageError("Usage: dedupe audit <file.csv> [more files]");
  if (positional.length > MAX_FILES) throw new UsageError(`audit takes at most ${MAX_FILES} files in one run.`);
  const printAs = printFormat(options);
  const allowed = failOverOf(options);
  topOf(options);
  const mapWanted = wantsMergeMap(options);
  if (mapWanted && positional.length > 1) {
    throw new UsageError("--merge-map works on one file at a time, because records are merged within one list in your CRM.");
  }
  const planWanted = options.mergePlan !== undefined;
  if (planWanted && positional.length > 1) {
    throw new UsageError("--merge-plan works on one file at a time, because records are merged within one list in your CRM.");
  }
  if (options.prefer !== undefined && !planWanted) {
    throw new UsageError("--prefer on audit needs --merge-plan. A keep rule chooses a value when records are merged, and audit only plans a merge when asked to.");
  }
  // The baseline is read first, so a file that cannot be used stops the run early.
  const loadedBaseline = loadBaseline(options, io, positional.length);
  const found = analyse(positional, options, io);
  // Compared with part of an export, the groups in the rest would be counted
  // as resolved, and a group cut in two would look new.
  if (loadedBaseline && loadedBaseline.read) {
    found.sources.forEach((data) => {
      if (!data.truncated) return;
      throw new UsageError(
        `${data.shown} has more than ${count(data.maxRows)} records, so a comparison with the baseline would count groups in the rest as resolved. Raise --max-rows to read the whole file.`,
      );
    });
  }
  // With --baseline, only the new groups are left in the result from here on.
  const compared = compareBaseline(found, loadedBaseline);
  found.baseline = compared && compared.read ? compared : null;
  const { sources, several, rows, result, keeper, sourceOf, where, decisions, ignored } = found;
  const stats = result.stats;
  const rowNumber = (index) => index - sourceOf(index).offset + 2;
  const by = breakdownBy(found, options);
  const picked = pickGroups(result.groups, options);
  const format = reportFormat(options);
  // The keep rules of --prefer and of the settings file, for the plan only.
  const planRules = planWanted ? keepRules(found.data, options) : null;
  checkOutputs([options.out, options.report, options.mergeMap, options.mergePlan, options.writeBaseline], io, options);
  if (options.writeBaseline !== undefined) {
    // A baseline from part of an export would make the rest look new next time.
    sources.forEach((data) => refusePartial(data, "the baseline"));
    const text = baseline.serialize(compared.toSave, keyedBy(options), sources.length);
    if (Buffer.byteLength(text, "utf8") > baseline.MAX_BASELINE_BYTES) {
      throw new UsageError("There are too many groups for a baseline file. The limit is 64 MB. Nothing was written.");
    }
    compared.text = text;
  }

  const jsonl = printAs === "jsonl";
  if (options.out && jsonl) {
    // The groups file as JSON Lines: one group on each line, every group.
    saveFile(options.out, result.groups.map((group, index) => jsonLine(groupObject(found, group, index + 1)) + "\n").join(""), io, options);
  } else if (options.out) {
    // With several files the saved columns are every column of every file.
    const columns = [];
    const columnAt = new Map();
    const placeIn = sources.map((data) =>
      data.headers.map((header) => {
        const key = several ? header.trim().toLowerCase() : String(columns.length);
        if (!columnAt.has(key)) {
          columnAt.set(key, columns.length);
          columns.push(header);
        }
        return columnAt.get(key);
      }),
    );
    const cells = (index) => {
      if (!several) return rows[index];
      const place = placeIn[sources.indexOf(sourceOf(index))];
      const out = columns.map(() => "");
      rows[index].forEach((cell, column) => {
        out[place[column]] = cell;
      });
      return out;
    };
    const lead = ["Group", "Match", "Why", "Suggested action"].concat(several ? ["File"] : [], ["Row in file", "Group key", "Decision"]);
    // The last column is for the reviewer: the record to keep, for "apply".
    const saved = [lead.concat(columns, [keys.KEEP_RECORD])];
    let number = 0;
    const add = (group, decided) => {
      number++;
      group.members.forEach((member) => {
        const action = member === group.keeper ? "Keep" : `Merge into ${where(group.keeper)}`;
        saved.push(
          [
            number,
            decided ? "Marked not a duplicate" : matchLabel(group),
            why(group.reasons),
            decided ? "None" : (group.confidence === "strong" ? "" : "Review first: ") + action,
          ].concat(several ? [sourceOf(member).name] : [], [rowNumber(member), group.key, decided ? "not a duplicate" : ""], cells(member), [""]),
        );
      });
    };
    result.groups.forEach((group) => add(group, false));
    // Groups already decided are carried over, so the saved file can be the
    // decisions file for the next run.
    if (decisions) decisions.skipped.forEach((group) => add(group, true));
    saveCsv(options.out, saved, io, options);
  }

  if (format) saveFile(options.report, report.render(auditReport(found, by, options), format), io, options);
  // On audit the map holds every group. Its Match column says which need review.
  const map = mapWanted ? saveMergeMap(found, result.groups, io, options) : null;
  const planned = planWanted ? saveMergePlan(found, result.groups, planRules, io, options) : null;
  if (options.writeBaseline !== undefined) {
    saveFile(options.writeBaseline, compared.text, io, options);
    compared.saved = {
      out: options.writeBaseline,
      groups: new Set(compared.toSave).size,
      keyedBy: keyedBy(options),
      members: baseline.membersRule(sources.length),
      sources: sources.length,
    };
  }
  const base = found.baseline;

  if (options.json) {
    const data = sources[0];
    const place = (index) => (several ? { file: sourceOf(index).file, row: rowNumber(index) } : rowNumber(index));
    io.out(
      JSON.stringify(
        {
          file: several ? undefined : data.file,
          sheet: several || data.sheet === null ? undefined : data.sheet,
          files: several
            ? sources.map((source) => ({
                file: source.file,
                sheet: source.sheet === null ? undefined : source.sheet,
                records: source.rows.length,
                truncated: source.truncated,
                matchedOn: Object.fromEntries(source.used.map((signal) => [signal, source.headers[source.mapping[signal]]])),
              }))
            : undefined,
          records: stats.records,
          truncated: sources.some((source) => source.truncated),
          matchedOn: several ? undefined : Object.fromEntries(data.used.map((signal) => [signal, data.headers[data.mapping[signal]]])),
          keepRule: keeper.rule,
          groups: stats.groups,
          strongGroups: stats.strongGroups,
          reviewGroups: stats.groups - stats.strongGroups,
          recordsInGroups: stats.recordsInGroups,
          extraRecords: stats.extraRecords,
          shareAffected: Number(stats.shareAffected.toFixed(2)),
          skippedByDecision: decisions ? decisions.skipped.length : 0,
          idsNotUsed: options.id === undefined ? undefined : found.idsNotUsed,
          failOver: allowed === null ? undefined : { percent: allowed, over: isOver(stats, allowed) },
          baseline: base
            ? {
                file: base.read.file,
                keyedBy: base.read.keyedBy,
                members: base.read.members,
                sources: base.read.sources,
                groupsInBaseline: base.counts.inBaseline,
                newGroups: base.counts.fresh,
                knownGroups: base.counts.known,
                resolvedGroups: base.counts.resolved,
              }
            : undefined,
          baselineSaved: compared && compared.saved ? compared.saved : undefined,
          tooCommon: result.tooCommon,
          ignoreValues: ignored ? ignored.summary() : undefined,
          by: by || undefined,
          mergeMap: map ? Object.assign({ out: options.mergeMap }, map) : undefined,
          mergePlan: planned ? Object.assign({ out: options.mergePlan }, planned) : undefined,
          top:
            picked.top === null
              ? undefined
              : { asked: picked.top, shown: picked.shown.length, leftOutGroups: picked.leftOut, leftOutRecords: picked.leftOutRecords },
          duplicateGroups: (picked.top === null ? result.groups : picked.shown.map((entry) => entry.group)).map((group) => ({
            key: group.key,
            confidence: group.confidence,
            reasons: group.reasons,
            rows: group.members.map(place),
            keepRow: place(group.keeper),
          })),
        },
        null,
        2,
      ),
    );
  } else if (printAs === "markdown") {
    // Only the report is printed, so it can be pasted as it is.
    printMarkdown(auditReport(found, by, options), io);
  } else if (jsonl && !options.out) {
    // Only the groups are printed, one on each line, for the next program.
    // Every group, or the largest ones with --top.
    (picked.top === null ? result.groups.map((group, index) => ({ group, number: index + 1 })) : picked.shown).forEach(({ group, number }) => {
      io.out(jsonLine(groupObject(found, group, number)));
    });
  } else {
    if (several) {
      io.out(`Files: ${count(sources.length)}`);
      sources.forEach((data) => {
        io.out(`  ${data.shown} (${plural(data.rows.length, "record", "records")})`);
        io.out(`    Matching on: ${describeMapping(data.headers, data.used, data.mapping)}`);
        if (data.truncated) io.out(`    ${truncatedNote(data)}`);
      });
      io.out(`Records: ${count(stats.records)}`);
      io.out('The files are read as one list. In each group, "keep" marks the record that would stay if they were one file.');
    } else {
      const data = sources[0];
      io.out(`File: ${data.shown}`);
      io.out(`Records: ${count(stats.records)}`);
      io.out(`Matching on: ${describeMapping(data.headers, data.used, data.mapping)}`);
      if (data.truncated) io.out(truncatedNote(data));
    }
    io.out("");
    if (stats.groups === 0) {
      io.out(base ? "No new duplicates found." : "No duplicates found.");
    } else {
      io.out(
        `${base ? "New duplicate groups" : "Duplicate groups"}: ${count(stats.groups)} (${count(stats.strongGroups)} strong, ${count(stats.groups - stats.strongGroups)} to review)`,
      );
      io.out(`Records in a group: ${count(stats.recordsInGroups)} (${stats.shareAffected.toFixed(1)}% of ${several ? "all records" : "the file"})`);
      io.out(`Extra records if every group were merged: ${count(stats.extraRecords)}`);
    }
    if (base) io.out(baselineNote(base));
    if (allowed !== null) io.out(failOverNote(stats, allowed, base !== null));
    if (decisions) io.out(decisionsNote(decisions));
    if (ignored) io.out(ignoredNote(ignored));
    if (found.idsNotUsed > 0) io.out(idsNotUsedNote(found.idsNotUsed));
    const width = several ? largestOf(picked.shown, ({ group }) => largestOf(group.members, (member) => where(member).length, 0), 0) : 11;
    picked.shown.forEach(({ group, number }) => {
      io.out("");
      io.out(`Group ${number}. ${matchLabel(group)}. ${plural(group.members.length, "record", "records")}`);
      io.out(`  Why: ${show(why(group.reasons), 200)}`);
      group.members.forEach((member) => {
        const action = member === group.keeper ? "keep " : "merge";
        const data = sourceOf(member);
        io.out(`  ${where(member).padEnd(width)} ${action}  ${rowLabel(rows[member], data.mapping, data.used)}`);
      });
    });
    if (picked.top !== null && picked.total > 0) {
      io.out("");
      io.out(topNote(picked) + (picked.leftOut > 0 ? " Use --out to save them all." : ""));
    } else if (picked.total > picked.shown.length) {
      io.out("");
      io.out(`Showing ${count(picked.shown.length)} of ${count(picked.total)} groups. Use --limit for more, or --out to save them all.`);
    }
    if (by) {
      io.out("");
      io.out(`Duplicates by ${show(by.column, 40)}`);
      const top = by.values.slice(0, BY_LIMIT);
      const width = largestOf(top, (entry) => show(entry.value, 32).length, 5);
      io.out(`  ${"Value".padEnd(width)}  ${"Records".padStart(9)}  ${"In a group".padStart(10)}  ${"Share".padStart(6)}`);
      top.forEach((entry) => {
        io.out(
          `  ${show(entry.value, 32).padEnd(width)}  ${count(entry.records).padStart(9)}  ${count(entry.inGroups).padStart(10)}  ${(entry.share.toFixed(1) + "%").padStart(6)}`,
        );
      });
      if (by.values.length > BY_LIMIT) io.out(`  And ${plural(by.values.length - BY_LIMIT, "more value", "more values")}. Use --json to get them all.`);
      if (by.notCounted > 0) io.out(`  ${plural(by.notCounted, "record is", "records are")} in a file without that column and not counted here.`);
    }
    result.tooCommon.forEach((entry) => {
      io.out("");
      io.out(
        `Ignored as too common: ${entry.label.toLowerCase()} "${show(entry.value, 60)}" is on ${count(entry.count)} records. ${
          entry.count > MAX_SHARED_LIMIT
            ? `That is more than --max-shared can be (${count(MAX_SHARED_LIMIT)}), so it cannot link records.`
            : `Set --max-shared to ${count(entry.count)} or more to include it.`
        }`,
      );
    });
    if (options.out) {
      io.out("");
      io.out(
        `Saved every ${base ? "new group" : "group"} to ${show(options.out, 200)}${jsonl ? ", one JSON object on each line" : ""}.${base ? " Groups in the baseline are not in it." : ""}`,
      );
      if (!jsonl) io.out('To skip a group next time, type "not a duplicate" in its Decision column and pass the file back with --decisions.');
    }
    if (format) {
      io.out("");
      io.out(`Saved the report to ${show(options.report, 200)}.`);
    }
    if (map) {
      io.out("");
      io.out(`Saved the merge map to ${show(options.mergeMap, 200)}: ${plural(map.rows, "row", "rows")}, one for each record that would be merged away.`);
      if (map.reviewRows > 0) {
        io.out(`${plural(map.reviewRows, "row is", "rows are")} from groups that need review. Read the Match column before you merge anything.`);
      }
      if (mergeMapLeftOut(map)) io.out(mergeMapLeftOut(map));
      if (base) io.out("Groups in the baseline are not in the merge map.");
    }
    if (planned) {
      io.out("");
      io.out(
        `Saved the merge plan to ${show(options.mergePlan, 200)}: ${plural(planned.groups, "group", "groups")}, ${plural(planned.fills, "empty cell", "empty cells")} to fill on kept records, ${plural(planned.conflicts, "conflict", "conflicts")} to settle by hand${planned.replaced > 0 ? `, ${plural(planned.replaced, "value", "values")} replaced by a keep rule` : ""}.`,
      );
      if (planned.rulesNotSettled > 0) {
        io.out(`${plural(planned.rulesNotSettled, "keep rule", "keep rules")} settled nothing because a date could not be read. The Rule column names the rows.`);
      }
      io.out("It is a plan. Nothing was merged, and the file you read was not changed.");
      if (base) io.out("Groups in the baseline are not in the merge plan.");
    }
    if (compared && compared.saved) {
      io.out("");
      io.out(
        `Saved the baseline to ${show(options.writeBaseline, 200)}: ${plural(compared.saved.groups, "group", "groups")}, each as a fingerprint. It holds no record values.`,
      );
      io.out(
        several
          ? "Pass it back with --baseline on a later run, with the same files in the same order and the same --id and matching options, to see only the new groups."
          : "Pass it back with --baseline on a later run, with the same --id and matching options, to see only the new groups.",
      );
    }
  }
  // Over the allowed share is the more exact answer, so it wins over code 1.
  if (isOver(stats, allowed)) return 3;
  return options.failOnDuplicates && stats.groups > 0 ? 1 : 0;
}

function check(positional, options, io) {
  if (positional.length !== 2) throw new UsageError("Usage: dedupe check <crm.csv> <new.csv>");
  if (options.newOnly && !options.out) throw new UsageError("--new-only needs --out.");
  const base = loadCsv(positional[0], options, io);
  const incoming = loadCsv(positional[1], options, io);
  // A list of rows that are safe to import is only right when both files were read in full.
  if (options.out && options.newOnly) {
    refusePartial(base, "the list of new rows");
    refusePartial(incoming, "the list of new rows");
  }
  const baseMap = buildMapping(base.headers, options, true);
  const incomingMap = buildMapping(incoming.headers, options, true);
  // A column named on the command line has to exist in at least one of the two files.
  const nowhere = baseMap.missing.filter((name) => incomingMap.missing.includes(name));
  if (nowhere.length > 0) throw new UsageError(`No column called "${show(nowhere[0], 60)}" in either file.`);

  const ignored = loadIgnoreValues(options, io);
  const result = match.crossCheck(
    toRecords(base.rows, baseMap.mapping),
    toRecords(incoming.rows, incomingMap.mapping),
    matchOptions(options, ignored),
  );
  const stats = result.stats;

  if (options.out) {
    let rows;
    if (options.newOnly) {
      rows = [incoming.headers].concat(incoming.rows.filter((row, index) => !result.rows[index].matched));
    } else {
      rows = [["Status", "Matches row in first file", "Why"].concat(incoming.headers)];
      result.rows.forEach((entry, index) => {
        rows.push(
          [entry.matched ? "Already in your file" : "New", entry.matched ? entry.baseIndex + 2 : "", why(entry.reasons)].concat(
            incoming.rows[index],
          ),
        );
      });
    }
    saveCsv(options.out, rows, io, options);
  }

  if (options.json) {
    io.out(
      JSON.stringify(
        {
          crmFile: base.file,
          newFile: incoming.file,
          truncated: { crmFile: base.truncated, newFile: incoming.truncated },
          incoming: stats.incoming,
          alreadyInCrm: stats.matched,
          new: stats.fresh,
          shareAlreadyInCrm: Number(stats.shareMatched.toFixed(2)),
          ignoreValues: ignored ? ignored.summary() : undefined,
          rows: result.rows.map((entry, index) => ({
            row: index + 2,
            status: entry.matched ? "already in CRM file" : "new",
            matchesCrmRow: entry.matched ? entry.baseIndex + 2 : null,
            reasons: entry.reasons,
          })),
        },
        null,
        2,
      ),
    );
  } else {
    io.out(`CRM file: ${show(base.file, 200)} (${plural(base.rows.length, "record", "records")})`);
    io.out(`  Matching on: ${describeMapping(base.headers, baseMap.used, baseMap.mapping)}`);
    io.out(`New list: ${show(incoming.file, 200)} (${plural(incoming.rows.length, "record", "records")})`);
    io.out(`  Matching on: ${describeMapping(incoming.headers, incomingMap.used, incomingMap.mapping)}`);
    [base, incoming].forEach((data) => {
      if (data.truncated) io.out(truncatedNote(data));
    });
    io.out("");
    io.out(`Already in the CRM file: ${count(stats.matched)} (${stats.shareMatched.toFixed(1)}%)`);
    io.out(`New: ${count(stats.fresh)}`);
    if (ignored) io.out(ignoredNote(ignored));
    const limit = limitOf(options);
    const matched = result.rows.map((entry, index) => ({ entry, index })).filter((item) => item.entry.matched);
    matched.slice(0, limit).forEach((item, position) => {
      if (position === 0) io.out("");
      io.out(
        `  row ${String(item.index + 2).padEnd(7)} matches CRM row ${item.entry.baseIndex + 2}  ${rowLabel(incoming.rows[item.index], incomingMap.mapping, incomingMap.used)}`,
      );
      io.out(`              ${show(why(item.entry.reasons), 200)}`);
    });
    if (matched.length > limit) {
      io.out("");
      io.out(`Showing ${count(limit)} of ${count(matched.length)} matches. Use --limit for more, or --out to save the full list.`);
    }
    if (options.out) {
      io.out("");
      io.out(`Saved ${options.newOnly ? "the new rows" : "the checked list"} to ${show(options.out, 200)}.`);
    }
  }
  return options.failOnDuplicates && stats.matched > 0 ? 1 : 0;
}

// What clean and apply share. Takes the rows of the groups in "acted" out of
// the file, keeping one record per group, and saves the cleaned copy, the
// removed rows and the merge map. keep: the keep rules, or null.
// Every output has been checked before this is called.
function saveCleaned(found, acted, keep, mapWanted, options, io) {
  const { data, keeper } = found;
  const mapping = data.mapping;
  const removed = new Set();
  acted.forEach((group) => {
    group.members.forEach((member) => {
      if (member !== group.keeper) removed.add(member);
    });
  });
  // With --merge, the kept record takes values from the rows it replaces.
  const mergedRows = new Map();
  const mergeNotes = new Map();
  let cellsFilled = 0;
  let conflictCells = 0;
  const conflictsByColumn = new Map();
  if (options.merge) {
    const mergeOptions = mergeRules(mapping, keeper, data.idColumn);
    if (keep) Object.assign(mergeOptions, { prefer: keep.rules, dateColumn: keep.dateColumn });
    acted.forEach((group) => {
      const others = group.members.filter((member) => removed.has(member));
      if (others.length === 0) return;
      // Members are in file order. keptAt puts the kept row in its place among them.
      mergeOptions.keptAt = others.filter((member) => member < group.keeper).length;
      const merged = merge.mergeRows(data.rows[group.keeper], others.map((member) => data.rows[member]), mergeOptions);
      // The row in the file of a row of the group, the kept one being -1.
      const rowOfFrom = (from) => (from === -1 ? group.keeper : others[from]) + 2;
      mergedRows.set(group.keeper, merged.row);
      cellsFilled += merged.filled.length;
      conflictCells += merge.conflictedCells(merged.conflicts);
      new Set(merged.conflicts.map((conflict) => conflict.column)).forEach((column) => {
        conflictsByColumn.set(column, (conflictsByColumn.get(column) || 0) + 1);
      });
      others.forEach((member, from) => {
        mergeNotes.set(member, {
          copied: merged.filled.filter((cell) => cell.from === from).map((cell) => data.headers[cell.column]).join("; "),
          conflicts: merged.conflicts
            .filter((conflict) => conflict.from === from)
            .map((conflict) => `${data.headers[conflict.column]}: kept "${conflict.kept}", this row has "${conflict.other}"`)
            .join("; "),
          // Which rule chose a value this row gave, or chose another value over this row's.
          rules: merged.settled
            .map((choice) => {
              const header = data.headers[choice.column];
              if (choice.from === from) return `${header}: this row's value was taken (${choice.rule})`;
              const own = String(data.rows[member][choice.column]).trim();
              if (mergeOptions.isEmpty(own) || own === choice.value || mergeOptions.same(choice.column, own, choice.value)) return "";
              return `${header}: "${choice.value}" was chosen (${choice.rule})`;
            })
            .concat(merged.unread.map((entry) => `${data.headers[entry.column]}: ${entry.rule} settled nothing, the date on ${plan.rowsInWords(entry.from.map(rowOfFrom))} could not be read`))
            .filter((note) => note !== "")
            .join("; "),
        });
      });
      merged.unread.forEach((entry) => {
        const column = keep.columns.find((candidate) => candidate.column === entry.column);
        column.unreadGroups++;
        entry.from.forEach((from) => column.unreadRows.push(rowOfFrom(from)));
      });
      merged.settled.forEach((choice) => {
        if (choice.replaced !== "") keep.columns.find((entry) => entry.column === choice.column).replaced++;
      });
    });
  }
  const conflictColumns = Array.from(conflictsByColumn, ([column, cells]) => ({ column: data.headers[column], cells })).sort(
    (a, b) => b.cells - a.cells,
  );

  const kept = [];
  data.rows.forEach((row, index) => {
    if (!removed.has(index)) kept.push(mergedRows.get(index) || row);
  });
  saveCsv(options.out, [data.headers].concat(kept), io, options);
  if (options.removed) {
    const extra = options.merge ? ["Copied to kept row", "Conflicts"].concat(keep ? ["Chosen by rule"] : []) : [];
    const rows = [["Row in file", "Kept row"].concat(extra, data.headers)];
    acted.forEach((group) => {
      group.members.forEach((member) => {
        if (!removed.has(member)) return;
        const notes = options.merge
          ? [mergeNotes.get(member).copied, mergeNotes.get(member).conflicts].concat(keep ? [mergeNotes.get(member).rules] : [])
          : [];
        rows.push([member + 2, group.keeper + 2].concat(notes, data.rows[member]));
      });
    });
    saveCsv(options.removed, rows, io, options);
  }
  // The map holds only the groups that were acted on, so it matches the cleaned copy.
  const map = mapWanted ? saveMergeMap(found, acted, io, options) : null;
  return { removed: removed.size, kept: kept.length, cellsFilled, conflictCells, conflictColumns, map };
}

// The part of the JSON result that clean and apply share.
function cleanedJson(found, saved, keep, options) {
  const { data, keeper } = found;
  return {
    removed: saved.removed,
    kept: saved.kept,
    keepRule: keeper.rule,
    merged: Boolean(options.merge),
    cellsFilled: options.merge ? saved.cellsFilled : null,
    conflicts: options.merge ? saved.conflictCells : null,
    conflictsByColumn: options.merge ? saved.conflictColumns : null,
    prefer: keep ? keep.columns.map((entry) => ({
          column: data.headers[entry.column],
          rule: entry.rule,
          replaced: entry.replaced,
          // Only when a newest or oldest rule settled nothing because some dates could not be read.
          dateNotRead: entry.unreadGroups > 0 ? { groups: entry.unreadGroups, rows: entry.unreadRows.slice().sort((a, b) => a - b) } : undefined,
        })) : undefined,
    out: options.out,
    removedOut: options.removed || null,
    mergeMap: saved.map ? Object.assign({ out: options.mergeMap }, saved.map) : undefined,
  };
}

// The printed lines about saved files that clean and apply share.
function printSaved(found, saved, options, io) {
  const { keeper } = found;
  const byRule = `the ${keeper.rule === "complete" ? "most complete" : keeper.rule} record`;
  // With apply, a reviewer may have named the record to keep in some groups.
  const picked = saved.keptByReview || 0;
  const kept =
    picked === 0
      ? `${byRule} in each group`
      : picked === saved.groups
        ? `the record named in the decisions file in ${picked === 1 ? "the group" : "each group"}`
        : `the record named in the decisions file in ${plural(picked, "group", "groups")} and ${byRule} in the ${saved.groups - picked === 1 ? "other" : `other ${count(saved.groups - picked)}`}`;
  io.out(`Removed: ${plural(saved.removed, "duplicate row", "duplicate rows")}, keeping ${kept}`);
  io.out(`Kept: ${plural(saved.kept, "record", "records")}, saved to ${show(options.out, 200)}`);
  if (options.removed) io.out(`Removed rows saved to ${show(options.removed, 200)}`);
  if (saved.map) {
    io.out(`Merge map: ${plural(saved.map.rows, "row", "rows")} saved to ${show(options.mergeMap, 200)}, one for each record to merge into the one that was kept`);
    if (mergeMapLeftOut(saved.map)) io.out(mergeMapLeftOut(saved.map));
  }
}

// The printed lines about filled cells, conflicts and keep rules.
function printMerged(found, saved, keep, options, io) {
  const { data } = found;
  if (!options.merge) {
    if (saved.removed > 0) {
      io.out("Rows were removed, not merged. Values that existed only on a removed row are not in the cleaned file. Add --merge to keep them.");
    }
    return;
  }
  io.out(`Filled: ${plural(saved.cellsFilled, "empty cell", "empty cells")} on kept records, from the rows they replaced`);
  if (saved.conflictCells === 0) {
    io.out("Conflicts: 0");
  } else {
    const top = saved.conflictColumns.slice(0, 5).map((entry) => `${show(entry.column, 40)} ${count(entry.cells)}`);
    if (saved.conflictColumns.length > 5) top.push(`${count(saved.conflictColumns.length - 5)} more columns`);
    io.out(
      `Conflicts: ${plural(saved.conflictCells, "cell", "cells")} where rows held different values. The kept record's value stayed. By column: ${top.join(", ")}`,
    );
    io.out(options.removed ? "Each conflict is listed in the removed rows file." : "Add --removed to save the rows that were removed, with each conflict listed.");
  }
  if (keep) {
    const replaced = keep.columns.reduce((sum, entry) => sum + entry.replaced, 0);
    io.out(
      `Keep rules: ${keep.columns.map((entry) => `${show(data.headers[entry.column], 40)} ${entry.rule}`).join(", ")}. ${plural(replaced, "cell", "cells")} on kept records took a different value from a replaced row.`,
    );
    keep.columns.forEach((entry) => {
      if (entry.unreadGroups === 0) return;
      const rows = entry.unreadRows.slice().sort((a, b) => a - b);
      io.out(
        `Keep rule ${show(data.headers[entry.column], 40)} ${entry.rule} settled nothing in ${plural(entry.unreadGroups, "group", "groups")}: the date on ${plan.rowsInWords(rows)} could not be read, so the ${entry.rule} record is not known. The kept value stays. Check this field by hand.`,
      );
    });
  }
}

const PREFER_NEEDS_MERGE = "--prefer needs --merge. A keep rule chooses a value when records are merged, and without --merge rows are only removed.";

function clean(positional, options, io) {
  if (positional.length > 1) {
    throw new UsageError(
      'clean works on one file at a time, because the cleaned copy has to match one export. Use "dedupe audit" with several files to see duplicates across them.',
    );
  }
  if (positional.length !== 1 || !options.out) throw new UsageError("Usage: dedupe clean <file.csv> --out <cleaned.csv>");
  if (options.prefer !== undefined && !options.merge) throw new UsageError(PREFER_NEEDS_MERGE);
  const mapWanted = wantsMergeMap(options);
  const found = analyse(positional, options, io);
  const { data, result, keeper, decisions } = found;
  refusePartial(data, "the cleaned copy");
  const keep = options.merge ? keepRules(data, options) : null;
  checkOutputs([options.out, options.removed, options.mergeMap], io, options);
  const acted = result.groups.filter((group) => group.confidence === "strong" || options.includePossible);
  const leftForReview = result.groups.length - acted.length;
  const saved = saveCleaned(found, acted, keep, mapWanted, options, io);

  if (options.json) {
    const shared = cleanedJson(found, saved, keep, options);
    io.out(
      JSON.stringify(
        {
          file: data.file,
          records: data.rows.length,
          removed: shared.removed,
          kept: shared.kept,
          keepRule: keeper.rule,
          groupsLeftForReview: leftForReview,
          skippedByDecision: decisions ? decisions.skipped.length : 0,
          ignoreValues: found.ignored ? found.ignored.summary() : undefined,
          merged: shared.merged,
          cellsFilled: shared.cellsFilled,
          conflicts: shared.conflicts,
          conflictsByColumn: shared.conflictsByColumn,
          prefer: shared.prefer,
          out: shared.out,
          removedOut: shared.removedOut,
          mergeMap: shared.mergeMap,
        },
        null,
        2,
      ),
    );
  } else {
    io.out(`File: ${data.shown} (${plural(data.rows.length, "record", "records")})`);
    if (data.truncated) io.out(truncatedNote(data));
    printSaved(found, saved, options, io);
    if (decisions) io.out(decisionsNote(decisions));
    if (found.ignored) io.out(ignoredNote(found.ignored));
    if (leftForReview > 0) {
      io.out(
        `Left alone: ${plural(leftForReview, "group that needs", "groups that need")} review. Run "dedupe audit" to see them, or add --include-possible to remove those too.`,
      );
    }
    printMerged(found, saved, keep, options, io);
  }
  return 0;
}

// Reads the reviewed file named with --decisions, for apply.
// dataHeaders: the column names of the export the decisions are for.
function loadReview(options, session, dataHeaders) {
  const data = loadCsv(options.decisions, options, session);
  refusePartial(data, "the decisions read from it");
  const read = keys.readReview(data.headers, data.rows, dataHeaders);
  if (!read.ok) throw new UsageError(`${data.shown}: ${read.message}`);
  return Object.assign({ file: data.file, shown: data.shown }, read);
}

// The record a reviewer named in the "Keep record" column for one group.
// typed: [{ value, line }], what was typed on the rows of the group.
// A value is "row 4", a row number, or a record ID from the --id column. It
// is only ever looked up among the records of the group itself, so it can
// never point at a record outside it.
// shown: what the reviewed file shows of each record, from keys.readReview,
// or null. A row number says where a record was when the groups file was
// saved. So a value that names a row is taken only where that row of the
// export still holds the record the reviewed file shows on it.
//   - Where the export's record has an ID that is used as one (identityOf
//     gives "id:..."), and the reviewed file shows an ID there that is not a
//     filler, the two IDs have to be the same.
//   - Else the record is known the way the matching knows it: by its matched
//     columns, cleaned. Those have to be the same, so a Zip that lost its
//     leading zero in a column that is not matched, or a date in another
//     form, does not matter.
//   - Where other records of the group have the same cleaned values, they
//     are told apart by the cells in which they differ from this one in the
//     export. Those cells have to be the same as text in the reviewed file.
// A reviewed file that lists rows and does not hold the export's columns
// cannot confirm a row, so a row typed there is refused.
// A record ID is looked up by itself, wherever its record sits now.
// identityOf(member): which record a row of the export is, from analyse.
// Returns { member } or { problem }.
function pickedKeeper(group, typed, data, shown, identityOf) {
  const rowOf = (member) => member + 2;
  const idOf = (member) => (data.idColumn >= 0 ? String(data.rows[member][data.idColumn]).trim() : "");
  const members = `Its records are on ${plan.rowsInWords(group.members.map(rowOf))}${
    data.idColumn >= 0 ? `, with the IDs ${group.members.slice(0, 6).map((member) => `"${show(idOf(member), 40)}"`).join(", ")}${group.members.length > 6 ? " and more" : ""}` : ""
  }.`;
  const cellOf = (value) => {
    const cell = value === null || value === undefined ? "" : String(value).trim();
    return plan.unguarded(cell, csv.safeCell).trim();
  };
  // The cleaned matched values of a record, given its cell in each column of the export.
  const cleaned = (cell) => match.identityOf(toRecords([data.headers.map((header, column) => cell(column))], data.mapping)[0]);
  // What is wrong with naming this member by its row, or "" when the row
  // still holds the record the reviewed file shows on it.
  const moved = (member) => {
    if (!shown) return "";
    const row = rowOf(member);
    const advice = `Name the record by its ID from the --id column, or save the groups file again with "dedupe audit --out" and review that.`;
    if (shown.columns === null) return `names row ${row}, and that file does not hold every column of the export by its name, so the record cannot be confirmed. ${advice}`;
    const lines = shown.rows.get(group.key);
    const line = lines ? lines.get(row) : undefined;
    if (line === undefined) return `names row ${row}, and that file does not show row ${row} in this group, so the record cannot be confirmed. ${advice}`;
    const then = (column) => cellOf(line[shown.columns[column]]);
    const now = (other) => (column) => cellOf(data.rows[other][column]);
    const sameRecord = () => {
      if (identityOf(member).startsWith("id:") && !match.isPlaceholder(then(data.idColumn))) return then(data.idColumn) === now(member)(data.idColumn);
      const values = cleaned(now(member));
      if (cleaned(then) !== values) return false;
      const twins = group.members.filter((other) => other !== member && !identityOf(other).startsWith("id:") && cleaned(now(other)) === values);
      return data.headers.every((header, column) => twins.every((twin) => now(twin)(column) === now(member)(column)) || then(column) === now(member)(column));
    };
    return sameRecord()
      ? ""
      : `names row ${row}, and row ${row} of the export does not match the record that file shows on row ${row}. The export may have changed or been sorted since the groups file was saved, or a spreadsheet program may have reformatted the groups file when it saved it. ${advice}`;
  };
  const chosen = new Set();
  for (let index = 0; index < typed.length; index++) {
    const said = `"${show(typed[index].value, 60)}", typed on row ${count(typed[index].line)} of that file,`;
    // A value from a spreadsheet may carry the leading ' that saved files give a formula-like cell.
    const forms = [typed[index].value].concat(typed[index].value.startsWith("'") ? [typed[index].value.slice(1).trim()] : []);
    const asRow = forms.map((form) => /^row\s+(\d+)$/i.exec(form)).find((found) => found);
    if (asRow) {
      const member = group.members.find((candidate) => rowOf(candidate) === Number(asRow[1]));
      if (member === undefined) return { problem: `${said} is not a row of the group. ${members}` };
      const wrong = moved(member);
      if (wrong !== "") return { problem: `${said} ${wrong}` };
      chosen.add(member);
      continue;
    }
    const byId = data.idColumn >= 0 ? group.members.filter((member) => idOf(member) !== "" && forms.includes(idOf(member))) : [];
    const byRow = group.members.filter((member) => forms.some((form) => /^\d+$/.test(form) && Number(form) === rowOf(member)));
    if (byId.length > 1) {
      return { problem: `${said} is the ID of ${count(byId.length)} records of the group, on ${plan.rowsInWords(byId.map(rowOf))}. Name the row, such as "row ${rowOf(byId[0])}".` };
    }
    if (byId.length === 1 && byRow.length === 1 && byId[0] !== byRow[0]) {
      return { problem: `${said} is the ID of the record on row ${rowOf(byId[0])} and also the number of row ${rowOf(byRow[0])}. Write "row ${rowOf(byId[0])}" or "row ${rowOf(byRow[0])}".` };
    }
    const member = byId.length === 1 ? byId[0] : byRow[0];
    if (member === undefined) {
      return {
        problem:
          `${said} is not a record of the group. ${members}` +
          (data.idColumn >= 0 || forms.some((form) => /^\d+$/.test(form)) ? "" : " To name a record by its ID, name the ID column with --id."),
      };
    }
    if (byId.length === 0) {
      const wrong = moved(member);
      if (wrong !== "") return { problem: `${said} ${wrong}` };
    }
    chosen.add(member);
  }
  if (chosen.size > 1) {
    return { problem: `the rows of the group name ${count(chosen.size)} different records to keep, on ${plan.rowsInWords(Array.from(chosen, rowOf).sort((a, b) => a - b))}. Name one.` };
  }
  return { member: Array.from(chosen)[0] };
}

// Writes the cleaned file from a reviewed decisions file, in one step. Only
// the groups a person marked "merge" are touched. A group marked "not a
// duplicate", a group with no decision, and a group the decisions file does
// not mention are all left as they are, and counted.
function apply(positional, options, io) {
  if (positional.length > 1) {
    throw new UsageError("apply works on one file at a time, because the cleaned copy has to match one export.");
  }
  if (options.plan !== undefined) return applyPlan(positional, options, io);
  if (positional.length !== 1 || !options.out || options.decisions === undefined) {
    throw new UsageError(
      "Usage: dedupe apply <file.csv> --decisions <decisions.csv> --out <cleaned.csv>, or dedupe apply <file.csv> --plan <merge-plan.csv> --out <merged.csv>",
    );
  }
  if (options.includePossible) {
    throw new UsageError('--include-possible does not work with "apply". apply acts on the groups marked "merge" in the decisions file, strong or not.');
  }
  if (options.prefer !== undefined && !options.merge) throw new UsageError(PREFER_NEEDS_MERGE);
  const mapWanted = wantsMergeMap(options);
  // null: the decisions are not a skip list here. They are read below.
  const found = analyse(positional, options, io, null);
  const { data, result } = found;
  refusePartial(data, "the cleaned copy");
  const review = loadReview(options, io, data.headers);
  const keep = options.merge ? keepRules(data, options) : null;

  // A decision reaches a group only through its key. Nothing is guessed: when
  // no key in the file belongs to a group, the file is for another export or
  // was saved with other options, and nothing is written.
  if (review.keys.size === 0) {
    throw new UsageError(`${review.shown} holds no group keys, so there is nothing to apply. Save a groups file with "dedupe audit --out".`);
  }
  const present = new Set(result.groups.map((group) => group.key));
  const matched = Array.from(review.keys).filter((key) => present.has(key)).length;
  const unmatched = review.keys.size - matched;
  if (matched === 0) {
    throw new UsageError(
      `None of the ${plural(review.keys.size, "group key", "group keys")} in ${review.shown} belong to a group in ${data.shown}: 0 matched, ${count(unmatched)} did not. Nothing was written. A group key comes from the records in the group, from --id and from the matching options. Use the export the decisions were made on, with the same --id and matching options.`,
    );
  }
  // The record to keep, where the reviewer named one in the "Keep record"
  // column. A value that is not a record of its group stops the run before
  // anything is written, whatever was decided for that group.
  const picks = new Map();
  const badPicks = [];
  result.groups.forEach((group) => {
    const typed = review.keepPicks.get(group.key);
    if (!typed) return;
    const picked = pickedKeeper(group, typed, data, review.seen, found.identityOf);
    if (picked.problem) badPicks.push(`Group key ${show(group.key, 40)}: ${picked.problem}`);
    else picks.set(group, picked.member);
  });
  if (badPicks.length > 0) {
    throw new UsageError(
      `The "${keys.KEEP_RECORD}" column of ${review.shown} names a record that cannot be kept, in ${plural(badPicks.length, "group", "groups")}. Nothing was written. ${badPicks.slice(0, 5).join(" ")}${
        badPicks.length > 5 ? ` And ${count(badPicks.length - 5)} more.` : ""
      } Type a row of the group, such as "row 4", or a record ID from the --id column, or leave the cell empty to go by --keep.`,
    );
  }
  checkOutputs([options.out, options.removed, options.mergeMap], io, options);

  const acted = [];
  let notDuplicate = 0;
  let undecided = 0;
  let notInFile = 0;
  let keepRowDiffers = 0;
  let keptByReview = 0;
  result.groups.forEach((group) => {
    const decision = review.decisions.get(group.key);
    if (decision === "merge") {
      acted.push(group);
      if (picks.has(group)) {
        // The reviewer chose. --keep is not asked for this group.
        group.keeper = picks.get(group);
        keptByReview++;
        return;
      }
      const reviewed = review.keepRows.get(group.key);
      if (reviewed !== undefined && reviewed !== group.keeper + 2) keepRowDiffers++;
    } else if (decision === "not") {
      notDuplicate++;
    } else {
      undecided++;
      if (!review.keys.has(group.key)) notInFile++;
    }
  });
  const saved = saveCleaned(found, acted, keep, mapWanted, options, io);
  saved.keptByReview = keptByReview;
  saved.groups = acted.length;

  if (options.json) {
    io.out(
      JSON.stringify(
        Object.assign(
          {
            file: data.file,
            decisions: review.file,
            records: data.rows.length,
            decisionKeys: review.keys.size,
            keysMatched: matched,
            keysNotMatched: unmatched,
            groups: result.groups.length,
            groupsMerged: acted.length,
            groupsNotADuplicate: notDuplicate,
            groupsUndecided: undecided,
            groupsNotInDecisions: notInFile,
            decisionsNotUnderstood: review.notUnderstood,
            keepRowDiffers,
            groupsKeptByReview: keptByReview,
            ignoreValues: found.ignored ? found.ignored.summary() : undefined,
          },
          cleanedJson(found, saved, keep, options),
        ),
        null,
        2,
      ),
    );
    return 0;
  }
  io.out(`File: ${data.shown} (${plural(data.rows.length, "record", "records")})`);
  if (data.truncated) io.out(truncatedNote(data));
  io.out(
    `Decisions: ${review.shown} (${plural(review.keys.size, "group key", "group keys")}: ${count(matched)} matched a group in the file, ${count(unmatched)} did not)`,
  );
  if (unmatched > 0) {
    io.out("  A key that did not match is for a group that is gone or has changed since the review. Any decision on it was not used.");
  }
  if (found.ignored) io.out(ignoredNote(found.ignored));
  io.out(`Merged: ${plural(acted.length, "group", "groups")} marked "merge"`);
  printSaved(found, saved, options, io);
  if (notDuplicate > 0) io.out(`Left alone: ${plural(notDuplicate, "group", "groups")} marked "not a duplicate"`);
  if (undecided > 0) {
    io.out(
      `Left alone: ${plural(undecided, "undecided group", "undecided groups")}${notInFile > 0 ? `, ${count(notInFile)} of them not in the decisions file` : ""}. Type "merge" or "not a duplicate" in the Decision column to settle ${undecided === 1 ? "it" : "them"}.`,
    );
  }
  if (review.notUnderstood > 0) {
    io.out(
      `${plural(review.notUnderstood, "decision was", "decisions were")} not understood and decided nothing. Type "merge" or "not a duplicate".`,
    );
  }
  if (keepRowDiffers > 0) {
    io.out(
      `In ${plural(keepRowDiffers, "merged group", "merged groups")} the record kept is on another row than the decisions file shows. If the export has not changed since the review, use the same --keep rule as then.`,
    );
  }
  if (acted.length === 0) io.out('No group is marked "merge", so the saved copy holds every record.');
  printMerged(found, saved, keep, options, io);
  return 0;
}

// Writes the merged file from a merge plan that a person has edited: the
// planned values changed, the conflicts settled. No matching is run. The plan
// says which row is kept, which rows go into it, and what each listed cell of
// the kept record holds afterwards. Each group is applied only where its
// "Check" still fits the rows of the file, and when one group does not fit,
// nothing is written. It writes the files it is told to and nothing else.
function applyPlan(positional, options, io) {
  if (positional.length !== 1 || !options.out) throw new UsageError("Usage: dedupe apply <file.csv> --plan <merge-plan.csv> --out <merged.csv>");
  if (options.decisions !== undefined) {
    throw new UsageError("--plan and --decisions are two ways to say what to merge. Use one of them.");
  }
  if (options.merge || options.prefer !== undefined || options.includePossible) {
    throw new UsageError(
      `${options.merge ? "--merge" : options.prefer !== undefined ? "--prefer" : "--include-possible"} does not work with --plan. The plan already says which rows are merged and what each cell takes.`,
    );
  }
  if (options.plan === "-") throw new UsageError("--plan needs a file name. It cannot be read from standard input.");
  const mapWanted = wantsMergeMap(options);
  const data = loadCsv(positional[0], options, io);
  refusePartial(data, "the merged copy");
  data.idColumn = columnInEach([data], options.id, "--id")[0];
  const file = loadCsv(options.plan, options, io);
  refusePartial(file, "the plan read from it");
  const read = plan.readPlan(file.headers, file.rows);
  if (!read.ok) throw new UsageError(`${file.shown} ${show(read.message, 600)}`);
  const { headers, rows } = data;
  const lastRow = rows.length + 1;

  // Does every group still fit the file? A group fits when its rows are in
  // the file and hold what they held when the plan was made.
  const misfits = [];
  read.groups.forEach((group) => {
    const members = [group.keepRow].concat(group.mergeRows);
    const where = `The group on row ${count(group.line)} of the plan (keep row ${group.keepRow}, merge ${plan.rowsInWords(group.mergeRows)})`;
    if (members.some((row) => row > lastRow)) misfits.push(`${where} names a row the file does not have. Its records are on rows 2 to ${count(lastRow)}.`);
    else if (plan.checkOf(headers, group.keepRow, group.mergeRows, (row) => rows[row - 2]) !== group.check) misfits.push(`${where} no longer fits.`);
  });
  if (misfits.length > 0) {
    throw new UsageError(
      `${file.shown} does not fit ${data.shown} in ${misfits.length === read.groups.length ? (misfits.length === 1 ? "its only group" : `any of its ${count(misfits.length)} groups`) : `${count(misfits.length)} of its ${count(read.groups.length)} groups`}. Nothing was written. ${misfits.slice(0, 3).join(" ")}${
        misfits.length > 3 ? ` And ${count(misfits.length - 3)} more.` : ""
      } A group fits when its "Check" was made from the rows the file holds now: the same rows, in the same places, with the same values and column names. It stops fitting when a record was edited, rows were added, removed or sorted, the plan is for another file, or "Keep row", "Merge rows" or "Check" was changed in the plan. Save a new plan from this file with "dedupe audit --merge-plan" and edit that.`,
    );
  }

  // What each kept record takes. A planned value is written as typed. Where
  // it is still the value of the kept record, the cell is left as it is, and
  // where it is still the value of the row it was planned from, that row's
  // cell is taken as it is, so a plan nobody edited gives what "clean
  // --merge" gives.
  const columnOf = (field) => {
    const names = [field, plan.unguarded(field, csv.safeCell)];
    for (let index = 0; index < names.length; index++) {
      const exact = headers.indexOf(names[index]);
      if (exact !== -1) return exact;
      const loose = headers.findIndex((header) => header.trim().toLowerCase() === names[index].toLowerCase());
      if (loose !== -1) return loose;
    }
    return -1;
  };
  const mergedRows = new Map();
  const removed = new Map();
  const typed = [];
  const totals = { fields: 0, filled: 0, replaced: 0, typed: 0, conflictsLeft: 0 };
  read.groups.forEach((group) => {
    const kept = rows[group.keepRow - 2];
    const row = kept.slice();
    const seen = new Map();
    group.fields.forEach((entry) => {
      const refuse = (why) => new UsageError(`${file.shown}, row ${count(entry.line)}: ${why} Nothing was written.`);
      const column = columnOf(entry.field);
      if (column === -1) {
        throw refuse(`there is no column called "${show(entry.field, 60)}" in ${data.shown}. The columns are: ${headers.map((header) => show(header, 40)).join(", ")}.`);
      }
      if (column === data.idColumn) throw refuse("the plan changes the --id column. A record ID is never copied from one record to another or typed over.");
      const planned = plan.unguarded(entry.planned, csv.safeCell);
      if (seen.has(column)) {
        if (seen.get(column).planned === planned) return;
        throw refuse(`the column ${show(headers[column], 60)} of the kept record on row ${group.keepRow} is planned twice, with two different values. The other is on row ${count(seen.get(column).line)} of the plan.`);
      }
      seen.set(column, { planned, line: entry.line });
      totals.fields++;
      let fromRow = 0;
      if (entry.fromRow !== "") {
        fromRow = /^\d+$/.test(entry.fromRow) ? Number(entry.fromRow) : 0;
        if (!group.mergeRows.includes(fromRow)) {
          throw refuse(`"From row" holds "${show(entry.fromRow, 40)}", which is not one of the rows merged in this group (${plan.rowsInWords(group.mergeRows)}).`);
        }
      }
      const current = String(kept[column]).trim();
      const isValue = (text) => entry.planned === text || planned === text;
      if (isValue(current)) {
        if (entry.conflict) totals.conflictsLeft++;
        return;
      }
      if (fromRow > 0 && isValue(String(rows[fromRow - 2][column]).trim())) {
        row[column] = rows[fromRow - 2][column];
        if (match.isPlaceholder(current)) totals.filled++;
        else totals.replaced++;
        return;
      }
      row[column] = planned;
      totals.typed++;
      typed.push({ row: group.keepRow, field: headers[column], before: current, now: planned });
    });
    mergedRows.set(group.keepRow - 2, row);
    group.mergeRows.forEach((member) => removed.set(member - 2, group.keepRow));
  });

  checkOutputs([options.out, options.removed, options.mergeMap], io, options);
  const kept = [];
  rows.forEach((row, index) => {
    if (!removed.has(index)) kept.push(mergedRows.get(index) || row);
  });
  saveCsv(options.out, [headers].concat(kept), io, options);
  if (options.removed) {
    const saved = [["Row in file", "Kept row"].concat(headers)];
    read.groups.forEach((group) => {
      group.mergeRows
        .slice()
        .sort((a, b) => a - b)
        .forEach((member) => saved.push([member, group.keepRow].concat(rows[member - 2])));
    });
    saveCsv(options.removed, saved, io, options);
  }
  // The map names the same merges as the plan, by record ID.
  const map = mapWanted
    ? saveMergeMap(
        { data, rows },
        read.groups.map((group) => ({
          members: [group.keepRow].concat(group.mergeRows).map((row) => row - 2).sort((a, b) => a - b),
          keeper: group.keepRow - 2,
          key: group.key,
          confidence: group.match.toLowerCase() === "strong match" ? "strong" : "review",
        })),
        io,
        options,
      )
    : null;
  const changed = totals.filled + totals.replaced + totals.typed;

  if (options.json) {
    io.out(
      JSON.stringify(
        {
          file: data.file,
          plan: file.file,
          records: rows.length,
          groups: read.groups.length,
          planRows: file.rows.length,
          removed: removed.size,
          kept: kept.length,
          cellsChanged: changed,
          cellsFilled: totals.filled,
          cellsReplaced: totals.replaced,
          cellsTyped: totals.typed,
          conflictsLeftAsKept: totals.conflictsLeft,
          typed,
          out: options.out,
          removedOut: options.removed || null,
          mergeMap: map ? Object.assign({ out: options.mergeMap }, map) : undefined,
        },
        null,
        2,
      ),
    );
    return 0;
  }
  io.out(`File: ${data.shown} (${plural(rows.length, "record", "records")})`);
  io.out(`Plan: ${file.shown} (${plural(read.groups.length, "group", "groups")} on ${plural(file.rows.length, "row", "rows")}). Every group still fits the file.`);
  io.out(`Merged: ${plural(read.groups.length, "group", "groups")}, as the plan says. No matching was run.`);
  io.out(`Removed: ${plural(removed.size, "row", "rows")} that the plan merges into a kept record`);
  io.out(`Kept: ${plural(kept.length, "record", "records")}, saved to ${show(options.out, 200)}`);
  if (options.removed) io.out(`Removed rows saved to ${show(options.removed, 200)}`);
  if (map) {
    io.out(`Merge map: ${plural(map.rows, "row", "rows")} saved to ${show(options.mergeMap, 200)}, one for each record to merge into the one that was kept`);
    if (mergeMapLeftOut(map)) io.out(mergeMapLeftOut(map));
  }
  io.out(
    `Changed: ${plural(changed, "cell", "cells")} on kept records. ${count(totals.filled)} empty filled from a merged row, ${count(totals.replaced)} replaced by a merged row's value, ${count(totals.typed)} typed into the plan.`,
  );
  if (typed.length > 0) {
    const limit = limitOf(options);
    io.out("Typed into the plan");
    typed.slice(0, limit).forEach((entry) => {
      io.out(`  row ${entry.row}  ${show(entry.field, 40)}: "${show(entry.before, 60)}" to "${show(entry.now, 60)}"`);
    });
    if (typed.length > limit) io.out(`  Showing ${count(limit)} of ${count(typed.length)}. Use --limit for more, or --json for all.`);
  }
  if (totals.conflictsLeft > 0) {
    io.out(`Conflicts: ${plural(totals.conflictsLeft, "cell", "cells")} marked "Yes" under "Conflict" kept the kept record's value, as the plan has it.`);
  }
  return 0;
}

function healthReport(positional, options, io) {
  if (positional.length !== 1) throw new UsageError("Usage: dedupe health <file.csv>");
  const printAs = printFormat(options);
  if (printAs === "jsonl") throw new UsageError('--format jsonl works with "audit". It prints one line for each duplicate group.');
  const data = loadCsv(positional[0], options, io);
  let mapping = {};
  try {
    mapping = buildMapping(data.headers, options, false).mapping;
  } catch (error) {
    // A file with no matching columns can still be measured.
    if (!(error instanceof UsageError) || SIGNALS.some((signal) => options[signal] !== undefined)) throw error;
  }
  const columns = health.profile(data.headers, data.rows, mapping);
  if (options.json) {
    io.out(JSON.stringify({ file: data.file, records: data.rows.length, truncated: data.truncated, columns }, null, 2));
    return 0;
  }
  const problemsOf = (column) => (column.problemLabel ? (column.problems > 0 ? `${count(column.problems)} ${column.problemLabel}` : "none") : "");
  if (printAs === "markdown") {
    printMarkdown(
      {
        title: "Column health",
        lines: [`File: ${data.shown} (${plural(data.rows.length, "record", "records")})`].concat(data.truncated ? [truncatedNote(data)] : []),
        sections: [
          {
            heading: "Columns",
            level: 2,
            lines: [
              '"Filled" is the share of records with a real value. "Fillers" are values such as N/A, unknown or test that stand in for nothing.',
            ],
            table: {
              headers: ["Column", "Filled", "Empty", "Fillers", "Problems"],
              numbers: [false, true, true, true, false],
              rows: columns.map((column) => [
                show(column.header, 80),
                column.fillRate.toFixed(1) + "%",
                count(column.empty),
                count(column.placeholders),
                problemsOf(column),
              ]),
            },
          },
        ],
        footer: `Made on ${today()} by dedupe ${version}, on the machine that holds the export.`,
      },
      io,
    );
    return 0;
  }
  io.out(`File: ${data.shown} (${plural(data.rows.length, "record", "records")})`);
  if (data.truncated) io.out(truncatedNote(data));
  io.out("");
  const width = Math.min(32, largestOf(columns, (column) => show(column.header, 32).length, 6));
  io.out(`${"Column".padEnd(width)}  ${"Filled".padStart(7)}  ${"Empty".padStart(9)}  ${"Fillers".padStart(9)}  Problems`);
  columns.forEach((column) => {
    const problems = problemsOf(column);
    io.out(
      `${show(column.header, 32).padEnd(width)}  ${(column.fillRate.toFixed(1) + "%").padStart(7)}  ${count(column.empty).padStart(9)}  ${count(column.placeholders).padStart(9)}  ${problems}`.trimEnd(),
    );
  });
  io.out("");
  io.out('"Fillers" are values such as N/A, unknown or test that stand in for nothing.');
  return 0;
}

// What each kind of cleaned value is called when one record is explained.
const VALUE_NAMES = {
  email: "Email",
  website: "Website",
  phone: "Phone",
  name: "Name",
  person: "Person at a company",
  address: "Address",
  emailDomain: "Email domain",
};
// The kinds of value that make a tie strong when two of them agree.
const STRONG_KINDS = ["website", "phone", "name", "person", "address"];

// Explains one record: the group it is in, the rows it shares a value with,
// the cleaned values that matched, and whether each tie is strong by itself.
// It only reads and prints.
function explain(positional, options, io) {
  if (positional.length !== 1) {
    throw new UsageError("Usage: dedupe explain <file.csv> --row <n>, or dedupe explain <file.csv> --id <column> --record <value>");
  }
  if (options.out !== undefined || options.removed !== undefined) throw new UsageError("explain only prints. It does not save a file.");
  if ((options.row === undefined) === (options.record === undefined)) {
    throw new UsageError("explain needs one record to look at. Name it with --row <n>, or with --id <column> --record <value>, not both.");
  }
  if (options.record !== undefined && options.id === undefined) {
    throw new UsageError("--record needs --id <column>, the column the value is looked up in.");
  }
  if (options.row !== undefined && wholeNumber(options.row, "--row", 0) < 2) {
    throw new UsageError("--row must be 2 or more. Row 1 holds the column names, so the first record is row 2.");
  }
  const found = analyse(positional, options, io);
  const { data, rows, result, ignored } = found;
  let index;
  if (options.row !== undefined) {
    index = Number(options.row) - 2;
    if (index >= rows.length) {
      throw new UsageError(
        rows.length === 0
          ? `${data.shown} has no records.`
          : `${data.shown} has no row ${count(index + 2)}. Its records are on rows 2 to ${count(rows.length + 1)}.${data.truncated ? " " + truncatedNote(data) : ""}`,
      );
    }
  } else {
    const wanted = String(options.record).trim();
    const header = show(data.headers[data.idColumn], 60);
    const at = [];
    rows.forEach((row, position) => {
      if (String(row[data.idColumn]).trim() === wanted) at.push(position);
    });
    if (at.length === 0) throw new UsageError(`No record has "${show(wanted, 80)}" in the ${header} column.`);
    if (at.length > 1) {
      throw new UsageError(
        `"${show(wanted, 80)}" is in the ${header} column on ${count(at.length)} rows: ${at
          .slice(0, 10)
          .map((position) => position + 2)
          .join(", ")}${at.length > 10 ? " and more" : ""}. Use --row to pick one.`,
      );
    }
    index = at[0];
  }

  const signalOptions = matchOptions(options, null);
  const valuesOf = (position) => match.signalValues(toRecords([rows[position]], data.mapping)[0], signalOptions);
  const group = result.groups.find((entry) => entry.members.includes(index)) || null;
  // status: "linked", "ignored", "too common" or "not shared".
  // records: how many records hold the value, when the matcher counted them.
  const values = valuesOf(index).map((item) => {
    const linked = group ? group.reasons.find((reason) => reason.type === item.type && reason.value === item.value) : undefined;
    const common = result.tooCommon.find((entry) => entry.type === item.type && entry.value === item.value);
    if (ignored && ignored.has(item.type, item.value)) return Object.assign(item, { status: "ignored" });
    if (linked) return Object.assign(item, { status: "linked", records: linked.count });
    if (common) return Object.assign(item, { status: "too common", records: common.count });
    return Object.assign(item, { status: "not shared", records: 1 });
  });

  const ties = [];
  const notTiedDirectly = [];
  if (group) {
    const own = values.filter((item) => item.status === "linked");
    const ownName = values.find((item) => item.type === "name" && item.status !== "ignored");
    const similar = group.reasons.filter((reason) => reason.type === "closeName");
    group.members.forEach((member) => {
      if (member === index) return;
      const theirs = valuesOf(member);
      const matches = own
        .filter((item) => theirs.some((other) => other.type === item.type && other.value === item.value))
        .map((item) => ({ type: item.type, label: item.label, value: item.value }));
      // A similar name ties every row with one spelling to every row with the other.
      const theirName = theirs.find((other) => other.type === "name");
      if (ownName && theirName && ownName.value !== theirName.value) {
        const close = similar.find(
          (reason) => reason.value === `${ownName.value} / ${theirName.value}` || reason.value === `${theirName.value} / ${ownName.value}`,
        );
        if (close) {
          matches.push({ type: close.type, label: close.label, value: close.value });
          if (ownName.status === "not shared") ownName.status = "similar";
        }
      }
      if (matches.length === 0) {
        notTiedDirectly.push(member);
        return;
      }
      // The same rule the matcher uses for a strong pair: the same email, or
      // two different kinds of value that agree.
      const kinds = new Set(matches.map((item) => item.type).filter((type) => STRONG_KINDS.includes(type)));
      ties.push({ member, matches, strong: matches.some((item) => item.type === "email") || kinds.size >= 2 });
    });
  }

  const row = index + 2;
  const id = data.idColumn >= 0 ? String(rows[index][data.idColumn]).trim() : "";
  if (options.json) {
    io.out(
      JSON.stringify(
        {
          file: data.file,
          sheet: data.sheet === null ? undefined : data.sheet,
          records: rows.length,
          truncated: data.truncated,
          row,
          id: data.idColumn >= 0 ? id : undefined,
          inGroup: group !== null,
          values,
          group: group
            ? {
                key: group.key,
                confidence: group.confidence,
                reasons: group.reasons,
                rows: group.members.map((member) => member + 2),
                keepRow: group.keeper + 2,
              }
            : null,
          ties: ties.map((tie) => ({ row: tie.member + 2, strong: tie.strong, matches: tie.matches })),
          rowsNotTiedDirectly: notTiedDirectly.map((member) => member + 2),
          ignoreValues: ignored ? ignored.summary() : undefined,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  const label = (position) => rowLabel(rows[position], data.mapping, data.used) || "(no value in the matching columns)";
  const maxShared = signalOptions.maxShared;
  io.out(`File: ${data.shown} (${plural(rows.length, "record", "records")})`);
  if (data.truncated) io.out(truncatedNote(data));
  io.out(`Matching on: ${describeMapping(data.headers, data.used, data.mapping)}`);
  if (ignored) io.out(ignoredNote(ignored));
  io.out("");
  io.out(`Row ${row}${id === "" ? "" : ` (${show(data.headers[data.idColumn], 40)} ${show(id, 60)})`}: ${label(index)}`);
  io.out("");
  if (values.length === 0) {
    io.out("Cleaned values on this row: none. Nothing in its matching columns can be used, so it can match nothing.");
  } else {
    io.out("Cleaned values on this row");
    const width = largestOf(values, (item) => VALUE_NAMES[item.type].length, 0);
    const wide = Math.min(48, largestOf(values, (item) => show(item.value, 80).length, 0));
    values.forEach((item) => {
      const note =
        item.status === "linked"
          ? `On ${plural(item.records, "row", "rows")}. Links this row.`
          : item.status === "ignored"
            ? "On the ignore list. Links nothing."
            : item.status === "too common"
              ? `On ${plural(item.records, "row", "rows")}, more than --max-shared ${count(maxShared)}. Too common to link anything.`
              : item.status === "similar"
                ? "One typed character from a name on another row. Links this row."
                : "On no other row.";
      io.out(`  ${VALUE_NAMES[item.type].padEnd(width)}  ${show(item.value, 80).padEnd(wide)}  ${note}`);
    });
  }
  io.out("");
  if (!group) {
    io.out(`Row ${row} is not in any duplicate group.`);
    io.out("A row joins a group only when one of its cleaned values is on another row and is not ignored or too common.");
    return 0;
  }
  io.out(`Row ${row} is in a duplicate group. ${matchLabel(group)}. ${plural(group.members.length, "record", "records")}. Group key ${show(group.key, 60)}.`);
  io.out(`  Rows in the group: ${group.members.map((member) => member + 2).join(", ")}`);
  io.out(`  Suggested action for this row: ${index === group.keeper ? "keep" : `merge into row ${group.keeper + 2}`}`);
  ties.forEach((tie) => {
    io.out("");
    io.out(`Tied to row ${tie.member + 2}: ${label(tie.member)}`);
    tie.matches.forEach((item) => io.out(`  ${item.label}: ${show(item.value, 120)}`));
    io.out(
      tie.strong
        ? `  This tie alone is strong: ${tie.matches.some((item) => item.type === "email") ? "the email is the same" : "two kinds of value agree"}.`
        : "  This tie alone is not strong. A strong tie needs the same email, or two kinds of value that agree.",
    );
  });
  notTiedDirectly.forEach((member) => {
    io.out("");
    io.out(`Row ${member + 2} shares no value with row ${row}. It is in the group through another row: ${label(member)}`);
  });
  if (group.confidence !== "strong" && ties.some((tie) => tie.strong)) {
    io.out("");
    io.out("The group as a whole needs review, because not every record in it is joined by strong ties, or a shared address alone joins part of it.");
  }
  return 0;
}

// The option that names each signal's column, such as --first-name for firstName.
const SIGNAL_FLAG = Object.fromEntries(Object.keys(VALUE_OPTIONS).map((flag) => [VALUE_OPTIONS[flag], flag]));

// Reads a file and shows what would be guessed for it: the matching columns,
// the date column, the columns that could be the record ID, and the guesses
// that look doubtful. With --out it saves those choices as a settings file
// for --config. Without --out it writes nothing.
function initSettings(positional, options, io) {
  if (positional.length !== 1) throw new UsageError("Usage: dedupe init <file.csv> [--out <settings.json>]");
  if (options.out !== undefined && !/\.json$/i.test(options.out)) throw new UsageError("init --out needs a file name that ends in .json.");
  const data = loadCsv(positional[0], options, io);
  const { headers, rows } = data;
  const isOff = (signal) => options[signal] !== undefined && String(options[signal]).trim().toLowerCase() === "none";
  let mapping = Object.fromEntries(SIGNALS.map((signal) => [signal, -1]));
  let nothingToMatch = false;
  try {
    mapping = buildMapping(headers, options, false).mapping;
  } catch (error) {
    // A file with no matching columns can still be described.
    if (!(error instanceof UsageError) || SIGNALS.some((signal) => options[signal] !== undefined && !isOff(signal))) throw error;
    nothingToMatch = true;
  }
  if (nothingToMatch && options.out !== undefined) {
    throw new UsageError(
      `There is nothing to save: no column to match on could be guessed. Name one with --name, --website, --email, --phone or --address. The columns are: ${headers
        .map((header) => show(header, 40))
        .join(", ")}.`,
    );
  }
  const dateColumn = options.dateColumn !== undefined ? columnInEach([data], options.dateColumn, "--date-column")[0] : match.guessDateColumn(headers);
  // A column that is matched on, or that holds the date, is not the record ID.
  const taken = new Set(SIGNALS.map((signal) => mapping[signal]).filter((column) => column >= 0).concat(dateColumn >= 0 ? [dateColumn] : []));
  const candidates = init.idCandidates(headers, rows, taken);
  const idColumn = options.id !== undefined ? columnInEach([data], options.id, "--id")[0] : init.likelyId(candidates, rows.length);
  const doubtful = init.doubts(headers, rows, mapping, dateColumn);
  const settings = init.settings(headers, SIGNALS, mapping, SIGNALS.filter(isOff), dateColumn, idColumn);
  const flagOf = (signal) => SIGNAL_FLAG[signal];

  checkOutputs([options.out], io, options);
  if (options.out) saveFile(options.out, JSON.stringify(settings, null, 2) + "\n", io, options);

  if (options.json) {
    const header = (column) => (column >= 0 ? headers[column] : null);
    io.out(
      JSON.stringify(
        {
          file: data.file,
          sheet: data.sheet === null ? undefined : data.sheet,
          records: rows.length,
          truncated: data.truncated,
          columns: Object.fromEntries(SIGNALS.map((signal) => [signal, header(mapping[signal])])),
          dateColumn: header(dateColumn),
          idColumn: header(idColumn),
          idCandidates: candidates.map((candidate) => ({ column: headers[candidate.column], filled: candidate.filled, looksLikeId: candidate.looksLikeId })),
          doubtful: doubtful.map((doubt) => ({ option: flagOf(doubt.signal), column: headers[doubt.column], why: doubt.why })),
          settings,
          out: options.out || null,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  io.out(`File: ${data.shown} (${plural(rows.length, "record", "records")})`);
  if (data.truncated) io.out(truncatedNote(data));
  io.out("");
  io.out("Columns guessed for matching");
  const width = largestOf(SIGNALS, (signal) => flagOf(signal).length, 0);
  SIGNALS.forEach((signal) => {
    const column = mapping[signal];
    io.out(`  ${flagOf(signal).padEnd(width)}  ${column >= 0 ? show(headers[column], 60) : isOff(signal) ? "turned off" : "not found"}`);
  });
  if (nothingToMatch) io.out("  No column to match on could be guessed. Name one with --name, --website, --email, --phone or --address.");
  io.out("");
  io.out(`Date column, for --keep oldest and newest: ${dateColumn >= 0 ? show(headers[dateColumn], 60) : "not found"}`);
  if (candidates.length === 0) {
    io.out("Record ID: no other column has a different value on every record.");
  } else {
    const top = candidates.slice(0, 8).map((candidate) => show(headers[candidate.column], 40));
    if (candidates.length > 8) top.push(`${count(candidates.length - 8)} more`);
    io.out(`Could be the record ID, because no value is used twice: ${top.join(", ")}`);
  }
  io.out(
    idColumn >= 0
      ? `Record ID, for --id: ${show(headers[idColumn], 60)}`
      : "Record ID, for --id: not chosen. No column both reads like an ID and has a value on every record. Name it with --id.",
  );
  io.out("");
  if (doubtful.length === 0) {
    io.out("Doubtful guesses: none");
  } else {
    io.out("Doubtful guesses");
    const wide = largestOf(doubtful, (doubt) => flagOf(doubt.signal).length, 0);
    doubtful.forEach((doubt) => {
      const flag = flagOf(doubt.signal);
      io.out(`  ${flag.padEnd(wide)}  ${show(headers[doubt.column], 60)}: ${show(doubt.why, 300)}`);
      io.out(
        doubt.signal === "dateColumn"
          ? `  ${"".padEnd(wide)}  Name another column with ${flag}.`
          : `  ${"".padEnd(wide)}  To turn it off, add ${flag} none, or set "${doubt.signal}" to "none" in the settings file.`,
      );
    });
  }
  io.out("");
  io.out("Settings");
  // Printed line by line, because a header from the file is inside.
  JSON.stringify(settings, null, 2)
    .split("\n")
    .forEach((line) => io.out(`${line.startsWith(" ") ? "    " : "  "}${show(line, 200)}`));
  io.out("");
  if (options.out) {
    io.out(`Saved the settings to ${show(options.out, 200)}. Use them with --config, such as: dedupe audit <file> --config <settings.json>`);
  } else {
    io.out("Nothing was saved. Add --out <settings.json> to save these settings, then pass that file with --config.");
  }
  return 0;
}

// Compares two exports of the same list. A group is told apart by its key, so
// "new" means a set of records that was not a group before, and "resolved"
// means a group that is no longer there.
function trend(positional, options, io) {
  if (positional.length !== 2) throw new UsageError("Usage: dedupe trend <before.csv> <now.csv>");
  if (options.out !== undefined) throw new UsageError("trend does not save a CSV. Use --report for a report, or --json.");
  const before = analyse([positional[0]], options, io);
  const now = analyse([positional[1]], options, io, before.loadedDecisions);
  const format = reportFormat(options);
  checkOutputs([options.report], io, options);

  const keysBefore = new Set(before.result.groups.map((group) => group.key));
  const keysNow = new Set(now.result.groups.map((group) => group.key));
  const fresh = now.result.groups.filter((group) => !keysBefore.has(group.key));
  const resolved = before.result.groups.filter((group) => !keysNow.has(group.key));
  const unchanged = now.result.groups.length - fresh.length;
  const limit = limitOf(options);
  const usesId = now.data.idColumn >= 0;

  const measures = [
    ["Records", (stats) => stats.records],
    ["Duplicate groups", (stats) => stats.groups],
    ["Strong matches", (stats) => stats.strongGroups],
    ["Groups that need review", (stats) => stats.groups - stats.strongGroups],
    ["Records in a group", (stats) => stats.recordsInGroups],
    ["Extra records", (stats) => stats.extraRecords],
  ].map(([label, pick]) => {
    const was = pick(before.result.stats);
    const is = pick(now.result.stats);
    const change = is - was;
    return [label, count(was), count(is), change === 0 ? "0" : (change > 0 ? "+" : "-") + count(Math.abs(change))];
  });
  const idNote = usesId
    ? ""
    : "Groups are told apart by their cleaned values. Name the record ID column with --id and a group keeps its place when a record is edited.";

  if (format) {
    const describe = (label, found) =>
      `${label}: ${found.data.shown} (${plural(found.data.rows.length, "record", "records")}). Matched on: ${describeMapping(found.data.headers, found.data.used, found.data.mapping)}`;
    const sections = [
      { heading: "Summary", level: 2, table: { headers: ["Measure", "Before", "Now", "Change"], numbers: [false, true, true, true], rows: measures } },
      {
        heading: "What changed",
        level: 2,
        table: {
          headers: ["Measure", "Groups"],
          numbers: [false, true],
          rows: [
            ["New groups this time", count(fresh.length)],
            ["Groups resolved since before", count(resolved.length)],
            ["Groups in both", count(unchanged)],
          ],
        },
        lines: ["A group that gained or lost a record counts as one resolved group and one new group."].concat(idNote ? [idNote] : []),
      },
    ]
      .concat(groupSections(now, firstGroups(fresh, limit), "New groups, with rows from the newer file"))
      .concat(groupSections(before, firstGroups(resolved, limit), "Resolved groups, with rows from the earlier file"));
    const lines = [describe("Before", before), describe("Now", now)];
    if (now.decisions) lines.push(`${plural(before.decisions.skipped.length + now.decisions.skipped.length, "group was", "groups were")} skipped as "not a duplicate".`);
    if (now.ignored) lines.push(ignoredNote(now.ignored));
    saveFile(options.report, report.render({ title: "Duplicate trend", lines, sections, footer: reportFooter() }, format), io, options);
  }

  if (options.json) {
    const side = (found) => ({
      file: found.data.file,
      records: found.result.stats.records,
      truncated: found.data.truncated,
      groups: found.result.stats.groups,
      strongGroups: found.result.stats.strongGroups,
      reviewGroups: found.result.stats.groups - found.result.stats.strongGroups,
      recordsInGroups: found.result.stats.recordsInGroups,
      extraRecords: found.result.stats.extraRecords,
      shareAffected: Number(found.result.stats.shareAffected.toFixed(2)),
      skippedByDecision: found.decisions ? found.decisions.skipped.length : 0,
    });
    const list = (groups) =>
      groups.map((group) => ({
        key: group.key,
        confidence: group.confidence,
        reasons: group.reasons,
        rows: group.members.map((member) => member + 2),
        keepRow: group.keeper + 2,
      }));
    io.out(
      JSON.stringify(
        {
          before: side(before),
          now: side(now),
          groupsKeyedBy: usesId ? "id" : "values",
          ignoreValues: now.ignored ? now.ignored.summary() : undefined,
          newGroups: fresh.length,
          resolvedGroups: resolved.length,
          unchangedGroups: unchanged,
          new: list(fresh),
          resolved: list(resolved),
        },
        null,
        2,
      ),
    );
  } else {
    [["Before", before], ["Now", now]].forEach(([label, found]) => {
      io.out(`${(label + ":").padEnd(7)} ${found.data.shown} (${plural(found.data.rows.length, "record", "records")})`);
      io.out(`  Matching on: ${describeMapping(found.data.headers, found.data.used, found.data.mapping)}`);
      if (found.data.truncated) io.out(`  ${truncatedNote(found.data)}`);
      if (found.decisions) io.out(`  ${decisionsNote(found.decisions)}`);
    });
    if (now.ignored) io.out(ignoredNote(now.ignored));
    io.out("");
    io.out(`${"".padEnd(24)}  ${"Before".padStart(9)}  ${"Now".padStart(9)}  ${"Change".padStart(9)}`);
    measures.forEach((row) => io.out(`${row[0].padEnd(24)}  ${row[1].padStart(9)}  ${row[2].padStart(9)}  ${row[3].padStart(9)}`));
    io.out("");
    io.out(`New groups this time: ${count(fresh.length)}`);
    io.out(`Resolved since before: ${count(resolved.length)}`);
    io.out(`In both: ${count(unchanged)}`);
    const print = (title, found, groups) => {
      groups.slice(0, limit).forEach((group, index) => {
        io.out("");
        io.out(`${title} ${index + 1}. ${matchLabel(group)}. ${plural(group.members.length, "record", "records")}`);
        io.out(`  Why: ${show(why(group.reasons), 200)}`);
        group.members.forEach((member) => {
          io.out(`  ${found.where(member).padEnd(11)} ${rowLabel(found.rows[member], found.data.mapping, found.data.used)}`);
        });
      });
      if (groups.length > limit && limit > 0) {
        io.out("");
        io.out(`Showing ${count(limit)} of ${count(groups.length)}. Use --limit for more.`);
      }
    };
    print("New group", now, fresh);
    print("Resolved group", before, resolved);
    io.out("");
    io.out("A group that gained or lost a record counts as one resolved group and one new group.");
    if (idNote) io.out(idNote);
    if (format) io.out(`Saved the report to ${show(options.report, 200)}.`);
  }
  return options.failOnDuplicates && fresh.length > 0 ? 1 : 0;
}

// Text for a line of CSV printed on the screen. A cell is never printed raw:
// control characters and line breaks become spaces, so one record is one
// line and nothing in a cell can reach a terminal. A saved file keeps them.
function printedCell(value) {
  return String(value === null || value === undefined ? "" : value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ");
}

// Compares two exports of one list by a record ID column and reports the
// records that were added, removed and changed, with the changed fields of
// each. No matching is run: a record is known by its ID and nothing else.
// It reads the two files and writes only the file named with --out.
function diffExports(positional, options, io) {
  if (positional.length !== 2) throw new UsageError("Usage: dedupe diff <before.csv> <now.csv> --id <column>");
  if (options.id === undefined) {
    throw new UsageError("diff needs --id <column>, the record ID column. A record in one export is paired with the record in the other by its ID.");
  }
  const printAs = printFormat(options, DIFF_FORMATS);
  const limit = limitOf(options);
  const sides = positional.map((file) => loadCsv(file, options, io));
  const labels = ["Before", "Now"];
  sides.forEach((data, position) => {
    data.idColumn = findColumn(data.headers, options.id);
    // The copy this tool saved has "'-Id" where the export has "-Id".
    if (data.idColumn === -1) data.idColumn = data.headers.findIndex((header) => diff.text(header).toLowerCase() === diff.text(options.id).toLowerCase());
    if (data.idColumn === -1) {
      throw new UsageError(`--id: no column called "${show(options.id, 60)}" in ${data.shown}. The columns are: ${data.headers.map((header) => show(header, 40)).join(", ")}.`);
    }
    // Compared with part of an export, the rest would look added or removed.
    if (data.truncated) {
      throw new UsageError(
        `${data.shown} has more than ${count(data.maxRows)} records, so a comparison would count the rest as added or removed. Raise --max-rows to read the whole file.`,
      );
    }
  });
  const [before, now] = sides;
  const result = diff.compare(before, now, { noId: match.isPlaceholder });
  const { added, removed, changed, columns, notCompared } = result;
  const differs = added.length + removed.length + changed.length + columns.added.length + columns.removed.length > 0;
  checkOutputs([options.out], io, options);

  // One object for each record that differs. The keys are the same on every
  // line: a key with nothing to say holds null.
  const fieldsOf = (data, row) => Object.fromEntries(data.headers.map((header, column) => [header, data.rows[row][column]]));
  const objects = () =>
    added
      .map((entry) => ({ change: "added", id: entry.id, rowBefore: null, rowNow: entry.rowNow, fields: fieldsOf(now, entry.row), changes: null }))
      .concat(
        removed.map((entry) => ({ change: "removed", id: entry.id, rowBefore: entry.rowBefore, rowNow: null, fields: fieldsOf(before, entry.row), changes: null })),
        changed.map((entry) => ({ change: "changed", id: entry.id, rowBefore: entry.rowBefore, rowNow: entry.rowNow, fields: null, changes: entry.changes })),
      );
  // One row for each added record, each removed record and each changed field.
  const table = () =>
    [["Change", "ID", "Row before", "Row now", "Field", "Before", "Now"]].concat(
      added.map((entry) => ["Added", entry.id, "", entry.rowNow, "", "", ""]),
      removed.map((entry) => ["Removed", entry.id, entry.rowBefore, "", "", "", ""]),
      ...changed.map((entry) => entry.changes.map((change) => ["Changed", entry.id, entry.rowBefore, entry.rowNow, change.field, change.before, change.now])),
    );
  if (options.out) {
    if (printAs === "jsonl") saveFile(options.out, objects().map((entry) => jsonLine(entry) + "\n").join(""), io, options);
    else saveCsv(options.out, table(), io, options);
  }
  const code = options.failOnChange && differs ? 1 : 0;

  if (options.json) {
    io.out(
      JSON.stringify(
        {
          before: { file: before.file, sheet: before.sheet === null ? undefined : before.sheet, records: before.rows.length },
          now: { file: now.file, sheet: now.sheet === null ? undefined : now.sheet, records: now.rows.length },
          idColumn: result.idField,
          added: added.length,
          removed: removed.length,
          changed: changed.length,
          unchanged: result.unchanged,
          fieldsChanged: result.fieldsChanged,
          differs,
          columnsCompared: columns.compared,
          columnsAdded: columns.added,
          columnsRemoved: columns.removed,
          notCompared: {
            before: { noId: notCompared.before.noId, idOnSeveralRows: notCompared.before.repeated },
            now: { noId: notCompared.now.noId, idOnSeveralRows: notCompared.now.repeated },
            idsOnSeveralRows: notCompared.repeatedIds,
          },
          out: options.out || undefined,
          records: objects(),
        },
        null,
        2,
      ),
    );
    return code;
  }
  if (printAs === "csv" && !options.out) {
    // Only the table is printed, one line for each row, for the next program.
    table().forEach((row) => io.out(csv.serialize([row.map(printedCell)])));
    return code;
  }
  if (printAs === "jsonl" && !options.out) {
    objects().forEach((entry) => io.out(jsonLine(entry)));
    return code;
  }

  sides.forEach((data, position) => io.out(`${(labels[position] + ":").padEnd(7)} ${data.shown} (${plural(data.rows.length, "record", "records")})`));
  io.out(`Compared by: ${show(result.idField, 60)}, on ${plural(columns.compared.length, "column", "columns")} that both files have`);
  const names = (list) => list.slice(0, 8).map((name) => show(name, 40)).join(", ") + (list.length > 8 ? ` and ${count(list.length - 8)} more` : "");
  if (columns.added.length > 0) io.out(`Columns only in the newer file, not compared: ${names(columns.added)}`);
  if (columns.removed.length > 0) io.out(`Columns only in the earlier file, not compared: ${names(columns.removed)}`);
  io.out("");
  io.out(`Added:     ${count(added.length)}`);
  io.out(`Removed:   ${count(removed.length)}`);
  io.out(`Changed:   ${count(changed.length)}${changed.length > 0 ? ` (${plural(result.fieldsChanged, "field", "fields")})` : ""}`);
  io.out(`Unchanged: ${count(result.unchanged)}`);
  const skipped = (side) => side.noId + side.repeated;
  if (skipped(notCompared.before) + skipped(notCompared.now) > 0) {
    const part = (label, side) =>
      `${label}: ${plural(side.noId, "row", "rows")} with no ID, ${plural(side.repeated, "row", "rows")} whose ID is on more than one row`;
    io.out(`Not compared, because a record without an ID of its own cannot be paired. ${part("Earlier file", notCompared.before)}. ${part("Newer file", notCompared.now)}.`);
    if (notCompared.repeatedIds.length > 0) {
      io.out(`  IDs on more than one row: ${notCompared.repeatedIds.slice(0, 10).map((id) => `"${show(id, 40)}"`).join(", ")}${notCompared.repeatedIds.length > 10 ? ` and ${count(notCompared.repeatedIds.length - 10)} more` : ""}`);
    }
  }
  // A few cells of a record, to tell it from the others.
  const glance = (data, row) =>
    data.rows[row]
      .filter((cell, column) => column !== data.idColumn)
      .map((cell) => show(cell, 36))
      .filter((cell) => cell !== "")
      .slice(0, 4)
      .join(" | ");
  const more = (list) => {
    if (list.length > limit && limit > 0) io.out(`  Showing ${count(limit)} of ${count(list.length)}. Use --limit for more, or --out to save them all.`);
  };
  if (added.length > 0 && limit > 0) {
    io.out("");
    io.out("Added");
    added.slice(0, limit).forEach((entry) => io.out(`  ${show(entry.id, 40)}  row ${entry.rowNow}  ${glance(now, entry.row)}`.trimEnd()));
    more(added);
  }
  if (removed.length > 0 && limit > 0) {
    io.out("");
    io.out("Removed");
    removed.slice(0, limit).forEach((entry) => io.out(`  ${show(entry.id, 40)}  was row ${entry.rowBefore}  ${glance(before, entry.row)}`.trimEnd()));
    more(removed);
  }
  if (changed.length > 0 && limit > 0) {
    io.out("");
    io.out("Changed");
    changed.slice(0, limit).forEach((entry) => {
      io.out(`  ${show(entry.id, 40)}  row ${entry.rowNow}${entry.rowBefore === entry.rowNow ? "" : `, was row ${entry.rowBefore}`}`);
      entry.changes.forEach((change) => io.out(`    ${show(change.field, 40)}: "${show(change.before, 60)}" to "${show(change.now, 60)}"`));
    });
    more(changed);
  }
  if (!differs) {
    io.out("");
    io.out("No difference in the records that were compared.");
  }
  if (options.out) {
    io.out("");
    io.out(`Saved every difference to ${show(options.out, 200)}${printAs === "jsonl" ? ", one JSON object on each line" : ""}.`);
  }
  return code;
}

// Newer options that only make sense on some commands. Using one elsewhere is
// refused, so a typo cannot pass silently.
const ONLY_ON = {
  merge: { flag: "--merge", commands: ["clean", "apply"] },
  mergeMap: { flag: "--merge-map", commands: ["audit", "clean", "apply"] },
  mergePlan: { flag: "--merge-plan", commands: ["audit"] },
  plan: { flag: "--plan", commands: ["apply"] },
  prefer: { flag: "--prefer", commands: ["clean", "apply", "audit"] },
  decisions: { flag: "--decisions", commands: ["audit", "clean", "trend", "apply"] },
  baseline: { flag: "--baseline", commands: ["audit"] },
  writeBaseline: { flag: "--write-baseline", commands: ["audit"] },
  by: { flag: "--by", commands: ["audit"] },
  report: { flag: "--report", commands: ["audit", "trend"] },
  row: { flag: "--row", commands: ["explain"] },
  record: { flag: "--record", commands: ["explain"] },
  ignoreValues: { flag: "--ignore-values", commands: ["audit", "check", "clean", "apply", "explain", "trend"] },
  format: { flag: "--format", commands: ["audit", "health", "diff"] },
  failOnChange: { flag: "--fail-on-change", commands: ["diff"] },
  failOver: { flag: "--fail-over", commands: ["audit"] },
  top: { flag: "--top", commands: ["audit"] },
};

function checkOptionsFit(command, options) {
  Object.keys(ONLY_ON).forEach((name) => {
    const rule = ONLY_ON[name];
    if (options[name] !== undefined && !rule.commands.includes(command)) {
      throw new UsageError(`${rule.flag} does not work with "${command}". It works with: ${rule.commands.join(", ")}.`);
    }
  });
}

const COMMANDS = { audit, apply, check, clean, diff: diffExports, explain, health: healthReport, init: initSettings, trend };

// argv: the arguments after the program name.
// io: { out(line), err(line), stdin(maxBytes) }. stdin is optional. It returns
// the bytes piped in, or null when nothing is piped.
// Returns the exit code.
function run(argv, io) {
  const session = { out: io.out, err: io.err, stdin: io.stdin, stdinUsed: false, inputs: [], outputs: [] };
  try {
    const parsed = parseArgs(argv);
    const positional = parsed.positional;
    let options = parsed.options;
    if (options.version) {
      io.out(version);
      return 0;
    }
    if (options.help || positional.length === 0) {
      io.out(HELP);
      return options.help ? 0 : 2;
    }
    const command = positional.shift();
    if (!Object.hasOwn(COMMANDS, command)) {
      throw new UsageError(`Unknown command ${show(command, 40)}. The commands are audit, apply, check, clean, diff, explain, health, init and trend.`);
    }
    checkOptionsFit(command, options);
    // What was typed on the command line wins over the settings file.
    if (options.config !== undefined) {
      const typed = options;
      const saved = loadConfig(typed.config, session);
      options = Object.assign({}, saved, typed);
      // Keep rules from the file stay for the columns not given one on the command line.
      options.preferSaved = saved.prefer;
      options.prefer = typed.prefer;
      // A settings file saved before --max-shared had a top value still runs.
      if (typed.maxShared === undefined && /^\d+$/.test(String(saved.maxShared)) && Number(saved.maxShared) > MAX_SHARED_LIMIT) {
        options.maxShared = String(MAX_SHARED_LIMIT);
        io.err(`The settings file asks for maxShared ${count(Number(saved.maxShared))}. The most it can be is ${count(MAX_SHARED_LIMIT)}, so ${count(MAX_SHARED_LIMIT)} is used.`);
      }
      // JSON and Markdown output hold the result and nothing else.
      if (!options.json && printFormat(options, command === "diff" ? DIFF_FORMATS : undefined) === "text") session.out(`Settings: ${show(typed.config, 200)}`);
    }
    return COMMANDS[command](positional, options, session);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
}

module.exports = { run, parseArgs, show, findColumn, UsageError };
