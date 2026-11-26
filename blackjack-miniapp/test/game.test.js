'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Room, handValue, isBlackjack } = require('../src/game');

const C = (r, s = '♠') => ({ r, s });

function fakeWallet(start = 1000) {
  const b = {};
  return {
    get: (id) => (b[id] ??= start),
    add: (id, d) => ((b[id] ??= start), (b[id] += d)),
  };
}
const fast = { betTimeMs: 50, turnTimeMs: 1000, resultTimeMs: 50, dealerStepMs: 1 };

test('handValue: aces count as 1 or 11', () => {
  assert.deepStrictEqual(handValue([C('A'), C('K')]), { total: 21, soft: true });
  assert.deepStrictEqual(handValue([C('A'), C('A'), C('9')]), { total: 21, soft: true });
  assert.deepStrictEqual(handValue([C('A'), C('9'), C('5')]), { total: 15, soft: false });
  assert.strictEqual(handValue([C('K'), C('Q'), C('5')]).total, 25);
  assert.ok(isBlackjack([C('A'), C('J')]));
  assert.ok(!isBlackjack([C('7'), C('7'), C('7')]));
});

function riggedRoom(deck, wallet = fakeWallet()) {
  const room = new Room('T', wallet, () => {}, fast);
  // draw() uses pop(), so reverse to deal in listed order
  room.shoe.cards = [...deck].reverse();
  room.shoe.needsShuffle = () => false;
  return { room, wallet };
}

test('player win pays 1:1, balances update', async () => {
  // deal order: p1, dealer, p1, dealer, then hits
  const { room, wallet } = riggedRoom([C('10'), C('9'), C('Q'), C('8')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  assert.strictEqual(wallet.get('a'), 900);
  room.ready('a');
  assert.strictEqual(room.phase, 'playing');
  room.stand('a');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(room.phase, 'results');
  assert.strictEqual(room.players[0].result, 'win');
  assert.strictEqual(wallet.get('a'), 1100);
});

test('blackjack pays 3:2', () => {
  const { room, wallet } = riggedRoom([C('A'), C('9'), C('K'), C('7')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  room.ready('a');
  // the only player has blackjack -> dealer has nobody to play against except BJ
  return new Promise((r) => setTimeout(r, 30)).then(() => {
    assert.strictEqual(room.players[0].result, 'blackjack');
    assert.strictEqual(wallet.get('a'), 1150);
  });
});

test('bust loses, double doubles bet, multiplayer turn order', async () => {
  // p a, p b, dealer, p a, p b, dealer, then: a hits K (bust), b doubles gets 9, dealer 10+7=17
  const { room, wallet } = riggedRoom([C('10'), C('5'), C('10'), C('6'), C('6'), C('7'), C('K'), C('9')]);
  room.join({ id: 'a', name: 'A' });
  room.join({ id: 'b', name: 'B' });
  room.placeBet('a', 50);
  room.placeBet('b', 100);
  room.ready('a');
  assert.strictEqual(room.phase, 'betting');
  room.ready('b');
  assert.strictEqual(room.phase, 'playing');
  assert.throws(() => room.hit('b'), /navbatingiz emas/);
  room.hit('a'); // 16 + K = bust
  assert.strictEqual(room.players[0].status, 'bust');
  assert.strictEqual(room.turn ?? room.currentPlayer().id, 'b');
  room.double('b'); // 5+6+9 = 20
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(room.phase, 'results');
  assert.strictEqual(room.players[0].result, 'lose');
  assert.strictEqual(room.players[1].result, 'win');
  assert.strictEqual(wallet.get('a'), 950);
  assert.strictEqual(wallet.get('b'), 1200);
});

test('dealer hole card hidden during play', () => {
  const { room } = riggedRoom([C('10'), C('9'), C('5'), C('8')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 10);
  room.ready('a');
  const s = room.publicState();
  assert.ok(s.dealer.cards[1].hidden);
  assert.strictEqual(s.dealer.value, 9);
  room.destroy();
});

test('leaving during betting refunds bet; cannot overbet', () => {
  const { room, wallet } = riggedRoom([]);
  room.join({ id: 'a', name: 'A' });
  assert.throws(() => room.placeBet('a', 2000), /yetarli emas|Maksimal/);
  room.placeBet('a', 300);
  room.leave('a');
  assert.strictEqual(wallet.get('a'), 1000);
  assert.ok(room.isEmpty());
  room.destroy();
});

test('turn timeout auto-stands', async () => {
  const wallet = fakeWallet();
  const room = new Room('T', wallet, () => {}, { ...fast, turnTimeMs: 20 });
  room.shoe.cards = [C('10'), C('9'), C('8'), C('10')].reverse();
  room.shoe.needsShuffle = () => false;
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 10);
  room.ready('a');
  await new Promise((r) => setTimeout(r, 60));
  assert.notStrictEqual(room.phase, 'playing');
  room.destroy();
});
