---
name: Shoonya SOCKS5 Proxy
description: SOCKS5 proxy configuration for Finvasia/Shoonya broker integration
---

# Shoonya SOCKS5 Proxy

## Default Configuration

Default proxy URL: `socks5://141.148.212.81:8501`

Override via environment variable: `SHOONYA_PROXY_URL`

Disable entirely: `SHOONYA_DISABLE_PROXY=true`

## HTTP Requests

HTTP requests to Shoonya API use `SocksProxyAgent` from `socks-proxy-agent` package.

## WebSocket

WebSocket connections use `SocksClient` from `socks` package + `tls.connect()` for proper TLS wrapping of the SOCKS-tunneled socket.

**Why `tls.connect` instead of `https.connect`:** The WebSocket library (`ws`) expects a plain TLS socket, not an HTTP agent. `https.connect` wraps the socket in an HTTP layer which breaks the WebSocket handshake. `tls.connect` creates a raw TLS socket over the SOCKS tunnel, which is exactly what `ws` needs.

## Implementation

Code lives in `artifacts/api-server/src/lib/shoonya.ts`:
- `getProxyAgent()` — creates `SocksProxyAgent` for HTTP
- `createWebSocketOverSocks()` — creates SOCKS tunnel + TLS wrapping for WebSocket

## Dependencies

- `socks` — for `SocksClient`
- `socks-proxy-agent` — for `SocksProxyAgent`
- `ws` — WebSocket client
