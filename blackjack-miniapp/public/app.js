(() => {
  'use strict';
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#05060f'); tg.setBackgroundColor('#05060f'); } catch {}
  }

  const $ = (id) => document.getElementById(id);
  const haptic = (type) => {
    try {
      if (!tg || !tg.HapticFeedback) return;
      if (['success', 'error', 'warning'].includes(type)) tg.HapticFeedback.notificationOccurred(type);
      else tg.HapticFeedback.impactOccurred(type || 'light');
    } catch {}
  };
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
  };

  let ws = null;
  let me = null;
  let balance = 0;
  let room = null;
  let botUsername = null;
  let clockOffset = 0;
  let reconnectDelay = 500;
  let lastPhase = null;
  let lastTurnKey = null;
  let bonusHintRound = null;
  const params = new URLSearchParams(location.search);
  let wantedRoom = (params.get('room') || store.get('room') || '').toUpperCase() || null;

  // ---------- connection ----------
  function devIdentity() {
    let name = store.get('devName');
    if (!name) {
      name = (prompt('DEV: ism', 'Player' + Math.floor(Math.random() * 100)) || 'Player').slice(0, 32);
      store.set('devName', name);
      store.set('devId', name + '_' + Math.random().toString(36).slice(2, 7));
    }
    return { name, id: store.get('devId') };
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      reconnectDelay = 500;
      const auth = { type: 'auth', room: wantedRoom };
      if (inTelegram) auth.initData = tg.initData;
      else auth.dev = devIdentity();
      ws.send(JSON.stringify(auth));
    };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      $('connDot').classList.remove('on');
      setButtons(false);
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 8000);
    };
  }

  const sendMsg = (type, extra) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ type, ...extra }));

  function setButtons(on) {
    $('createBtn').disabled = !on;
    $('joinBtn').disabled = !on;
  }

  function onMessage(msg) {
    if (msg.now) clockOffset = msg.now - Date.now();
    switch (msg.type) {
      case 'hello':
        me = msg.user;
        balance = msg.balance;
        botUsername = msg.botUsername;
        $('connDot').classList.add('on');
        setButtons(true);
        room = null;
        resetAnim();
        showLobby();
        break;
      case 'state':
        balance = msg.balance;
        room = msg.room;
        wantedRoom = room.id;
        store.set('room', room.id);
        renderTable();
        break;
      case 'left':
        balance = msg.balance;
        room = null;
        wantedRoom = null;
        store.set('room', '');
        resetAnim();
        showLobby();
        break;
      case 'balance':
        balance = msg.balance;
        showLobby();
        break;
      case 'error':
        toast(msg.message);
        haptic('error');
        if (!room) wantedRoom = null;
        break;
    }
  }

  // ---------- lobby ----------
  function showLobby() {
    $('lobby').classList.remove('hidden');
    $('table').classList.add('hidden');
    $('lobbyBalance').textContent = balance.toLocaleString();
    $('bonusBtn').classList.toggle('hidden', balance >= 10);
    if (tg && tg.BackButton) tg.BackButton.hide();
  }

  $('createBtn').onclick = () => { haptic(); sendMsg('create'); };
  $('joinBtn').onclick = () => {
    const code = $('codeInput').value.trim().toUpperCase();
    if (code.length < 4) return;
    haptic();
    sendMsg('join', { code });
  };
  $('codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('joinBtn').click());
  $('bonusBtn').onclick = () => sendMsg('bonus');

  // ---------- table actions ----------
  function leaveTable() {
    const mine = room && room.players.find((p) => p.id === me.id);
    const inRound = mine && mine.bet > 0 && room.phase !== 'betting';
    const q = 'Tikish yo\'qoladi. Chiqasizmi?';
    if (!inRound) return sendMsg('leave');
    if (tg && tg.showConfirm && inTelegram) tg.showConfirm(q, (ok) => ok && sendMsg('leave'));
    else if (confirm(q)) sendMsg('leave');
  }
  $('leaveBtn').onclick = leaveTable;
  if (tg && tg.BackButton) tg.BackButton.onClick(leaveTable);

  function invite() {
    if (!room) return;
    if (botUsername) {
      const link = `https://t.me/${botUsername}?start=room_${room.id}`;
      const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('🃏 Blackjack')}`;
      if (tg && tg.openTelegramLink && inTelegram) tg.openTelegramLink(url);
      else window.open(url, '_blank');
    } else copy(room.id);
  }
  $('shareBtn').onclick = invite;
  $('roomCode').onclick = () => room && copy(room.id);
  function copy(text) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('✓ ' + text), () => toast(text));
    else toast(text);
  }

  document.querySelectorAll('.controls .chip').forEach((b) => {
    b.onclick = () => { haptic('light'); sendMsg('bet', { amount: Number(b.dataset.amount) }); };
  });
  $('clearBetBtn').onclick = () => sendMsg('clearBet');
  $('readyBtn').onclick = () => { haptic('medium'); sendMsg('ready'); };
  $('hitBtn').onclick = () => { haptic('light'); sendMsg('hit'); };
  $('standBtn').onclick = () => { haptic('light'); sendMsg('stand'); };
  $('doubleBtn').onclick = () => { haptic('medium'); sendMsg('double'); };
  $('splitBtn').onclick = () => { haptic('medium'); sendMsg('split'); };
  // 100000 -> 100K, 2500 -> 2.5K
  const fmt = (n) => (n >= 1000 ? +(n / 1000).toFixed(n % 1000 && n < 10000 ? 1 : 0) + 'K' : String(n));

  // ---------- rendering ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ---------- karta tarqatish animatsiyasi ----------
  // Server kartalarni bir zumda yuboradi; klient ularni haqiqiy diler kabi
  // navbat bilan (o'yinchi1, o'yinchi2, …, diler, keyin 2-karta) tarqatadi.
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STAGGER = reduceMotion ? 0 : 300;
  const FLY = reduceMotion ? 0 : 480;
  const FLIP = reduceMotion ? 0 : 360;
  const anim = { ready: false, round: null, hands: {}, tail: 0, busyUntil: 0, timer: null };

  function resetAnim() {
    anim.ready = false;
    anim.round = null;
    anim.hands = {};
    anim.tail = 0;
    anim.busyUntil = 0;
    clearTimeout(anim.timer);
  }

  function scheduleDeals() {
    const now = performance.now();
    if (anim.tail < now) anim.tail = now;
    if (anim.round !== room.round) {
      if (anim.round != null) anim.hands = {};
      anim.round = room.round;
    }
    // stol tartibida: chapdan o'ngga, keyin diler
    const hands = [];
    for (const p of seatOrder()) {
      if (p) p.hands.forEach((h, hi) => h.cards.length && hands.push({ key: handKey(p, hi), cards: h.cards }));
    }
    hands.push({ key: 'dealer', cards: room.dealer.cards });

    const fresh = [];
    hands.forEach((h, order) => {
      let known = anim.hands[h.key] || [];
      if (h.cards.length < known.length) known = [];
      // split: qo'ldagi karta almashgan bo'lsa, shu joydan boshlab yangi deb hisoblaymiz
      const bad = known.findIndex((k, i) => k.id !== cardId(h.cards[i]) && !(k.hidden && h.cards[i]) );
      if (bad >= 0) known = known.slice(0, bad);
      anim.hands[h.key] = known;
      known.forEach((k, i) => {
        if (k.hidden && !h.cards[i].hidden) {
          k.hidden = false;
          k.flipAt = anim.ready ? anim.tail : -Infinity;
          if (anim.ready) anim.tail += FLIP + 150;
        }
      });
      known.forEach((k, i) => (k.id = cardId(h.cards[i])));
      for (let i = known.length; i < h.cards.length; i++) fresh.push({ key: h.key, i, order, hidden: !!h.cards[i].hidden, id: cardId(h.cards[i]) });
    });
    fresh.sort((a, b) => a.i - b.i || a.order - b.order);
    for (const f of fresh) {
      const at = anim.ready ? anim.tail : -Infinity;
      if (anim.ready) anim.tail += STAGGER;
      anim.hands[f.key][f.i] = { at, flipAt: f.hidden ? null : at + FLY * 0.55, hidden: f.hidden, id: f.id };
    }
    anim.ready = true;

    let end = 0;
    for (const list of Object.values(anim.hands)) {
      for (const k of list) end = Math.max(end, k.at + FLY, k.flipAt != null ? k.flipAt + FLIP : 0);
    }
    anim.busyUntil = end;
    clearTimeout(anim.timer);
    if (end > now) anim.timer = setTimeout(() => room && renderTable(), end - now + 30);
  }

  const handKey = (p, hi) => `p${p.id}_${hi}`;
  const cardId = (c) => (c.hidden ? '?' : c.r + c.s);
  const isBusy = () => performance.now() < anim.busyUntil;
  function handLanded(key) {
    const now = performance.now();
    return (anim.hands[key] || []).every((k) => k.at + FLY <= now && (k.flipAt == null || k.flipAt + FLIP <= now));
  }

  function cardHtml(c, k) {
    const now = performance.now();
    const flying = k && k.at + FLY > now;
    const flipping = k && k.flipAt != null && k.flipAt + FLIP > now;
    const red = c.s === '♥' || c.s === '♦';
    const face = ['J', 'Q', 'K'].includes(c.r);
    const fly = flying ? ` deal" style="animation-delay:${Math.round(k.at - now)}ms` : '';
    const inner = c.hidden ? ' down' : flipping ? ` flip" style="animation-delay:${Math.round(k.flipAt - now)}ms` : '';
    const corner = c.hidden ? '' : `${c.r}<i>${c.s}</i>`;
    const front = c.hidden ? '' : `<div class="face front"><span class="corner">${corner}</span>` +
      `<span class="pip">${face ? c.r + c.s : c.s}</span><span class="corner br">${corner}</span></div>`;
    return `<div class="card${red ? ' red' : ''}${face ? ' face-card' : ''}"><div class="fly${fly}">` +
      `<div class="cardin${inner}">${front}<div class="face back"></div></div></div></div>`;
  }

  function cardsHtml(key, cards) {
    const known = anim.hands[key] || [];
    return cards.map((c, i) => cardHtml(c, known[i])).join('');
  }

  const DENOMS = [['c25k', 25000], ['c5k', 5000], ['c1k', 1000], ['c500', 500], ['c100', 100], ['c25', 25], ['c10', 10], ['c5', 5]];
  function stackHtml(amount) {
    const chips = [];
    let left = amount;
    for (const [cls, v] of DENOMS) {
      while (left >= v && chips.length < 7) { chips.push(cls); left -= v; }
    }
    if (left > 0 && chips.length < 7) chips.push('c5');
    const inner = chips.map((cls, i) => `<span class="chip ${cls}" style="bottom:${i * 1.1}cqw"></span>`).join('');
    return `<div class="stack">${inner}<span class="bet-amt">${fmt(amount)}</span></div>`;
  }

  function valueBadge(h) {
    const t = h.value.total;
    if (h.status === 'blackjack') return '<span class="val bj">BJ</span>';
    const txt = h.value.soft && t < 21 && h.status === 'playing' ? `${t - 10}/${t}` : t;
    return `<span class="val${t > 21 ? ' bust' : ''}">${txt}</span>`;
  }

  function resultBadge(h) {
    if (!h.result) return '';
    const net = h.payout - h.bet;
    const txt = h.result === 'push' ? '=' : (net > 0 ? '+' : '−') + fmt(Math.abs(net));
    return `<div class="res ${h.result}">${txt}</div>`;
  }

  // 5 o'rin stol yoyi bo'ylab (chapdan o'ngga); o'yinchi doim o'rtada
  const SLOT_ANGLES = [158, 124, 90, 56, 22];
  function slotPos(slot) {
    const a = (SLOT_ANGLES[slot] * Math.PI) / 180;
    return { x: 50 + 39 * Math.cos(a), y: 49 + 47 * Math.sin(a) }; // % (yuqori 120 birlik balandlikdan)
  }

  const RING = '<svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" pathLength="100" stroke-dasharray="100 100"/></svg>';

  function seatHtml(p, slot, mine) {
    const pos = slotPos(slot);
    const style = `left:${pos.x}%;top:${pos.y / 1.2}%`;
    if (!p) return `<div class="seat empty" style="${style}"><button class="spot" data-invite aria-label="Taklif">+</button></div>`;
    const busy = isBusy();
    const turn = room.phase === 'playing' && p.acting && !busy;
    const showRing = (room.phase === 'playing' && turn) || (room.phase === 'betting' && room.deadline && !p.ready);
    const cls = ['seat', mine ? 'me' : '', turn ? 'turn' : '', p.connected ? '' : 'offline'].join(' ');
    const multi = p.hands.length > 1;
    const hands = p.hands.map((h, hi) => {
      const key = handKey(p, hi);
      const active = turn && multi && p.handIndex === hi;
      return `<div class="hand${active ? ' active' : ''}">${busy ? '' : resultBadge(h)}` +
        `<div class="cards">${cardsHtml(key, h.cards)}</div>${handLanded(key) ? valueBadge(h) : ''}</div>`;
    }).join('');
    return `<div class="${cls}" style="${style}">
      <div class="hands${multi ? ' split' : ''}">${hands}</div>
      <div class="spot">${showRing ? RING : ''}${p.bet ? stackHtml(p.bet) : ''}</div>
      ${room.phase === 'betting' && p.ready ? '<div class="ok">✓</div>' : ''}
      <div class="tag">${esc(p.name)}</div>
    </div>`;
  }

  function aimFromShoe() {
    const s = $('shoe').getBoundingClientRect();
    const sx = s.left + s.width / 2;
    const sy = s.top + s.height / 2;
    document.querySelectorAll('#felt .fly.deal').forEach((el) => {
      const r = el.parentElement.getBoundingClientRect();
      el.style.setProperty('--fx', `${(sx - (r.left + r.width / 2)).toFixed(1)}px`);
      el.style.setProperty('--fy', `${(sy - (r.top + r.height / 2)).toFixed(1)}px`);
    });
  }

  // 5 o'rin: o'yinchining o'zi doim o'rtada (slot 2)
  function seatOrder() {
    const mine = room.players.find((p) => p.id === me.id);
    const mySeat = mine ? mine.seat : 0;
    const bySlot = new Array(5).fill(null);
    for (const p of room.players) bySlot[(p.seat - mySeat + 2 + 5) % 5] = p;
    return bySlot;
  }

  function renderTable() {
    $('lobby').classList.add('hidden');
    $('table').classList.remove('hidden');
    if (tg && tg.BackButton) tg.BackButton.show();

    scheduleDeals();
    const busy = isBusy();
    const mine = room.players.find((p) => p.id === me.id);
    // natija haptic'i kartalar to'liq tushgandan keyin
    if (room.phase === 'results' && !busy && mine && mine.result && lastPhase !== 'results') {
      haptic(mine.result === 'lose' ? 'error' : mine.result === 'push' ? 'warning' : 'success');
      lastPhase = 'results';
    } else if (room.phase !== 'results') lastPhase = room.phase;

    $('roomCode').textContent = room.id;
    $('tableBalance').textContent = balance.toLocaleString();

    // dealer
    $('dealerCards').innerHTML = cardsHtml('dealer', room.dealer.cards);
    const dv = room.dealer.value;
    const showDv = room.dealer.cards.length && handLanded('dealer');
    $('dealerValue').className = 'val' + (dv > 21 ? ' bust' : '') + (showDv ? '' : ' hidden');
    $('dealerValue').textContent = dv;

    // seats
    const bySlot = seatOrder();
    $('seats').innerHTML = bySlot.map((p, slot) => seatHtml(p, slot, p && p.id === me.id)).join('');
    $('seats').querySelectorAll('[data-invite]').forEach((b) => (b.onclick = invite));
    aimFromShoe();

    // controls
    const myTurn = room.phase === 'playing' && !!mine && mine.acting && !busy;
    const betting = room.phase === 'betting' && !!mine;
    $('betControls').classList.toggle('hidden', !betting);
    $('actionControls').classList.toggle('hidden', !myTurn);
    // natija: nima bo'lganini va keyingi raundgacha qancha qolganini ko'rsatamiz
    const showResult = room.phase === 'results' && !busy && !!mine && !!mine.result;
    // o'zim tugatdim, boshqalar hali o'ynayapti
    const waitingOthers = room.phase === 'playing' && !busy && !!mine && mine.status === 'playing' && !mine.acting;
    $('resultControls').classList.toggle('hidden', !showResult && !waitingOthers);
    if (waitingOthers) {
      $('resultText').textContent = 'Boshqalar o\'ynayapti…';
      $('resultText').className = 'result-text push';
    }
    if (showResult) {
      const net = mine.payout - mine.hands.reduce((s, h) => s + h.bet, 0);
      const label = { blackjack: 'Blackjack', win: 'Yutuq', lose: 'Yutqazdi', push: 'Durang' }[mine.result];
      $('resultText').textContent = label + (net ? ` ${net > 0 ? '+' : '−'}${fmt(Math.abs(net))}` : '');
      $('resultText').className = 'result-text ' + mine.result;
    }
    if (myTurn) {
      $('doubleBtn').disabled = !(mine.can && mine.can.double);
      $('splitBtn').classList.toggle('hidden', !(mine.can && mine.can.split));
      const key = room.round + ':' + mine.handIndex + ':' + mine.hands.map((h) => h.cards.length).join();
      if (lastTurnKey !== key) { haptic('medium'); lastTurnKey = key; }
    }
    if (betting) {
      document.querySelectorAll('.controls .chip').forEach((b) => {
        const a = Number(b.dataset.amount);
        b.disabled = mine.ready || a > balance || mine.bet + a > room.maxBet;
      });
      $('readyBtn').disabled = mine.bet < room.minBet || mine.ready;
      $('clearBetBtn').disabled = !mine.bet || mine.ready;
      if (balance < 10 && !mine.bet && bonusHintRound !== room.round) {
        bonusHintRound = room.round;
        toast('🎁 +1000', () => sendMsg('bonus'));
      }
    }
  }

  // ---------- timer ring ----------
  let timerTotal = 0;
  let timerDeadline = null;
  function tick() {
    if (room && room.deadline) {
      if (timerDeadline !== room.deadline) {
        timerDeadline = room.deadline;
        timerTotal = room.deadline - (Date.now() + clockOffset);
      }
      const left = Math.max(0, room.deadline - (Date.now() + clockOffset));
      const pct = Math.max(0, Math.min(100, (left / timerTotal) * 100));
      document.querySelectorAll('.ring circle').forEach((c) => {
        c.style.strokeDasharray = `${pct} 100`;
        c.style.stroke = pct < 25 ? 'var(--lose)' : '';
      });
    } else timerDeadline = null;
    const sub = $('resultSub');
    if (room && (room.phase === 'results' || room.phase === 'playing') && room.deadline && sub) {
      const s = Math.ceil(Math.max(0, room.deadline - (Date.now() + clockOffset)) / 1000);
      const txt = room.phase === 'results' ? `Yangi raund · ${s} s` : `Diler · ${s} s dan keyin`;
      if (sub.textContent !== txt) sub.textContent = txt;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  let toastTimer;
  function toast(text, onClick) {
    const t = $('toast');
    t.textContent = text;
    t.onclick = onClick || null;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), onClick ? 4000 : 2500);
  }

  connect();
})();
