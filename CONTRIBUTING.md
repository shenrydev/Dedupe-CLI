# Contributing to Dedupe CLI

Thanks for wanting to help. Small, focused changes are the easiest to review.

## Before you start

- For a bug, open an issue with the steps to see it. For a new feature, open an issue first so we can agree on the shape before you write code.
- For a security problem, do not open a public issue. Follow [SECURITY.md](SECURITY.md).

## Rules for a change

- No dependencies. The project has none, and a test fails if one is added.
- No network code. Nothing here sends data anywhere, and that is a promise to the people who use it.
- It must keep working on Linux and Windows with Node.js 20 and 22.
- Every change in behavior comes with a test.
- Sample data is made up. Never commit a real export, a real name, a real email address or a real phone number.
- Plain words in text people read. No em dashes.

## Run the tests

```bash
npm test
```

There is no install step.

## Send the change

1. Fork the repository and make a branch.
2. Make the change with its test.
3. Run the tests.
4. Open a pull request that says what changed and why.

By contributing, you agree that your work is released under the [MIT license](LICENSE).
