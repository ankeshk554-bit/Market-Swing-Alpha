# India Swing Trader

## Overview

A world-class Indian market (NSE/BSE) swing trading opportunity screener. Built for serious retail traders, it surfaces high-probability 3-10 day setups from a curated universe of NSE stocks using technical analysis — RSI bounces, breakouts, MACD crossovers, Golden Cross, Bollinger Band squeezes, and more.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **Frontend**: React + Vite (artifacts/trading-screener)
- **API framework**: Express 5 (artifacts/api-server)
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Market Data**: yahoo-finance2 (NSE/BSE data via Yahoo Finance)
- **Technical Analysis**: Custom indicator library (RSI, MACD, EMA, Bollinger Bands, ADX, ATR, Stochastic)
- **Charts**: Recharts
- **Build**: esbuild (CJS bundle)

## Features

- **Dashboard**: Market pulse, top movers, signal stats, setup breakdown
- **Signals**: High-probability swing trade signals with win rates, R:R ratios, targets and stop-losses
- **Screener**: Custom screener with 6 built-in presets + Volume Flow VWAP filters (above VWAP, rising slope, buying flow)
- **VWAP Scan Tab**: Full universe scan ranked by composite VWAP score — shows distance vs VWAP, ±1σ bands, slope, order flow bias, signal (BULLISH/NEUTRAL/BEARISH), and Pullback Alerts (amber badge for 0–2.5% above VWAP with buying flow)
- **Stocks**: Universe table with live technical indicators — RSI, MACD, EMA status, volume ratio; Watch button on every row
- **Stock Detail**: OHLCV candlestick chart + VWAP/AVWAP overlays, Order Flow tabs, VWAP Analysis sidebar, Position Sizer card (account size + risk % → shares/capital), Set Alert bell button (opens dialog to create price alert with ABOVE/BELOW condition)
- **Stock News**: Symbol-specific news with relevance filtering; sentiment scoring; fixed duplicate key on tickers; summary line suppressed when it duplicates the title
- **Watchlist**: SimplyWallSt-inspired card layout — coloured sector avatar, 7D/3M performance columns, mini 3M sparkline chart, live price & P&L column, signal/RSI badge; click any row to open a sliding detail panel (Overview / Alerts / Technicals tabs); Import button for CSV portfolio import from Zerodha, Groww, Angel One, Upstox or any manual CSV; backend sparklines endpoint (`GET /api/watchlist/sparklines`) and bulk import endpoint (`POST /api/watchlist/import`) with duplicate-detection and not-found reporting
- **Shoonya Live Feed**: Optional Finvasia/Shoonya API integration for real-time price data — configure via env secrets, shows pulsing LIVE badge and O/H/L on stock detail page
- **Direct Order Placement**: BUY/SELL buttons on every stock detail page open an order dialog — live price, margin check, CNC/MIS/NRML product, LMT/MKT/SL order types; requires Shoonya connection
- **Trade Journal**: Full CRUD journal at `/journal` — log entries manually or auto-created on order placement, close trades with exit price, auto P&L calc (realized + %), win rate, avg gain/loss stats, All/Open/Closed tabs
- **Universal Search**: Sidebar search bar with debounce — searches local stock universe instantly, also queries Shoonya's broker-side SearchScrip when connected for any listed NSE script
- **Live Positions Dashboard**: `/positions` — real-time open positions table with 10s auto-refresh countdown, MTM P&L per position (live quote enriched), realised P&L, invested value, P&L bar chart, and one-click square-off (market order) confirmation flow
- **Order Book**: `/orders` — today's order book with 15s auto-refresh, summary cards (total/pending/filled/failed), All/Pending/Filled/Failed filter tabs, symbol search, expandable row detail (fill progress bar, avg fill price, exchange time, rejection reason), and one-click cancel for pending orders with confirmation dialog
- **Daily P&L Widget**: Dashboard home card combining realised P&L from today's closed journal entries + unrealised MTM from live positions, with win/loss tally, win rate, avg trade P&L, per-symbol mini bar chart, and quick links to Positions / Journal / Orders

## Signal Detection Setups

1. **RSI Oversold Bounce** — 76.4% WR: RSI < 35 + Volume > 1.1x + price near EMA200
2. **Golden Cross Breakout** — 71.8% WR: EMA20 > EMA50, ADX > 20
3. **MACD Bullish Crossover** — 68.3% WR: Histogram positive + price above EMA50
4. **Volume Breakout** — 74.0% WR: Near 20-day high + 1.5x+ volume
5. **Bollinger Band Squeeze** — 77.1% WR: BB width < 4% + price above upper band
6. **Stochastic Oversold** — 66.0% WR: Stoch K < 25 crossing D
7. **RSI Overbought Reversal** — 67.0% WR: RSI > 72 + below EMA20 (BEARISH)
8. **Death Cross** — 65.0% WR: EMA20 < EMA50 (BEARISH)

## Stock Universe

74 NSE stocks across sectors: IT, Banking, Energy, FMCG, Auto, Pharma, Metals, NBFC, Power, Infrastructure, Defence, Telecom, Consumer, Insurance, Chemicals, Cement

## Key Commands

## Shoonya (Finvasia) Live Feed Setup

To enable real-time prices, add these environment secrets:
- `SHOONYA_USER_ID` — your Finvasia user ID
- `SHOONYA_PASSWORD` — plain-text password (SHA256-hashed before sending)
- `SHOONYA_VENDOR_CODE` — vendor/API code from Finvasia
- `SHOONYA_APP_KEY` — app key from Finvasia
- `SHOONYA_TOTP_KEY` — base32 TOTP secret for 2FA (from Finvasia authenticator setup)

When configured, the server auto-logins on startup, opens a WebSocket to `wss://api.shoonya.com/NorenWClientTP/socket.io`, and forwards live touch-line feed to the frontend via:
- `GET /api/live/status` — connection status
- `GET /api/live/quote/:symbol` — single REST quote (polled every 5s in stock detail)
- `GET /api/live/stream?symbols=TCS,INFY` — SSE stream for real-time feed

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)

## Architecture Notes

- Stock data is fetched from Yahoo Finance on first request and cached in DB for 30 minutes
- Signals are generated server-side using the indicator pipeline and cached in the `signals` table
- Screener runs against cached DB data
- Yahoo Finance uses `.NS` suffix for NSE stocks (e.g. `RELIANCE.NS`)
