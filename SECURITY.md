# Security

A CRM export is customer data. This tool is built so that data never leaves your machine.

## What this tool does with your file

- It reads the files you name on the command line, and nothing else.
- It never opens a network connection. There is no telemetry, no update check, and no login.
- It never changes a file it reads.
- It writes a file only when you pass `--out` or `--removed`, and only to the path you give.
- It will not replace a file that already exists unless you pass `--force`.
- Saved files are created so that only your user account can read them.
- Nothing is kept between runs. There is no cache and no config file.

## How to check this yourself

1. Read the source. It is five small files: `bin/dedupe.js`, `lib/cli.js`, `lib/csv.js`, `lib/match.js`, `lib/health.js`.
2. Search them for `require(`. The only modules loaded are Node's file system and path modules, the files above, and in one file, `lib/xlsx.js`, Node's built-in `zlib`. An .xlsx file is a zip of XML, and `zlib` is what unpacks it. It is used for one call that unpacks into memory with a size limit. It cannot open files or reach the network. A test fails if any other file loads it, or if that file loads anything else.
3. Open `package.json`. It lists no dependencies and no install scripts.
4. Turn off your internet connection and run it. It works the same.

## What it defends against

| Attack | Defense |
|---|---|
| Your records being sent somewhere | The code loads no network module and has no code that makes a request. A test fails if one is added. |
| A compromised dependency | There are none, and no lock file to tamper with. |
| A script that runs when you install | The package has no install scripts. |
| A cell that takes over your terminal | Text from a file is never printed raw. Control characters, escape sequences and text-direction overrides are replaced with spaces before anything is shown. |
| A cell that contains a spreadsheet formula | In every saved file, a cell that starts with `=`, `+`, `-`, `@`, tab, or return gets a leading `'`, so a spreadsheet shows it as text and does not run it. |
| Overwriting your data by mistake | The output can never be a file being read, including through a link to it. An existing file is not replaced without `--force`. |
| Running text as code | The code has no `eval`, builds no functions from text, and starts no other programs. |
| A huge or broken file | Files over 200 MB are refused. Reading stops at 1,000,000 records unless you raise the limit. Files that are not text are refused. |
| Odd option names reaching program internals | Options are checked against a fixed list. Anything else is refused. |
| Other people on a shared machine reading the results | Saved files are readable by your user account only. |

Tests in `test/security.test.js` check these on every change, so a later edit cannot quietly remove one.

## Limits you should know

- `npx github:shenrydev/dedupe-cli` runs whatever is in this repository at that moment. If that matters to you, clone the repository, read it, and run your own copy. You can also pin a commit: `npx github:shenrydev/dedupe-cli#<commit>`.
- The saved files contain your records. Treat them like the original export.
- `--json` output is meant for programs. If you print it to a terminal, file contents inside it are escaped by the JSON format, not by this tool's terminal cleaning.
- The leading `'` added to formula-like cells is visible in some spreadsheet apps. Remove it before importing the file anywhere that would keep it.
- On Windows, the "only your user account can read saved files" protection depends on the folder's own permissions.
- The tool matches on cleaned values. A group marked "strong match" is still a suggestion. Look before you delete.

## Supply chain

- Zero dependencies and zero build step. What is in the repo is what runs.
- The test workflow pins its one GitHub Action to a commit and has read-only permissions.
- Dependabot keeps that pinned action current.

## Reporting a problem

Open a private report from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
