'use strict';

/**
 * Minimal Telegram bot (long polling, tashqi kutubxonasiz).
 *  /start              — o'yinni ochish tugmasi
 *  /start room_ABCD    — do'st yuborgan havola orqali kelganda, shu xonaga kirish
 */
function startBot({ token, webAppUrl, log = console }) {
  if (!token) {
    log.warn('[bot] BOT_TOKEN yo\'q — bot ishga tushmadi (faqat web server)');
    return { username: null, stop() {} };
  }
  const api = async (method, body) => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const json = await res.json();
    if (!json.ok) throw new Error(`${method}: ${json.description}`);
    return json.result;
  };

  const state = { username: null, stopped: false, offset: 0 };

  const appUrl = (room) => (room ? `${webAppUrl}?room=${encodeURIComponent(room)}` : webAppUrl);

  async function handle(update) {
    const msg = update.message;
    if (!msg || !msg.text) return;
    const [cmd, payload] = msg.text.trim().split(/\s+/, 2);
    const command = cmd.split('@')[0];
    const isPrivate = msg.chat.type === 'private';

    if (command === '/start' || command === '/play') {
      const room = payload && payload.startsWith('room_') ? payload.slice(5).toUpperCase() : null;
      const text = room
        ? `🃏 Sizni Blackjack stoliga taklif qilishdi!\nXona kodi: <b>${room}</b>`
        : '🃏 <b>Blackjack</b> — do\'stlaringiz bilan multiplayer o\'yin!\n\n' +
          '• Stol yarating va kodni do\'stlarga yuboring\n• Bir stolda 5 tagacha o\'yinchi\n' +
          '• Blackjack 3:2 to\'laydi\n• Diler vaziyatga qarab o\'ynaydi: yutqazayotgan bo\'lsa 17 da ham tavakkal qiladi';
      // web_app tugmalari faqat shaxsiy chatda ishlaydi; guruhda bot havolasini beramiz
      const button = isPrivate
        ? { text: '🎮 O\'ynash', web_app: { url: appUrl(room) } }
        : { text: '🎮 O\'ynash', url: `https://t.me/${state.username}?start=${room ? 'room_' + room : 'play'}` };
      await api('sendMessage', {
        chat_id: msg.chat.id,
        text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[button]] },
      });
    } else if (command === '/help') {
      await api('sendMessage', {
        chat_id: msg.chat.id,
        text:
          'Qoidalar:\n• Maqsad — 21 ga diler'
          + 'dan yaqinroq bo\'lish, oshirib yubormasdan\n• Hit — karta olish, Stand — to\'xtash, '
          + 'Double — tikishni 2x qilib bitta karta olish, Split — bir xil 2 kartani ikki qo\'lga bo\'lish\n• Blackjack (A + 10) 3:2 to\'laydi\n'
          + '• Chiplar virtual, haqiqiy pul emas.',
      });
    }
  }

  async function loop() {
    try {
      const me = await api('getMe');
      state.username = me.username;
      await api('setMyCommands', {
        commands: [
          { command: 'start', description: 'O\'yinni ochish' },
          { command: 'help', description: 'Qoidalar' },
        ],
      });
      await api('setChatMenuButton', {
        menu_button: { type: 'web_app', text: 'Blackjack', web_app: { url: webAppUrl } },
      });
      log.info(`[bot] @${me.username} ishga tushdi`);
    } catch (e) {
      log.error('[bot] ishga tushirishda xato:', e.message);
    }
    while (!state.stopped) {
      try {
        const updates = await api('getUpdates', { offset: state.offset, timeout: 30, allowed_updates: ['message'] });
        for (const u of updates) {
          state.offset = u.update_id + 1;
          handle(u).catch((e) => log.error('[bot] handle:', e.message));
        }
      } catch (e) {
        log.error('[bot] polling:', e.message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
  loop();

  return {
    get username() {
      return state.username;
    },
    stop() {
      state.stopped = true;
    },
  };
}

module.exports = { startBot };
