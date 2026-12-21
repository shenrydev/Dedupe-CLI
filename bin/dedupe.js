#!/usr/bin/env node
"use strict";

const { run } = require("../lib/cli.js");

// Piping into a program that stops reading early, such as "head", is not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

process.exitCode = run(process.argv.slice(2), {
  out: (line) => process.stdout.write(line + "\n"),
  err: (line) => process.stderr.write(line + "\n"),
});
