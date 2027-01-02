# Changelog

What changed in each version of Dedupe CLI, newest first. Written from the commit history.

## 0.9.0 (2026-12-31)

Added

- `dedupe apply` takes the record to keep in each group from the reviewed file. A "Keep record" column names it, on any row of the group, by its row (`row 4` or `4`) or by its record ID from the `--id` column. An empty cell goes by `--keep`, as before. The named record is the one that stays in the cleaned copy, the removed rows file and the merge map, and the one that is filled with `--merge`. A value that is not a record of its group, that names two records, or that could mean two records stops the run with code 2 and nothing is written. `--json` has `groupsKeptByReview`.
- `dedupe apply <file> --plan <merge-plan.csv> --out <merged.csv>` writes the merged file from a merge plan a person has edited. The rows under "Merge rows" go into the row under "Keep row", and the kept record takes each "Planned value". No matching is run. Before anything is written, every group of the plan is checked against the file by its "Check" fingerprint. If one group no longer fits, because a record was edited, rows moved, the plan is for another file, or "Keep row", "Merge rows" or "Check" was changed, the run stops with code 2 and writes nothing. A plan nobody edited gives the same file as `clean --merge --include-possible`. `--removed` and `--merge-map` work with it.
- `dedupe diff <before> <now> --id <column>` compares two exports by record ID: the records added, removed and changed, with each changed field and its value before and now. It prints text, CSV with `--format csv` or JSON Lines with `--format jsonl`, takes `--json`, and saves every difference with `--out`. `--fail-on-change` exits with code 1 when the exports differ. It reads CSV, .xlsx and standard input like the other commands, and runs no matching.

Changed

- The groups file saved by `audit --out` has one more column at the end, "Keep record", empty. The columns before it are where they were. A groups file saved by an earlier version has no such column and is applied exactly as before.
- The merge plan saved by `--merge-plan` has one more column at the end, "Check". The 17 columns before it are where they were. A plan saved by 0.8.0 has no "Check" and is refused by `apply --plan`: save a new one.
- Exit code 1 now also means "the two exports differ", on `diff` with `--fail-on-change` only. Everything that could not run is still code 2, including a plan that does not fit and a keep value that is not in its group. Codes 0 and 3 are unchanged.
- The line `apply` prints about removed rows says where the kept record came from when a reviewer named one, such as "keeping the record named in the decisions file in 2 groups and the most complete record in the other 2". Without a named record it reads as before.
- `--format` on `diff` takes `text`, `csv` or `jsonl`. On `audit` and `health` it is unchanged.
- `lib/diff.js` is a new file with no file access. `lib/match.js` is unchanged.

Fixed

- A row typed in the "Keep record" column was looked up in the export as it is now, and never checked against the record the reviewer saw. After the export was sorted, `row 3` could keep another record of the group and the run ended with code 0. `apply` now checks a typed row against the groups file: the row of the export has to hold the record the groups file shows on that row, by its ID where the ID is used as one and else by its matched values as the matching cleans them (see below). If it does not, or the groups file no longer shows that row, the run stops with code 2, names the group and the row, and writes nothing. A record ID still names its record after a sort.
- A decisions file with one row for each group lost its "Keep record" column when the export had a column of that name, so a value such as `row 99` was never looked at. The rule that the reviewed file must hold one more such column than the export now applies only to a file that carries the export's columns.
- `diff` between an export and a file this tool saved from it reported every formula-like cell as changed, because of the leading `'` a saved CSV gives a cell that starts with `=`, `+`, `-` or `@`, and reported a record with such an ID as one removed and one added. That guard is now read through in cells and IDs before they are compared. An apostrophe a saved file would not have added is still text.
- The row check of the "Keep record" column was skipped, without a word, when a column name of the export starts with `=`, `+`, `-` or `@`: the groups file holds such a name with a leading `'`, so the export's columns were not found in it. The guard is now read through in column names on both sides. A groups file that has a "Row in file" column and does not hold every column of the export by its name now refuses a typed row with code 2. It no longer skips the check.
- The row check took two rows for the same record when they held the same text in the `--id` column, also for a filler such as `N/A` or an ID that is on several rows. An ID now confirms a row only where the tool uses it as an ID. Otherwise the record is known by its values.
- Without a usable ID the row check compared every cell as text, so a groups file that a spreadsheet program had saved again (a Zip without its leading zero, a date in another form) was refused as if the export had been sorted. The record is now known by its matched columns, cleaned as for matching. Where other records of the group have the same cleaned values, the cells in which they differ have to be the same text. The message of a refused row now reads "row 3 of the export does not match the record that file shows on row 3" and says that the export may have changed or been sorted, or that a spreadsheet program may have reformatted the groups file. The README and SECURITY.md say what is compared and what is not told apart.
- `diff` did not read the guard through in column names. An export with a column `@handle` and its saved copy were reported as differing in a column each (`Columns only in the newer file: '@handle`), `--fail-on-change` exited with code 1, changes in that column were not seen, and `--id "-Id"` did not find the column `'-Id` of the saved copy. Column names are now read like cells, and a compared column is shown without the guard.
- The README said keep rules in a settings file are used by `clean --merge` only. They are also used by `apply --merge` and `audit --merge-plan`. Its list of options that have to be typed on the command line now names `--merge-plan`, `--plan`, `--baseline`, `--write-baseline` and `--ignore-values` too.

## 0.8.0 (2026-12-30)

Added

- `dedupe audit <file> --merge-plan <file.csv>` saves a plan for a merge. For each duplicate group it names the record to keep and the step of the `--keep` rule that decided: the most filled cells, the newest or oldest date in the date column, or first in the file on a tie. For each column where a merge would do something it has one row: an empty cell filled from another row, with that row and its ID, or a kept value that other rows disagree with, flagged as a conflict with the other values shown. It follows `--keep`, `--date-column` and `--prefer`, and is worked out by the code `clean --merge` runs, so the two agree. It only writes the plan: nothing is merged and the file that was read is never changed. `--json` has the counts under `mergePlan`.
- `dedupe audit <file> --format jsonl` prints one JSON object for each duplicate group, one on each line, and nothing else, for a pipeline. The keys are fixed and listed in the README: `group`, `key`, `confidence`, `size`, `reasons`, `keep` and `records`. With `--out` the lines are saved to that file through the checked writer. The exit codes are unchanged.
- `--prefer` now also works on `audit`, with `--merge-plan` only.
- The audit prints how many records hold a filler or a repeated ID, and `--json` has it as `idsNotUsed` when `--id` is given.

Fixed

- A filler such as N/A in the `--id` column, or one ID on more than one row, made different duplicate groups get the same baseline fingerprint and the same group key. A new group was then reported as known, so `--baseline --fail-on-duplicates` let it through, and a "not a duplicate" decision on one group skipped the other. Such an ID is now treated as no ID, and the record goes by its cleaned values, as in the merge map.
- An input that exists but cannot be read ended with a stack trace and code 1, which means "duplicates found". It now ends with code 2 and one line. Any error the program does not expect is caught at the top and ends with code 2 and one line as well.
- `--max-shared` above what the matcher can hold ended with "Map maximum size exceeded" and code 1. It is now refused above 2,000 with code 2. A run that still shares too many values stops with code 2 and says to lower `--max-shared` or to use `--ignore-values`. The hint about a value that is too common no longer advises a number over 2,000.
- A `newest` or `oldest` keep rule, from `--prefer` or a settings file, passed over a record whose date could not be read and chose among the rest, so with day-first dates such as `25/12/2023` next to `05/06/2024` it could take the wrong record's value without a word. It now settles nothing for that column when only some of the dates can be read: the kept value stays, the conflict is reported, and the row is named in the `clean --merge` and `apply --merge` result, in the removed rows file, in `--json` as `dateNotRead`, and in the "Rule" column of a merge plan. This is the same outcome as the keep rules of the browser auditor.
- `dedupe health` on a file with 200,000 columns, and a listing of about 140,000 groups from several files, overflowed the stack. So could a keep rule over a very large group.
- With two outputs, a second one in a folder that does not exist was found only after the first was written. The folder of every output is now checked before the first write, so nothing is written.
- Headers `A, A, A (2)` were read as `A, A (2), A (2)`. They are now `A, A (3), A (2)`: a header that is unique as typed keeps its name.

Changed

- What changes for files with filler or repeated IDs: the group keys and baseline fingerprints of groups that hold such a record are different from 0.7.0. With an old baseline those groups show once as new, and the old entries as resolved. Save a new baseline with `--write-baseline`. A "not a duplicate" decision on such a group has to be marked again. Files whose IDs are real and on one row each are not affected: their keys and fingerprints are the same as in 0.7.0, baselines saved by 0.7.0 load and match, and a test holds a 0.7.0 baseline to check it. An ID that is itself a filler word, such as `x` or `test`, is not used as an ID even when it is on one row.
- A settings file with `maxShared` above 2,000 still runs: 2,000 is used and one line on standard error says so. Typed on the command line, a larger value is refused.
- A file that cannot be found says "Cannot find". One that is there and cannot be opened says "Cannot read", with the system's error code.
- `lib/plan.js` is a new file with no file access. `lib/match.js` is unchanged.
- The README table of the other tools in the series lists every one of them.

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
