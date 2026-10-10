---
name: Data Refresh System
description: Backend on-demand refresh strategy, stale thresholds, and batching behavior
---

# Data Refresh System

## Architecture

Two-tier refresh strategy:

1. **Lightweight quote-only refresh** (`refreshStockQuotes`) — runs every 30 seconds during market hours via scheduler. Updates only `lastPrice`, `change`, `changePercent`, `volume`, `updatedAt`.

2. **Deep refresh** (`refreshAllStocks`) — runs every 30 minutes during market hours. Recalculates all technical indicators (RSI, MACD, EMA, Bollinger, ADX, ATR, Stochastic) and generates signals.

3. **On-demand refresh** (`refreshStaleStocks`) — triggered by every frontend API poll when data is >2 minutes stale. Non-blocking call at the top of every GET route that reads from the DB.

## Stale Thresholds

| Threshold | Value | Purpose |
|-----------|-------|---------|
| `LIVE_PRICE_STALE_MS` | 90 seconds | Quote-only scheduler considers a stock stale |
| `ONDEMAND_STALE_MS` | 2 minutes | API route triggers background refresh |
| `CACHE_TTL_MS` | 30 minutes | Full deep refresh + indicator recalculation |

## Batching

`refreshStaleStocks()` refreshes in parallel batches of 8 stocks with 200ms inter-batch delays. Yahoo remains the daily-history source; when FYERS is configured, live quote refreshes use FYERS and do not fall back to Yahoo or Shoonya.

## FYERS Quote Source

Once FYERS is configured, treat it as the authoritative source for live market quotes. If its authorization expires or its quote stream is unavailable, show an offline/reconnect state instead of silently substituting Yahoo or Shoonya. Yahoo remains available for historical bars and when FYERS has not been configured.

FYERS access tokens can expire and require the user to reconnect through Settings; the app ID and secret alone cannot renew an expired user authorization.

**Why:** Different providers returned visibly different Nifty values, and FYERS authorization expired after the previous successful connection.

**How to apply:** Gate live quote fallbacks on FYERS being unconfigured, and direct `token_expired` users to the FYERS reconnect flow.

## Route Coverage

Every DB-reading GET route across 21 route files calls `refreshStaleStocks().catch(() => {})` non-blocking:

market.ts, stocks.ts, signals.ts, screener.ts, portfolio.ts, journal.ts, autotrade.ts, live.ts, settings.ts, search.ts, news.ts, options.ts, breakouts.ts, volumeClimax.ts, rsiDivergence.ts, volumeProfile.ts, watchlist.ts, leaderboard.ts, backtest.ts, alerts.ts

## SSE Broadcasts

The scheduler broadcasts these events to all connected SSE clients:
- `init` / `heartbeat` — market status
- `market_open` / `market_close` — market hour transitions
- `refresh_complete` — deep refresh finished, with new signal count
- `signal` — individual new signal
- `quote_refresh` — quote-only batch completed
- `broker_connected` / `broker_connect_failed` — Shoonya connection status

## Frontend QueryClient

Global config in `App.tsx`:
- `staleTime: 15_000` (15 seconds) — data considered fresh for 15s
- `refetchOnWindowFocus: true` — refetch when tab regains focus
- `refetchOnReconnect: true` — refetch when network reconnects

## Why

Without on-demand refresh, a user opening the app after 5 minutes would see stale data until the next scheduled refresh. The on-demand call ensures every page load/poll triggers fresh data in the background without blocking the response.
