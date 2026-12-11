const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const bundle = fs.readFileSync('dist/bundle.js', 'utf8');
function setup(quests, dispatch) {
  const timers = new Map(), messages = [];
  let id = 0;
  const exports = {};
  vm.runInNewContext(bundle, { exports, Map, console: { log() {}, warn() {} },
    require: () => ({ flux: { getStore: () => ({ quests }), dispatch }, toasts: { show: x => messages.push(x.content) } }),
    setTimeout: cb => { timers.set(++id, cb); return id; }, clearTimeout: key => timers.delete(key) });
  async function tick() { const [key, cb] = timers.entries().next().value; timers.delete(key); cb(); await new Promise(setImmediate); }
  return { exports, timers, messages, tick };
}
test('no eager boot, start is idempotent, stop and restart work', () => {
  const x = setup([], async () => {});
  assert.equal(x.timers.size, 0); x.exports.start(); x.exports.start(); assert.equal(x.timers.size, 1);
  x.exports.stop(); assert.equal(x.timers.size, 0); x.exports.start(); assert.equal(x.timers.size, 1);
});
test('dispatch is not confirmation, and confirmed status is read on next scan', async () => {
  const q = { id: 'one' }; let calls = 0;
  const x = setup([q], async () => { calls++; }); x.exports.start(); await x.tick();
  assert.equal(calls, 1); assert.match(x.messages.at(-1), /awaiting confirmation/);
  await x.tick(); assert.equal(calls, 1);
  q.userStatus = { enrolledAt: 'now' }; await x.tick();
  assert.match(x.messages.at(-1), /confirmed enrollment/);
});
test('stop during dispatch prevents additional requests or timers', async () => {
  let resolve, calls = 0;
  const x = setup([{id:'one'},{id:'two'}], () => { calls++; return new Promise(r => { resolve = r; }); });
  x.exports.start(); const tick = x.tick(); x.exports.stop(); resolve(); await tick;
  assert.equal(calls, 1); assert.equal(x.timers.size, 0);
});
