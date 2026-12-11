// Compare what an install from URL actually downloads with this checkout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const local = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
const manifestUrl = new URL(process.argv[2] ?? local.updates);
async function download(url) {
  const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  return Buffer.from(await response.arrayBuffer());
}
const served = JSON.parse(await download(manifestUrl));
const bundleUrl = new URL(served.main, manifestUrl);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const received = digest(await download(bundleUrl));
const expected = digest(await readFile(new URL('../'+local.main, import.meta.url)));
console.log(`${manifestUrl}: ${served.id} v${served.version}`);
console.log(`${bundleUrl}: SHA-256 ${received}`);
assert.deepEqual(served, local, 'served manifest differs from this checkout');
assert.equal(received, expected, 'served bundle differs from this checkout');
console.log('Manifest and bundle match this checkout.');
