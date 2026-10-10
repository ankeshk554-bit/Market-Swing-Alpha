# India Swing Trader — Persistent Memory

## Data Refresh System
- [On-demand refresh wiring](data-refresh.md) — every DB-reading GET route triggers non-blocking background refresh
- [Stale thresholds](data-refresh.md) — live price 90s, on-demand 2min, deep cache 30min
- [SOCKS5 proxy config](shoonya-proxy.md) — default `141.148.212.81:8501`, overridable via `SHOONYA_PROXY_URL`
- [FYERS quote source policy](data-refresh.md) — use FYERS for live quotes once configured; token expiry requires user reauthorization

## Frontend Polling Intervals
- [Page refresh strategy](frontend-polling.md) — Dashboard/Stocks/Signals/Screener/Watchlist 30s; Orders/Positions 30s; Options/Heatmap/Backtest 30s; Autotrade 60s; News 15min
