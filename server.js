// ═══════════════════════════════════════════════════════════
//  SwingAI Backend — Trade Confirmation Server
//  Receives Telegram webhook messages, stores confirmations,
//  exposes API for the dashboard to read from.
// ═══════════════════════════════════════════════════════════

const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');

const app = express();
app.use(express.json());
app.use(cors()); // Allow dashboard (GitHub Pages) to call this API

const BOT_TOKEN = process.env.BOT_TOKEN;
const CHAT_ID   = process.env.CHAT_ID;
const PORT      = process.env.PORT || 3000;

// ── In-memory store (persists while server is running) ──
// Structure: { pendingAction, confirmations[], signals[] }
let store = {
  pendingAction: null,   // { id, type, ticker, signal, sentAt, confirmed, confirmedAt, confirmedVia, skipped }
  confirmations: [],     // history of all confirmations
  signals: [],           // history of all signals sent from dashboard
};

const CONFIRM_KEYWORDS = ['completed','complete','done','bought','sold','executed','filled','yes','confirm','confirmed'];

// ── Helper: send Telegram message ──
async function sendTelegram(text) {
  if (!BOT_TOKEN || !CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: 'HTML' }),
    });
  } catch (e) {
    console.error('Telegram send error:', e.message);
  }
}

// ═══════════════════════════════════════════════════════════
//  TELEGRAM WEBHOOK
//  POST /webhook  — Telegram sends every message here
// ═══════════════════════════════════════════════════════════
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // Always respond 200 immediately to Telegram

  const update = req.body;
  const msg = update.message || update.channel_post;
  if (!msg) return;

  const fromId = String(msg.chat?.id);
  const text   = (msg.text || '').toLowerCase().trim();

  // Only accept messages from the configured chat
  if (fromId !== String(CHAT_ID)) return;

  console.log(`[Telegram] Received: "${text}" from chat ${fromId}`);

  // ── Check for confirmation keyword ──
  const isConfirm = CONFIRM_KEYWORDS.some(kw => text.includes(kw));

  if (isConfirm && store.pendingAction && !store.pendingAction.confirmed && !store.pendingAction.skipped) {
    const pa = store.pendingAction;
    pa.confirmed    = true;
    pa.confirmedAt  = Date.now();
    pa.confirmedVia = 'telegram';

    // Add to confirmations history
    store.confirmations.unshift({ ...pa });
    if (store.confirmations.length > 100) store.confirmations = store.confirmations.slice(0, 100);

    console.log(`[SwingAI] ✅ Confirmed: ${pa.ticker} ${pa.type.toUpperCase()} via Telegram`);

    // Reply to user on Telegram
    await sendTelegram(
      `✅ <b>Confirmed!</b> ${pa.ticker} ${pa.type.toUpperCase()} trade logged.\n\n` +
      `Dashboard has been updated automatically. Good luck! 💪\n\n` +
      `— SwingAI`
    );
    return;
  }

  // ── Check for "skip" or "no" ──
  const isSkip = ['skip','no','cancel','missed','didn\'t','didnt','nope'].some(kw => text.includes(kw));
  if (isSkip && store.pendingAction && !store.pendingAction.confirmed && !store.pendingAction.skipped) {
    store.pendingAction.skipped = true;
    await sendTelegram(`⏭ Signal skipped. No trade logged for ${store.pendingAction.ticker}.`);
    return;
  }

  // ── Check for "status" command ──
  if (text === 'status' || text === '/status') {
    const pa = store.pendingAction;
    if (!pa) {
      await sendTelegram('📊 <b>SwingAI Status</b>\n\nNo pending signal at the moment. Scanner is watching the market.');
    } else if (pa.confirmed) {
      await sendTelegram(`📊 <b>SwingAI Status</b>\n\n✅ Last signal confirmed: ${pa.ticker} ${pa.type.toUpperCase()}\nConfirmed at: ${new Date(pa.confirmedAt).toLocaleTimeString()}`);
    } else if (pa.skipped) {
      await sendTelegram(`📊 <b>SwingAI Status</b>\n\n⏭ Last signal skipped: ${pa.ticker} ${pa.type.toUpperCase()}`);
    } else {
      const minAgo = Math.floor((Date.now() - pa.sentAt) / 60000);
      await sendTelegram(
        `📊 <b>SwingAI Status</b>\n\n` +
        `⏳ Awaiting confirmation:\n` +
        `${pa.type === 'buy' ? '🟢 BUY' : '🔴 SELL'} <b>${pa.ticker}</b>\n` +
        `Sent ${minAgo}m ago\n\n` +
        `Reply <b>"completed"</b> once you've executed the trade.`
      );
    }
    return;
  }

  // ── Unknown message — send help if there's a pending action ──
  if (store.pendingAction && !store.pendingAction.confirmed && !store.pendingAction.skipped) {
    await sendTelegram(
      `💬 To confirm your ${store.pendingAction.ticker} trade, reply <b>"completed"</b>.\n` +
      `To skip, reply <b>"skip"</b>.\n` +
      `To check status, reply <b>"status"</b>.`
    );
  }
});

// ═══════════════════════════════════════════════════════════
//  API ENDPOINTS — called by the dashboard
// ═══════════════════════════════════════════════════════════

// GET /state — dashboard fetches current state on load
app.get('/state', (req, res) => {
  res.json({
    pendingAction: store.pendingAction,
    confirmations: store.confirmations.slice(0, 20),
  });
});

// POST /signal — dashboard posts a new signal (buy/sell fired)
app.post('/signal', async (req, res) => {
  const { type, ticker, signal } = req.body;
  if (!type || !ticker) return res.status(400).json({ error: 'type and ticker required' });

  const newAction = {
    id:          Date.now(),
    type,
    ticker,
    signal:      signal || '',
    sentAt:      Date.now(),
    confirmed:   false,
    confirmedAt: null,
    confirmedVia: null,
    skipped:     false,
  };

  store.pendingAction = newAction;
  store.signals.unshift({ ...newAction });
  if (store.signals.length > 100) store.signals = store.signals.slice(0, 100);

  console.log(`[SwingAI] 📡 New signal: ${type.toUpperCase()} ${ticker}`);

  // Send Telegram notification with confirmation instructions
  const icon   = type === 'buy' ? '🟢' : '🔴';
  const action = type === 'buy' ? 'BUY' : 'SELL';
  await sendTelegram(
    `${icon} <b>ACTION REQUIRED: ${action} ${ticker}</b>\n\n` +
    `${signal}\n\n` +
    `📌 <b>After you execute this trade, reply "completed" to confirm it.</b>\n` +
    `SwingAI will update your dashboard automatically.\n\n` +
    `Reply "skip" if you're not taking this trade.\n` +
    `Reply "status" to check pending signals.`
  );

  res.json({ ok: true, action: newAction });
});

// POST /confirm — dashboard manually confirms (button click)
app.post('/confirm', async (req, res) => {
  if (!store.pendingAction) return res.status(404).json({ error: 'No pending action' });
  const pa = store.pendingAction;
  pa.confirmed    = true;
  pa.confirmedAt  = Date.now();
  pa.confirmedVia = 'dashboard';
  store.confirmations.unshift({ ...pa });
  console.log(`[SwingAI] ✅ Confirmed via dashboard: ${pa.ticker}`);
  res.json({ ok: true, action: pa });
});

// POST /skip — dashboard skip button
app.post('/skip', (req, res) => {
  if (!store.pendingAction) return res.status(404).json({ error: 'No pending action' });
  store.pendingAction.skipped = true;
  console.log(`[SwingAI] ⏭ Skipped: ${store.pendingAction.ticker}`);
  res.json({ ok: true });
});

// GET /health — Railway health check
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// GET / — root info
app.get('/', (req, res) => res.json({
  name: 'SwingAI Backend',
  version: '1.0.0',
  status: 'running',
  endpoints: ['/webhook', '/state', '/signal', '/confirm', '/skip', '/health'],
}));

// ═══════════════════════════════════════════════════════════
//  REGISTER TELEGRAM WEBHOOK
//  Called once on startup to tell Telegram where to send messages
// ═══════════════════════════════════════════════════════════
async function registerWebhook() {
  if (!BOT_TOKEN) {
    console.warn('[SwingAI] No BOT_TOKEN set — skipping webhook registration');
    return;
  }
  const appUrl = process.env.APP_URL;
  if (!appUrl) {
    console.warn('[SwingAI] No APP_URL set — cannot register webhook. Set APP_URL to your Railway domain.');
    return;
  }
  const webhookUrl = `${appUrl}/webhook`;
  try {
    const res  = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl }),
    });
    const data = await res.json();
    if (data.ok) {
      console.log(`[SwingAI] ✅ Telegram webhook registered: ${webhookUrl}`);
    } else {
      console.error('[SwingAI] ❌ Webhook registration failed:', data.description);
    }
  } catch (e) {
    console.error('[SwingAI] Webhook registration error:', e.message);
  }
}

// ── Start server ──
app.listen(PORT, async () => {
  console.log(`[SwingAI] 🚀 Server running on port ${PORT}`);
  await registerWebhook();
});
