(() => {
  'use strict';
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('bg_color'); } catch {}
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
  let prevCounts = {}; // animatsiya uchun: qaysi kartalar yangi
  let lastPhase = null;
  const params = new URLSearchParams(location.search);
  let wantedRoom = (params.get('room') || store.get('room') || '').toUpperCase() || null;

  // ---------- ulanish ----------
  function devIdentity() {
    let name = store.get('devName');
    if (!name) {
      name = (prompt('DEV rejim: ismingizni kiriting', 'Player' + Math.floor(Math.random() * 100)) || 'Player').slice(0, 32);
      store.set('devName', name);
      store.set('devId', name + '_' + Math.random().toString(36).slice(2, 7));
    }
    return { name, id: store.get('devId') };
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    $('connStatus').textContent = 'Ulanmoqda…';
    ws.onopen = () => {
      reconnectDelay = 500;
      const auth = { type: 'auth', room: wantedRoom };
      if (inTelegram) auth.initData = tg.initData;
      else auth.dev = devIdentity();
      ws.send(JSON.stringify(auth));
    };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      $('connStatus').textContent = 'Aloqa uzildi, qayta ulanmoqda…';
      setButtons(false);
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 8000);
    };
  }

  function sendMsg(type, extra) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, ...extra }));
  }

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
        $('connStatus').textContent = `Salom, ${me.name}!`;
        setButtons(true);
        room = null; // agar server bizni xonaga qayta qo'shsa, 'state' keladi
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
    if (code.length < 4) return toast('Stol kodini kiriting');
    haptic();
    sendMsg('join', { code });
  };
  $('codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('joinBtn').click());
  $('bonusBtn').onclick = $('bonusBtn2').onclick = () => sendMsg('bonus');

  // ---------- stol ----------
  $('leaveBtn').onclick = leaveTable;
  function leaveTable() {
    const mine = room && room.players.find((p) => p.id === me.id);
    const inRound = mine && mine.bet > 0 && room.phase !== 'betting';
    const go = () => sendMsg('leave');
    if (inRound && tg && tg.showConfirm) {
      tg.showConfirm('Raund davom etmoqda. Chiqsangiz tikish yo\'qoladi. Chiqasizmi?', (ok) => ok && go());
    } else if (inRound) {
      if (confirm('Raund davom etmoqda. Chiqsangiz tikish yo\'qoladi. Chiqasizmi?')) go();
    } else go();
  }
  if (tg && tg.BackButton) tg.BackButton.onClick(leaveTable);

  $('shareBtn').onclick = () => {
    if (!room) return;
    const text = `Blackjack o'ynaymiz! Stol kodi: ${room.id}`;
    if (botUsername) {
      const link = `https://t.me/${botUsername}?start=room_${room.id}`;
      const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
      if (tg && tg.openTelegramLink && inTelegram) tg.openTelegramLink(url);
      else window.open(url, '_blank');
    } else {
      copy(room.id);
    }
  };
  $('roomCode').onclick = () => room && copy(room.id);
  function copy(text) {
    navigator.clipboard && navigator.clipboard.writeText(text).then(
      () => toast('Kod nusxalandi: ' + text),
      () => toast('Kod: ' + text)
    );
  }

  document.querySelectorAll('.chip').forEach((b) => {
    b.onclick = () => { haptic('light'); sendMsg('bet', { amount: Number(b.dataset.amount) }); };
  });
  $('clearBetBtn').onclick = () => sendMsg('clearBet');
  $('readyBtn').onclick = () => { haptic('medium'); sendMsg('ready'); };
  $('hitBtn').onclick = () => { haptic('light'); sendMsg('hit'); };
  $('standBtn').onclick = () => { haptic('light'); sendMsg('stand'); };
  $('doubleBtn').onclick = () => { haptic('medium'); sendMsg('double'); };

  function cardHtml(c, isNew) {
    if (c.hidden) return `<div class="card back${isNew ? ' deal' : ''}"></div>`;
    const red = c.s === '♥' || c.s === '♦';
    return `<div class="card${red ? ' red' : ''}${isNew ? ' deal' : ''}">
      <span>${c.r}</span><span class="suit-big">${c.s}</span><span class="br">${c.r}</span></div>`;
  }

  function cardsHtml(key, cards) {
    const prev = prevCounts[key] || 0;
    prevCounts[key] = cards.length;
    return cards.map((c, i) => cardHtml(c, i >= prev)).join('');
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const RESULT_TEXT = { win: 'YUTDI', lose: 'YUTQAZDI', push: 'DURANG', blackjack: 'BLACKJACK!' };
  const STATUS_TEXT = { bust: 'Ko\'p!', blackjack: 'Blackjack!', stand: 'Stand' };

  function seatHtml(p) {
    const turn = room.turn === p.id;
    const v = p.value ? (p.value.soft && p.value.total <= 21 && p.status === 'playing' ? `${p.value.total - 10}/${p.value.total}` : p.value.total) : '';
    let meta = '';
    if (p.result) {
      const sign = p.payout - p.bet;
      meta = `<div class="result ${p.result}">${RESULT_TEXT[p.result]} ${sign > 0 ? '+' + sign : sign < 0 ? sign : ''}</div>`;
    } else if (STATUS_TEXT[p.status]) {
      meta = `<div class="meta">${STATUS_TEXT[p.status]}</div>`;
    } else if (room.phase === 'betting') {
      meta = `<div class="meta">${p.bet ? (p.ready ? '✅ Tayyor' : 'Tikmoqda…') : 'Tikish kutilmoqda'}</div>`;
    } else if (p.status === 'idle') {
      meta = '<div class="meta">Keyingi raundni kutmoqda</div>';
    }
    return `<div class="seat${turn ? ' turn' : ''}${p.connected ? '' : ' offline'}">
      <div class="name">${p.id === me.id ? 'Siz' : esc(p.name)}${v !== '' ? ` <span class="badge">${v}</span>` : ''}</div>
      <div class="cards">${cardsHtml('p' + p.id, p.cards)}</div>
      <div>${p.bet ? `<span class="bet-chip">● ${p.bet}${p.doubled ? ' ×2' : ''}</span>` : ''}</div>
      ${meta}
    </div>`;
  }

  function renderTable() {
    $('lobby').classList.add('hidden');
    $('table').classList.remove('hidden');
    if (tg && tg.BackButton) tg.BackButton.show();

    if (room.phase === 'betting' && lastPhase !== 'betting') prevCounts = {};
    if (lastPhase && lastPhase !== room.phase) {
      const mine = room.players.find((p) => p.id === me.id);
      if (room.phase === 'results' && mine && mine.result) {
        haptic(mine.result === 'lose' ? 'error' : mine.result === 'push' ? 'warning' : 'success');
      }
    }
    lastPhase = room.phase;

    $('roomCode').textContent = room.id;
    $('dealerCards').innerHTML = cardsHtml('dealer', room.dealer.cards);
    $('dealerValue').classList.toggle('hidden', !room.dealer.cards.length);
    $('dealerValue').textContent = room.dealer.value;

    const mine = room.players.find((p) => p.id === me.id);
    $('mySeat').innerHTML = mine ? seatHtml(mine) : '';
    $('others').innerHTML = room.players.filter((p) => p.id !== me.id).map(seatHtml).join('') ||
      '<div class="muted small" style="grid-column:1/-1;text-align:center;color:rgba(255,255,255,.6)">Do\'stlaringizni taklif qiling — „📨 Taklif qilish"</div>';

    // status
    const cur = room.players.find((p) => p.id === room.turn);
    let status = '';
    if (room.phase === 'betting') status = room.deadline ? 'Tikishlar qabul qilinmoqda…' : 'Tikishlarni qiling';
    else if (room.phase === 'playing') status = cur ? (cur.id === me.id ? 'Sizning navbatingiz!' : `${cur.name} o'ylamoqda…`) : '';
    else if (room.phase === 'dealer') status = 'Diler o\'ynamoqda…';
    else if (room.phase === 'results') status = mine && mine.result ? `${RESULT_TEXT[mine.result]}` : 'Raund tugadi';
    $('statusText').textContent = status;

    // controls
    const myTurn = room.phase === 'playing' && room.turn === me.id;
    $('betControls').classList.toggle('hidden', !(room.phase === 'betting' && mine));
    $('actionControls').classList.toggle('hidden', !myTurn);
    const waiting = !myTurn && room.phase !== 'betting';
    $('waitControls').classList.toggle('hidden', !waiting);
    if (waiting) {
      $('waitControls').textContent = room.phase === 'results' ? 'Keyingi raund tez orada…' :
        mine && mine.status === 'idle' ? 'Keyingi raundda qatnashasiz' : 'Kuting…';
    }
    if (myTurn) {
      $('doubleBtn').disabled = !(mine.cards.length === 2 && balance >= mine.bet);
      if (lastTurnHaptic !== room.round + ':' + me.id) { haptic('medium'); lastTurnHaptic = room.round + ':' + me.id; }
    }
    if (room.phase === 'betting' && mine) {
      document.querySelectorAll('.chip').forEach((b) => (b.disabled = Number(b.dataset.amount) > balance));
      $('readyBtn').disabled = mine.bet < room.minBet || mine.ready;
      $('readyBtn').textContent = mine.ready ? 'Boshqalarni kutish…' : 'Tarqatish ▶';
      $('clearBetBtn').disabled = !mine.bet;
    }
    $('tableBalance').textContent = balance.toLocaleString();
    $('bonusBtn2').classList.toggle('hidden', !(balance < 10 && room.phase === 'betting' && mine && !mine.bet));
  }
  let lastTurnHaptic = null;

  // ---------- taymer ----------
  let timerTotal = 0;
  let timerDeadline = null;
  function tick() {
    const bar = $('timerBar');
    if (room && room.deadline) {
      if (timerDeadline !== room.deadline) {
        timerDeadline = room.deadline;
        timerTotal = room.deadline - (Date.now() + clockOffset);
      }
      const left = room.deadline - (Date.now() + clockOffset);
      bar.style.width = Math.max(0, Math.min(100, (left / timerTotal) * 100)) + '%';
    } else {
      bar.style.width = '0%';
      timerDeadline = null;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  let toastTimer;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
  }

  connect();
})();
