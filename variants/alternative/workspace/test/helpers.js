'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDesk } = require('../src/host/api');

const ROOT = path.resolve(__dirname, '..');
const SEED = path.join(ROOT, 'src', 'data', 'seed-v1.json');

/** Fresh isolated desk backed by a temp data dir. */
function freshDesk(clockToday) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanternyard-test-'));
  const desk = createDesk({ dataDir: dir, seedFile: SEED, clockToday });
  return {
    desk,
    dir,
    dataFile: path.join(dir, 'desk.json'),
    reopen() {
      return createDesk({ dataDir: dir, seedFile: SEED, clockToday });
    },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

function expectDeskError(fn, code) {
  try {
    fn();
  } catch (err) {
    if (err.name !== 'DeskError' || err.code !== code) {
      throw new Error(`expected DeskError ${code}, got ${err.name}:${err.code} ${err.message}`);
    }
    return err;
  }
  throw new Error(`expected DeskError ${code}, but call succeeded`);
}

module.exports = { ROOT, SEED, freshDesk, expectDeskError };
