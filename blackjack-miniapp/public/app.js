(() => {
  'use strict';
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTelegram = !!(tg && tg.initData);
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#05060f'); tg.setBackgroundColor('#05060f'); } catch {}
    try { tg.setBottomBarColor && tg.setBottomBarColor('#05060f'); } catch {}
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

  // ---------- karta tarqatish animatsiyasi ----------
  // Server kartalarni bir zumda yuboradi; klient ularni haqiqiy diler kabi
  // navbat bilan (o'yinchi1, o'yinchi2, …, diler, keyin 2-karta) tarqatadi.
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STAGGER = reduceMotion ? 0 : 300; // kartalar orasidagi pauza (ms)
  const FLY = reduceMotion ? 0 : 480;     // uchib kelish davomiyligi
  const FLIP = reduceMotion ? 0 : 360;    // ochilish davomiyligi
  const anim = { ready: false, hands: {}, tail: 0, busyUntil: 0, timer: null };

  function resetAnim() {
    anim.ready = false;
    anim.round = null;
    anim.hands = {};
    anim.tail = 0;
    anim.busyUntil = 0;
    clearTimeout(anim.timer);
  }

  // Har bir qo'l: [{ at, flipAt, hidden }] — har karta qachon uchishi/ochilishi
  function scheduleDeals() {
    const now = performance.now();
    if (anim.tail < now) anim.tail = now;
    // Yangi raund: oldingi qo'llar haqidagi ma'lumot eskirgan (kartalar soni bir xil bo'lishi mumkin)
    if (anim.round !== room.round) {
      if (anim.round != null) anim.hands = {};
      anim.round = room.round;
    }
    const hands = room.players.filter((p) => p.cards.length).map((p) => ({ key: 'p' + p.id, cards: p.cards }));
    hands.push({ key: 'dealer', cards: room.dealer.cards });

    const fresh = [];
    hands.forEach((h, order) => {
      let known = anim.hands[h.key] || [];
      if (h.cards.length < known.length) known = []; // yangi raund
      anim.hands[h.key] = known;
      known.forEach((k, i) => {
        // yopiq karta ochildi (diler navbati)
        if (k.hidden && !h.cards[i].hidden) {
          k.hidden = false;
          k.flipAt = anim.ready ? anim.tail : -Infinity;
          if (anim.ready) anim.tail += FLIP + 150;
        }
      });
      for (let i = known.length; i < h.cards.length; i++) fresh.push({ key: h.key, i, order, hidden: !!h.cards[i].hidden });
    });
    // Haqiqiy tarqatish tartibi: avval hammaga 1-karta, keyin 2-karta
    fresh.sort((a, b) => a.i - b.i || a.order - b.order);
    for (const f of fresh) {
      const at = anim.ready ? anim.tail : -Infinity;
      if (anim.ready) anim.tail += STAGGER;
      anim.hands[f.key][f.i] = { at, flipAt: f.hidden ? null : at + FLY * 0.55, hidden: f.hidden };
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
    const fly = flying ? ` deal" style="animation-delay:${Math.round(k.at - now)}ms` : '';
    const inner = c.hidden ? ' down' : flipping ? ` flip" style="animation-delay:${Math.round(k.flipAt - now)}ms` : '';
    const front = c.hidden ? '' : `<div class="face front">
        <span class="corner tl">${c.r}<i>${c.s}</i></span>
        <span class="pip">${c.s}</span>
        <span class="corner br">${c.r}<i>${c.s}</i></span></div>`;
    return `<div class="card${red ? ' red' : ''}"><div class="fly${fly}"><div class="cardin${inner}">${front}<div class="face back"></div></div></div></div>`;
  }

  function cardsHtml(key, cards) {
    const known = anim.hands[key] || [];
    return cards.map((c, i) => cardHtml(c, known[i])).join('');
  }

  // Uchayotgan kartalar koloda (shoe) joyidan boshlansin
  function aimFromShoe() {
    const shoe = $('shoe');
    if (!shoe) return;
    const s = shoe.getBoundingClientRect();
    const sx = s.left + s.width / 2;
    const sy = s.top + s.height / 2;
    document.querySelectorAll('.fly.deal').forEach((el) => {
      const slot = el.parentElement;
      const r = slot.getBoundingClientRect();
      const scale = r.width / (slot.offsetWidth || r.width) || 1; // boshqa o'yinchilar kartalari kichraytirilgan
      el.style.setProperty('--fx', ((sx - (r.left + r.width / 2)) / scale).toFixed(1) + 'px');
      el.style.setProperty('--fy', ((sy - (r.top + r.height / 2)) / scale).toFixed(1) + 'px');
    });
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const RESULT_TEXT = { win: 'YUTDI', lose: 'YUTQAZDI', push: 'DURANG', blackjack: 'BLACKJACK!' };
  const STATUS_TEXT = { bust: 'Ko\'p!', blackjack: 'Blackjack!', stand: 'Stand' };

  function seatHtml(p) {
    const busy = isBusy();
    const turn = room.turn === p.id && !busy;
    const landed = handLanded('p' + p.id);
    const v = p.value && landed ? (p.value.soft && p.value.total <= 21 && p.status === 'playing' ? `${p.value.total - 10}/${p.value.total}` : p.value.total) : '';
    let meta = '';
    if (busy && room.phase !== 'betting') {
      meta = '';
    } else if (p.result) {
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
      <div>${p.bet ? `<span class="bet-chip">${p.bet}${p.doubled ? ' ×2' : ''}</span>` : ''}</div>
      ${meta}
    </div>`;
  }

  function renderTable() {
    $('lobby').classList.add('hidden');
    $('table').classList.remove('hidden');
    if (tg && tg.BackButton) tg.BackButton.show();

    scheduleDeals();
    const busy = isBusy();
    if (lastPhase && lastPhase !== room.phase) {
      const mine = room.players.find((p) => p.id === me.id);
      if (room.phase === 'results' && mine && mine.result) {
        haptic(mine.result === 'lose' ? 'error' : mine.result === 'push' ? 'warning' : 'success');
      }
    }
    lastPhase = room.phase;

    $('roomCode').textContent = room.id;
    $('dealerCards').innerHTML = cardsHtml('dealer', room.dealer.cards);
    $('dealerValue').classList.toggle('hidden', !room.dealer.cards.length || !handLanded('dealer'));
    $('dealerValue').textContent = room.dealer.value;

    const mine = room.players.find((p) => p.id === me.id);
    $('mySeat').innerHTML = mine ? seatHtml(mine) : '';
    $('others').innerHTML = room.players.filter((p) => p.id !== me.id).map(seatHtml).join('') ||
      '<div class="empty-hint">Do\'stlaringizni taklif qiling — „Taklif qilish"</div>';
    aimFromShoe();

    // status
    const cur = room.players.find((p) => p.id === room.turn);
    let status = '';
    if (room.phase === 'betting') status = room.deadline ? 'Tikishlar qabul qilinmoqda…' : 'Tikishlarni qiling';
    else if (busy && room.phase === 'playing') status = 'Kartalar tarqatilmoqda…';
    else if (busy && room.phase === 'results') status = 'Diler o\'ynamoqda…';
    else if (room.phase === 'playing') status = cur ? (cur.id === me.id ? 'Sizning navbatingiz!' : `${cur.name} o'ylamoqda…`) : '';
    else if (room.phase === 'dealer') status = 'Diler o\'ynamoqda…';
    else if (room.phase === 'results') status = mine && mine.result ? `${RESULT_TEXT[mine.result]}` : 'Raund tugadi';
    $('statusText').textContent = status;

    // controls
    const myTurn = room.phase === 'playing' && room.turn === me.id && !busy;
    $('betControls').classList.toggle('hidden', !(room.phase === 'betting' && mine));
    $('actionControls').classList.toggle('hidden', !myTurn);
    const waiting = !myTurn && room.phase !== 'betting';
    $('waitControls').classList.toggle('hidden', !waiting);
    if (waiting) {
      $('waitControls').textContent = busy ? 'Tarqatilmoqda…' : room.phase === 'results' ? 'Keyingi raund tez orada…' :
        mine && mine.status === 'idle' ? 'Keyingi raundda qatnashasiz' : 'Kuting…';
    }
    if (myTurn) {
      $('doubleBtn').disabled = !(mine.cards.length === 2 && balance >= mine.bet);
      if (lastTurnHaptic !== room.round + ':' + me.id) { haptic('medium'); lastTurnHaptic = room.round + ':' + me.id; }
    }
    if (room.phase === 'betting' && mine) {
      document.querySelectorAll('.chip').forEach((b) => (b.disabled = Number(b.dataset.amount) > balance));
      $('readyBtn').disabled = mine.bet < room.minBet || mine.ready;
      $('readyBtn').textContent = mine.ready ? 'Boshqalarni kutish…' : 'Tarqatish';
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
