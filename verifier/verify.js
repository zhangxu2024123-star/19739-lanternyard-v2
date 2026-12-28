#!/usr/bin/env node
'use strict';
/*
 * Thin Node launcher for the unified verifier (verifier/verify.py).
 *
 * It exists so the npm script shipped in the candidate workspaces
 * ("verifier": "node ../verifier/verify.js") resolves to the real runner.
 * All scoring, Node/Chromium test execution and report writing happen in
 * verify.py; this file only forwards argv and the exit status.
 *
 *   node verifier/verify.js <candidate-workspace> [--json p] [--log-dir d] [--name n]
 *   (from solution/workspace)  npm run verifier          -> candidate = cwd
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const script = path.join(__dirname, 'verify.py');
const args = [script].concat(process.argv.slice(2));
const result = spawnSync(py, args, { stdio: 'inherit' });
if (result.error) {
  process.stderr.write('Could not launch ' + py + ': ' + result.error.message + '\n');
  process.exit(2);
}
process.exit(result.status === null ? 2 : result.status);
