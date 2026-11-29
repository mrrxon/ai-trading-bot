'use strict';
const crypto = require('crypto');

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

const MAX_PLAYERS = 5;
const MAX_HANDS = 4; // split bilan bir o'yinchida ko'pi bilan 4 qo'l
const MIN_BET = 10;
const MAX_BET = 100000;
const BET_TIME_MS = 15000;
const TURN_TIME_MS = 25000;
// natija qisqa ko'rsatiladi, keyin yangi raund o'zi boshlanadi
const RESULT_TIME_MS = 4000;
const DEALER_STEP_MS = 800;

class Shoe {
  constructor(decks = 6) {
    this.decks = decks;
    this.shuffle();
  }

  shuffle() {
    this.cards = [];
    for (let d = 0; d < this.decks; d++) {
      for (const s of SUITS) for (const r of RANKS) this.cards.push({ r, s });
    }
    // Fisher–Yates, kriptografik tasodifiy sonlar bilan
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
    this.cutCard = Math.floor(this.cards.length * 0.25);
  }

  needsShuffle() {
    return this.cards.length <= this.cutCard;
  }

  draw() {
    if (this.cards.length === 0) this.shuffle();
    return this.cards.pop();
  }
}

function cardValue(card) {
  if (card.r === 'A') return 11;
  if (['K', 'Q', 'J'].includes(card.r)) return 10;
  return Number(card.r);
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardValue(c);
    if (c.r === 'A') aces++;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}

function isBlackjack(cards) {
  return cards.length === 2 && handValue(cards).total === 21;
}

/**
 * Bitta stol (xona). Barcha o'yin holati server tomonda saqlanadi —
 * mijoz faqat buyruq yuboradi, natijani esa server hisoblaydi.
 *
 * wallet: { get(userId) -> number, add(userId, delta) -> number }
 * onChange: (room) => void   — holat o'zgarganda chaqiriladi
 */
class Room {
  constructor(id, wallet, onChange, opts = {}) {
    this.id = id;
    this.wallet = wallet;
    this.onChange = onChange;
    this.timing = {
      bet: opts.betTimeMs ?? BET_TIME_MS,
      turn: opts.turnTimeMs ?? TURN_TIME_MS,
      result: opts.resultTimeMs ?? RESULT_TIME_MS,
      dealerStep: opts.dealerStepMs ?? DEALER_STEP_MS,
    };
    this.shoe = new Shoe(6);
    this.players = []; // seat tartibida
    this.phase = 'betting'; // betting | playing | dealer | results
    this.dealer = [];

    this.deadline = null;
    this.timer = null;
    this.round = 0;
    this.log = [];
  }

  // ---------- yordamchi ----------
  getPlayer(userId) {
    return this.players.find((p) => p.id === userId);
  }

  emit() {
    this.onChange(this);
  }

  addLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 30) this.log.shift();
  }

  setTimer(ms, fn) {
    clearTimeout(this.timer);
    this.deadline = ms ? Date.now() + ms : null;
    this.timer = ms ? setTimeout(fn, ms) : null;
  }

  destroy() {
    clearTimeout(this.timer);
  }

  isEmpty() {
    return this.players.length === 0;
  }

  // ---------- o'yinchilar ----------
  join(user) {
    const existing = this.getPlayer(user.id);
    if (existing) {
      existing.connected = true;
      existing.leaving = false;
      existing.name = user.name;
      return existing;
    }
    if (this.players.length >= MAX_PLAYERS) throw new Error('Stol to\'la (maksimum 5 o\'yinchi)');
    const used = new Set(this.players.map((p) => p.seat));
    let seat = 0;
    while (used.has(seat)) seat++;
    const p = {
      id: user.id,
      name: user.name,
      seat,
      bet: 0, // betting bosqichida tikilgan asosiy summa
      hands: [], // raund davomida: [{ cards, bet, status, doubled, split, result, payout }]
      handIndex: 0,
      status: 'idle', // idle | playing | done
      result: null, // barcha qo'llar bo'yicha umumiy natija
      payout: 0,
      connected: true,
      leaving: false,
    };
    this.players.push(p);
    this.players.sort((a, b) => a.seat - b.seat);
    this.addLog(`${user.name} stolga o'tirdi`);
    return p;
  }

  leave(userId) {
    const p = this.getPlayer(userId);
    if (!p) return;
    if (this.phase === 'betting') {
      if (p.bet > 0) this.wallet.add(p.id, p.bet); // tikilgan pulni qaytarish
      this.removePlayer(p);
      this.maybeStartDeal();
    } else if (p.status !== 'idle') {
      // raund davomida: tikish yo'qotiladi, raund oxirida o'chiriladi
      p.leaving = true;
      p.connected = false;
      this.standOut(p);
    } else {
      this.removePlayer(p);
    }
    this.emit();
  }

  disconnect(userId) {
    const p = this.getPlayer(userId);
    if (!p) return;
    p.connected = false;
    if (this.phase === 'betting') {
      this.leave(userId);
      return;
    }
    p.leaving = true;
    if (this.phase === 'playing' && p.status === 'playing') this.standOut(p);
    else this.emit();
  }

  removePlayer(p) {
    this.players = this.players.filter((x) => x !== p);
    this.addLog(`${p.name} stoldan turdi`);
  }

  // ---------- tikish ----------
  placeBet(userId, amount) {
    if (this.phase !== 'betting') throw new Error('Hozir tikish vaqti emas');
    const p = this.getPlayer(userId);
    if (!p) throw new Error('Siz stolda emassiz');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Noto\'g\'ri summa');
    if (p.bet + amount > MAX_BET) throw new Error(`Maksimal tikish: ${MAX_BET}`);
    if (this.wallet.get(userId) < amount) throw new Error('Chiplar yetarli emas');
    this.wallet.add(userId, -amount);
    p.bet += amount;
    p.ready = false;
    if (!this.deadline) {
      this.setTimer(this.timing.bet, () => this.deal());
    }
    this.emit();
  }

  clearBet(userId) {
    if (this.phase !== 'betting') throw new Error('Hozir mumkin emas');
    const p = this.getPlayer(userId);
    if (!p || p.bet === 0) return;
    this.wallet.add(userId, p.bet);
    p.bet = 0;
    p.ready = false;
    if (!this.players.some((x) => x.bet > 0)) this.setTimer(0);
    this.emit();
  }

  ready(userId) {
    if (this.phase !== 'betting') return;
    const p = this.getPlayer(userId);
    if (!p) return;
    if (p.bet < MIN_BET) throw new Error(`Minimal tikish: ${MIN_BET}`);
    p.ready = true;
    if (!this.maybeStartDeal()) this.emit();
  }

  /** Tikkan hamma "tayyor" bo'lsa va tikmaganlar yo'q bo'lsa — darhol tarqatish */
  maybeStartDeal() {
    if (this.phase !== 'betting') return false;
    const bettors = this.players.filter((p) => p.bet > 0);
    if (bettors.length === 0) {
      this.setTimer(0);
      return false;
    }
    if (bettors.every((p) => p.ready) && this.players.every((p) => p.bet > 0)) {
      this.deal();
      return true;
    }
    return false;
  }

  // ---------- raund ----------
  newHand(cards, bet, split = false) {
    return { cards, bet, status: 'playing', doubled: false, split, result: null, payout: 0 };
  }

  deal() {
    if (this.phase !== 'betting') return;
    // minimal tikishdan kam tikkanlarga pul qaytariladi
    for (const p of this.players) {
      if (p.bet > 0 && p.bet < MIN_BET) {
        this.wallet.add(p.id, p.bet);
        p.bet = 0;
      }
    }
    const active = this.players.filter((p) => p.bet > 0);
    if (active.length === 0) {
      this.setTimer(0);
      this.emit();
      return;
    }
    if (this.shoe.needsShuffle()) {
      this.shoe.shuffle();
      this.addLog('Kartalar qayta aralashtirildi');
    }
    this.round++;
    this.phase = 'playing';
    this.dealer = [];
    for (const p of active) {
      p.hands = [this.newHand([], p.bet)];
      p.handIndex = 0;
      p.status = 'playing';
      p.result = null;
      p.payout = 0;
    }
    for (let i = 0; i < 2; i++) {
      for (const p of active) p.hands[0].cards.push(this.shoe.draw());
      this.dealer.push(this.shoe.draw());
    }
    for (const p of active) {
      if (isBlackjack(p.hands[0].cards)) p.hands[0].status = 'blackjack';
    }

    // Diler "peek": ochiq karta A yoki 10 bo'lsa, blackjack tekshiriladi
    const up = cardValue(this.dealer[0]);
    if (up >= 10 && isBlackjack(this.dealer)) {
      this.addLog('Dilerda Blackjack!');
      this.finishRound();
      return;
    }
    // Hamma o'yinchi bir vaqtda o'ynaydi: har kim o'z qo'llarini mustaqil yuritadi,
    // diler esa hamma tugatgandan keyin o'ynaydi.
    for (const p of active) p.handIndex = this.findPlayableHand(p, 0);
    this.setTimer(this.timing.turn, () => this.standAll());
    this.checkAllDone();
  }

  /** O'yinchi hozir harakat qila oladimi (raund ketmoqda va o'ynalmagan qo'li bor) */
  isActing(p) {
    return this.phase === 'playing' && p.status === 'playing' && !p.leaving && p.handIndex >= 0;
  }

  currentHand(p) {
    return this.isActing(p) ? p.hands[p.handIndex] : null;
  }

  /** Vaqt tugadi: hali o'ylayotganlarning qolgan qo'llari stand */
  standAll() {
    if (this.phase !== 'playing') return;
    for (const p of this.players) {
      if (!this.isActing(p)) continue;
      for (const hand of p.hands) if (hand.status === 'playing') hand.status = 'stand';
      p.handIndex = -1;
      this.addLog(`${p.name}: vaqt tugadi — stand`);
    }
    this.checkAllDone();
  }

  /** O'yinchini raunddan chiqarish (ketdi/uzildi): qolgan qo'llari stand */
  standOut(p) {
    if (this.phase !== 'playing' || p.status !== 'playing') return;
    for (const hand of p.hands) if (hand.status === 'playing') hand.status = 'stand';
    p.handIndex = -1;
    this.checkAllDone();
  }

  /** Hamma tugatgan bo'lsa — diler o'ynaydi, aks holda holatni yuborish */
  checkAllDone() {
    if (this.phase !== 'playing') return;
    if (this.players.some((p) => this.isActing(p))) this.emit();
    else this.dealerPlay();
  }

  /** p ning from-indeksdan boshlab o'ynalishi kerak bo'lgan birinchi qo'li (21 bo'lsa avtomatik stand) */
  findPlayableHand(p, from) {
    for (let h = from; h < p.hands.length; h++) {
      const hand = p.hands[h];
      if (hand.status !== 'playing') continue;
      if (handValue(hand.cards).total === 21) {
        hand.status = 'stand';
        continue;
      }
      return h;
    }
    return -1;
  }

  /** O'yinchining joriy qo'li tugadi — uning keyingi qo'liga o'tish yoki tugatish */
  advance(p) {
    p.handIndex = p.leaving ? -1 : this.findPlayableHand(p, p.handIndex + 1);
    this.checkAllDone();
  }

  assertActing(userId) {
    const p = this.getPlayer(userId);
    if (!p || !this.isActing(p)) throw new Error('Hozir harakat qilib bo\'lmaydi');
    return p;
  }

  hit(userId) {
    const p = this.assertActing(userId);
    const hand = p.hands[p.handIndex];
    hand.cards.push(this.shoe.draw());
    const v = handValue(hand.cards).total;
    if (v > 21) {
      hand.status = 'bust';
      this.addLog(`${p.name}: ko'p (${v})`);
      this.advance(p);
    } else if (v === 21) {
      hand.status = 'stand';
      this.advance(p);
    } else {
      this.emit();
    }
  }

  stand(userId) {
    const p = this.assertActing(userId);
    p.hands[p.handIndex].status = 'stand';
    this.advance(p);
  }

  canDouble(p, hand) {
    return hand.cards.length === 2 && !hand.splitAces && this.wallet.get(p.id) >= hand.bet;
  }

  canSplit(p, hand) {
    return (
      hand.cards.length === 2 &&
      cardValue(hand.cards[0]) === cardValue(hand.cards[1]) &&
      p.hands.length < MAX_HANDS &&
      !hand.splitAces &&
      this.wallet.get(p.id) >= hand.bet
    );
  }

  double(userId) {
    const p = this.assertActing(userId);
    const hand = p.hands[p.handIndex];
    if (hand.cards.length !== 2 || hand.splitAces) throw new Error('Double faqat ilk 2 kartada mumkin');
    if (this.wallet.get(userId) < hand.bet) throw new Error('Double uchun chiplar yetarli emas');
    this.wallet.add(userId, -hand.bet);
    hand.bet *= 2;
    hand.doubled = true;
    hand.cards.push(this.shoe.draw());
    const v = handValue(hand.cards).total;
    hand.status = v > 21 ? 'bust' : 'stand';
    this.addLog(`${p.name}: double → ${v}`);
    this.advance(p);
  }

  split(userId) {
    const p = this.assertActing(userId);
    const hand = p.hands[p.handIndex];
    if (!this.canSplit(p, hand)) {
      if (hand.cards.length !== 2 || cardValue(hand.cards[0]) !== cardValue(hand.cards[1])) {
        throw new Error('Split faqat bir xil qiymatli 2 kartada mumkin');
      }
      if (p.hands.length >= MAX_HANDS) throw new Error(`Ko'pi bilan ${MAX_HANDS} qo'l`);
      throw new Error('Split uchun chiplar yetarli emas');
    }
    this.wallet.add(userId, -hand.bet);
    const aces = hand.cards[0].r === 'A';
    const second = this.newHand([hand.cards.pop()], hand.bet, true);
    hand.split = true;
    hand.cards.push(this.shoe.draw());
    second.cards.push(this.shoe.draw());
    p.hands.splice(p.handIndex + 1, 0, second);
    this.addLog(`${p.name}: split`);
    if (aces) {
      // Tuzlar bo'linganda har biriga faqat bitta karta beriladi
      hand.splitAces = second.splitAces = true;
      hand.status = second.status = 'stand';
      this.advance(p);
      return;
    }
    if (handValue(hand.cards).total === 21) {
      hand.status = 'stand';
      this.advance(p);
      return;
    }
    this.emit();
  }

  allHands() {
    return this.players.flatMap((p) => p.hands.map((hand) => ({ p, hand })));
  }

  dealerPlay() {
    this.phase = 'dealer';
    this.setTimer(0);
    const needsPlay = this.players.some((p) => p.status === 'playing' && p.hands.some((h) => h.status === 'stand'));
    const step = () => {
      if (needsPlay && this.dealerShouldHit()) {
        this.dealer.push(this.shoe.draw());
        this.emit();
        this.timer = setTimeout(step, this.timing.dealerStep);
      } else {
        this.finishRound();
      }
    };
    this.emit();
    this.timer = setTimeout(step, this.timing.dealerStep);
  }

  /**
   * Diler vaziyatga qarab o'ynaydi:
   *  - 17 dan kam bo'lsa — har doim oladi;
   *  - 21 da — hech qachon olmaydi;
   *  - 17..20 da — hozir to'xtasa stoldagi tikishlar bo'yicha pul YUTQAZSA
   *    (ochkosi yuqori qo'llarning tikishi yutayotganlarinikidan ko'p),
   *    tavakkal qilib yana karta oladi; aks holda to'xtaydi.
   * Faqat "stand" holatidagi qo'llar hisobga olinadi (split qo'llari alohida).
   */
  dealerShouldHit() {
    const { total } = handValue(this.dealer);
    if (total < 17) return true;
    if (total >= 21) return false;
    let net = 0; // diler hozir to'xtasa: + yutadi, - yutqazadi
    for (const { p, hand } of this.allHands()) {
      if (p.status !== 'playing' || hand.status !== 'stand') continue;
      const pv = handValue(hand.cards).total;
      if (pv > total) net -= hand.bet;
      else if (pv < total) net += hand.bet;
    }
    return net < 0;
  }

  finishRound() {
    this.phase = 'results';
    const dv = handValue(this.dealer).total;
    const dealerBJ = isBlackjack(this.dealer);
    for (const p of this.players) {
      if (p.status !== 'playing') continue;
      let staked = 0;
      let paid = 0;
      for (const hand of p.hands) {
        const pv = handValue(hand.cards).total;
        const playerBJ = hand.status === 'blackjack';
        let result;
        let payout = 0;
        if (playerBJ && dealerBJ) {
          result = 'push';
          payout = hand.bet;
        } else if (playerBJ) {
          result = 'blackjack';
          payout = hand.bet + Math.floor(hand.bet * 1.5);
        } else if (dealerBJ || hand.status === 'bust') {
          result = 'lose';
        } else if (dv > 21 || pv > dv) {
          result = 'win';
          payout = hand.bet * 2;
        } else if (pv === dv) {
          result = 'push';
          payout = hand.bet;
        } else {
          result = 'lose';
        }
        hand.result = result;
        hand.payout = payout;
        staked += hand.bet;
        paid += payout;
        if (payout) this.wallet.add(p.id, payout);
      }
      const net = paid - staked;
      p.result = p.hands.length === 1 ? p.hands[0].result : net > 0 ? 'win' : net < 0 ? 'lose' : 'push';
      p.payout = paid;
      p.status = 'done';
    }
    this.addLog(`Diler: ${dv > 21 ? 'ko\'p (' + dv + ')' : dv}`);
    this.setTimer(this.timing.result, () => this.resetRound());
    this.emit();
  }

  resetRound() {
    this.phase = 'betting';
    this.dealer = [];

    for (const p of [...this.players]) {
      if (p.leaving || !p.connected) {
        this.removePlayer(p);
        continue;
      }
      p.hands = [];
      p.handIndex = 0;
      p.bet = 0;
      p.status = 'idle';
      p.result = null;
      p.payout = 0;
      p.ready = false;
    }
    this.setTimer(0);
    this.emit();
  }

  // ---------- mijozga yuboriladigan holat ----------
  publicState() {
    const hideHole = this.phase === 'playing';
    const dealerCards = this.dealer.map((c, i) => (i === 1 && hideHole ? { hidden: true } : c));
    const visible = dealerCards.filter((c) => !c.hidden);
    return {
      id: this.id,
      phase: this.phase,
      round: this.round,
      deadline: this.deadline,
      minBet: MIN_BET,
      maxBet: MAX_BET,
      maxPlayers: MAX_PLAYERS,
      dealer: {
        cards: dealerCards,
        value: visible.length ? handValue(visible).total : 0,
      },
      players: this.players.map((p) => {
        const hand = this.currentHand(p);
        return {
        id: p.id,
        // hamma bir vaqtda o'ynaydi: har o'yinchi o'z qo'lida harakat qiladi
        acting: !!hand,
        handIndex: hand ? p.handIndex : null,
        can: hand ? { double: this.canDouble(p, hand), split: this.canSplit(p, hand) } : null,
        name: p.name,
        seat: p.seat,
        bet: p.hands.length ? p.hands.reduce((s, h) => s + h.bet, 0) : p.bet,
        hands: p.hands.map((h) => ({
          cards: h.cards,
          value: handValue(h.cards),
          bet: h.bet,
          status: h.status,
          doubled: h.doubled,
          split: h.split,
          result: h.result,
          payout: h.payout,
        })),
        status: p.status,
        result: p.result,
        payout: p.payout,
        ready: !!p.ready,
        connected: p.connected,
        balance: this.wallet.get(p.id),
        };
      }),
      log: this.log.slice(-8),
    };
  }
}

module.exports = { Room, Shoe, handValue, isBlackjack, MIN_BET, MAX_BET, MAX_PLAYERS, MAX_HANDS };
