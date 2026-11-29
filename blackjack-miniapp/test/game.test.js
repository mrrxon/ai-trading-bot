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
const fast = { betTimeMs: 50, turnTimeMs: 1000, resultTimeMs: 1000, dealerStepMs: 1 };
// Windows taymerlari qo'pol (~15 ms), shuning uchun belgilangan vaqt emas, holat kutiladi
async function until(room, phase) {
  for (let i = 0; i < 400 && room.phase !== phase; i++) await new Promise((r) => setTimeout(r, 5));
}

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
  // player 20 vs dealer 17 -> dealer is losing, so it risks a card: 5 -> 22 bust
  const { room, wallet } = riggedRoom([C('10'), C('9'), C('Q'), C('8'), C('5')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  assert.strictEqual(wallet.get('a'), 900);
  room.ready('a');
  assert.strictEqual(room.phase, 'playing');
  room.stand('a');
  await until(room, 'results');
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
  return until(room, 'results').then(() => {
    assert.strictEqual(room.players[0].result, 'blackjack');
    assert.strictEqual(wallet.get('a'), 1150);
  });
});

test('bust loses, double doubles bet, players act at the same time', async () => {
  // p a, p b, dealer, p a, p b, dealer, then: a hits K (bust), b doubles gets 9,
  // dealer 10+7=17 loses to b's 20 -> hits 10 -> bust
  const { room, wallet } = riggedRoom([C('10'), C('5'), C('10'), C('6'), C('6'), C('7'), C('K'), C('9'), C('10')]);
  room.join({ id: 'a', name: 'A' });
  room.join({ id: 'b', name: 'B' });
  room.placeBet('a', 50);
  room.placeBet('b', 100);
  room.ready('a');
  assert.strictEqual(room.phase, 'betting');
  room.ready('b');
  assert.strictEqual(room.phase, 'playing');
  // hamma bir vaqtda o'ynaydi: ikkalasi ham harakat qila oladi
  assert.deepStrictEqual(room.publicState().players.map((p) => p.acting), [true, true]);
  room.hit('a'); // 16 + K = bust
  assert.strictEqual(room.players[0].hands[0].status, 'bust');
  assert.strictEqual(room.phase, 'playing'); // b hali o'ynamoqda
  assert.throws(() => room.hit('a'), /harakat qilib/);
  room.double('b'); // 5+6+9 = 20
  await until(room, 'results');
  assert.strictEqual(room.phase, 'results');
  assert.strictEqual(room.players[0].result, 'lose');
  assert.strictEqual(room.players[1].result, 'win');
  assert.strictEqual(wallet.get('a'), 950);
  assert.strictEqual(wallet.get('b'), 1200);
});

test('dealer at 17 does not freeze when player has 18 — risks a card', async () => {
  // player 10+8=18, dealer 10+7=17 -> dealer hits 3 -> 20, beats player
  const { room, wallet } = riggedRoom([C('10'), C('10'), C('8'), C('7'), C('3')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  room.ready('a');
  room.stand('a');
  await until(room, 'results');
  assert.strictEqual(room.phase, 'results');
  assert.strictEqual(handValue(room.dealer).total, 20);
  assert.strictEqual(room.players[0].result, 'lose');
  assert.strictEqual(wallet.get('a'), 900);
});

test('dealer at 17 stands when it is already winning', async () => {
  // player 10+6=16, dealer 10+7=17 -> dealer stands (next card would be K)
  const { room } = riggedRoom([C('10'), C('10'), C('6'), C('7'), C('K')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  room.ready('a');
  room.stand('a');
  await until(room, 'results');
  assert.strictEqual(room.dealer.length, 2);
  assert.strictEqual(room.players[0].result, 'lose');
});

test('dealer weighs bets: hits when big bet beats it, despite beating a small one', async () => {
  // a: 10+9=19 (bet 300), b: 10+6=16 (bet 50), dealer 10+8=18 -> net -250 -> hits 2 -> 20
  const { room } = riggedRoom([C('10'), C('10'), C('10'), C('9'), C('6'), C('8'), C('2')]);
  room.join({ id: 'a', name: 'A' });
  room.join({ id: 'b', name: 'B' });
  room.placeBet('a', 300);
  room.placeBet('b', 50);
  room.ready('a');
  room.ready('b');
  room.stand('a');
  room.stand('b');
  await until(room, 'results');
  assert.strictEqual(handValue(room.dealer).total, 20);
  assert.strictEqual(room.players[0].result, 'lose');
  assert.strictEqual(room.players[1].result, 'lose');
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

test('split: two hands, each settled separately', async () => {
  // a: 8,8 ; dealer 10,10 ; split -> hand1 gets 3 (11), hand2 gets 10 (18); hand1 hits 10 -> 21
  // dealer 20: one hand +100, other -100 -> net 0 -> dealer stands (deterministic)
  const { room, wallet } = riggedRoom([C('8'), C('10'), C('8', '♥'), C('10', '♦'), C('3'), C('10'), C('10')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  room.ready('a');
  assert.ok(room.publicState().players[0].can.split);
  room.split('a');
  assert.strictEqual(wallet.get('a'), 800);
  const p = room.players[0];
  assert.strictEqual(p.hands.length, 2);
  assert.strictEqual(p.handIndex, 0);
  room.hit('a'); // 8+3+10 = 21 -> auto stand, moves to hand 2
  assert.strictEqual(p.handIndex, 1);
  room.stand('a'); // 8+10 = 18
  await until(room, 'results');
  assert.strictEqual(room.phase, 'results');
  assert.strictEqual(room.dealer.length, 2);
  assert.deepStrictEqual(p.hands.map((h) => h.result), ['win', 'lose']);
  assert.strictEqual(wallet.get('a'), 1000);
});

test('split aces get one card each; 21 after split is not blackjack', async () => {
  const { room, wallet } = riggedRoom([C('A'), C('10'), C('A', '♥'), C('9'), C('K'), C('5')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100);
  room.ready('a');
  room.split('a');
  await until(room, 'results');
  const p = room.players[0];
  assert.strictEqual(room.dealer.length, 2);
  // A+K = 21 (win 1:1, not 3:2), A+5 = 16 vs dealer 19 -> lose
  assert.deepStrictEqual(p.hands.map((h) => h.result), ['win', 'lose']);
  assert.strictEqual(wallet.get('a'), 1000);
});

test('split is refused for different values or without chips', () => {
  const { room } = riggedRoom([C('8'), C('10'), C('9'), C('7')]);
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 10);
  room.ready('a');
  assert.ok(!room.publicState().players[0].can.split);
  assert.throws(() => room.split('a'), /bir xil/);
  room.destroy();
});

test('max bet is 100k per hand', () => {
  const { room } = riggedRoom([], fakeWallet(200000));
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 100000);
  assert.strictEqual(room.players[0].bet, 100000);
  assert.throws(() => room.placeBet('a', 10), /Maksimal/);
  room.destroy();
});

test('after results the next round starts by itself', async () => {
  const { room } = riggedRoom([C('10'), C('10'), C('9'), C('7')]);
  room.timing.result = 20;
  room.join({ id: 'a', name: 'A' });
  room.placeBet('a', 10);
  room.ready('a');
  room.stand('a');
  await until(room, 'results');
  assert.strictEqual(room.phase, 'results');
  await until(room, 'betting');
  assert.strictEqual(room.phase, 'betting');
  room.destroy();
});

test('second player can act before the first one', async () => {
  // a: 10+7=17, b: 10+8=18, dealer 10+9=19 -> b stands first, a still acting, then a stands
  const { room } = riggedRoom([C('10'), C('10'), C('10'), C('7'), C('8'), C('9')]);
  room.join({ id: 'a', name: 'A' });
  room.join({ id: 'b', name: 'B' });
  room.placeBet('a', 10);
  room.placeBet('b', 10);
  room.ready('a');
  room.ready('b');
  room.stand('b');
  assert.strictEqual(room.phase, 'playing');
  const s = room.publicState();
  assert.ok(s.players[0].acting && !s.players[1].acting);
  room.stand('a');
  await until(room, 'results');
  assert.strictEqual(room.phase, 'results');
  assert.deepStrictEqual(room.players.map((p) => p.result), ['lose', 'lose']);
});

test('turn timeout stands everyone who is still thinking', async () => {
  const wallet = fakeWallet();
  const room = new Room('T', wallet, () => {}, { ...fast, turnTimeMs: 20 });
  room.shoe.cards = [C('10'), C('10'), C('10'), C('7'), C('8'), C('9'), C('5')].reverse();
  room.shoe.needsShuffle = () => false;
  room.join({ id: 'a', name: 'A' });
  room.join({ id: 'b', name: 'B' });
  room.placeBet('a', 10);
  room.placeBet('b', 10);
  room.ready('a');
  room.ready('b');
  await new Promise((r) => setTimeout(r, 60));
  assert.notStrictEqual(room.phase, 'playing');
  assert.ok(room.players.every((p) => p.hands[0].status === 'stand'));
  room.destroy();
});
