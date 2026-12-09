#!/usr/bin/env node

import { runScore } from './score-command.js';
import { runValidate, type Io } from './validate-command.js';

const USAGE =
  'usage: eval-harness <command>\n\ncommands:\n  validate <path>  validate a golden case file\n  score <runDir>   score retrieval (hit rate, MRR) for a saved run';

const io: Io = {
  out: (s) => process.stdout.write(`${s}\n`),
  err: (s) => process.stderr.write(`${s}\n`),
};

const [command, ...rest] = process.argv.slice(2);

if (command === 'validate') {
  process.exitCode = runValidate(rest, io);
} else if (command === 'score') {
  process.exitCode = runScore(rest, io);
} else {
  io.err(USAGE);
  process.exitCode = 2;
}
