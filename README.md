# SwingAI Backend

Telegram webhook server for SwingAI trade confirmation system.

## Environment Variables (set in Railway)

| Variable | Value |
|----------|-------|
| `BOT_TOKEN` | Your Telegram bot token from @BotFather |
| `CHAT_ID` | Your Telegram chat ID |
| `APP_URL` | Your Railway app URL (e.g. https://swingai-backend.up.railway.app) |

## Endpoints

- `GET /` — Server info
- `GET /health` — Health check
- `POST /webhook` — Telegram webhook receiver
- `GET /state` — Current pending action (polled by dashboard)
- `POST /signal` — Register new buy/sell signal from dashboard
- `POST /confirm` — Confirm trade via dashboard button
- `POST /skip` — Skip trade via dashboard button
