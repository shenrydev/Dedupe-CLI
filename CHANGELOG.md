# Changelog

What changed in each version of Dedupe CLI, newest first. Written from the commit history.

## 0.7.0 (2026-12-29)

Added

- `dedupe audit <file> --write-baseline <file.json>` saves a baseline of the duplicate groups the run found: one SHA-256 fingerprint for each group, built from the record IDs with `--id` or from the cleaned values without it. The file holds no record values, IDs, headers or file names. The order of the rows does not change it, and it carries a format version.
- `dedupe audit <file> --baseline <file>` reports only the groups that are not in a baseline, so a scheduled run shows what is new. The counts, the printed groups, `--by`, `--top`, the files saved with `--out`, `--merge-map` and `--report`, and the exit code from `--fail-on-duplicates` and `--fail-over` all cover the new groups only. One line gives the number of new, known and resolved groups. They are a `baseline` entry in `--json` and summary rows in Markdown and in a saved report.
- With several files in one run, a baseline tells a record apart by the place of its file in the command as well as by its ID or values, so two files that use the same IDs do not share a fingerprint, and a new group in one is not reported as known from the other. The files have to be given in the same order on every run. The group keys that `--out` and `--decisions` go by are unchanged.
- A baseline says how it was saved, in `members` and `sources`. One saved from another number of files than the run reads is refused with code 2, and so is one without the two entries. A baseline saved by an earlier build of this unreleased version has to be saved again.
- Both options together save the new and the known groups under a second name, to roll the baseline forward.
- A baseline that is missing, is not a baseline, is in another format version or is over 64 MB stops the run with code 2 and a message. A baseline saved with `--id` is refused without it, and the other way round.
- `--write-baseline` needs a name that ends in `.json`, will not replace a file without `--force`, and is never written over a file being read, the baseline named with `--baseline` included. It is refused when the export was cut off at `--max-rows`. `--baseline` is refused then too, because the groups in the rows that were not read would be counted as resolved.

Changed

- Neither new option can be set in a settings file, and both work with `audit` only. Nothing else in `--json` changed, and output without the new options is the same as before.
- `lib/baseline.js` is a new file with no module loaded. It holds the SHA-256 code, and a test compares it with the one built into Node. `lib/match.js` is unchanged.
- The README table of the other tools in the series lists every one of them.

## 0.6.0 (2026-12-27)

Added

- `dedupe audit <file> --fail-over <percent>` exits with code 3 when the share of records in a duplicate group is above the percent, so a scheduled job or a CI step can stop on a dirty export. The percent is a number from 0 to 100, such as `5` or `2.5`. Anything else is refused with code 2. A share equal to the percent passes. The audit prints one line with the result. It is a `failOver` entry in `--json` and a summary row in Markdown and in a saved report. When the share is over, code 3 wins over code 1 from `--fail-on-duplicates`.
- `dedupe audit <file> --top <n>` prints only the n largest groups, by number of records, with a line saying how many groups and records were left out. It also limits the groups in `--json`, where a `top` entry holds the counts, in `--format markdown` and in a report saved with `--report`. A group keeps the number it has in the full list and in the file saved with `--out`. `--out` and `--merge-map` still save every group. It is used in place of `--limit`.
- The README and `--help` list every exit code: 0, 1, 2 and 3.

Changed

- Neither new option can be set in a settings file. Nothing else in `--json` changed, and output without the new options is the same as before.

## 0.5.1 (2026-12-25)

Changed

- The matching engine, `lib/match.js`, is now the same file, byte for byte, as the one in the CRM Dedupe Auditor and the GTM MCP server. A test pins its hash, so the three cannot drift apart. It gained two helpers the other tools use, `groupTies` and `strongTie`, and exports `normalizePersonName`. Matching and every result are unchanged.

## 0.5.0 (2026-12-23)

Added

- `dedupe explain <file> --row <n>` explains one record: the group it is in, the rows it is tied to, the exact cleaned values that matched, and whether each tie alone is strong. `--id <column> --record <value>` names the record by its ID. It says plainly when the record is in no group, and why each of its values linked nothing. It only prints.
- `--ignore-values <file>` takes a text file with one value on each line that must never link records, such as a switchboard number or a generic mailbox. Each value is cleaned the way its column is. It works with `audit`, `check`, `clean`, `apply`, `trend` and `explain`, and the summary says how many listed values were found. The file is only read, is limited to 1 MB, and cannot be named in a settings file.
- `--format markdown` on `audit` and `health` prints the result as a Markdown report to paste into a ticket or a document.
- `--json` results have a new `ignoreValues` entry when a list was given. Nothing else in them changed.

Changed

- Markdown reports, saved or printed, now escape `#` as well, so a cell cannot start a heading.
- The matching engine takes an optional `ignore` function and has a new `signalValues` helper. Matching is unchanged when neither is used.

Fixed

- A bare web address in a cell is no longer left for a Markdown reader to turn into a live link. This covers `--format markdown` and `--report file.md`.

Changed

- The tests now run on Linux and Windows. The macOS job was dropped because the hosted runners kept cancelling it before it started.

## 0.4.1 (2026-12-22)

Fixed

- A group is a strong match only when every record in it is tied by a shared email or by two records agreeing on two kinds of value. A chain of single shared values, such as a name shared with one record and a phone shared with another, now needs review. Before, `clean` could remove such records without review.
- Company and person names in non-Latin scripts are compared on their own letters. Before, a name such as one in Japanese or Cyrillic followed by a legal ending was reduced to that ending.
- `clean`, `apply` and `check --new-only --out` refuse to save a file when a file was cut off at `--max-rows`, because the saved file would be missing records.
- `check --json` reports whether either file was cut off.

## 0.4.0 (2026-12-22)

Added

- `dedupe apply <file> --decisions <reviewed.csv> --out <clean.csv>` writes the cleaned file from a reviewed groups file in one step. Groups marked "merge" are merged. Groups marked "not a duplicate" and groups with no decision are left alone and counted. It takes `--keep`, `--merge`, `--prefer`, `--id`, `--removed` and `--merge-map`, as `clean` does.
- `apply` refuses to write when no group key in the decisions file belongs to a group in the export, and says how many keys matched and how many did not.
- An output can no longer be a hard link to a file being read. This covers `--out`, `--removed`, `--merge-map`, `--report` and the settings file from `init`.
- A test that the npm package holds exactly the intended files, and a `prepublishOnly` script that runs the tests before a publish.
- This change log.

Changed

- The option that starts saved files with a byte order mark is now `--bom`. Its earlier name still works.
- "Merge" and "Undecided" in a Decision column are understood. With `audit`, `clean` and `trend` they no longer count as "not understood".
- `clean` no longer prints the "rows were removed, not merged" note when it removed no rows.
- In an audit of several files, a long file path keeps its end in group lines, so files with the same name stay distinct.
- The tests run on macOS and Windows as well as Linux, and saved files have the same line endings on every system.
- The package keywords no longer name other products.

## 0.3.0 (2026-12-21)

Added

- `--merge-map` on `clean` and `audit` saves winner and loser record IDs for a bulk merge in a CRM.
- `--prefer <column>=<rule>` chooses one column's value across a merged group: `kept`, `longest`, `newest`, `oldest`, `most-common` or `filled-first`.
- `dedupe init` shows the columns that would be guessed and which look doubtful, and can save them as a settings file.

Changed

- The name column is no longer guessed from any header that only contains "name".
- Signed numbers and phone numbers are left as typed in saved files. Other cells that start like a formula still get a leading `'`.
- An option that needs a value refuses another option in its place, so `--out --force` stops with a message.
- A file replaced with `--force` is reset to owner-only permissions.
- Reading standard input waits 10 ms between retries when nothing is there yet.

## 0.2.0 (2026-12-21)

Added

- Reading CSV from standard input, with `-` in place of a file.
- `clean --merge` fills empty cells on the kept record from the rows it replaces, and reports conflicts.
- A settings file loaded with `--config`. It can set matching choices and never a file path.
- Group keys and a decisions file, so a group marked "not a duplicate" is skipped on later runs.
- Street address matching with `--address`, `--city` and `--postal`, and a contacts sample file.
- `--by` on `audit`, for a breakdown of duplicates by owner, source or any column.
- Auditing several files as one set, so duplicates across accounts, contacts and leads are caught.
- `--report` on `audit`, for a Markdown or self-contained HTML report with all file content escaped.
- `dedupe trend` compares two exports and shows new and resolved duplicate groups.
- Reading .xlsx files with a small in-memory reader that refuses oversized, zip64, encrypted and DOCTYPE files.

Changed

- The package is set up for npm, with only the program, the samples and the documents in it.

## 0.1.0 (2026-12-21)

Added

- The matching engine, CSV reader and column health check from the CRM Dedupe Auditor.
- The `dedupe` command with `audit`, `check`, `clean` and `health`.
- Security tests, a test workflow, and the README and security document.
