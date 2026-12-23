// Turns a finished result into a report a person can read: Markdown to paste
// into a ticket, or one self-contained HTML page to send to a manager.
// Pure logic: it takes values and returns text. No files, no dependencies.
//
// Everything that came from a data file is treated as hostile. Each piece of
// text is cleaned and escaped here, at the last step, so no caller can forget.
// The HTML has no scripts and loads nothing from anywhere.
"use strict";

// Characters that can hide or reorder text. They become spaces.
function plain(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim();
}

function escapeHtml(value) {
  return plain(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// In Markdown a cell must not be able to end the table, start a code span,
// add emphasis or a link, start a heading, or carry HTML through to the page.
function escapeMarkdown(value) {
  return plain(value)
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([|`*_[\]~#])/g, "\\$1")
    // A bare web address would be turned into a live link by most Markdown
    // readers. A backslash in the right place keeps it as plain text.
    .replace(/\b(https?|ftp|mailto)(:)/gi, "$1\\$2")
    .replace(/\bwww\./gi, "www\\.");
}

// The report as data:
//   { title, lines: [text], sections: [{ heading, level, lines: [text], table }], footer }
//   table: { headers: [text], rows: [[text]], numbers: [true for a right-aligned column] }
// level is 2 for a main section and 3 for a part of one.

function markdown(model) {
  const e = escapeMarkdown;
  const out = [`# ${e(model.title)}`, ""];
  const paragraph = (lines) => {
    // Two spaces at the end of a line keep the line break in Markdown.
    (lines || []).forEach((line, index) => out.push(e(line) + (index < lines.length - 1 ? "  " : "")));
    if (lines && lines.length > 0) out.push("");
  };
  const table = (data) => {
    if (!data) return;
    const numbers = data.numbers || [];
    out.push(`| ${data.headers.map(e).join(" | ")} |`);
    out.push(`|${data.headers.map((header, index) => (numbers[index] ? "---:" : "---")).join("|")}|`);
    data.rows.forEach((row) => out.push(`| ${row.map(e).join(" | ")} |`));
    out.push("");
  };
  paragraph(model.lines);
  (model.sections || []).forEach((section) => {
    out.push(`${section.level === 3 ? "###" : "##"} ${e(section.heading)}`, "");
    paragraph(section.lines);
    table(section.table);
  });
  if (model.footer) out.push("---", "", e(model.footer), "");
  return out.join("\n");
}

const STYLE = [
  "body{font:15px/1.5 system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1c1c1c;background:#fff;margin:0 auto;max-width:960px;padding:24px}",
  "h1{font-size:24px;margin:0 0 8px}",
  "h2{font-size:18px;margin:28px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}",
  "h3{font-size:15px;margin:20px 0 4px}",
  "p{margin:4px 0 10px}",
  "table{border-collapse:collapse;margin:6px 0 14px;width:100%}",
  "th,td{border:1px solid #ddd;padding:5px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}",
  "th{background:#f4f4f4}",
  ".n{text-align:right;white-space:nowrap}",
  "footer{margin-top:28px;color:#666;font-size:13px;border-top:1px solid #ddd;padding-top:8px}",
].join("");

function html(model) {
  const e = escapeHtml;
  const out = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    // The page may use its own inline styles and nothing else: no scripts,
    // no images, no fonts, no requests of any kind.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${e(model.title)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    `<h1>${e(model.title)}</h1>`,
  ];
  const paragraph = (lines) => {
    (lines || []).forEach((line) => out.push(`<p>${e(line)}</p>`));
  };
  const table = (data) => {
    if (!data) return;
    const numbers = data.numbers || [];
    const cell = (tag) => (value, index) => `<${tag}${numbers[index] ? ' class="n"' : ""}>${e(value)}</${tag}>`;
    out.push("<table>", `<thead><tr>${data.headers.map(cell("th")).join("")}</tr></thead>`, "<tbody>");
    data.rows.forEach((row) => out.push(`<tr>${row.map(cell("td")).join("")}</tr>`));
    out.push("</tbody>", "</table>");
  };
  paragraph(model.lines);
  (model.sections || []).forEach((section) => {
    const tag = section.level === 3 ? "h3" : "h2";
    out.push(`<${tag}>${e(section.heading)}</${tag}>`);
    paragraph(section.lines);
    table(section.table);
  });
  if (model.footer) out.push(`<footer>${e(model.footer)}</footer>`);
  out.push("</body>", "</html>", "");
  return out.join("\n");
}

// The format comes from the file name: "md" or "html". Anything else is "".
function formatOf(fileName) {
  const name = String(fileName).toLowerCase();
  if (name.endsWith(".md")) return "md";
  if (name.endsWith(".html")) return "html";
  return "";
}

function render(model, format) {
  return format === "html" ? html(model) : markdown(model);
}

module.exports = { render, formatOf, escapeHtml, escapeMarkdown };
