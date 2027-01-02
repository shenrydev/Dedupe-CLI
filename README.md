# Dedupe CLI

[![Tests](https://github.com/shenrydev/dedupe-cli/actions/workflows/test.yml/badge.svg)](https://github.com/shenrydev/dedupe-cli/actions/workflows/test.yml)

Find duplicate records in a CRM export from the command line.

Point it at a CSV or .xlsx file of accounts, contacts or leads. It tells you which records are the same company or person, which one to keep, and which rows of a new list you already have. It can merge the duplicates into a cleaned copy, apply the decisions you made in a review with the record you chose to keep in each group, write the merged file from a merge plan you edited, compare two exports by record ID, save a merge map of record IDs for a bulk merge in your CRM, save a merge plan that says which record to keep and why and what each column would take, compare this week's export with last week's, and write a report you can send to someone. It can explain why one record was matched, leave out values you list as never meaning a match, print an audit as Markdown to paste into a ticket, and print one JSON object per duplicate group on each line for a pipeline. It can stop a scheduled job when too large a share of the records are duplicates, print only the largest groups, and keep a baseline so a scheduled run reports only the duplicates that are new. It runs on your machine, has no dependencies, and sends nothing anywhere.

It uses the same matching engine as the [CRM Dedupe Auditor](https://github.com/shenrydev/crm-dedupe-auditor), which does this in a browser. Use the browser tool for a one-off look. Use this when the file is large, when you want it in a script, or when you want a cleaned file out the other end.

## Install

You need [Node.js](https://nodejs.org) 20 or newer. Nothing else. There is nothing to install: `npx` fetches the tool and runs it.

Today, straight from this repository:

```bash
npx github:shenrydev/dedupe-cli audit your-export.csv
```

Once published to npm, under the package name `crm-dedupe-cli`. This does not work yet:

```bash
npx crm-dedupe-cli audit your-export.csv
```

Either way the command inside the package is `dedupe`, which is the name the examples below use. From a copy of the repository it is `node bin/dedupe.js`.

## Try it

Keep a copy, which also gives you the sample files:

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

The sample companies and people are made up.

## The commands

| Command | What it does |
|---|---|
| `dedupe audit <file>` | Reports duplicate groups, why each one matched, and which record to keep. |
| `dedupe audit <file> <file> ...` | Audits several files as one set, so a lead that matches an existing contact is caught. |
| `dedupe check <crm> <new>` | Checks a new list against your CRM file before you import it. |
| `dedupe clean <file> --out <cleaned.csv>` | Writes a copy with the duplicate rows removed, or merged with `--merge`. |
| `dedupe apply <file> --decisions <reviewed.csv> --out <cleaned.csv>` | Writes the cleaned copy from a groups file you reviewed. Only the groups you marked "merge" are merged. |
| `dedupe apply <file> --plan <merge-plan.csv> --out <merged.csv>` | Writes the merged copy from a merge plan you edited. Each kept record takes the planned values. |
| `dedupe diff <before> <now> --id <column>` | Compares two exports by record ID: the records added, removed and changed, with the fields that changed. |
| `dedupe explain <file> --row <n>` | Explains one record: the group it is in, the rows it is tied to, and the cleaned values that matched. |
| `dedupe health <file>` | Shows how filled in and how clean each column is. |
| `dedupe init <file>` | Shows the columns it would guess and which look doubtful, and can save them as a settings file. |
| `dedupe trend <before> <now>` | Compares two exports of the same list: which groups are new, which were resolved. |

A file can be CSV or .xlsx. Use `-` in place of a file to read standard input.

### audit

```bash
dedupe audit accounts.csv --out duplicate-groups.csv
```

- Prints the first 10 groups. `--limit 50` prints more.
- `--top 5` prints only the 5 largest groups, by number of records, and says how many were left out. See [The largest groups](#the-largest-groups).
- `--fail-over 5` exits with code 3 when more than 5% of the records are in a duplicate group. See [In scripts and CI](#in-scripts-and-ci).
- `--out` saves every group as a CSV with a suggested action per row: "Keep" or "Merge into row 12". It also has a "Group key" column and an empty "Decision" column, and its last column is an empty "Keep record" column for [apply](#apply). See [Decisions](#decisions-mark-a-group-not-a-duplicate-once).
- `--keep oldest` or `--keep newest` picks the record to keep by date instead of by how complete it is.
- `--close-names` also links names that are one typed character apart, such as "Halcyon Freight" and "Halcyon Frieght".
- `--email-domains` also links records whose emails share a company domain. Free mailboxes from public email providers are ignored.
- `--by <column>` adds a breakdown by owner, source or any other column. See [Duplicates by owner or source](#duplicates-by-owner-or-source).
- `--report <file>` saves a Markdown or HTML report. See [Reports](#reports).
- `--merge-map <file>` saves the record IDs to merge, for every group. It needs `--id`. See [Merge map](#merge-map-record-ids-for-a-bulk-merge).

### audit with several files

```bash
dedupe audit sample/accounts.csv sample/contacts.csv sample/new-leads.csv
```

```
Files: 3
  sample/accounts.csv (25 records)
    Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)
  sample/contacts.csv (12 records)
    Matching on: Email (email), Phone (phone), First Name (firstName), Last Name (lastName), Company (company), Mailing Street (address), Mailing City (city), Mailing Zip (postal)
  sample/new-leads.csv (8 records)
    Matching on: Company (name), Website (website), Work Email (email), Phone (phone)
Records: 45
The files are read as one list. In each group, "keep" marks the record that would stay if they were one file.

Duplicate groups: 12 (5 strong, 7 to review)
Records in a group: 33 (73.3% of all records)
Extra records if every group were merged: 21
```

- All the files are audited as one set. Each group shows the file and row of every record, such as `contacts.csv row 8`.
- Each file's columns are worked out on their own, so the files can have different headers.
- An option that names a column, such as `--email "Work Email"`, applies to whichever files have that header. The other files keep their guessed columns. A header that is in none of the files is refused.
- `--out` adds a "File" column, and holds the columns of every file.
- When the files hold different kinds of record, read "merge" as "these are the same company or person". An account and a contact are not merged into each other.
- Up to 20 files in one run. `clean` works on one file at a time.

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
- `--merge-map` saves the record ID of each removed row beside the ID of the record that was kept. See [Merge map](#merge-map-record-ids-for-a-bulk-merge).
- Without `--merge`, rows are removed, not merged. A value that existed only on a removed row is not in the cleaned file.
- The cleaned copy is always CSV, also when the input is .xlsx.
- Your original file is never changed.

### clean with --merge

```bash
dedupe clean sample/accounts.csv --out accounts-clean.csv --removed removed-rows.csv --merge --keep oldest --id "Account ID"
```

```
File: sample/accounts.csv (25 records)
Removed: 5 duplicate rows, keeping the oldest record in each group
Kept: 20 records, saved to accounts-clean.csv
Removed rows saved to removed-rows.csv
Left alone: 2 groups that need review. Run "dedupe audit" to see them, or add --include-possible to remove those too.
Filled: 5 empty cells on kept records, from the rows they replaced
Conflicts: 1 cell where rows held different values. The kept record's value stayed. By column: Phone 1
Each conflict is listed in the removed rows file.
```

- An empty cell on the kept record, or one that holds a filler such as N/A, takes the first real value from the rows it replaces.
- Where rows hold different real values, the kept record's value stays and it is counted as a conflict. A conflict is counted once per cell of the kept record.
- The same value typed two ways is not a conflict. "(555) 010-0101" and "555.010.0101" agree. So do "https://www.acme.example" and "acme.example/about".
- With `--removed`, the removed rows file gains two columns: "Copied to kept row" lists the columns that row filled, and "Conflicts" lists each disagreement with both values.
- Name your record ID column with `--id`. IDs always differ between duplicates, so they are left alone and not counted. The date column used by `--keep oldest` or `--keep newest` is left alone too.
- To choose a column's value by a rule, and not from the kept record, see [Keep rules per column](#keep-rules-per-column).

### apply

`clean` decides for you: strong matches go, the rest stay. `apply` does what you decided. Save the groups, mark them, and pass the file back.

1. Save the groups, naming your record ID column:

```bash
dedupe audit sample/accounts.csv --id "Account ID" --out groups.csv
```

2. Open `groups.csv`. In the "Decision" column, type `merge` on any row of a group to merge it, or `not a duplicate` to keep its records apart. Leave it empty if you have not decided. Save the file as CSV. For this example, groups 1, 2, 3 and 6 are marked `merge`, group 7 is marked `not a duplicate`, and groups 4 and 5 are left empty.

3. Write the cleaned file:

```bash
dedupe apply sample/accounts.csv --decisions groups.csv --out accounts-clean.csv --id "Account ID"
```

```
File: sample/accounts.csv (25 records)
Decisions: groups.csv (7 group keys: 7 matched a group in the file, 0 did not)
Merged: 4 groups marked "merge"
Removed: 4 duplicate rows, keeping the most complete record in each group
Kept: 21 records, saved to accounts-clean.csv
Left alone: 1 group marked "not a duplicate"
Left alone: 2 undecided groups. Type "merge" or "not a duplicate" in the Decision column to settle them.
Rows were removed, not merged. Values that existed only on a removed row are not in the cleaned file. Add --merge to keep them.
```

- A group marked `merge` is acted on whether it was a strong match or one that needed review. Group 6 in the example needed review. You looked, so it is merged.
- A group marked `not a duplicate` is left alone. So is a group with no decision, and a group the decisions file does not mention. Each kind is counted.
- When rows of one group disagree, `not a duplicate` wins and the group is left alone.
- A decision that is anything else is counted as not understood and decides nothing.
- A decision reaches a group through its group key, and nothing is guessed. If no key in the decisions file belongs to a group in the export, nothing is written:

```bash
dedupe apply sample/accounts.csv --decisions groups.csv --out accounts-clean.csv
```

```
None of the 7 group keys in groups.csv belong to a group in sample/accounts.csv: 0 matched, 7 did not. Nothing was written. A group key comes from the records in the group, from --id and from the matching options. Use the export the decisions were made on, with the same --id and matching options.
```

- That run left out `--id`, so its keys were built from cleaned values and not from record IDs. Use the same `--id` and matching options as when you saved the groups.
- When at least one key matches, the run goes ahead and prints how many did not. A key that does not match is for a group that is gone or has changed, and its decision is not used.
- `--merge`, `--prefer`, `--keep`, `--removed` and `--merge-map` work as they do with `clean`:

```bash
dedupe apply sample/accounts.csv --decisions groups.csv --out accounts-clean.csv --removed removed-rows.csv --merge-map merge-map.csv --merge --id "Account ID" --force
```

```
File: sample/accounts.csv (25 records)
Decisions: groups.csv (7 group keys: 7 matched a group in the file, 0 did not)
Merged: 4 groups marked "merge"
Removed: 4 duplicate rows, keeping the most complete record in each group
Kept: 21 records, saved to accounts-clean.csv
Removed rows saved to removed-rows.csv
Merge map: 4 rows saved to merge-map.csv, one for each record to merge into the one that was kept
Left alone: 1 group marked "not a duplicate"
Left alone: 2 undecided groups. Type "merge" or "not a duplicate" in the Decision column to settle them.
Filled: 0 empty cells on kept records, from the rows they replaced
Conflicts: 5 cells where rows held different values. The kept record's value stayed. By column: Created Date 4, Account Name 1
Each conflict is listed in the removed rows file.
```

- With every strong group marked `merge` and nothing else decided, `apply` writes the same files as `clean`.
- The record kept in each group is the one you name in the "Keep record" column. See [Choose the record to keep](#choose-the-record-to-keep). Where that cell is empty it is the one `--keep` picks, as with `clean`. Use the same `--keep` rule as when you saved the groups. If the kept record is on another row than the decisions file shows, the run says in how many groups.
- A decisions file saved with "Download decisions" in the [CRM Dedupe Auditor](https://github.com/shenrydev/crm-dedupe-auditor) works too, when the same columns and record ID column were chosen there.
- `--include-possible` is refused. Which groups to act on is what the decisions file says.
- The decisions file is read, never changed, and can never be an output.
- `apply` can also take a merge plan in place of a decisions file. See [Apply an edited plan](#apply-an-edited-plan).

#### Choose the record to keep

The groups file ends with an empty "Keep record" column. To keep another record than the one `--keep` would pick, type it there, on any row of the group:

- a row of the group, as `row 4` or just `4`. These are the numbers in the "Row in file" column.
- a record ID from the `--id` column, such as `A-1003`.

For this example the same groups are marked as above, `A-1003` is typed for group 1 and `row 20` for group 6:

```bash
dedupe apply sample/accounts.csv --decisions groups.csv --out accounts-clean.csv --merge-map merge-map.csv --id "Account ID"
```

```
File: sample/accounts.csv (25 records)
Decisions: groups.csv (7 group keys: 7 matched a group in the file, 0 did not)
Merged: 4 groups marked "merge"
Removed: 4 duplicate rows, keeping the record named in the decisions file in 2 groups and the most complete record in the other 2
Kept: 21 records, saved to accounts-clean.csv
Merge map: 4 rows saved to merge-map.csv, one for each record to merge into the one that was kept
Left alone: 1 group marked "not a duplicate"
Left alone: 2 undecided groups. Type "merge" or "not a duplicate" in the Decision column to settle them.
Rows were removed, not merged. Values that existed only on a removed row are not in the cleaned file. Add --merge to keep them.
```

`merge-map.csv` from that run. Without the two cells, the winners of the first and the last row would be A-1001 and A-1011:

```
Winner ID,Loser ID,Group key,Match,Winner row,Loser row
A-1003,A-1001,g-04c7cf5487efd667,Strong match,4,2
A-1004,A-1007,g-3ca1da095eeacb9f,Strong match,5,8
A-1005,A-1010,g-1627e3c3111833c1,Strong match,6,11
A-1019,A-1011,g-2b70537e0b338e8b,Needs review,20,12
```

- An empty cell goes by `--keep`. A groups file saved before the column existed has no such column and works as it did: every group goes by `--keep`.
- The named record is the one that stays, in the cleaned copy, the removed rows file and the merge map. With `--merge` it is the one that is filled from the others.
- A value is only ever looked up among the records of its own group. One that is not a record of the group stops the run with code 2, and nothing is written:

```
The "Keep record" column of groups-bad.csv names a record that cannot be kept, in 1 group. Nothing was written. Group key g-04c7cf5487efd667: "A-1004", typed on row 3 of that file, is not a record of the group. Its records are on rows 2 and 4, with the IDs "A-1001", "A-1003". Type a row of the group, such as "row 4", or a record ID from the --id column, or leave the cell empty to go by --keep.
```

- That check covers every group of the export the file has a key for, also one that is not marked `merge`.
- A row number says where a record was when the groups file was saved. So a row you type is taken only where that row of the export still holds the record the groups file shows on it. If it does not, the run stops with code 2 and nothing is written:

```
The "Keep record" column of groups.csv names a record that cannot be kept, in 1 group. Nothing was written. Group key g-e363fa0c0b390600: "row 3", typed on row 2 of that file, names row 3, and row 3 of the export does not match the record that file shows on row 3. The export may have changed or been sorted since the groups file was saved, or a spreadsheet program may have reformatted the groups file when it saved it. Name the record by its ID from the --id column, or save the groups file again with "dedupe audit --out" and review that. Type a row of the group, such as "row 4", or a record ID from the --id column, or leave the cell empty to go by --keep.
```

- How a row is checked:
  - With `--id`, where the record has an ID that is used as one, the groups file has to show the same ID on that row. A filler such as N/A, or an ID that is on more than one row of the export, is not used as an ID, here as everywhere else.
  - Otherwise the record is known the way the matching knows it: by its matched columns (name, website, email, phone, address), cleaned as for matching. Those have to come out the same. So a groups file that a spreadsheet program saved again is still applied when it changed other cells, such as a Zip that lost its leading zero, spaces at the end of a cell, or a date in another form.
  - Where other records of the group have the same cleaned values, they are told apart by the cells in which they differ in the export. Those cells have to be the same text in the groups file, with the spaces around them left off. Records that are the same in every cell are one record twice, and either row may be named.
- The limit of that check: it cannot tell a moved record from a reformatted one. If a spreadsheet program rewrote a record ID, a matched value in a way the cleaning does not undo, or a cell that is the only difference between two such records, the row is refused with the message above although the export did not change. Name the record by its ID, or review a freshly saved groups file. The other way round, without an ID two rows with the same cleaned values that differ in no cell are not told apart, and an edit to a cell that is not compared is not noticed.
- The same happens when the line of that row was deleted from the groups file, because what was on it cannot be confirmed. A record ID is looked up by itself, so it names the same record wherever its row is now.
- The row check needs the columns of the export in the reviewed file, as `audit --out` saves them. A column name that starts with `=`, `+`, `-` or `@` is saved with a leading `'` and is found all the same. A file that has a "Row in file" column and does not hold every column of the export by its name, because one was renamed or deleted, cannot confirm a row: a row typed there is refused with code 2. Name the record by its ID.
- A decisions file with one row for each group has no "Row in file" column and shows no records, so a row typed there is looked up in the export as it is now. Name the record by its ID there if the export may have moved.
- The rows of one group may name the same record twice, such as `row 4` on one row and `A-1003` on another. Two different records in one group are refused.
- A record ID needs `--id`. An ID that is on two records of the group is refused, and so is a number that is the ID of one record of the group and the row of another. Write `row 4` for those.
- A leading `'` that a spreadsheet shows before a formula-like ID is read through.
- If the export has a column of its own called "Keep record", the groups file holds both, and the last one is the reviewer's.
- A decisions file with one row for each group, such as one from the browser auditor, can be given a "Keep record" column the same way. It holds no column of the export, so its "Keep record" column is the reviewer's, also when the export has a column of that name.
- `--json` has the number of groups kept this way as `groupsKeptByReview`.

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

`dedupe health accounts.csv --format markdown` prints the same table as Markdown. See [Reports](#reports).

### explain

When a group looks wrong, or a record you expected to match did not, ask about that one record.

```bash
dedupe explain sample/accounts.csv --row 4
```

```
File: sample/accounts.csv (25 records)
Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)

Row 4: Harbor and Pine Logistics, Inc. | harborpine.example/contact | 555.010.0101

Cleaned values on this row
  Website  harborpine.example         On 2 rows. Links this row.
  Phone    5550100101                 On 2 rows. Links this row.
  Name     harbor and pine logistics  On 2 rows. Links this row.

Row 4 is in a duplicate group. Strong match. 2 records. Group key g-fc9407fc821c330a.
  Rows in the group: 2, 4
  Suggested action for this row: merge into row 2

Tied to row 2: Harbor & Pine Logistics | https://www.harborpine.example | billing@harborpine.example | (555) 010-0101
  Same website: harborpine.example
  Same phone: 5550100101
  Same name: harbor and pine logistics
  This tie alone is strong: two kinds of value agree.
```

You can also name the record by its ID:

```bash
dedupe explain sample/accounts.csv --id "Account ID" --record A-1002
```

```
Row 3 (Account ID A-1002): Northgate Dental Supply | northgatedental.example | ap@northgatedental.example | 555-010-0102

Cleaned values on this row
  Email    ap@northgatedental.example  On no other row.
  Website  northgatedental.example     On no other row.
  Phone    5550100102                  On no other row.
  Name     northgate dental supply     On no other row.

Row 3 is not in any duplicate group.
```

- `--row` is the row in the file. Row 1 holds the column names, so the first record is row 2. These are the row numbers `audit` prints.
- `--record` looks the value up in the `--id` column. If the value is on more than one row, the run stops and lists the rows.
- "Cleaned values" are the values the record is matched on, after cleaning. Each one says whether it links the row, is on no other row, is too common to count (`--max-shared`), or is on your ignore list.
- "Tied to" lists each row that shares a value with this one, the exact cleaned values that matched, and whether that tie alone is strong. A tie is strong when the email is the same, or two kinds of value agree.
- A row that is in the group only through another row is listed apart, with a note that it shares no value with this one.
- Use the same matching options as your audit, such as `--close-names`, `--max-shared`, `--ignore-values` and the column options, so the groups are the same.
- `explain` works on one file. It only prints. It takes `--json`.

### trend

```bash
dedupe trend sample/accounts-last-week.csv sample/accounts.csv --id "Account ID"
```

```
Before: sample/accounts-last-week.csv (23 records)
  Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)
Now:    sample/accounts.csv (25 records)
  Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)

                             Before        Now     Change
Records                          23         25         +2
Duplicate groups                  6          7         +1
Strong matches                    5          5          0
Groups that need review           1          2         +1
Records in a group               12         14         +2
Extra records                     6          7         +1

New groups this time: 2
Resolved since before: 1
In both: 5
```

- Give it two exports of the same list, the earlier one first. It then lists the new groups with rows from the newer file, and the resolved groups with rows from the earlier file.
- Groups are told apart by their group key. Name the record ID column with `--id` for the best result: a group then keeps its key when a record is edited or the rows move.
- A group that gained or lost a record counts as one resolved group and one new group.
- `--json` prints the result as JSON. `--report trend.md` or `--report trend.html` saves a report.
- `--fail-on-duplicates` exits with code 1 only when there are new groups.
- `--decisions` skips decided groups on both sides.
- To get the new groups without keeping last week's export, see [Baseline](#baseline-report-only-new-duplicates).

### diff

`trend` compares the duplicate groups of two exports. `diff` compares the records themselves: which were added, which were removed, and which changed, field by field. It needs the record ID column, because a record in one file is paired with the record in the other by its ID and by nothing else.

```bash
dedupe diff sample/accounts-last-week.csv sample/accounts.csv --id "Account ID"
```

```
Before: sample/accounts-last-week.csv (23 records)
Now:    sample/accounts.csv (25 records)
Compared by: Account ID, on 6 columns that both files have

Added:     3
Removed:   1
Changed:   0
Unchanged: 22

Added
  A-1013  row 14  The Summit Row Coffee Company | orders@summitrow.example | Seattle | 2020-06-04
  A-1019  row 20  Lantern Fish Media | lanternfish.example | Chicago | 2020-12-14
  A-1025  row 26  Halcyon Frieght | Memphis | 2024-02-09

Removed
  A-0998  was row 2  Old Mill Bakery Inc. | www.oldmillbakery.example | Madison | 2018-03-02
```

It also shows what a merge did. This compares the sample with the merged file from [Apply an edited plan](#apply-an-edited-plan):

```bash
dedupe diff sample/accounts.csv accounts-merged.csv --id "Account ID" --limit 2
```

```
Before: sample/accounts.csv (25 records)
Now:    accounts-merged.csv (18 records)
Compared by: Account ID, on 6 columns that both files have

Added:     0
Removed:   7
Changed:   2 (3 fields)
Unchanged: 16

Removed
  A-1001  was row 2  Harbor & Pine Logistics | https://www.harborpine.example | (555) 010-0101 | billing@harborpine.example
  A-1006  was row 7  Quill & Ledger Accounting | quillledger.example | 555-010-0106 | hello@quillledger.example
  Showing 2 of 7. Use --limit for more, or --out to save them all.

Changed
  A-1003  row 3, was row 4
    Billing Email: "" to "billing@harborpine.example"
  A-1015  row 10, was row 16
    Phone: "555-010-0199" to "555-010-0106"
    Billing Email: "" to "hello@quillledger.example"
```

How it compares:

- A record is known by the text in its `--id` cell, with the spaces around it left off. Where a record sits in its file does not matter: a record that only moved is unchanged.
- Cells are compared as text, with the spaces around them left off and nothing else changed. `Acme` and `ACME` differ. So do `1` and `1.0`. No cleaning of names, phones or websites is done here, and no matching is run.
- One thing is read through: the leading `'` this tool puts before a cell that starts with `=`, `+`, `-` or `@` in every CSV it saves. `'=SUM(A1)` in a saved file is compared as `=SUM(A1)`, the cell it was saved from, and a record ID and a column name are read the same way: the column `'@handle` of a saved file is the column `@handle` of the export, and `--id "-Id"` finds the column a saved file calls `'-Id`. So an export and the cleaned or merged copy saved from it differ only where a record or a value really changed. Only that exact guard is read through: `'plain` and `plain` differ, and so do `'-5` and `-5`, because a saved file adds no `'` to either. The text result, the CSV, and `changes`, `id` and the names of compared columns in JSON show such a cell without the guard. `fields` holds the cells as they are in the file.
- A column is paired with the column of the same name in the other file, in any letter case and at any place. A column that only one file has is listed on its own line and is not counted as a changed field on every row.
- A record with no ID, with a filler such as N/A for an ID, or with an ID that is on more than one row of either file cannot be paired. Those rows are counted, printed on a line that starts with `Not compared`, and left out of the three lists.
- Both files have to be read in full. A file cut off at `--max-rows` is refused with code 2, because the rest would look added or removed.
- It reads what the other commands read: CSV with commas, semicolons or tabs, .xlsx with `--sheet`, and standard input for one of the two files.

Three ways to get the result:

- Text, as above. `--limit` sets how many records each of the three lists prints. The default is 10.
- `--format csv` prints one line for each added record, each removed record and each changed field:

```bash
dedupe diff sample/accounts.csv accounts-merged.csv --id "Account ID" --format csv
```

```
Change,ID,Row before,Row now,Field,Before,Now
Removed,A-1001,2,,,,
Removed,A-1006,7,,,,
Removed,A-1007,8,,,,
Removed,A-1010,11,,,,
Removed,A-1013,14,,,,
Removed,A-1014,15,,,,
Removed,A-1019,20,,,,
Changed,A-1003,4,3,Billing Email,,billing@harborpine.example
Changed,A-1015,16,10,Phone,555-010-0199,555-010-0106
Changed,A-1015,16,10,Billing Email,,hello@quillledger.example
```

- `--format jsonl` prints one JSON object for each record that differs, one on each line. The last line of the same comparison:

```json
{"change":"changed","id":"A-1015","rowBefore":16,"rowNow":10,"fields":null,"changes":[{"field":"Phone","before":"555-010-0199","now":"555-010-0106"},{"field":"Billing Email","before":"","now":"hello@quillledger.example"}]}
```

| Key | Value |
|---|---|
| `change` | `"added"`, `"removed"` or `"changed"`. |
| `id` | The record ID. |
| `rowBefore`, `rowNow` | The record's row in each file, or `null` where it is not in that file. Row 1 holds the column names. |
| `fields` | For an added or a removed record: every column of the record, by column name, as in the file. `null` for a changed record. |
| `changes` | For a changed record: a list of `{ "field", "before", "now" }`. `null` for the others. |

- The keys are the same on every line. Later versions may add keys. They will not rename or remove these.
- `--out <file>` saves every difference as that CSV, or as JSON Lines with `--format jsonl`, and prints the text result. It is written like every other output: never over a file being read, and not over an existing file without `--force`.
- Printed CSV is one line for each row: a line break or a control character inside a cell is printed as a space, so nothing in a cell can reach a terminal. The file saved with `--out` keeps the cells as they are, and gives a cell that starts with `=`, `+`, `-` or `@` the leading `'` every saved CSV gets. JSON Lines write such characters as escapes and change no cell.
- `--json` prints one document with the counts, the columns compared, the rows not compared and every record that differs.
- `--fail-on-change` exits with code 1 when a record was added, removed or changed, or when a column is in one of the two files only. With no difference it exits with 0. A run that could not start is code 2 either way. Rows that could not be compared are not a difference, so read the `Not compared` line, or `notCompared` in `--json`.
- `diff` only reads the two files. It writes nothing unless you pass `--out`.

### init

```bash
dedupe init sample/accounts.csv
```

```
File: sample/accounts.csv (25 records)

Columns guessed for matching
  --name        Account Name
  --website     Website
  --email       Billing Email
  --phone       Phone
  --first-name  not found
  --last-name   not found
  --company     not found
  --address     not found
  --city        not found
  --postal      not found

Date column, for --keep oldest and newest: Created Date
Could be the record ID, because no value is used twice: Account ID
Record ID, for --id: Account ID

Doubtful guesses: none

Settings
  {
    "name": "Account Name",
    "website": "Website",
    "email": "Billing Email",
    "phone": "Phone",
    "dateColumn": "Created Date",
    "id": "Account ID"
  }

Nothing was saved. Add --out <settings.json> to save these settings, then pass that file with --config.
```

- Run it first on a new export. It shows what the other commands would guess, before you trust a report built on those guesses.
- It writes nothing unless you add `--out`. The name has to end in `.json`:

```bash
dedupe init sample/contacts.csv --out contacts-settings.json
```

```bash
dedupe audit sample/contacts.csv --config contacts-settings.json
```

- The saved file is a [settings file](#settings-file) in the exact form `--config` reads. It holds column choices only. It cannot hold a file name.
- A column is listed as a possible record ID when it has at least two values and no value is used twice. Columns already used for matching, and the date column, are not listed. One is chosen for `--id` only when its header reads like an ID and every record has a value. Otherwise name it yourself with `--id`.
- "Doubtful guesses" looks at the values under each guessed column. It flags a column that is empty, a name or email column where most values repeat, an email, website, phone or address column where most values are not that kind of value, and a date column where most values cannot be read as dates.
- To see a doubtful guess, point the name at the wrong column of the contacts sample:

```bash
dedupe init sample/contacts.csv --name Owner
```

```
Doubtful guesses
  --name  Owner: It holds 3 different values in 12 filled cells. Most values repeat, so it may not be a name.
          To turn it off, add --name none, or set "name" to "none" in the settings file.
```

- Any column option you type is used in place of the guess and is saved. `--name none` is saved as `"name": "none"`, so the column stays off.
- A header that would be misread, such as one that is only a number, is saved by its position.
- `--json` prints the same as JSON.

## Merge map: record IDs for a bulk merge

A cleaned copy is a new file. To fix the records where they live, your CRM needs to know which record to merge into which. A merge map is that list.

```bash
dedupe clean sample/accounts.csv --out accounts-clean.csv --merge-map merge-map.csv --id "Account ID"
```

```
File: sample/accounts.csv (25 records)
Removed: 5 duplicate rows, keeping the most complete record in each group
Kept: 20 records, saved to accounts-clean.csv
Merge map: 5 rows saved to merge-map.csv, one for each record to merge into the one that was kept
Left alone: 2 groups that need review. Run "dedupe audit" to see them, or add --include-possible to remove those too.
Rows were removed, not merged. Values that existed only on a removed row are not in the cleaned file. Add --merge to keep them.
```

`merge-map.csv` from that run:

```
Winner ID,Loser ID,Group key,Match,Winner row,Loser row
A-1001,A-1003,g-04c7cf5487efd667,Strong match,2,4
A-1004,A-1007,g-3ca1da095eeacb9f,Strong match,5,8
A-1005,A-1010,g-1627e3c3111833c1,Strong match,6,11
A-1006,A-1015,g-fdb89b2a1c0dc8a3,Strong match,7,16
A-1008,A-1013,g-e8259a9764d940ad,Strong match,9,14
```

- One row per record that would be merged away. "Winner ID" is the record that stays. "Loser ID" is the record to merge into it. A group of three records gives two rows with the same winner.
- It needs `--id <column>`. A bulk merge is done by record ID, so without an ID column the map is refused.
- With `clean`, the map holds the groups that `clean` acted on: strong matches, plus groups that need review when you add `--include-possible`. It always agrees with the cleaned copy.
- With `apply`, the map holds the groups you marked `merge`.
- With `audit`, the map holds every group, and the "Match" column says "Strong match" or "Needs review":

```bash
dedupe audit sample/accounts.csv --id "Account ID" --merge-map merge-map.csv
```

```
Saved the merge map to merge-map.csv: 7 rows, one for each record that would be merged away.
2 rows are from groups that need review. Read the Match column before you merge anything.
```

- A merge by ID is only safe when the ID points at one record. A merge is left out when the winner or the loser has an empty ID cell, or a filler such as N/A. A whole group is left out when one of its IDs is on more than one row of the file. Both are counted and printed, and are in the `--json` result.
- Groups you marked "not a duplicate" with `--decisions` are not in the map.
- "Group key" is the same key as in the saved groups file. "Winner row" and "Loser row" are row numbers in the file you read.
- The map works on one file at a time, also with `audit`.
- The winner is the record `--keep` picks. Use the same `--keep` rule when you make the map and when you merge.
- The tool does not merge anything in your CRM. It writes the list. You load it with your CRM's own bulk merge or import tool, after you have read it.

## Merge plan: which record to keep, and what each column would take

A merge map says which record goes into which. A merge plan says what the merge would do before anyone does it: the record to keep in each group and the reason, the empty cells that would be filled and from which row, and the cells where two records hold different values.

```bash
dedupe audit sample/accounts.csv --id "Account ID" --keep newest --merge-plan merge-plan.csv
```

```
Saved the merge plan to merge-plan.csv: 7 groups, 2 empty cells to fill on kept records, 6 conflicts to settle by hand.
It is a plan. Nothing was merged, and the file you read was not changed.
```

The first rows of `merge-plan.csv` from that run:

```
Group,Group key,Match,Records,Keep row,Keep ID,Why kept,Merge rows,Field,Action,Kept value,Planned value,From row,From ID,Rule,Conflict,Other values,Check
1,g-04c7cf5487efd667,Strong match,2,4,A-1003,Newest date in Created Date: 2022-04-06,2,Billing Email,Fill,,billing@harborpine.example,2,A-1001,,No,,p-cc05e540aedfb576
2,g-3ca1da095eeacb9f,Strong match,2,5,A-1004,Newest date in Created Date: 2023-09-17,8,,None,,,,,,No,,p-39e7bb8b88afd7ab
3,g-1627e3c3111833c1,Strong match,2,6,A-1005,Newest date in Created Date: 2024-02-28,11,,None,,,,,,No,,p-c765ae5165ebe8df
4,g-fdb89b2a1c0dc8a3,Strong match,2,16,A-1015,Newest date in Created Date: 2022-04-26,7,Phone,Keep,555-010-0199,555-010-0199,,,,Yes,row 7: 555-010-0106,p-9f956a6654f8edbb
4,g-fdb89b2a1c0dc8a3,Strong match,2,16,A-1015,Newest date in Created Date: 2022-04-26,7,Billing Email,Fill,,hello@quillledger.example,7,A-1006,,No,,p-9f956a6654f8edbb
```

The file has one row for each column of a group where a merge would do something. A group where it would do nothing has one row with the action "None", so every group is in the file.

| Column | What it holds |
|---|---|
| Group, Group key, Match | The group's number and key, as in the groups file from `--out`, and "Strong match" or "Needs review". |
| Records | How many records are in the group. |
| Keep row, Keep ID | The record to keep: its row in the file, and its ID when you name `--id`. |
| Why kept | The step of the rule that decided, in words. See below. |
| Merge rows | The rows that would be merged into the kept record. |
| Field | The column this row of the plan is about. |
| Action | `Fill`: the kept record's cell is empty and takes a value from another row. `Keep`: the kept record's value stays, and other rows hold something else. `Replace`: a keep rule chose another row's value over the kept one. `None`: nothing to do. |
| Kept value, Planned value | What the kept record holds now, and what it would hold after the merge. |
| From row, From ID | The row the planned value comes from. Empty when it is the kept record's own. |
| Rule | The keep rule from `--prefer` that chose the value, when one did. |
| Conflict | `Yes` when two different real values are left for a person to settle. Otherwise `No`. |
| Other values | The different values on the other rows, each with its row. |
| Check | A short fingerprint of the rows of the group as the file held them, for [apply --plan](#apply-an-edited-plan). The same on every row of a group. Added in 0.9.0, as the last column. |

How the record to keep is chosen. It is the rule you give with `--keep`, and "Why kept" names the step that decided:

1. `--keep complete`, the default: the record with the most filled cells. A filler such as N/A does not count as filled. Example: `Most filled cells: 7 of 7`.
2. `--keep newest` or `--keep oldest`: the record with the newest or oldest date that can be read in the date column, which is guessed from the headers or named with `--date-column`. Example: `Newest date in Created Date: 2022-04-06`. When no date in the group can be read, it falls back to step 1 and says so.
3. A tie at any step goes to the record that comes first in the file, and the reason names the rows it tied with. Example: `Tied on filled cells (7 of 7) with row 22. First in the file`.

How each column is planned:

- An empty cell on the kept record, or a filler such as N/A, takes the first real value in the other rows, in file order.
- Where the kept record has a real value and another row has a different one, the kept value stays and the row says `Yes` under "Conflict". A phone number, website, email or name typed two ways is the same value, not a conflict.
- The `--id` column is never filled or compared, and neither is the date column that chose the record to keep.
- `--prefer <column>=<rule>` works here as it does with `clean --merge`, and so do keep rules in a settings file. A column a rule settles is not a conflict, and "Rule" names the rule. When a `newest` or `oldest` rule settles nothing because a date could not be read, "Rule" says so and names the row, such as `newest: settled nothing, the date on row 2 could not be read`.
- The plan is worked out by the code `clean --merge` runs, so with the same options the two agree. In the run above, `clean --merge --include-possible --keep newest --id "Account ID"` fills the same 2 cells and counts the same 6 conflicts.
- To carry a plan out after you have edited it, see [Apply an edited plan](#apply-an-edited-plan).
- `--merge-plan` works with `audit`, on one file. It holds every group the run reports, strong or not: groups skipped with `--decisions` and groups known from `--baseline` are not in it. `--top` and `--limit` do not shorten it.
- It only writes the plan. The file you read is never changed, nothing is merged, and no record in your CRM is touched. Like every saved file, it is never written over a file being read, never replaces a file without `--force`, and cannot be named in a settings file.
- In `--json` the counts are under `mergePlan`: `"groups": 7, "rows": 11, "fills": 2, "conflicts": 6, "replaced": 0, "groupsWithConflicts": 3, "groupsWithNothing": 3` for the run above.
- As in every saved CSV, a cell that starts with `=`, `+`, `-` or `@` gets a leading `'`.

### Apply an edited plan

A plan is a file you can change. Open it, settle the conflicts, and pass it back. `apply --plan` then writes the merged file exactly as the plan says.

1. Save the plan, as above.

2. Open `merge-plan.csv` and edit the "Planned value" column. For this example the conflict on Phone in group 4 is settled the other way: on the row with `Phone`, the planned value `555-010-0199` is changed to `555-010-0106`, the number row 7 holds. Save the file as CSV.

3. Write the merged file:

```bash
dedupe apply sample/accounts.csv --plan merge-plan.csv --out accounts-merged.csv
```

```
File: sample/accounts.csv (25 records)
Plan: merge-plan.csv (7 groups on 11 rows). Every group still fits the file.
Merged: 7 groups, as the plan says. No matching was run.
Removed: 7 rows that the plan merges into a kept record
Kept: 18 records, saved to accounts-merged.csv
Changed: 3 cells on kept records. 2 empty filled from a merged row, 0 replaced by a merged row's value, 1 typed into the plan.
Typed into the plan
  row 16  Phone: "555-010-0199" to "555-010-0106"
Conflicts: 5 cells marked "Yes" under "Conflict" kept the kept record's value, as the plan has it.
```

What it does:

- In each group of the plan, the rows under "Merge rows" are taken out and the row under "Keep row" stays. For every row of the plan that names a "Field", that cell of the kept record takes the "Planned value".
- No matching is run, and `--keep`, `--prefer` and the matching options are not used. The plan decides.
- A plan nobody edited gives the same file, byte for byte, as `clean --merge --include-possible` with the options the plan was saved with. A test checks that.
- To leave a group out, delete its rows from the plan. Its records stay as they are.
- Clearing a "Planned value" clears that cell of the kept record. On a row with the action `Fill`, where the kept record's cell is empty already, it means the cell is not filled.
- Every cell whose value was typed into the plan, and is not the kept record's value or the value of its "From row", is printed with the value before and after. `--limit` sets how many are printed, and `--json` has them all under `typed`.

How the plan is checked against the file:

- Each group carries a "Check": a fingerprint of the column names of the file and of every cell of the group's rows, at the row numbers the plan names, as they were when the plan was saved. Before anything is written, it is worked out again from the file for every group.
- If one group does not fit, the run stops with code 2 and writes nothing. For a file in which one record of group 1 was edited after the plan was saved:

```
merge-plan.csv does not fit accounts-later.csv in 1 of its 7 groups. Nothing was written. The group on row 2 of the plan (keep row 4, merge row 2) no longer fits. A group fits when its "Check" was made from the rows the file holds now: the same rows, in the same places, with the same values and column names. It stops fitting when a record was edited, rows were added, removed or sorted, the plan is for another file, or "Keep row", "Merge rows" or "Check" was changed in the plan. Save a new plan from this file with "dedupe audit --merge-plan" and edit that.
```

- So the planned values are yours to edit, and "Keep row", "Merge rows" and "Check" are not. To keep another record in a group, save a new plan with another `--keep` rule.
- A row of the file outside every group of the plan can change without the plan going stale.
- A plan saved by version 0.8.0 has no "Check" column and is refused. Save a new one. A file that is not a merge plan is refused too.
- Also refused, with code 2 and nothing written: a "Field" that is not a column of the file, a plan row for the `--id` column when you name it, one cell planned twice with two values, a "From row" outside the group, a row of the file in two groups, and a plan or an export that was cut off at `--max-rows`.
- `--removed` saves the rows that were merged away, with the row each went into. `--merge-map` saves the same merges by record ID, and needs `--id`.
- `--plan` is used in place of `--decisions`. `--merge`, `--prefer` and `--include-possible` are refused with it. The plan cannot come from standard input and cannot be named in a settings file.
- The export and the plan are only read. The merged file is written like every other output: never over a file being read, and not over an existing file without `--force`.
- In `--json`: `"groups": 7, "planRows": 11, "removed": 7, "kept": 18, "cellsChanged": 3, "cellsFilled": 2, "cellsReplaced": 0, "cellsTyped": 1, "conflictsLeftAsKept": 5` for the run above.

## Keep rules per column

`--keep` picks one whole record. `--prefer` chooses the value for one column across the whole group. It works with `clean --merge` and `apply --merge`.

```bash
dedupe clean sample/accounts.csv --out accounts-clean.csv --removed removed-rows.csv --merge --keep oldest --id "Account ID" --prefer "Account Name=longest" --prefer "Phone=newest"
```

```
File: sample/accounts.csv (25 records)
Removed: 5 duplicate rows, keeping the oldest record in each group
Kept: 20 records, saved to accounts-clean.csv
Removed rows saved to removed-rows.csv
Left alone: 2 groups that need review. Run "dedupe audit" to see them, or add --include-possible to remove those too.
Filled: 5 empty cells on kept records, from the rows they replaced
Conflicts: 0
Keep rules: Account Name longest, Phone newest. 6 cells on kept records took a different value from a replaced row.
```

In that run the oldest record of the first group, A-1001, keeps its ID, website, email and date. Its name becomes "Harbor and Pine Logistics, Inc.", the longest name in the group, and its phone becomes "555.010.0101", the phone on the newest record. Without the two rules the same command reports 1 conflict, on Phone.

| Rule | The value that is chosen |
|---|---|
| `kept` | The kept record's value. This is what happens without a rule. |
| `longest` | The longest value in the group. |
| `newest` | The value from the record with the newest date that has a value in this column. |
| `oldest` | The value from the record with the oldest date that has a value in this column. |
| `most-common` | The value most records in the group agree on. |
| `filled-first` | The first value that is not empty, in file order. |

- Write it as `--prefer "<column>=<rule>"`, once per column. The column is a header or a position. A header that holds an `=` of its own works, because the text is split at the last `=`.
- `newest` and `oldest` go by the date column: the one named with `--date-column`, or the guessed one.
- Empty cells and fillers such as N/A are never chosen.
- A column a rule settles is not reported as a conflict. A rule does not settle a column when two different values tie, or when no date can be read for `newest` and `oldest`. That column is then merged the usual way: the kept record's value stays and the difference is counted as a conflict.
- When some of the records holding a value have a date that can be read and some do not, `newest` and `oldest` settle nothing for that column. The record whose date cannot be read may be the newest or the oldest, so picking among the rest could take the wrong value. The kept record's value stays, the conflict is reported, and the row is named: `Keep rule City newest settled nothing in 1 group: the date on row 2 could not be read, so the newest record is not known. The kept value stays. Check this field by hand.` The removed rows file says the same under "Chosen by rule", `--json` has it as `dateNotRead` under `prefer`, and a merge plan says it in its "Rule" column. A blank date counts as one that cannot be read. The browser auditor's keep rules do the same.
- Values that mean the same, such as one phone number typed two ways, count as one value for `most-common` and for ties. The kept record's own text is used when it is among them.
- With `--removed`, the removed rows file gains a "Chosen by rule" column. It says which rule took a value from that row, or which value a rule chose over that row's own.
- The `--id` column cannot be given a rule. An unknown rule or column is refused with the list of what is allowed.
- `--prefer` needs `--merge`. Rules can also be saved in a [settings file](#settings-file) under `prefer`. A rule typed on the command line wins over the file's rule for that column.

## Decisions: mark a group "not a duplicate" once

Two real companies can share a name. Mark the group once and later runs skip it.

1. Save the groups, naming your record ID column:

```bash
dedupe audit accounts.csv --id "Account ID" --out groups.csv
```

2. Open `groups.csv`. On any row of a group that is fine, type `not a duplicate` in the "Decision" column. Save the file as CSV.

3. Pass the file back:

```bash
dedupe audit accounts.csv --id "Account ID" --decisions groups.csv
```

```
Duplicate groups: 6 (5 strong, 1 to review)
Records in a group: 12 (48.0% of the file)
Extra records if every group were merged: 6
Skipped: 1 group marked "not a duplicate" in groups.csv
```

- `--decisions` works with `audit`, `clean` and `trend`. A decided group is left out of the report and is never removed by `clean`.
- `merge` in the "Decision" column is for [apply](#apply), which merges only the groups marked that way. `audit`, `clean` and `trend` read it and skip nothing for it.
- The "Group key" column is what ties a decision to a group. It is built from who the members are, not from where their rows sit, so it is the same next week.
- With `--id`, a member is known by its record ID. Without it, a member is known by its cleaned matching values, so editing a record's name, email, phone or website changes the key.
- If a group gains or loses a member, its key changes and the group shows up again. That is on purpose: a new record in the group is something a person should look at.
- When you use `--decisions` and `--out` together, the saved file carries the old decisions forward. Each week's saved file can be the next week's decisions file.
- A decision that is not `not a duplicate`, `merge` or `undecided` is counted and ignored, and the report says how many.

## Ignore list: values that never link records

Some values are shared by records that are not duplicates: a switchboard number, a generic mailbox, a parent company's website, a shared office address. Put them in a text file, one on each line:

```
# Values that never mean a match
555-010-0105
info@example.example
1 Market Street
```

```bash
dedupe audit sample/accounts.csv --ignore-values ignore.txt
```

```
Duplicate groups: 7 (4 strong, 3 to review)
Records in a group: 14 (56.0% of the file)
Extra records if every group were merged: 7
Ignored values: 1 of the 3 listed in ignore.txt is in the data, in 2 cells. A listed value links nothing.
```

Without the list, that sample file has 5 strong groups. Two records shared the listed phone and a name. With the phone left out, only the name is left, so that group needs review.

- It works with `audit`, `check`, `clean`, `apply`, `trend` and `explain`. Use the same list for `apply` as for the audit the review came from, so the groups are the same.
- Each line is cleaned the way its column is. A phone number can be typed any way. An email is compared without letter case. A website is reduced to its domain. A name loses its legal ending. A street address is matched whatever postal code or city it is paired with.
- A line that reads as an email is only an email. A line of digits and phone punctuation is only a phone number. Any other line is tried as a website, a name and a street address.
- A listed website also covers the same domain under `--email-domains`. A listed email does not hide its website.
- A person, meaning first name, last name and company together, cannot be listed.
- A line that starts with `#` is a note. Blank lines are skipped. A line that cannot be read as any kind of value is counted and reported.
- The summary says how many listed values are in the data and in how many cells. `--json` has the same numbers under `ignoreValues`.
- A listed value is left out before the `--max-shared` count, so it is not reported as too common.
- Group keys do not change when you add a list.
- The file is only read. It is limited to 1 MB, it cannot be standard input, it cannot be named in a settings file, and no output can be written over it.

## Duplicates by owner or source

```bash
dedupe audit sample/contacts.csv --by Owner
```

```
Duplicates by Owner
  Value              Records  In a group   Share
  Priya Raman              5           5  100.0%
  Wen Zhao                 4           2   50.0%
  Tomas Lindqvist          3           1   33.3%
```

- For each value of the column: how many records it has, how many of them sit in a duplicate group, and the share.
- Sorted by the number of duplicates. The top 20 are printed, with a note of how many more there are.
- `--json` holds every value. `--report` includes the top 20.

## Reports

```bash
dedupe audit accounts.csv --by Owner --report audit.html
```

```bash
dedupe trend last-week.csv this-week.csv --id "Account ID" --report trend.md
```

- The file name picks the format. `.md` is Markdown to paste into a ticket. `.html` is one self-contained page to send to a manager. Any other ending is refused.
- A report has the summary numbers, the `--by` breakdown when you asked for one, and the first 10 groups. `--limit` changes how many. `--top` puts the largest groups in it.
- The HTML page has a small built-in style sheet, no scripts, and loads nothing from anywhere. Everything that came from your file is escaped, so a cell cannot add markup to the page.
- `--format markdown` prints the Markdown report on screen, and saves nothing. It works with `audit` and `health`: `dedupe audit accounts.csv --format markdown`. Only the report is printed, so you can pipe it to the clipboard or into a file. It cannot be combined with `--json`.
- In Markdown, every value from your file is escaped: pipes, backticks, brackets, angle brackets, `#`, emphasis marks and backslashes. Line breaks inside a cell become spaces. A cell cannot break a table, start a heading, or add a link, an image or HTML.
- A report is written the same guarded way as every other output: never over a file being read, also through a symbolic link or a hard link to it, never over an existing file without `--force`, and readable only by your user account.

## JSON Lines: one group per line for a pipeline

`--format jsonl` prints one JSON object for each duplicate group, one on each line, and nothing else. A program can read the groups one at a time without loading one large document.

```bash
dedupe audit sample/accounts.csv --id "Account ID" --format jsonl
```

That run prints 7 lines. The sixth, with line breaks added here so it can be read:

```json
{"group":6,"key":"g-2b70537e0b338e8b","confidence":"review","size":2,
 "reasons":[{"type":"website","label":"Same website","value":"lanternfish.example","count":2}],
 "keep":{"file":"sample/accounts.csv","sheet":null,"row":12,"id":"A-1011"},
 "records":[
  {"file":"sample/accounts.csv","sheet":null,"row":12,"id":"A-1011","action":"keep",
   "fields":{"Account ID":"A-1011","Account Name":"Lanternfish Media","Website":"lanternfish.example","Phone":"555-010-0111","Billing Email":"team@lanternfish.example","City":"Chicago","Created Date":"2024-08-10"}},
  {"file":"sample/accounts.csv","sheet":null,"row":20,"id":"A-1019","action":"merge",
   "fields":{"Account ID":"A-1019","Account Name":"Lantern Fish Media","Website":"lanternfish.example","Phone":"","Billing Email":"","City":"Chicago","Created Date":"2020-12-14"}}]}
```

The keys are the same on every line, in this order, whatever the options. A key with nothing to say holds `null`.

| Key | Value |
|---|---|
| `group` | The group's number in the full list, counted from 1. The same number as in the file saved with `--out`. |
| `key` | The group key, as in `--json` and in a saved groups file. |
| `confidence` | `"strong"` or `"review"`. |
| `size` | How many records are in the group. |
| `reasons` | Why the records matched: a list of `{ "type", "label", "value", "count" }`. `value` is the cleaned value they share and `count` is how many records share it. |
| `keep` | The record to keep: `{ "file", "sheet", "row", "id" }`. |
| `records` | Every record in the group, in file order: `{ "file", "sheet", "row", "id", "action", "fields" }`. |

In `keep` and in each record:

| Key | Value |
|---|---|
| `file` | The file the record is in, as you named it. `"standard input"` for `-`. |
| `sheet` | The sheet of an .xlsx file, or `null` for CSV. |
| `row` | The record's row in its file. Row 1 holds the column names, so the first record is row 2. |
| `id` | The value in the `--id` column, or `null` without `--id`. |
| `action` | Records only: `"keep"` for the record to keep, `"merge"` for the others. One record in each group says `"keep"`. |
| `fields` | Records only: every column of the record, by column name, as text exactly as in the file. |

- Later versions may add keys. They will not rename or remove these.
- Every group is printed. `--limit` does not apply. `--top <n>` prints the n largest groups. `--baseline` leaves only the new groups, and groups skipped with `--decisions` are not printed.
- A file with no duplicates prints nothing.
- The exit codes do not change: 0, 1 with `--fail-on-duplicates`, 2 when the run could not start, 3 with `--fail-over`. On code 2 the message is on standard error and no line is printed.
- With `--out <file>` the lines are saved to that file in place of the CSV groups file, and the usual text result is printed. The file ends each line with a line feed and never starts with a byte order mark. It is written like every other output: never over a file being read, and not over an existing file without `--force`. A JSON Lines file has no Decision column, so use the CSV groups file for a review.
- Each line is plain JSON. Line breaks and control characters inside a cell are written as escapes, so one group is always one line and nothing in a cell can reach a terminal. A JSON reader gives back the cell exactly as it was.
- JSON is not a spreadsheet format, so cells are not given the leading `'` that saved CSV files get. Do not paste values from it into a spreadsheet without care.
- For the totals of the run, such as the share of records in a group, use `--json`. `--format jsonl` and `--json` cannot be used together, and `--format jsonl` works with `audit` only.

```bash
dedupe audit accounts.csv --id "Account ID" --format jsonl --fail-on-duplicates > groups.jsonl
```

## The largest groups

```bash
dedupe audit sample/accounts.csv sample/contacts.csv --top 2
```

```
Group 1. Strong match. 4 records
  ...

Group 7. Needs review. 3 records
  ...

Showing the 2 largest of 11 groups. Left out: 9 groups with 18 records. Use --out to save them all.
```

- `--top <n>` prints the n groups with the most records, largest first. Groups of the same size keep their usual order: strong matches before the ones that need review.
- A group keeps the number it has in the full list, which is also its number in the file saved with `--out`. That is why the second group above is group 7.
- The line at the end says how many groups were left out and how many records they hold. The summary counts at the top are always for the whole file.
- It works the same in every output. `--json` holds only those groups in `duplicateGroups`, and a `top` entry with `asked`, `shown`, `leftOutGroups` and `leftOutRecords`. `--format markdown` and a report saved with `--report` hold those groups and the same line.
- `--out` and `--merge-map` still save every group.
- `--top` is used in place of `--limit` when both are given. It is a whole number of 1 or more, works with `audit` only, and cannot be set in a settings file.

## Baseline: report only new duplicates

A scheduled audit of the same list finds the same groups every week. A baseline lets it report only the ones that are new.

Save a baseline once:

```bash
dedupe audit sample/accounts-last-week.csv --id "Account ID" --write-baseline baseline.json
```

```
Saved the baseline to baseline.json: 6 groups, each as a fingerprint. It holds no record values.
Pass it back with --baseline on a later run, with the same --id and matching options, to see only the new groups.
```

Then pass it back on a later export:

```bash
dedupe audit sample/accounts.csv --id "Account ID" --baseline baseline.json --fail-on-duplicates
```

```
File: sample/accounts.csv
Records: 25
Matching on: Account Name (name), Website (website), Billing Email (email), Phone (phone)

New duplicate groups: 2 (1 strong, 1 to review)
Records in a group: 4 (16.0% of the file)
Extra records if every group were merged: 2
Baseline: 2 new groups, 5 known, 1 resolved. Compared with baseline.json, which holds 6 groups. Known groups are left out of this result.

Group 1. Strong match. 2 records
  Why: Same email: orders@summitrow.example; Same name: summit row coffee
  row 9       keep   Summit Row Coffee Co. | summitrow.example | orders@summitrow.example | 555-010-0108
  row 14      merge  The Summit Row Coffee Company | orders@summitrow.example

Group 2. Needs review. 2 records
  Why: Same website: lanternfish.example
  row 12      keep   Lanternfish Media | lanternfish.example | team@lanternfish.example | 555-010-0111
  row 20      merge  Lantern Fish Media | lanternfish.example
```

That run exits with code 1, because two groups are new. Without the baseline the same file has 7 groups.

- A new group is one that is not in the baseline. A known group is in it, and is left out. A resolved group is in the baseline and was not found this time. Resolved groups are only counted, because the baseline holds no records to show.
- With `--baseline`, everything covers the new groups only: the counts, the printed groups, `--by`, `--top`, the files saved with `--out`, `--merge-map` and `--report`, and the exit code from `--fail-on-duplicates` and `--fail-over`. In the run above, `--fail-over` goes by 16%, not by the 56% of the whole file.
- The three counts are in every output. In text it is the line that starts with `Baseline:`. In `--json` it is `"baseline": { "file": "baseline.json", "keyedBy": "id", "members": "record", "sources": 1, "groupsInBaseline": 6, "newGroups": 2, "knownGroups": 5, "resolvedGroups": 1 }`. In `--format markdown` and in a report saved with `--report` they are rows of the summary.
- A baseline holds one fingerprint for each group: a SHA-256 hash of the record IDs in the group, or of the cleaned values when there is no `--id`. It holds no record values, IDs, headers or file names, the order of the rows does not matter, and the same groups always give the same file. It also holds a format version, and a file in another version is refused.
- To roll the baseline forward, give both options with two different names: `--baseline baseline.json --write-baseline next.json`. The new file holds the new and the known groups. The file being read is never written over, with or without `--force`.
- With several files in one run, a record is told apart by the place of its file in the command as well: the first file, the second file and so on. So the same ID in two files is two different records, and a group in one file is never taken for a group in another. Give the same files in the same order on every run. In another order the groups look new and the old ones look resolved. A baseline is refused when it was saved from another number of files than the run reads. Renaming a file changes nothing, because no file name goes into a fingerprint.
- The file says how it was saved: `"members": "record"` and `"sources": 1` from one file, `"members": "file-and-record"` and `"sources"` with the number of files from several. A baseline without those two entries is refused. That includes one saved by an earlier build of this version, before they were added. Save a new one with `--write-baseline`.
- An ID tells a record apart only when it is a real value on one row of its file. A record whose ID cell is empty, holds a filler such as N/A, or holds an ID that is also on another row goes by its cleaned values, so two different groups never share a fingerprint or a group key. The audit prints how many records that is, and `--json` has it as `idsNotUsed`.
- Use the same `--id` and the same matching options on every run. A baseline saved with `--id` is refused without it, and the other way round, because every group would look new. Name the ID column when you have one: a group then keeps its fingerprint when a record is edited.
- A group that gains or loses a record gets a new fingerprint, so it counts as one resolved group and one new group, as in `trend`.
- A group skipped with `--decisions` is not new, not known and not resolved. `--write-baseline` saves the groups the run reports, so skipped groups are not in it.
- A baseline that is missing, is not a baseline, is in another format version or is over 64 MB stops the run with code 2 and a message, and prints no result. So does a `--write-baseline` name that does not end in `.json`, that exists already without `--force`, or that is a file being read.
- Both options work with `audit` only and cannot be set in a settings file. A baseline is not saved from an export that was cut off at `--max-rows`, and is not compared with one: the run stops with code 2, because the groups in the rows that were not read would be counted as resolved.
- `trend` answers the same question from two exports and can show the resolved records. A baseline needs only this week's export and one small file with no records in it.

## Address matching

```bash
dedupe audit contacts.csv --address "Mailing Street" --city "Mailing City" --postal "Mailing Zip"
```

- A street address is cleaned of letter case, punctuation and common short forms. "100 Main Street, Suite 200" and "100 main st. #200" are the same address. Suite, unit, apartment and # all mean the same part of a building.
- The address is paired with the postal code when the record has one, otherwise with the city. "100 Main St" in two different cities is not a match.
- A shared address alone only ever means "needs review", because many companies share a building. It counts as its own kind of signal, so the same name at the same address is a strong match.
- A group that only holds together through a shared address is marked "needs review" as a whole, even when some of its records match strongly on something else.
- These columns are guessed only when the header leaves no doubt, such as one "Street" or "Address" column. A file with both a billing and a shipping street is left for you to choose. The report says which columns were used. `--address none` turns it off.
- An address line with no number in it is not used.

## Settings file

Save your choices once so the weekly run is one short command.

```json
{
  "id": "Account ID",
  "keep": "oldest",
  "dateColumn": "Created Date",
  "closeNames": true,
  "by": "Owner",
  "limit": 25,
  "prefer": { "Account Name": "longest", "Phone": "newest" }
}
```

```bash
dedupe audit accounts.csv --config weekly.json
```

- A settings file is read only when you name it with `--config`. Nothing is picked up from the current folder.
- `dedupe init <file> --out settings.json` writes one from the columns it guesses. See [init](#init).
- Allowed keys: `name`, `website`, `email`, `phone`, `firstName`, `lastName`, `company`, `address`, `city`, `postal`, `dateColumn`, `id`, `by`, `closeNames`, `emailDomains`, `maxShared`, `maxRows`, `limit`, `keep`, `prefer`.
- A column is a header in quotes or a position such as `3`. `closeNames` and `emailDomains` are `true` or `false`. `maxShared`, `maxRows` and `limit` are whole numbers.
- `prefer` is an object of column names and [keep rules](#keep-rules-per-column). It is used by `clean --merge`, by `apply --merge` and by `audit --merge-plan`, and ignored by everything else: `clean` and `apply` without `--merge`, `apply --plan`, and every other command.
- A settings file cannot name a file to read or write, and cannot turn on `--force`. So it can never cause a write. `--out`, `--removed`, `--merge-map`, `--merge-plan`, `--plan`, `--report`, `--decisions`, `--baseline`, `--write-baseline` and `--ignore-values` have to be typed on the command line.
- An unknown key or a value of the wrong kind is refused with a message that names it.
- What you type on the command line wins over the file.
- The limit is 64 KB.

## Reading .xlsx files and standard input

```bash
dedupe audit sample/accounts.xlsx
```

```bash
dedupe audit workbook.xlsx --sheet "Leads"
```

```bash
cat export.csv | dedupe audit -
```

- An .xlsx file is read directly, with no extra software. The first sheet is read unless you name one with `--sheet`, by name or by position.
- The first row that is not blank is the header row.
- `-` in place of a file reads standard input, as CSV or .xlsx. It works for `audit`, `health`, `init`, `clean`, `apply`, `trend` and either side of `check` or `diff`, for one file per run.
- Saved files are always CSV.

## How matching works

Each record is reduced to a few cleaned-up signals. Records that share a signal are linked, and linked records form a group.

| Signal | What is cleaned up |
|---|---|
| Name | Letter case, punctuation, "&" and "and", a leading "The", legal endings such as Inc, LLC, Ltd, GmbH |
| Website | `http://`, `www.`, paths and trailing slashes, so only the domain is compared |
| Email | Letter case and surrounding spaces |
| Phone | Everything but the digits, and a leading country code 1 |
| Person | First name, last name and company together, for contact and lead files |
| Address | Letter case, punctuation, short forms such as St and Ave, and suite or unit wording. Paired with the postal code or the city. |

A group is a **strong match** when its records share an email, or two of them agree on two different kinds of signal, and every record in the group is tied in that way. A chain of single shared values, such as a name shared with one record and a phone shared with another, needs review. A group that shares only one name, website, phone or address **needs review**, because two real companies can share a switchboard number, a parent company's website or a building.

Values such as "N/A" and "unknown" are never treated as a match. A value shared by more than 25 records is treated as a default and ignored. Change that with `--max-shared`, up to 2,000.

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

```bash
dedupe trend last-week.csv this-week.csv --id "Account ID" --fail-on-duplicates
```

```bash
dedupe audit accounts.csv --fail-over 5
```

```bash
dedupe audit accounts.csv --id "Account ID" --baseline baseline.json --fail-on-duplicates
```

```bash
dedupe diff expected.csv actual.csv --id "Account ID" --fail-on-change
```

- `--json` prints the full result as JSON on standard output. Each group has its `key`.
- `--format jsonl` prints one JSON object for each group on its own line. See [JSON Lines](#json-lines-one-group-per-line-for-a-pipeline).
- `--fail-on-duplicates` exits with code 1 when duplicates are found, so a pipeline can stop an import. On `trend`, and on `audit` with `--baseline`, it exits with code 1 only when there are new groups.
- `--fail-on-change` is for [diff](#diff). It exits with code 1 when the two exports differ: a record added, removed or changed, or a column in one file only.
- `--fail-over <percent>` is for `audit`. It exits with code 3 when the share of records in a duplicate group is above the percent you give, so a scheduled job or a CI step can let a few duplicates pass and stop on a dirty export. A share equal to the percent passes. `--fail-over 0` stops on any duplicate.
- The percent is a number from 0 to 100, with up to four decimal places, such as `5` or `2.5`, and no percent sign. Anything else is refused with code 2. It cannot be set in a settings file.
- The audit prints one line with the result, such as `Over the limit: 56.00% of records are in a duplicate group. --fail-over allows 50%.` In `--json` it is `"failOver": { "percent": 50, "over": true }`. In Markdown and in a saved report it is a row of the summary.
- `--baseline <file>` makes `audit` report only the groups that are not in a baseline saved earlier with `--write-baseline`, so a scheduled run stays quiet until something new turns up. See [Baseline](#baseline-report-only-new-duplicates).
- Groups skipped with `--decisions` are not counted in the share. Neither are groups known from `--baseline`. When both `--fail-over` and `--fail-on-duplicates` are given and the share is over, the code is 3.

| Exit code | Meaning |
|---|---|
| `0` | Done. |
| `1` | Duplicates, or new groups on `trend` and on `audit` with `--baseline`, were found and `--fail-on-duplicates` was given. On `diff`: the two exports differ and `--fail-on-change` was given. |
| `2` | Could not run: a wrong option, a file that is missing or cannot be read, a baseline that cannot be used, a merge plan that does not fit the file, a "Keep record" value that is not in its group, an output that was refused, more shared values than the matcher can hold, or an error the program did not expect. |
| `3` | The share of records in duplicate groups is over `--fail-over`. |

A step in a shell script that stops on a dirty export and tells the two failures apart:

```bash
dedupe audit accounts.csv --fail-over 5 --top 5
code=$?
if [ "$code" -eq 3 ]; then echo "Too many duplicates. Clean the export first."; exit 1; fi
if [ "$code" -ne 0 ]; then echo "The audit could not run."; exit 1; fi
```

Code 1 only ever means that the thing you asked to be told about was found: duplicates with `--fail-on-duplicates`, a difference with `--fail-on-change`. A file that is there but cannot be opened, and any error the program did not expect, give code 2 and one line on standard error.

Run `dedupe --help` for every option.

## Every option

| Option | Commands | What it does |
|---|---|---|
| `--name`, `--website`, `--email`, `--phone <column>` | all | Column to match on, by header or position. `none` turns it off. |
| `--first-name`, `--last-name`, `--company <column>` | all | Columns that match people in contact and lead files. |
| `--address`, `--city`, `--postal <column>` | all | Street address, city and postal code columns. |
| `--close-names` | audit, clean, apply, trend, explain | Also link names one typed character apart. |
| `--email-domains` | audit, check, clean, apply, trend, explain | Also link records whose emails share a company domain. |
| `--max-shared <n>` | all but health | Ignore a value shared by more than n records. Default 25, at most 2,000. |
| `--ignore-values <file>` | audit, check, clean, apply, trend, explain | A text file with one value on each line that never links records. Limit 1 MB. |
| `--id <column>` | audit, clean, apply, trend, init, explain, diff | The record ID column, for stable group keys and for the merge map. With `explain`, the column `--record` is looked up in. With `apply`, the column a "Keep record" ID is looked up in. `diff` needs it: records are paired by it. |
| `--row <n>` | explain | The record to explain, by its row in the file. The first record is row 2. |
| `--record <value>` | explain | The record to explain, by its value in the `--id` column. |
| `--decisions <file>` | audit, clean, trend, apply | Skip groups marked "not a duplicate" in a saved groups file. With `apply`: the reviewed file whose groups marked "merge" are merged, keeping the record named in its "Keep record" column where one is. |
| `--plan <file>` | apply | A merge plan from `--merge-plan` that you edited. Each kept record takes the planned values. Refused with code 2 when a group no longer fits the file. In place of `--decisions`. |
| `--baseline <file>` | audit | Report only the groups that are not in a baseline file. Prints how many are new, known and resolved. The exit code goes by the new groups. |
| `--write-baseline <file.json>` | audit | Save a baseline of the groups found: one SHA-256 fingerprint for each group and no record values. |
| `--keep <rule>` | audit, clean, apply, trend | `complete` (default), `oldest` or `newest`. |
| `--date-column <column>` | audit, clean, apply, trend, init | Date column for `oldest` and `newest`. |
| `--prefer <column>=<rule>` | clean, apply, audit | With `--merge`, or on `audit` with `--merge-plan`, choose one column's value by a rule: `kept`, `longest`, `newest`, `oldest`, `most-common` or `filled-first`. Once per column. |
| `--by <column>` | audit | Breakdown of duplicates by the values of a column. |
| `--out <file>` | audit, check, clean, apply, init, diff | Save the groups, the checked list, the cleaned copy, the settings file, or the differences. |
| `--removed <file>` | clean, apply | Also save the rows that were removed. |
| `--merge-map <file>` | audit, clean, apply | Save winner and loser record IDs for a bulk merge. Needs `--id`. |
| `--merge-plan <file>` | audit | Save a plan for a merge: the record to keep in each group and why, and what each column would take. Changes nothing. Edit it and pass it to `apply --plan`. |
| `--merge` | clean, apply | Fill empty cells on the kept record from the rows it replaces. |
| `--include-possible` | clean | Also remove rows from groups that need review. |
| `--new-only` | check | With `--out`, save only the rows that are not in the CRM file. |
| `--report <file>` | audit, trend | Save a `.md` or `.html` report. |
| `--json` | all | Print the result as JSON. |
| `--format <text, markdown, jsonl or csv>` | audit, health, diff | `markdown` prints the result as a Markdown report. `jsonl`, on `audit`, prints one JSON object for each group on its own line. On `diff` the formats are `text`, `csv` and `jsonl`. `text` is the default. |
| `--limit <n>` | audit, check, trend, diff, apply | Groups or rows to print, and groups in a report. Default 10. On `diff`, the records in each list. On `apply --plan`, the typed cells that are listed. |
| `--top <n>` | audit | Print only the n largest groups, with a line saying how many were left out. Also in `--json`, Markdown and a saved report. Used in place of `--limit`. |
| `--bom` | audit, check, clean, apply, diff | Start saved CSV files with a byte order mark so accents open correctly in spreadsheet programs. The earlier name, `--excel`, still works. |
| `--force` | audit, check, clean, apply, init, trend, diff | Allow an output to replace a file that exists. It never allows an output to be a file being read. |
| `--sheet <name or n>` | all | The sheet to read from an .xlsx file. |
| `--config <file.json>` | all | Load a settings file. |
| `--max-rows <n>` | all | Read at most n records per file. Default 1,000,000. `clean`, `apply` and `check --new-only --out` refuse to save a file when a file was cut off at this limit, because the saved file would be missing records. |
| `--fail-on-duplicates` | audit, check, trend | Exit with code 1 when duplicates, or new groups, are found. |
| `--fail-on-change` | diff | Exit with code 1 when a record was added, removed or changed, or a column is in one file only. |
| `--fail-over <percent>` | audit | Exit with code 3 when more than this share of the records, from 0 to 100, is in a duplicate group. |

## Limits

- Files up to 200 MB and 1,000,000 records each. Raise the record limit with `--max-rows`. A 200,000 record CSV file takes about 3 seconds. The same records as .xlsx take about 4 seconds.
- `--max-shared` can be at most 2,000. The matcher keeps one entry for every pair of records that share a name, website, phone, person or address, and it can hold 16,777,216 of them. One value on 2,000 records is 1,999,000 pairs. Measured on made-up files: one website on 2,000 records ran in under a second, eight websites on 2,000 records each took about 7 seconds, and ten were too many. A run that would go over stops with code 2 and says to lower `--max-shared` or to list the common values with `--ignore-values`. A larger `maxShared` in a settings file from an earlier version is read as 2,000, with a line on standard error.
- A column name that appears twice gets a number: `Email`, `Email (2)`. A header that is unique as typed keeps its name, so `A, A, A (2)` is read as `A`, `A (3)`, `A (2)`.
- Every output's folder has to exist and take a new file. That is checked for all outputs before the first one is written, so a run that cannot save everything saves nothing.
- CSV files, comma, semicolon or tab separated, and .xlsx files. Old .xls files and password protected workbooks are not read. Save them as .xlsx or CSV.
- An .xlsx file may unpack to at most 400 MB and hold at most 50 million cells. Larger sheets are refused. Save those as CSV.
- In an .xlsx file, dates are stored as day counts. They are read as those numbers, not as dates, and the number is what you see in a report. If you use `--keep oldest` or `--keep newest`, export as CSV so the dates are text.
- In an .xlsx file, a formula cell gives the value that was saved with it. Formulas are not calculated. Cell styles and number formats are ignored.
- Blank rows are skipped in both formats. Row numbers in a report count the rows that are not blank, so they match your file when it has no blank rows.
- It reads exports. It does not connect to your CRM and cannot change it.
- Saved files are CSV, Markdown, HTML, JSON or JSON Lines. It does not write .xlsx.
- `apply` acts on group keys. A key changes when a group gains or loses a record, when a record's ID changes, or, without `--id`, when a matched value is edited. A decision on a group that has changed since the review is not used, and the group is counted as undecided.
- `apply` takes the record to keep from the "Keep record" column of the decisions file where a cell is filled in, and from `--keep` where it is empty. It keeps one of the group's own records whole. It cannot tell whether the "Decision" or the "Keep record" column was filled in by a person.
- A row typed in "Keep record" is checked against what the groups file shows: by the record ID where it is used as one, and else by the cleaned matched values and the cells that tell such records apart. The check cannot tell a sorted export from a groups file a spreadsheet program reformatted in one of those cells, so both are refused. Without an ID it does not notice a change in any other cell. See [Choose the record to keep](#choose-the-record-to-keep).
- `apply --plan` writes what the plan says. It checks that every group of the plan still fits the file. It does not check that a planned value is a good one, and it cannot tell a value you typed from one a spreadsheet program rewrote when it saved the plan, such as a date in another form or a long number in exponent form. The cells that changed by hand are printed: read that list.
- The "Check" of a plan covers the rows of each group and the column names. It is not a signature: anyone who can edit the plan can edit the planned values. A record that changed outside every group of the plan is not noticed, and neither is a new duplicate of a kept record.
- `diff` pairs records by ID only and compares cells as text. It does not know that two phone numbers typed two ways are the same, it reads an .xlsx date as its day count, and a column that changes on every export, such as a last modified date, makes every record count as changed. It has no option to leave a column out.
- `diff` cannot compare a record with no ID, or one whose ID is on more than one row. It counts those rows and leaves them out, and `--fail-on-change` does not count them as a difference.
- `clean` and `apply` work on one file. `--merge` fills empty cells and keeps the kept record's value where rows disagree. It does not combine two values into one.
- A keep rule from `--prefer` picks one existing value for a column. It does not combine values, and it leaves a tie between two different values as a conflict. `newest` and `oldest` need dates that can be read as text, so the note above about dates in .xlsx files applies.
- Day-first dates. Dates are read the way Node.js reads them, so `25/12/2023` cannot be read and `05/06/2024` is read as May 6. A keep rule of `newest` or `oldest` settles nothing for a group where only some of the dates can be read, and names the rows. `--keep newest` and `--keep oldest` pick the record among the dates that can be read. Export dates as `2023-12-25` to be safe.
- A merge map is a list for you to load. The tool never merges, deletes or changes a record in your CRM, and it does not know your CRM's import format, so you may have to rename the columns. It covers one file, and it leaves out any merge it cannot name safely by ID.
- A merge plan is a list of suggestions worked out from the export as it was read. It does not know what your CRM does with each field in a merge, and it is out of date once the records change. It covers one file. `apply --plan` carries it out on a copy of the export, not in your CRM.
- In a merge map, as in every saved CSV, an ID that starts with `=`, `+`, `-` or `@` gets a leading `'`. Remove it before you load the file anywhere that would keep it.
- `init` guesses columns from the header row, the same way the other commands do. It reads the values only to list possible ID columns and to flag doubtful guesses. Those flags are hints from simple counts, and a column with no flag can still be the wrong one. It does not choose `--keep`, `--close-names` or any other matching rule for you.
- `init` saves the guessed date column as `dateColumn`. With a date column set, `clean --merge` leaves that column alone on the kept record, as it does with `--keep oldest` and `--keep newest`.
- Address matching knows common English short forms. It does not look addresses up or correct them, and it does not treat "First" and "1st" as the same.
- `explain` works on one file, and looks at the groups as `audit` would find them with the same options. It does not read a decisions file.
- A baseline tells groups apart by fingerprint and holds nothing else. It cannot show what a known or a resolved group was. A group that changed counts as new, and a change to `--id`, to the matching options or to the order of several files makes groups look new. Its fingerprints are not the group keys in `--json` and in saved files.
- An ignore list holds exact values. It has no patterns, and it compares cleaned values, so a value that cleans to nothing cannot be listed. A short line such as a company name is also compared against website and address cells, after the cleaning each of those gets.
- A Markdown report escapes everything from your file, but some viewers turn a plain web address into a link by themselves.
- Matching is exact on cleaned values, plus the optional close-spelling match on names. It does not use AI and does not guess.

## Security

Your file stays on your machine. The program has no dependencies, never opens a network connection, never changes the file it reads, never ends with the "duplicates found" code because of an error, and will not replace an existing file unless you pass `--force`. An output can never be a file being read, also through a symbolic link or a hard link to it. A settings file cannot make it write, and `init` writes one only when you pass `--out`. An ignore list and a baseline are only read, a saved baseline holds hashes and no records, saving a merge plan merges nothing, an edited plan is applied only to the rows it was made from, `diff` only reads, and `explain` only prints. An .xlsx file is unpacked in memory, within fixed size limits. Tests enforce each of these. See [SECURITY.md](SECURITY.md).

## Development

```bash
node --test
```

There is no build step and nothing to install. Changes in each version are in [CHANGELOG.md](CHANGELOG.md).

## Publishing

For the maintainer. The package is set up for npm under the name `crm-dedupe-cli`, but it is not published yet, and no script or workflow publishes it.

```bash
npm pack --dry-run
```

Check that the list holds only `bin`, `lib`, `sample`, `README.md`, `SECURITY.md`, `CHANGELOG.md`, `LICENSE` and `package.json`. A test in `test/package.test.js` checks the same list on every run. Then:

```bash
npm publish --access public
```

This needs your own npm login (`npm login`). `npm publish` first runs the tests through the `prepublishOnly` script and stops if one fails. That script runs only on a publish, never when someone installs the package. After that, `npx crm-dedupe-cli audit your-export.csv` works for anyone.

## More free GTM tools

This is one of a series of open source tools. Each one is free, has no signup, and keeps your data on your machine. Three of them can optionally send text you pick to a model provider, with your own key, and only when you turn that on.

| Tool | What it does | Code |
|---|---|---|
| [Speed-to-Lead Calculator](https://seankhenry.com/tools/speed-to-lead-calculator) | How fast your team answers new leads, and what the delay costs. Runs in the browser. | [Source](https://github.com/shenrydev/speed-to-lead-calculator) |
| [CRM Dedupe Auditor](https://seankhenry.com/tools/crm-dedupe-auditor) | Finds likely duplicate records in a CRM export and says why each pair matched. Runs in the browser. | [Source](https://github.com/shenrydev/crm-dedupe-auditor) |
| [Rev Share and Payout Calculator](https://seankhenry.com/tools/rev-share-payout-calculator) | Partner payouts, tiers, holds and statements from one file. Runs in the browser. | [Source](https://github.com/shenrydev/rev-share-payout-calculator) |
| [GTM Agent Skills](https://seankhenry.com/tools/gtm-agent-skills) | Skills that teach a coding agent common RevOps jobs. | [Source](https://github.com/shenrydev/gtm-agent-skills) |
| [GTM MCP Server](https://seankhenry.com/tools/gtm-mcp-server) | A read-only local MCP server with tools for CRM exports. | [Source](https://github.com/shenrydev/GTMMCPserver) |
| [RevOps Plugin for Claude Code](https://seankhenry.com/tools/revops-plugin) | The skills, an analyst agent and the server in one install. | [Source](https://github.com/shenrydev/RevOpspluginforClaudeCode) |
| [Awesome GTM Engineering](https://seankhenry.com/tools/awesome-gtm-engineering) | A curated list of open source GTM tools, with the license on every entry. | [Source](https://github.com/shenrydev/awesome-gtm-engineering) |
| [Agent Guardrail Starter](https://seankhenry.com/tools/agent-guardrail-starter) | A plan, limits, approval, a receipt and an undo between an automated agent and changes to your CRM records. | [Source](https://github.com/shenrydev/agent-guardrail-starter) |
| [GTM Systems Scorecard](https://seankhenry.com/tools/gtm-systems-scorecard) | Grade your go-to-market systems in about five minutes and get a ranked list of your own gaps. Runs in the browser. | [Source](https://github.com/shenrydev/GTM-Systems-Scorecard) |
| [ICP Account Scorer](https://seankhenry.com/tools/icp-account-scorer) | Scores every account in a CSV from 0 to 100 against your ideal customer profile, with a tier and the reasons. The default mode runs in the browser and makes no network request. | [Source](https://github.com/shenrydev/ICP-account-scorer) |
| [Reverse Funnel Calculator](https://seankhenry.com/tools/reverse-funnel-calculator) | Works backwards from a revenue target to the deals, meetings and leads it takes, and the latest date each must exist. Runs in the browser. | [Source](https://github.com/shenrydev/reverse-funnel-calculator) |
| [Pipeline Coverage Calculator](https://seankhenry.com/tools/pipeline-coverage-calculator) | Says whether you have enough pipeline to hit the number, and how much more you need if not. Runs in the browser. | [Source](https://github.com/shenrydev/pipeline-coverage-calculator) |
| [Account Research Brief](https://seankhenry.com/tools/account-research-brief) | Paste what you already have about one account and get a one-page brief with fixed sections, every signal quoted from your own text. Runs in the browser. | [Source](https://github.com/shenrydev/account-research-brief) |
| [Call Transcript to CRM Notes](https://seankhenry.com/tools/call-transcript-to-crm-notes) | Paste one sales call transcript and get CRM-ready notes with fixed sections, every next step quoted from the transcript. Runs in the browser. | [Source](https://github.com/shenrydev/call-transcript-to-crm-notes) |
| [Sales Capacity Planner](https://seankhenry.com/tools/sales-capacity-planner) | How many reps you need, hired by when, to hit the number, from your own quota, ramp, attrition and hiring plan. Runs in the browser. | [Source](https://github.com/shenrydev/sales-capacity-planner) |
| [CAC Payback and LTV Calculator](https://seankhenry.com/tools/cac-payback-ltv-calculator) | What a customer costs to win, how long it takes to earn that back, and what a customer is worth, with the definition used shown. Runs in the browser. | [Source](https://github.com/shenrydev/cac-payback-ltv-calculator) |
| [Sales Commission Calculator](https://seankhenry.com/tools/sales-commission-calculator) | What each rep is paid on a set of closed deals under a tiered plan, with quota, tiers, a cap and a draw, and the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/sales-commission-calculator) |
| [Discount Impact Calculator](https://seankhenry.com/tools/discount-impact-calculator) | What a discount does to margin per deal and how many more deals it takes to make the same total margin, with the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/discount-impact-calculator) |
| [Outbound Math Calculator](https://seankhenry.com/tools/outbound-math-calculator) | How many accounts, contacts, replies and touches it takes to hold the meetings you need, from your own rates, with a check against the team's time. Runs in the browser. | [Source](https://github.com/shenrydev/outbound-math-calculator) |

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Built by [Sean Henry](https://seankhenry.com).
