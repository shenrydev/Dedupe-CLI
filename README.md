# Dedupe CLI

[![Tests](https://github.com/shenrydev/dedupe-cli/actions/workflows/test.yml/badge.svg)](https://github.com/shenrydev/dedupe-cli/actions/workflows/test.yml)

Find duplicate records in a CRM export from the command line.

Point it at a CSV of accounts, contacts or leads. It tells you which records are the same company or person, which one to keep, and which rows of a new list you already have. It runs on your machine, has no dependencies, and sends nothing anywhere.

It uses the same matching engine as the [CRM Dedupe Auditor](https://github.com/shenrydev/crm-dedupe-auditor), which does this in a browser. Use the browser tool for a one-off look. Use this when the file is large, when you want it in a script, or when you want a cleaned file out the other end.

## Try it

You need [Node.js](https://nodejs.org) 20 or newer. Nothing else.

```bash
npx github:shenrydev/dedupe-cli audit your-export.csv
```

Or keep a copy, which also gives you the sample files:

```bash
git clone https://github.com/shenrydev/dedupe-cli.git
```

```bash
cd dedupe-cli
```

```bash
node bin/dedupe.js audit sample/accounts.csv
```

```
File: sample/accounts.csv
Records: 25
Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)

Duplicate groups: 7 (5 strong, 2 to review)
Records in a group: 14 (56.0% of the file)
Extra records if every group were merged: 7

Group 1. Strong match. 2 records
  Why: Same website: harborpine.example; Same phone: 5550100101; Same name: harbor and pine logistics
  row 2       keep   Harbor & Pine Logistics | https://www.harborpine.example | billing@harborpine.example | (555) 010-0101
  row 4       merge  Harbor and Pine Logistics, Inc. | harborpine.example/contact | 555.010.0101
```

The sample companies are made up.

## The four commands

| Command | What it does |
|---|---|
| `dedupe audit <file.csv>` | Reports duplicate groups, why each one matched, and which record to keep. |
| `dedupe check <crm.csv> <new.csv>` | Checks a new list against your CRM file before you import it. |
| `dedupe clean <file.csv> --out <cleaned.csv>` | Writes a copy with the duplicate rows removed. |
| `dedupe health <file.csv>` | Shows how filled in and how clean each column is. |

### audit

```bash
dedupe audit accounts.csv --out duplicate-groups.csv
```

- Prints the first 10 groups. `--limit 50` prints more.
- `--out` saves every group as a CSV with a suggested action per row: "Keep" or "Merge into row 12".
- `--keep oldest` or `--keep newest` picks the record to keep by date instead of by how complete it is.
- `--close-names` also links names that are one typed character apart, such as "Halcyon Freight" and "Halcyon Frieght".
- `--email-domains` also links records whose emails share a company domain. Free mailboxes such as gmail.com are ignored.

### check

```bash
dedupe check accounts.csv trade-show-leads.csv --out new-leads.csv --new-only
```

- Tells you how many rows of the new list are already in the CRM file, and which CRM row each one matches.
- `--out` saves the new list with a status column. Add `--new-only` to save just the rows that are safe to import, with their original columns.
- The two files can have different column names. Each file's columns are worked out on their own.

### clean

```bash
dedupe clean accounts.csv --out accounts-clean.csv --removed removed-rows.csv
```

- Removes duplicate rows from strong groups and keeps one record per group.
- Groups that need a person to look at them are left alone. `--include-possible` removes those too.
- `--removed` saves the rows that were taken out, with the row each one was a duplicate of.
- Rows are removed, not merged. A value that existed only on a removed row is not in the cleaned file. If you need those values, use `audit --out` and merge in your CRM.
- Your original file is never changed.

### health

```bash
dedupe health accounts.csv
```

```
Column          Filled      Empty    Fillers  Problems
Account ID      100.0%          0          0
Account Name     92.0%          0          2
Website          76.0%          5          1  none
Phone            80.0%          5          0  1 not a usable phone number
Billing Email    68.0%          8          0  none
```

"Fillers" are values such as N/A, unknown or test that stand in for nothing.

## How matching works

Each record is reduced to a few cleaned-up signals. Records that share a signal are linked, and linked records form a group.

| Signal | What is cleaned up |
|---|---|
| Name | Letter case, punctuation, "&" and "and", a leading "The", legal endings such as Inc, LLC, Ltd, GmbH |
| Website | `http://`, `www.`, paths and trailing slashes, so only the domain is compared |
| Email | Letter case and surrounding spaces |
| Phone | Everything but the digits, and a leading country code 1 |
| Person | First name, last name and company together, for contact and lead files |

A group is a **strong match** when records share an email, or agree on two different kinds of signal. A group that shares only one name, website or phone **needs review**, because two real companies can share a switchboard number or a parent company's website.

Values such as "N/A" and "unknown" are never treated as a match. A value shared by more than 25 records is treated as a default and ignored. Change that with `--max-shared`.

## Choosing columns

Columns are guessed from the header row, and the report says which ones were used. To choose them yourself, name a column by its header text or its position:

```bash
dedupe audit contacts.csv --email "Work Email" --phone 7 --name none
```

`none` turns a guessed column off. For contact and lead files, `--first-name`, `--last-name` and `--company` match people.

## In scripts and CI

```bash
dedupe audit accounts.csv --json > report.json
```

```bash
dedupe check accounts.csv import.csv --fail-on-duplicates
```

- `--json` prints the full result as JSON on standard output.
- `--fail-on-duplicates` exits with code 1 when duplicates are found, so a pipeline can stop an import.
- Exit codes: `0` done, `1` duplicates found with `--fail-on-duplicates`, `2` could not run.

Run `dedupe --help` for every option.

## Limits

- Files up to 200 MB and 1,000,000 records. Raise the record limit with `--max-rows`. A 200,000 record file takes about 3 seconds.
- CSV files only, comma, semicolon or tab separated. Export from your CRM as CSV.
- It reads exports. It does not connect to your CRM and cannot change it.
- Matching is exact on cleaned values, plus the optional close-spelling match on names. It does not use AI and does not guess.

## Security

Your file stays on your machine. The program has no dependencies, never opens a network connection, never changes the file it reads, and will not replace an existing file unless you pass `--force`. Tests enforce each of these. See [SECURITY.md](SECURITY.md).

## Development

```bash
node --test
```

There is no build step and nothing to install.

## License

[MIT](LICENSE). Built by [Sean Henry](https://seankhenry.com).
