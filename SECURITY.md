# Security

A CRM export is customer data. This tool is built so that data never leaves your machine.

## What this tool does with your file

- It reads the files you name on the command line, and nothing else.
- It never opens a network connection. There is no telemetry, no update check, and no login.
- It never changes a file it reads.
- It writes a file only when you pass `--out`, `--removed`, `--merge-map`, `--merge-plan`, `--report` or `--write-baseline`, and only to the path you give. `dedupe apply` is the same: it writes the cleaned copy to `--out` and nothing else unless you ask.
- It will not replace a file that already exists unless you pass `--force`.
- Saved files are created so that only your user account can read them.
- Nothing is kept between runs. There is no cache.
- A settings file is read only when you name it with `--config`. Nothing is picked up from the current folder. A settings file can choose columns and matching rules. It cannot name a file to read or write and cannot turn on `--force`, so it can never cause a write.
- An .xlsx file is unpacked in memory. Nothing inside it is ever written to disk.
- An ignore list named with `--ignore-values` is only read. It holds values to compare and nothing else, it is limited to 1 MB, and it cannot be named in a settings file.
- A baseline saved with `--write-baseline` holds one SHA-256 fingerprint for each duplicate group and no record values, IDs, headers or file names. Its name has to end in `.json`. A baseline named with `--baseline` is only read. It is limited to 64 MB, and neither option can be set in a settings file.
- A merge plan saved with `--merge-plan` is a list of suggestions. Making it merges nothing and changes no file that was read. It cannot be named in a settings file.
- `dedupe explain` only prints. It refuses every option that saves a file.
- `--format markdown` and `--format jsonl` print to the screen. They save nothing, except that `--format jsonl` with `--out` saves its lines to that file, through the same checked writer as every other output.
- An error never looks like a result. A file that cannot be read, and any error the program did not expect, end the run with code 2 and one line, never with code 1, which is kept for "duplicates found".
- `dedupe init` only prints, unless you pass `--out`. The settings file it then writes holds column choices and nothing else, and its name has to end in `.json`.

## How to check this yourself

1. Read the source. It is fourteen small files: `bin/dedupe.js`, `lib/cli.js`, `lib/baseline.js`, `lib/csv.js`, `lib/diff.js`, `lib/match.js`, `lib/health.js`, `lib/merge.js`, `lib/plan.js`, `lib/config.js`, `lib/init.js`, `lib/keys.js`, `lib/report.js`, `lib/xlsx.js`.
2. Search them for `require(`. The only modules loaded are Node's file system and path modules, the files above, and in one file, `lib/xlsx.js`, Node's built-in `zlib`. An .xlsx file is a zip of XML, and `zlib` is what unpacks it. It is used for one call that unpacks into memory with a size limit. It cannot open files or reach the network. A test fails if any other file loads it, or if that file loads anything else.
3. Search them for `fs.`. Only `bin/dedupe.js` and `lib/cli.js` touch the file system, and `lib/cli.js` has exactly one call that writes. The merge map, the merge plan, the baseline, the settings file from `init` and every file `apply` saves go through that same call. The other calls read a file, or read facts about one, such as its size, its file number, and whether the folder of an output is there and can be written to.
4. Open `package.json`. It lists no dependencies and no install scripts. Its two scripts are `test` and `prepublishOnly`. Both run the tests. `prepublishOnly` runs on the maintainer's machine before a publish. npm does not run it when you install or run the package.
5. Turn off your internet connection and run it. It works the same.

## What it defends against

| Attack | Defense |
|---|---|
| Your records being sent somewhere | The code loads no network module and has no code that makes a request. A test fails if one is added. |
| A compromised dependency | There are none, and no lock file to tamper with. |
| A script that runs when you install | The package has no install scripts. |
| A cell that takes over your terminal | Text from a file is never printed raw. Control characters, escape sequences and text-direction overrides are replaced with spaces before anything is shown. This covers every command, including the `--by` breakdown, `trend`, `init`, `apply`, `explain`, the Markdown printed by `--format markdown`, and the messages about `--prefer` and `--merge-map`. |
| A cell that contains a spreadsheet formula | In every saved CSV file, a cell that starts with `=`, `+`, `-`, `@`, tab, or return gets a leading `'`, so a spreadsheet shows it as text. A plain signed number such as `-40` and a phone number such as `+1 555 010 0199` are left as typed, because they hold nothing a spreadsheet could run. The `'` means a spreadsheet shows the cell as text and does not run it. |
| A record ID that contains a spreadsheet formula | A merge map is a saved CSV like the others, so its ID cells get the same leading `'`. The "Chosen by rule" notes in the removed rows file do too, and so does every cell of a merge plan: the IDs, the column names, the kept and planned values and the reason a record is kept. |
| A cell that injects markup into a report | Every value in an HTML report is escaped, so a cell holding `<script>` shows as text. The page has no scripts, loads nothing from anywhere, and carries a content security policy that blocks both even if something slipped through. In a Markdown report, saved with `--report` or printed with `--format markdown`, pipes, backticks, brackets, angle brackets, `#`, emphasis marks and backslashes are escaped, and a line break inside a cell becomes a space. A cell, a header or a file name cannot break a table, start a heading, or add a link, an image or HTML. |
| Overwriting your data by mistake | An output can never be a file being read, including through a symbolic link or a hard link to it. A hard link is a second name for the same file, so the tool compares the device and file number of each output with those of every file it read. That covers every input: the data files, the settings file, the decisions file, the ignore list and the baseline. An existing file is not replaced without `--force`. Two outputs cannot share a name. Every output, `--merge-map`, `--merge-plan`, `--write-baseline` and the settings file from `init` included, is checked before the first one is written, and all writes go through one function. The check covers the folder of each output too: it has to exist and take a new file, so a run that cannot save every file saves none. |
| A decisions file applied to the wrong export | `apply` ties a decision to a group only by its group key. It never matches by row number or by anything close. If no key in the decisions file belongs to a group in the export, it stops, says how many keys matched and how many did not, and writes nothing. When some match, the ones that do not are counted and printed, and their decisions are not used. |
| A decision word reaching program internals | The words `apply` accepts in a Decision column are a fixed list, looked up with `Object.hasOwn`. Anything else is counted as not understood and decides nothing. A group whose rows disagree is left alone. |
| A merge map that points a merge at the wrong record | A merge map names records by ID only, and needs `--id`. A merge is left out when either ID is empty or a filler. A whole group is left out when one of its IDs is on more than one row of the file. What was left out is counted and printed. |
| An option value that was forgotten | An option that needs a value refuses another option in its place. `--out --force` stops with a message. It does not write a file named `--force`. |
| A settings file that writes somewhere | A settings file may only hold a fixed list of matching and printing choices. File names and `--force` are refused, as is any unknown key or wrong kind of value. It is read only when named and is limited to 64 KB. The file `init` writes is built from that same list, and a test reads files it writes back through the settings reader. |
| An ignore list that does more than list values | The file named with `--ignore-values` is read through the same checked reader as every other input, is refused over 1 MB or when it is not plain text, and cannot come from standard input. Each line is only ever cleaned and compared with cleaned cell values, in sets that have no built-in names to reach. Nothing in it is a path or an option, its content is never printed, and no output can be written over it. |
| A baseline file that does more than list groups | The file named with `--baseline` is read through the same checked reader as every other input, is refused over 64 MB, and cannot come from standard input. Only seven named keys are looked at, each with `Object.hasOwn`. It must carry the format name and format version 1, say how its records are told apart and from how many files it was saved, and every entry must be 64 lowercase hex characters, or the run stops with code 2 and prints no result. A baseline saved from another number of files than the run reads is refused the same way. Nothing in it is a path or an option, so it cannot name a file to read or write, and its content is never printed. No output can be written over it, with or without `--force`. |
| A baseline that leaks the records | A baseline holds hashes only. Each one is a SHA-256 hash of the record IDs in a group, or of the cleaned values when there is no `--id`. With several files in one run, the place of each record's file in the command (1, 2 and so on) is hashed with it. No file name is. A test checks that no cell of the sample is in a saved baseline. |
| Odd option or key names reaching program internals | Options are checked against a fixed list. Settings file keys are checked against a fixed list too, so a key such as `__proto__` is refused and has no effect. Keep rules are looked up in a fixed list, and a column named in `--prefer` or under `prefer` is only ever text to find among the headers. |
| Running text as code | The code has no `eval`, builds no functions from text, and starts no other programs. |
| A new group passing for a known one | A baseline fingerprint and a group key are built from record IDs only when each ID is a real value on one row of its file. A filler such as N/A in the ID column, or one ID pasted down many rows, is not used: those records go by their cleaned values. Otherwise two different groups would share a fingerprint, and a check in CI with `--baseline --fail-on-duplicates` would let a new group through. The run prints how many records that is. |
| A file built to make the run crash and look like a finding | A file that cannot be opened, a header row of 200,000 columns, a list of over 100,000 groups, and more shared values than the matcher can hold all end with code 2 and one line. `--max-shared` is refused above 2,000. An error nothing expected is caught at the top of the program and ends with code 2 and one line, with control characters removed and no stack trace. |
| A huge or broken file | Files over 200 MB are refused, and so is standard input past 200 MB. Reading stops at 1,000,000 records unless you raise the limit. Files that are not text are refused. |
| An .xlsx file built to exhaust memory (a zip bomb) | The reader unpacks only the few parts it needs, in memory, and refuses a workbook that unpacks to more than 400 MB in total, whatever sizes the file claims. More than 2,000 entries, or more than 50 million cells, is refused. |
| An .xlsx file built to write or read outside itself | Names inside the zip are only compared as text. They are never used as paths, so `../` leads nowhere, and no entry is ever written to disk. |
| An .xlsx file with XML tricks | Any part with a document type or entity declaration is refused. Only the five standard XML entities and numbered characters are decoded, so nothing can expand, and nothing outside the file can be pulled in. |
| An .xlsx file in a form the reader does not fully check | zip64 files, split archives, encrypted files and unknown compression methods are refused with a message. Formulas are not calculated and macros are never touched. |
| Other people on a shared machine reading the results | Saved files, reports included, are readable by your user account only. |

Tests in `test/security.test.js` check these on every change, so a later edit cannot quietly remove one. The tests for each feature add more, including hostile .xlsx files built in memory.

## Limits you should know

- `npx github:shenrydev/dedupe-cli` runs whatever is in this repository at that moment. If that matters to you, clone the repository, read it, and run your own copy. You can also pin a commit: `npx github:shenrydev/dedupe-cli#<commit>`.
- The saved files contain your records. Treat them like the original export. That includes reports and the decisions file.
- `--json` output is meant for programs. If you print it to a terminal, file contents inside it are escaped by the JSON format, not by this tool's terminal cleaning.
- `--format jsonl` output is meant for programs too. It holds every cell of every record in a duplicate group, as typed, so treat it like the export. Control characters, line breaks and text-direction marks in a cell are written as JSON escapes, so they cannot reach a terminal or split a line. Formula-like cells are not changed, because JSON is not a spreadsheet file: do not paste its values into one.
- The leading `'` added to formula-like cells is visible in some spreadsheet apps. Remove it before importing the file anywhere that would keep it. This matters most for a merge map, where the cell is a record ID.
- A merge map is a list of suggestions by record ID. The tool cannot check it against your CRM. Loading it is your step, and a merge in a CRM usually cannot be undone. Read the map first, and merge groups marked "Needs review" only after looking at them.
- A merge plan is worked out from the file as it was read, by the same code as `clean --merge`. It cannot see your CRM, and it goes out of date when the records change. Rows marked "Yes" under "Conflict" hold two different real values: decide those by hand.
- A keep rule from `--prefer` replaces the kept record's value in the cleaned copy without counting a conflict. The removed rows file says which rule chose each value.
- The settings file from `init` holds your column headers. If a header is sensitive, so is the file.
- On Windows, the "only your user account can read saved files" protection depends on the folder's own permissions.
- The hard link check needs the file system to give each file a number. Most do. Where one reports no number, the tool cannot tell a hard link from a separate file, and falls back to comparing paths and following symbolic links. Without `--force` an existing file is never replaced in either case.
- `apply` acts on what the "Decision" column says. It cannot tell who typed it. Read the decisions file before you run it, and keep the removed rows with `--removed`.
- `apply` picks the record to keep with `--keep`, not from the decisions file. If that differs from the row the file shows, the run says in how many groups.
- A baseline hides the groups listed in it. A run with `--baseline` prints how many groups were known and left out. Read that line, and run without `--baseline` now and then to see everything. A group that gains or loses a record gets a new fingerprint, so it shows as new again.
- With several files in one run, a baseline tells the same ID in two files apart by the place of each file in the command, not by its name. It cannot tell that the files were given in another order, or that another file was put in the same place. After such a change the groups look new, and where two files use the same IDs a group in one can be taken for a known group of the other. Give the same files in the same order, and save a new baseline when the set of files changes.
- A fingerprint in a baseline cannot be turned back into records. But the hash has no secret in it, so someone who holds the file and already knows, or can guess, the exact records in a group can check that the group is listed. Keep the file with the same care as a list of record IDs.
- The SHA-256 code is in `lib/baseline.js`, written out so that no extra module is loaded. A test compares it with the one built into Node. It is used to tell groups apart, not to protect a secret.
- An ignore list changes which records are grouped. A value listed by mistake hides real duplicates, and `clean` and `apply` act on what is left. The run prints how many listed values were found in the data. Read that line.
- The tool matches on cleaned values. A group marked "strong match" is still a suggestion. Look before you delete. `clean --merge` keeps the kept record's value where rows disagree, so read the conflicts in the removed rows file.
- A Markdown report is plain text with everything from your file escaped. Some viewers still turn a bare web address into a link. The HTML report does not.
- A group key is a short label that tells groups apart. It is not a secret and not a security feature. With `--id` it is built from record IDs. Without it, it is built from cleaned values.
- The .xlsx reader is small on purpose. It reads cell values and ignores everything else in the workbook. A file it is not sure about is refused, not guessed at. If a workbook is refused, save the sheet as CSV.
- A hostile file can still make the program use a lot of memory within the limits above, or make it stop with an error. It cannot make it write, send, or run anything.

## Supply chain

- Zero dependencies and zero build step. What is in the repo is what runs.
- The test workflow pins its one GitHub Action to a commit and has read-only permissions.
- Dependabot keeps that pinned action current.
- The npm package holds only `bin`, `lib`, `sample`, the README, this file, the change log and the license. A test checks the exact list of files, and that no test, workflow or saved output is among them. Nothing publishes it automatically.
- The package is not on npm yet. Until it is, `npx crm-dedupe-cli` does not run this tool. Use `npx github:shenrydev/dedupe-cli`.

## Reporting a problem

Open a private report from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
