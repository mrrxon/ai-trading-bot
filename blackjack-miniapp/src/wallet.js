'use strict';
const fs = require('fs');
const path = require('path');

/** Oddiy JSON-fayl asosidagi chip balanslari. Katta loyiha uchun DB (SQLite/Postgres) ga almashtiring. */
class Wallet {
  constructor(file, startBalance = 1000) {
    this.file = file;
    this.startBalance = startBalance;
    this.data = {};
    this.dirty = false;
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.data = {};
    }
    this.interval = setInterval(() => this.flush(), 5000);
    this.interval.unref();
  }

  entry(userId) {
    const k = String(userId);
    if (!this.data[k]) this.data[k] = { balance: this.startBalance, lastBonus: 0 };
    return this.data[k];
  }

  get(userId) {
    return this.entry(userId).balance;
  }

  add(userId, delta) {
    const e = this.entry(userId);
    e.balance += delta;
    if (e.balance < 0) throw new Error('Balans manfiy bo\'lishi mumkin emas');
    this.dirty = true;
    return e.balance;
  }

  /** Chiplari tugaganlarga har 1 soatda bonus */
  claimBonus(userId) {
    const e = this.entry(userId);
    const now = Date.now();
    if (e.balance >= 10) throw new Error('Bonus faqat chiplar tugaganda beriladi');
    if (now - e.lastBonus < 60 * 60 * 1000) {
      const min = Math.ceil((60 * 60 * 1000 - (now - e.lastBonus)) / 60000);
      throw new Error(`Bonusni ${min} daqiqadan keyin olishingiz mumkin`);
    }
    e.lastBonus = now;
    e.balance += this.startBalance;
    this.dirty = true;
    return e.balance;
  }

  flush() {
    if (!this.dirty || !this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }
}

module.exports = { Wallet };
