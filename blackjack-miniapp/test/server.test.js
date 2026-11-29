'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');
const { createServer } = require('../src/server');
const { validateInitData } = require('../src/auth');

function signInitData(token, user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user), query_id: 'x' });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

test('initData validation', () => {
  const token = '123:abc';
  const data = signInitData(token, { id: 42, first_name: 'Ali' });
  assert.strictEqual(validateInitData(data, token).user.id, '42');
  assert.strictEqual(validateInitData(data, '123:wrong'), null);
  assert.strictEqual(validateInitData(data.replace('Ali', 'Vali'), token), null);
});

function client(url) {
  const ws = new WebSocket(url);
  const queue = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    const i = waiters.findIndex((w) => w.pred(m));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else queue.push(m);
  });
  return {
    ws,
    open: () => new Promise((r) => ws.once('open', r)),
    send: (m) => ws.send(JSON.stringify(m)),
    wait(pred) {
      const i = queue.findIndex(pred);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ pred, resolve });
        setTimeout(() => reject(new Error('timeout')), 3000);
      });
    },
  };
}

test('two players play a full round over WebSocket', async () => {
  const token = '999:test';
  const srv = createServer({
    botToken: token,
    devMode: false,
    dataFile: path.join(os.tmpdir(), `bj-${process.pid}-${Date.now()}.json`),
    roomOpts: { betTimeMs: 2000, turnTimeMs: 2000, resultTimeMs: 200, dealerStepMs: 5 },
  });
  await new Promise((r) => srv.server.listen(0, r));
  const url = `ws://127.0.0.1:${srv.server.address().port}/ws`;

  const a = client(url);
  const b = client(url);
  const bad = client(url);
  await Promise.all([a.open(), b.open(), bad.open()]);

  bad.send({ type: 'auth', initData: 'user=%7B%22id%22%3A1%7D&hash=00' });
  assert.match((await bad.wait((m) => m.type === 'error')).message, /avtorizatsiya/i);

  a.send({ type: 'auth', initData: signInitData(token, { id: 1, first_name: 'Ali' }) });
  b.send({ type: 'auth', initData: signInitData(token, { id: 2, first_name: 'Bek' }) });
  assert.strictEqual((await a.wait((m) => m.type === 'hello')).balance, 1000);
  await b.wait((m) => m.type === 'hello');

  a.send({ type: 'create' });
  const code = (await a.wait((m) => m.type === 'state')).room.id;
  b.send({ type: 'join', code });
  await a.wait((m) => m.type === 'state' && m.room.players.length === 2);

  a.send({ type: 'bet', amount: 100 });
  b.send({ type: 'bet', amount: 25 });
  await b.wait((m) => m.type === 'state' && m.room.players.every((p) => p.bet > 0));
  a.send({ type: 'ready' });
  b.send({ type: 'ready' });

  // ikkalasi ham bir vaqtda stand qiladi
  const playUntilDone = async (c, id) => {
    for (;;) {
      const m = await c.wait((x) => x.type === 'state' && (x.room.players.some((p) => p.id === id && p.acting) || x.room.phase === 'results'));
      if (m.room.phase === 'results') return m;
      c.send({ type: 'stand' });
    }
  };
  const [ra] = await Promise.all([playUntilDone(a, '1'), playUntilDone(b, '2')]);
  for (const p of ra.room.players) assert.ok(['win', 'lose', 'push', 'blackjack'].includes(p.result));
  assert.ok(!ra.room.dealer.cards.some((c) => c.hidden));

  // raunddan keyin yana betting holatiga qaytadi
  await a.wait((m) => m.type === 'state' && m.room.phase === 'betting');

  // b uzilsa, a stolda yolg'iz qoladi
  b.ws.close();
  await a.wait((m) => m.type === 'state' && m.room.players.length === 1);

  a.ws.close();
  bad.ws.close();
  srv.close();
});
