#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const { run } = require("../lib/cli.js");

// Piping into a program that stops reading early, such as "head", is not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

// Reads everything piped to standard input, stopping just past maxBytes so an
// endless stream cannot fill memory. Returns null when nothing is piped.
function readStdin(maxBytes) {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  const chunk = Buffer.alloc(1024 * 1024);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let total = 0;
  while (total <= maxBytes) {
    let read;
    try {
      read = fs.readSync(0, chunk, 0, chunk.length, null);
    } catch (error) {
      if (error.code === "EAGAIN") {
        // Nothing to read yet. Sleep for about 10 ms so the wait does not spin a processor.
        Atomics.wait(pause, 0, 0, 10);
        continue;
      }
      if (error.code === "EOF") break;
      return null;
    }
    if (read === 0) break;
    chunks.push(Buffer.from(chunk.subarray(0, read)));
    total += read;
  }
  return Buffer.concat(chunks);
}

process.exitCode = run(process.argv.slice(2), {
  out: (line) => process.stdout.write(line + "\n"),
  err: (line) => process.stderr.write(line + "\n"),
  stdin: readStdin,
});
