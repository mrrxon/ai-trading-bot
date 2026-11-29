(() => {
  'use strict';
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#0b0f0d'); tg.setBackgroundColor('#0b0f0d'); } catch {}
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
  let prevCounts = {};
  let prevDealerHidden = false;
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

  // ---------- rendering ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function cardHtml(c, cls) {
    if (c.hidden) return `<div class="card back ${cls}"></div>`;
    const red = c.s === '♥' || c.s === '♦';
    const face = ['J', 'Q', 'K'].includes(c.r);
    const corner = `${c.r}<i>${c.s}</i>`;
    return `<div class="card${red ? ' red' : ''}${face ? ' face' : ''} ${cls}">
      <span class="corner">${corner}</span><span class="pip">${face ? c.r + c.s : c.s}</span><span class="corner br">${corner}</span></div>`;
  }

  function cardsHtml(key, cards, flipIndex = -1) {
    const prev = prevCounts[key] || 0;
    prevCounts[key] = cards.length;
    return cards.map((c, i) => cardHtml(c, i === flipIndex ? 'flip' : i >= prev ? 'deal' : '')).join('');
  }

  const DENOMS = [['c500', 500], ['c100', 100], ['c25', 25], ['c10', 10], ['c5', 5]];
  function stackHtml(amount) {
    const chips = [];
    let left = amount;
    for (const [cls, v] of DENOMS) {
      while (left >= v && chips.length < 7) { chips.push(cls); left -= v; }
    }
    if (left > 0 && chips.length < 7) chips.push('c5');
    const inner = chips.map((cls, i) => `<span class="chip ${cls}" style="bottom:${i * 1.1}cqw"></span>`).join('');
    return `<div class="stack">${inner}<span class="bet-amt">${amount}</span></div>`;
  }

  function valueBadge(p) {
    if (!p.value) return '';
    const t = p.value.total;
    if (p.status === 'blackjack' || p.result === 'blackjack') return '<span class="val bj">21</span>';
    const txt = p.value.soft && t < 21 && p.status === 'playing' ? `${t - 10}/${t}` : t;
    return `<span class="val${t > 21 ? ' bust' : ''}">${txt}</span>`;
  }

  function resultBadge(p) {
    if (!p.result) return '';
    const net = p.payout - p.bet;
    const txt = p.result === 'push' ? '=' : (net > 0 ? '+' : '−') + Math.abs(net);
    return `<div class="res ${p.result}">${p.result === 'blackjack' ? 'BJ ' : ''}${txt}</div>`;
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
    if (!p) return `<div class="seat empty" style="${style}"><button class="spot" data-invite>+</button></div>`;
    const turn = room.turn === p.id;
    const showRing = (room.phase === 'playing' && turn) || (room.phase === 'betting' && room.deadline && !p.ready);
    const cls = ['seat', mine ? 'me' : '', turn ? 'turn' : '', p.connected ? '' : 'offline'].join(' ');
    return `<div class="${cls}" style="${style}">
      <div class="hand">${resultBadge(p)}<div class="cards">${cardsHtml('p' + p.id, p.cards)}</div>${valueBadge(p)}</div>
      <div class="spot">${showRing ? RING : ''}${p.bet ? stackHtml(p.bet) : ''}</div>
      ${room.phase === 'betting' && p.ready ? '<div class="ok">✓</div>' : ''}
      <div class="tag">${esc(p.name)}</div>
    </div>`;
  }

  function animateFromShoe() {
    const shoe = $('shoe').getBoundingClientRect();
    const sx = shoe.left + shoe.width / 2;
    const sy = shoe.top + shoe.height / 2;
    document.querySelectorAll('#felt .card.deal').forEach((el, i) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--fx', `${sx - (r.left + r.width / 2)}px`);
      el.style.setProperty('--fy', `${sy - (r.top + r.height / 2)}px`);
      el.style.animationDelay = `${i * 70}ms`;
    });
  }

  function renderTable() {
    $('lobby').classList.add('hidden');
    $('table').classList.remove('hidden');
    if (tg && tg.BackButton) tg.BackButton.show();

    if (room.phase === 'betting' && lastPhase !== 'betting') prevCounts = {};
    const mine = room.players.find((p) => p.id === me.id);
    if (lastPhase && lastPhase !== room.phase && room.phase === 'results' && mine && mine.result) {
      haptic(mine.result === 'lose' ? 'error' : mine.result === 'push' ? 'warning' : 'success');
    }
    lastPhase = room.phase;

    $('roomCode').textContent = room.id;
    $('tableBalance').textContent = balance.toLocaleString();

    // dealer
    const hiddenNow = room.dealer.cards.some((c) => c.hidden);
    const flipIdx = prevDealerHidden && !hiddenNow ? 1 : -1;
    prevDealerHidden = hiddenNow;
    $('dealerCards').innerHTML = cardsHtml('dealer', room.dealer.cards, flipIdx);
    const dv = room.dealer.value;
    $('dealerValue').classList.toggle('hidden', !room.dealer.cards.length);
    $('dealerValue').className = 'val' + (dv > 21 ? ' bust' : '') + (room.dealer.cards.length ? '' : ' hidden');
    $('dealerValue').textContent = dv;

    // seats
    const mySeat = mine ? mine.seat : 0;
    const bySlot = new Array(5).fill(null);
    for (const p of room.players) bySlot[(p.seat - mySeat + 2 + 5) % 5] = p;
    $('seats').innerHTML = bySlot.map((p, slot) => seatHtml(p, slot, p && p.id === me.id)).join('');
    $('seats').querySelectorAll('[data-invite]').forEach((b) => (b.onclick = invite));
    animateFromShoe();

    // controls
    const myTurn = room.phase === 'playing' && room.turn === me.id;
    const betting = room.phase === 'betting' && !!mine;
    $('betControls').classList.toggle('hidden', !betting);
    $('actionControls').classList.toggle('hidden', !myTurn);
    if (myTurn) {
      $('doubleBtn').disabled = !(mine.cards.length === 2 && balance >= mine.bet);
      const key = room.round + ':' + mine.cards.length;
      if (lastTurnKey !== key) { haptic('medium'); lastTurnKey = key; }
    }
    if (betting) {
      document.querySelectorAll('.controls .chip').forEach((b) => (b.disabled = Number(b.dataset.amount) > balance));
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
