'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { startBot } = require('../src/bot');

function fakeWallet() {
  const b = {};
  return {
    get: (id) => (b[id] ??= 1000),
    add: (id, d) => ((b[id] ??= 1000), (b[id] += d)),
    flush() {},
  };
}

test('/give works only for admins and updates balance', async () => {
  const sent = [];
  const updates = [
    { update_id: 1, message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, text: '/give 999' } },
    { update_id: 2, message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text: '/give 100000' } },
    { update_id: 3, message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text: '/give 5 250' } },
    { update_id: 4, message: { chat: { id: 7, type: 'private' }, from: { id: 7 }, text: '/give -5' } },
  ];
  let served = false;
  const origFetch = global.fetch;
  global.fetch = async (url, opts) => {
    const method = url.split('/').pop();
    const body = JSON.parse(opts.body);
    let result = true;
    if (method === 'getMe') result = { username: 'testbot' };
    if (method === 'getUpdates') {
      if (!served) { served = true; result = updates; }
      else { await new Promise((r) => setTimeout(r, 20)); result = []; }
    }
    if (method === 'sendMessage') sent.push(body);
    return { json: async () => ({ ok: true, result }) };
  };
  const wallet = fakeWallet();
  const changed = [];
  const quiet = { info() {}, warn() {}, error() {} };
  const bot = startBot({ token: 't', webAppUrl: 'https://x', wallet, adminIds: ['7'], onBalanceChange: (id) => changed.push(id), log: quiet });
  await new Promise((r) => setTimeout(r, 100));
  bot.stop();
  global.fetch = origFetch;

  assert.strictEqual(wallet.get('5'), 1250); // non-admin's /give ignored; admin gave 250
  assert.strictEqual(wallet.get('7'), 101000);
  assert.deepStrictEqual(changed, ['7', '5']);
  assert.match(sent.find((m) => m.chat_id === 5).text, /faqat admin/);
  assert.ok(sent.some((m) => /Ishlatish/.test(m.text)));
});
