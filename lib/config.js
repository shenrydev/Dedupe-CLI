// Reads a settings file given with --config. Pure logic: it takes text and
// returns options. It never opens a file itself.
//
// A settings file can choose how records are matched and how much is printed.
// It can never name a file to read or write, and it can never turn on --force,
// so a settings file cannot make the program write anything.
"use strict";

const merge = require("./merge.js");

const MAX_CONFIG_BYTES = 64 * 1024;

// Every key a settings file may use, and the kind of value it takes.
// "column" is a header text or a position (1 is the first column).
const KEYS = {
  name: "column",
  website: "column",
  email: "column",
  phone: "column",
  firstName: "column",
  lastName: "column",
  company: "column",
  address: "column",
  city: "column",
  postal: "column",
  dateColumn: "column",
  id: "column",
  by: "column",
  closeNames: "flag",
  emailDomains: "flag",
  maxShared: "number",
  maxRows: "number",
  limit: "number",
  keep: "text",
  prefer: "rules",
};

// Named here only to give a clearer message. Anything not in KEYS is refused.
const NEVER = ["out", "removed", "mergeMap", "mergePlan", "report", "decisions", "baseline", "writeBaseline", "ignoreValues", "config", "force", "file", "files", "input", "output"];

const EXPECTED = {
  column: "a column name in quotes, or a column position such as 3",
  flag: "true or false",
  number: "a whole number",
  text: "text in quotes",
  rules: `an object of column names and keep rules, such as { "Phone": "longest" }. The rules are: ${Object.keys(merge.PREFER_RULES).join(", ")}`,
};

function fail(message) {
  return { ok: false, message };
}

function isWholeNumber(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Keep rules: an object whose keys are column names and whose values are
// rule names from the fixed list. A key is only ever used as a column name.
function isRules(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.keys(value).every((column) => column.trim() !== "" && merge.ruleNamed(value[column]) !== "");
}

// text: the content of the settings file.
// Returns { ok: true, options } or { ok: false, message }.
// The options use the same names and text values as the command line, so they
// pass through the same checks afterwards.
function parse(text) {
  if (typeof text !== "string" || text.length > MAX_CONFIG_BYTES) return fail("The settings file is too large. The limit is 64 KB.");
  let data;
  try {
    data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return fail("The settings file is not valid JSON.");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return fail('The settings file must be a JSON object, such as { "keep": "oldest" }.');
  }
  // No prototype, so a key can never reach a built-in property.
  const options = Object.create(null);
  const names = Object.keys(data);
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    if (NEVER.indexOf(key) !== -1) {
      return fail(`"${key}" cannot be set in a settings file. File names and --force have to be typed on the command line.`);
    }
    if (!Object.hasOwn(KEYS, key)) {
      return fail(`The settings file has a key that is not allowed: "${key}". Allowed keys: ${Object.keys(KEYS).join(", ")}.`);
    }
    const kind = KEYS[key];
    const value = data[key];
    const valid =
      (kind === "flag" && typeof value === "boolean") ||
      (kind === "number" && isWholeNumber(value)) ||
      (kind === "text" && typeof value === "string") ||
      (kind === "rules" && isRules(value)) ||
      (kind === "column" && ((typeof value === "string" && value.trim() !== "") || (isWholeNumber(value) && value >= 1)));
    if (!valid) return fail(`In the settings file, "${key}" must be ${EXPECTED[kind]}.`);
    if (kind === "flag") {
      if (value) options[key] = true;
    } else if (kind === "rules") {
      // The same "column=rule" texts as --prefer on the command line.
      options[key] = Object.keys(value).map((column) => `${column}=${merge.ruleNamed(value[column])}`);
    } else {
      options[key] = String(value);
    }
  }
  return { ok: true, options };
}

module.exports = { parse, KEYS, MAX_CONFIG_BYTES };
