'use strict';
require('dotenv').config();
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Room } = require('./game');
const { Wallet } = require('./wallet');
const { validateInitData } = require('./auth');
const { startBot } = require('./bot');

function createServer(options = {}) {
  const cfg = {
    botToken: options.botToken ?? process.env.BOT_TOKEN,
    devMode: options.devMode ?? process.env.DEV_MODE === '1',
    startBalance: Number(options.startBalance ?? process.env.START_BALANCE ?? 1000),
    dataFile: options.dataFile ?? path.join(__dirname, '..', 'data', 'balances.json'),
    roomOpts: options.roomOpts || {},
  };

  const wallet = new Wallet(cfg.dataFile, cfg.startBalance);
  const rooms = new Map(); // code -> Room
  const clients = new Map(); // ws -> { user, roomId }
  let bot = { username: null };

  const app = express();
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/config', (req, res) => res.json({ botUsername: bot.username, devMode: cfg.devMode }));
  app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size, clients: clients.size }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  function broadcast(room) {
    const state = room.publicState();
    for (const [ws, c] of clients) {
      if (c.roomId === room.id) send(ws, { type: 'state', room: state, balance: wallet.get(c.user.id), now: Date.now() });
    }
  }

  function newCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function leaveCurrent(ws, c, { disconnect = false } = {}) {
    if (!c.roomId) return;
    const room = rooms.get(c.roomId);
    c.roomId = null;
    if (!room) return;
    // boshqa qurilmada shu foydalanuvchi shu xonada bo'lsa — o'tirgan joyini saqlaymiz
    const stillHere = [...clients.values()].some((o) => o !== c && o.roomId === room.id && o.user.id === c.user.id);
    if (!stillHere) {
      if (disconnect) room.disconnect(c.user.id);
      else room.leave(c.user.id);
    }
    if (room.isEmpty()) {
      room.destroy();
      rooms.delete(room.id);
    }
  }

  function joinRoom(ws, c, code) {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) throw new Error('Bunday stol topilmadi');
    if (c.roomId === room.id) return room;
    leaveCurrent(ws, c);
    room.join(c.user);
    c.roomId = room.id;
    room.emit();
    return room;
  }

  const handlers = {
    create(ws, c) {
      leaveCurrent(ws, c);
      const code = newCode();
      const room = new Room(code, wallet, broadcast, cfg.roomOpts);
      rooms.set(code, room);
      room.join(c.user);
      c.roomId = code;
      room.emit();
    },
    join(ws, c, msg) {
      joinRoom(ws, c, msg.code);
    },
    leave(ws, c) {
      leaveCurrent(ws, c);
      send(ws, { type: 'left', balance: wallet.get(c.user.id) });
    },
    bet(ws, c, msg) {
      current(c).placeBet(c.user.id, msg.amount);
    },
    clearBet(ws, c) {
      current(c).clearBet(c.user.id);
    },
    ready(ws, c) {
      current(c).ready(c.user.id);
    },
    hit(ws, c) {
      current(c).hit(c.user.id);
    },
    stand(ws, c) {
      current(c).stand(c.user.id);
    },
    double(ws, c) {
      current(c).double(c.user.id);
    },
    split(ws, c) {
      current(c).split(c.user.id);
    },
    bonus(ws, c) {
      const room = c.roomId && rooms.get(c.roomId);
      const p = room && room.getPlayer(c.user.id);
      if (p && p.bet > 0) throw new Error('Raund davomida bonus olinmaydi');
      wallet.claimBonus(c.user.id);
      if (room) room.emit();
      else send(ws, { type: 'balance', balance: wallet.get(c.user.id) });
    },
  };

  function current(c) {
    const room = c.roomId && rooms.get(c.roomId);
    if (!room) throw new Error('Avval stolga kiring');
    return room;
  }

  wss.on('connection', (ws) => {
    const c = { user: null, roomId: null, msgCount: 0, windowStart: Date.now() };
    const authTimeout = setTimeout(() => !c.user && ws.close(4001, 'auth timeout'), 10000);

    ws.on('message', (raw) => {
      // oddiy rate limit: sekundiga 20 ta xabar
      const now = Date.now();
      if (now - c.windowStart > 1000) {
        c.windowStart = now;
        c.msgCount = 0;
      }
      if (++c.msgCount > 20) return;

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      try {
        if (!c.user) {
          if (msg.type !== 'auth') throw new Error('Avtorizatsiya kerak');
          let auth = validateInitData(msg.initData, cfg.botToken);
          if (!auth && cfg.devMode && msg.dev) {
            const name = String(msg.dev.name || 'Dev').slice(0, 32);
            const id = 'dev_' + String(msg.dev.id || name).replace(/[^\w]/g, '').slice(0, 32);
            auth = { user: { id, name }, startParam: null };
          }
          if (!auth) throw new Error('Telegram avtorizatsiyasi muvaffaqiyatsiz');
          clearTimeout(authTimeout);
          c.user = { id: auth.user.id, name: auth.user.name.slice(0, 32) };
          clients.set(ws, c);
          send(ws, { type: 'hello', user: c.user, balance: wallet.get(c.user.id), botUsername: bot.username });
          const startRoom = msg.room || (auth.startParam && auth.startParam.replace(/^room_/, ''));
          if (startRoom && rooms.has(String(startRoom).toUpperCase())) joinRoom(ws, c, startRoom);
          return;
        }
        const h = handlers[msg.type];
        if (!h) throw new Error('Noma\'lum buyruq');
        h(ws, c, msg);
      } catch (e) {
        send(ws, { type: 'error', message: e.message });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (c.user) {
        clients.delete(ws);
        leaveCurrent(ws, c, { disconnect: true });
      }
    });
  });

  // o'lik ulanishlarni tozalash
  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
  });

  return {
    server,
    wallet,
    rooms,
    /** Balans tashqaridan (masalan, admin /give) o'zgarganda foydalanuvchi ekranini yangilash */
    refreshUser(userId) {
      const id = String(userId);
      for (const room of rooms.values()) if (room.getPlayer(id)) room.emit();
      for (const [ws, c] of clients) {
        if (c.user.id === id && !c.roomId) send(ws, { type: 'balance', balance: wallet.get(id) });
      }
    },
    setBot(b) {
      bot = b;
    },
    close() {
      clearInterval(ping);
      for (const r of rooms.values()) r.destroy();
      wallet.flush();
      wss.close();
      server.close();
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const srv = createServer();
  srv.server.listen(port, () => {
    console.log(`Blackjack server: http://localhost:${port}`);
    if (process.env.DEV_MODE === '1') console.log('DEV_MODE yoqilgan — brauzerda Telegram\'siz sinash mumkin');
  });
  // Render o'zi RENDER_EXTERNAL_URL beradi — WEBAPP_URL ni qo'lda kiritish shart emas
  const webAppUrl = process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL;
  if (process.env.BOT_TOKEN && !webAppUrl) console.warn('WEBAPP_URL ko\'rsatilmagan — bot tugmalari ishlamaydi');
  const adminIds = String(process.env.ADMIN_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
  srv.setBot(startBot({
    token: process.env.BOT_TOKEN,
    webAppUrl,
    wallet: srv.wallet,
    adminIds,
    onBalanceChange: (id) => srv.refreshUser(id),
  }));
  const shutdown = () => {
    srv.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer };
