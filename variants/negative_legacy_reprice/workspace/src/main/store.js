'use strict';
// JSON document persistence. The desk file is private to the main process.
const fs = require('node:fs');
const path = require('node:path');
const { DeskError } = require('./errors');

function loadDocument(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw new DeskError('E_STORE_IO', `cannot read ${filePath}: ${err.code || err.message}`);
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new DeskError('E_STORE_CORRUPT', 'state file is not valid JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.loans)) {
    throw new DeskError('E_STORE_CORRUPT', 'state file must be an object with a loans array');
  }
  return doc;
}

// Atomic replace: write a sibling temp file, then rename over the target.
function saveDocument(filePath, doc) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) { /* best effort */ }
    throw new DeskError('E_STORE_IO', `cannot write ${filePath}: ${err.code || err.message}`);
  }
}

function loadSeed(seedPath) {
  const doc = loadDocument(seedPath);
  if (!doc) throw new DeskError('E_STORE_SEED', `seed document not found: ${seedPath}`);
  return doc;
}

module.exports = { loadDocument, saveDocument, loadSeed };
