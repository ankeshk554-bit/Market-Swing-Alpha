import crypto from "crypto";
import tls from "tls";
import { logger } from "./logger.js";
import { SocksProxyAgent } from "socks-proxy-agent";
import { SocksClient } from "socks";
import WebSocket from "ws";

// ─── Proxy configuration ──────────────────────────────────────────────────────

const PROXY_URL = process.env.SHOONYA_PROXY_URL ?? "socks5://141.148.212.81:8501";

function getProxyAgent(): SocksProxyAgent | undefined {
  if (process.env.SHOONYA_DISABLE_PROXY === "true") return undefined;
  try {
    return new SocksProxyAgent(PROXY_URL);
  } catch (err) {
    logger.warn({ err, proxy: PROXY_URL }, "Failed to create SOCKS proxy agent");
    return undefined;
  }
}

const proxyAgent = getProxyAgent();

// ─── TOTP (RFC 6238 · HMAC-SHA1 · base32) ────────────────────────────────────

function base32Decode(str: string): Buffer {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  str = str.toUpperCase().replace(/[= \t]/g, "");
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const c of str) {
    const idx = alpha.indexOf(c);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >> bits) & 0xff); }
  }
  return Buffer.from(bytes);
}

function generateTOTP(base32Secret: string, period = 30, digits = 6): string {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(Date.now() / 1000 / period);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    Math.pow(10, digits);
  return code.toString().padStart(digits, "0");
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ShoonyaQuote {
  symbol: string; exchange: string;
  lp: number; h: number; l: number; o: number; c: number;
  v: number; pc: number;
  ts: number; // timestamp ms
}

interface ShoonyaState {
  userId: string | null;
  susertoken: string | null;
  connectedAt: number | null;
  error: string | null;
  tokenMap: Map<string, string>;    // NSE symbol → token string
  ws: WebSocket | null;
  wsReady: boolean;
  subscribers: Map<string, Set<(q: ShoonyaQuote) => void>>;
}

const state: ShoonyaState = {
  userId: null, susertoken: null, connectedAt: null, error: null,
  tokenMap: new Map(), ws: null, wsReady: false,
  subscribers: new Map(),
};

// ─── HTTP helper ─────────────────────────────────────────────────────────────

const API = "https://api.shoonya.com/NorenWClientTP";

async function sPost(endpoint: string, data: Record<string, unknown>, jKey?: string): Promise<any> {
  const body = `jData=${encodeURIComponent(JSON.stringify(data))}${jKey ? `&jKey=${jKey}` : ""}`;
  const url = `${API}/${endpoint}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(12_000),
    ...(proxyAgent ? { agent: proxyAgent } : {}),
  });
  if (!res.ok) {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(`BROKER_SERVER_DOWN:${res.status}`);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

// ─── WebSocket ────────────────────────────────────────────────────────────────

function wsSubscribe(keys: string[]) {
  if (!state.ws || !state.wsReady || !keys.length) return;
  state.ws.send(JSON.stringify({ t: "t", k: keys.join("#") }));
}

function handleFeed(msg: any) {
  const token = msg.tk as string | undefined;
  if (!token) return;
  let symbol: string | null = null;
  for (const [sym, tok] of state.tokenMap) {
    if (tok === token) { symbol = sym; break; }
  }
  if (!symbol) return;
  const subs = state.subscribers.get(symbol);
  if (!subs?.size) return;
  const quote: ShoonyaQuote = {
    symbol, exchange: msg.e ?? "NSE",
    lp: parseFloat(msg.lp ?? "0"),
    h: parseFloat(msg.h ?? "0"),
    l: parseFloat(msg.l ?? "0"),
    o: parseFloat(msg.o ?? "0"),
    c: parseFloat(msg.c ?? "0"),
    v: parseInt(msg.v ?? "0"),
    pc: parseFloat(msg.pc ?? "0"),
    ts: Date.now(),
  };
  subs.forEach(cb => cb(quote));
}

function resubAll() {
  const keys = [...state.subscribers.entries()]
    .filter(([, s]) => s.size > 0)
    .flatMap(([sym]) => {
      const tok = state.tokenMap.get(sym);
      return tok ? [`NSE|${tok}`] : [];
    });
  wsSubscribe(keys);
}

let wsRetryTimer: ReturnType<typeof setTimeout> | null = null;

async function connectWs() {
  if (!state.susertoken || !state.userId) return;
  if (wsRetryTimer) { clearTimeout(wsRetryTimer); wsRetryTimer = null; }

  const wsUrl = "wss://api.shoonya.com/NorenWClientTP/socket.io";
  let ws: WebSocket;

  try {
    if (proxyAgent) {
      // Connect WebSocket through SOCKS5 proxy
      const parsed = new URL(PROXY_URL);
      const proxyHost = parsed.hostname;
      const proxyPort = parseInt(parsed.port, 10) || 1080;

      // Create raw TCP connection through SOCKS5 proxy
      const { socket } = await SocksClient.createConnection({
        proxy: {
          host: proxyHost,
          port: proxyPort,
          type: 5, // SOCKS5
        },
        destination: {
          host: "api.shoonya.com",
          port: 443,
        },
        command: "connect",
        timeout: 10000,
      });

      // Wrap the socket with TLS
      const tlsSocket = tls.connect({
        socket: socket as any,
        servername: "api.shoonya.com",
      });

      // Create WebSocket over the TLS socket
      ws = new WebSocket(wsUrl, {
        socket: tlsSocket as any,
      });
    } else {
      // Direct connection (no proxy)
      ws = new WebSocket(wsUrl);
    }
  } catch (err) {
    logger.warn({ err }, "Shoonya WS create failed (proxy?)");
    scheduleWsReconnect();
    return;
  }

  state.ws = ws;

  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({
      t: "c", uid: state.userId, actid: state.userId,
      susertoken: state.susertoken, source: "API",
    }));
  });

  ws.addEventListener("message", (ev: any) => {
    try {
      const msg = JSON.parse(ev.data as string);
      if (msg.t === "ck" && msg.s === "OK") {
        state.wsReady = true;
        logger.info("Shoonya WebSocket ready");
        resubAll();
      } else if (msg.t === "tf" || msg.t === "dk") {
        handleFeed(msg);
      }
    } catch { /* ignore */ }
  });

  ws.addEventListener("close", () => {
    state.wsReady = false;
    if (state.susertoken) scheduleWsReconnect();
  });

  ws.addEventListener("error", (ev: any) => {
    logger.warn({ msg: ev?.message }, "Shoonya WS error");
    state.wsReady = false;
  });
}

function scheduleWsReconnect() {
  wsRetryTimer = setTimeout(connectWs, 5_000);
}

// ─── Token resolution ─────────────────────────────────────────────────────────

async function resolveToken(nseSymbol: string): Promise<string | null> {
  const cached = state.tokenMap.get(nseSymbol);
  if (cached) return cached;
  if (!state.susertoken || !state.userId) return null;

  try {
    const resp = await sPost("SearchScrip", {
      uid: state.userId, stext: nseSymbol, exch: "NSE",
    }, state.susertoken);

    if (resp.stat !== "Ok" || !Array.isArray(resp.values)) return null;
    const match = (resp.values as any[]).find(
      v => v.tsym === nseSymbol || v.tsym === `${nseSymbol}-EQ`
    );
    if (match?.token) {
      state.tokenMap.set(nseSymbol, match.token);
      return match.token;
    }
  } catch { /* ignore */ }
  return null;
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function shoonyaLogin(): Promise<{ ok: boolean; error?: string | null }> {
  const uid = process.env.SHOONYA_USER_ID;
  const pwd = process.env.SHOONYA_PASSWORD;
  const vc  = process.env.SHOONYA_VENDOR_CODE;
  const ak  = process.env.SHOONYA_APP_KEY;
  const totpKey = process.env.SHOONYA_TOTP_KEY;

  if (!uid || !pwd || !vc || !ak || !totpKey) {
    state.error = "credentials_missing";
    return { ok: false, error: state.error };
  }

  // Attempt login with up to 2 retries for transient server errors
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const pwdHash = crypto.createHash("sha256").update(pwd).digest("hex");
      const akHash  = crypto.createHash("sha256").update(`${uid}|${ak}`).digest("hex");
      const totp    = generateTOTP(totpKey);

      const resp = await sPost("QuickAuth", {
        apkversion: "js:1.0.0", uid, pwd: pwdHash,
        factor2: totp, vc, appkey: akHash, imei: "mac", source: "API",
      });

      if (resp.stat !== "Ok") {
        state.error = resp.emsg ?? "login_failed";
        return { ok: false, error: state.error };
      }

      state.userId = uid;
      state.susertoken = resp.susertoken ?? null;
      state.connectedAt = Date.now();
      state.error = null;
      logger.info({ uid }, "Shoonya login OK");
      connectWs();
      return { ok: true };
    } catch (err: any) {
      const msg: string = err?.message ?? "login_error";
      const isBrokerDown = msg.startsWith("BROKER_SERVER_DOWN:");
      if (isBrokerDown && attempt < 2) {
        // Wait 1.5 s and retry once
        await new Promise(r => setTimeout(r, 1500));
        continue;
      }
      // Map internal error codes to human-readable strings
      let displayError: string;
      if (isBrokerDown) {
        const code = msg.split(":")[1] ?? "502";
        displayError = `broker_server_down_${code}`;
      } else if (msg.includes("timeout") || msg.includes("abort") || msg.includes("ETIMEDOUT")) {
        displayError = "broker_timeout";
      } else {
        displayError = msg;
      }
      state.error = displayError;
      logger.warn({ err, attempt }, "Shoonya login failed");
      return { ok: false, error: state.error };
    }
  }
  return { ok: false, error: state.error ?? "login_error" };
}

export async function getRestQuote(nseSymbol: string): Promise<ShoonyaQuote | null> {
  if (!state.susertoken || !state.userId) return null;
  const token = await resolveToken(nseSymbol);
  if (!token) return null;

  try {
    const resp = await sPost("GetQuotes", {
      uid: state.userId, exch: "NSE", token,
    }, state.susertoken);
    if (resp.stat !== "Ok") return null;
    return {
      symbol: nseSymbol, exchange: "NSE",
      lp: parseFloat(resp.lp ?? "0"),
      h: parseFloat(resp.h ?? "0"),
      l: parseFloat(resp.l ?? "0"),
      o: parseFloat(resp.o ?? "0"),
      c: parseFloat(resp.c ?? "0"),
      v: parseInt(resp.v ?? "0"),
      pc: parseFloat(resp.pc ?? "0"),
      ts: Date.now(),
    };
  } catch { return null; }
}

export async function subscribeLive(
  nseSymbol: string,
  cb: (q: ShoonyaQuote) => void,
): Promise<() => void> {
  if (!state.subscribers.has(nseSymbol)) state.subscribers.set(nseSymbol, new Set());
  state.subscribers.get(nseSymbol)!.add(cb);

  const token = await resolveToken(nseSymbol);
  if (token) wsSubscribe([`NSE|${token}`]);

  return () => {
    const subs = state.subscribers.get(nseSymbol);
    subs?.delete(cb);
    if (!subs?.size && token && state.ws && state.wsReady) {
      state.ws.send(JSON.stringify({ t: "u", k: `NSE|${token}` }));
    }
  };
}

export function getShoonyaStatus() {
  return {
    configured: Boolean(
      process.env.SHOONYA_USER_ID &&
      process.env.SHOONYA_PASSWORD &&
      process.env.SHOONYA_VENDOR_CODE &&
      process.env.SHOONYA_APP_KEY &&
      process.env.SHOONYA_TOTP_KEY
    ),
    connected: !!state.susertoken,
    wsReady: state.wsReady,
    userId: state.userId,
    connectedAt: state.connectedAt,
    error: state.error,
    subscribedSymbols: [...state.subscribers.entries()]
      .filter(([, s]) => s.size > 0)
      .map(([sym]) => sym),
  };
}

// ─── Order placement ─────────────────────────────────────────────────────────

export interface ShoonyaOrder {
  norenordno: string; // order ID
  uid: string;
  actid: string;
  exch: string;
  tsym: string;
  qty: string;
  prc: string;
  trgprc?: string;
  dscqty?: string;
  prd: string;  // C=CNC, M=MIS, H=NRML
  trantype: string; // B=Buy, S=Sell
  prctyp: string; // LMT, MKT, SL-LMT, SL-MKT
  ret: string;  // DAY, IOC, EOS
  flqty?: string;
  flprc?: string;
  fillshares?: string;
  avgprc?: string;
  rejreason?: string;
  exchordid?: string;
  cancelsize?: string;
  status: string;
  ordenttm?: string;
  exch_tm?: string;
  remarks?: string;
}

export interface PlaceOrderParams {
  symbol: string;
  exchange?: string;
  transactionType: "B" | "S";
  quantity: number;
  price: number;
  triggerPrice?: number;
  product: "C" | "M" | "H"; // CNC, MIS, NRML
  priceType: "LMT" | "MKT" | "SL-LMT" | "SL-MKT";
  retention?: "DAY" | "IOC";
  remarks?: string;
}

export async function placeOrder(params: PlaceOrderParams): Promise<{ ok: boolean; orderId?: string; error?: string }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected to Shoonya" };

  const token = await resolveToken(params.symbol);
  if (!token) return { ok: false, error: `Could not resolve token for ${params.symbol}` };

  try {
    const resp = await sPost("PlaceOrder", {
      uid: state.userId,
      actid: state.userId,
      exch: params.exchange ?? "NSE",
      tsym: params.symbol.includes("-EQ") ? params.symbol : `${params.symbol}-EQ`,
      qty: String(params.quantity),
      prc: String(params.price),
      trgprc: params.triggerPrice ? String(params.triggerPrice) : "0",
      dscqty: "0",
      prd: params.product,
      trantype: params.transactionType,
      prctyp: params.priceType,
      ret: params.retention ?? "DAY",
      remarks: params.remarks ?? "IndiaSwingTrader",
      ordersource: "API",
    }, state.susertoken);

    if (resp.stat !== "Ok") return { ok: false, error: resp.emsg ?? "Order placement failed" };
    return { ok: true, orderId: resp.norenordno };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Order placement error" };
  }
}

export async function modifyOrder(orderId: string, params: Partial<PlaceOrderParams>): Promise<{ ok: boolean; error?: string | null }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected to Shoonya" };
  try {
    const resp = await sPost("ModifyOrder", {
      uid: state.userId,
      actid: state.userId,
      norenordno: orderId,
      exch: params.exchange ?? "NSE",
      tsym: params.symbol ? (params.symbol.includes("-EQ") ? params.symbol : `${params.symbol}-EQ`) : undefined,
      qty: params.quantity ? String(params.quantity) : undefined,
      prc: params.price ? String(params.price) : undefined,
      trgprc: params.triggerPrice ? String(params.triggerPrice) : undefined,
      prctyp: params.priceType,
      ret: params.retention ?? "DAY",
    }, state.susertoken);
    if (resp.stat !== "Ok") return { ok: false, error: resp.emsg ?? "Modify failed" };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Modify error" };
  }
}

export async function cancelOrder(orderId: string): Promise<{ ok: boolean; error?: string | null }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected to Shoonya" };
  try {
    const resp = await sPost("CancelOrder", {
      uid: state.userId,
      norenordno: orderId,
    }, state.susertoken);
    if (resp.stat !== "Ok") return { ok: false, error: resp.emsg ?? "Cancel failed" };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Cancel error" };
  }
}

export async function getOrderBook(): Promise<{ ok: boolean; orders?: ShoonyaOrder[]; error?: string }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected" };
  try {
    const resp = await sPost("OrderBook", { uid: state.userId, prd: "ALL" }, state.susertoken);
    if (resp.stat !== "Ok" && resp !== null && !Array.isArray(resp)) return { ok: false, error: resp.emsg ?? "Order book failed" };
    return { ok: true, orders: Array.isArray(resp) ? resp : [] };
  } catch (err: any) {
    return { ok: false, error: err?.message };
  }
}

export async function getPositions(): Promise<{ ok: boolean; positions?: any[]; error?: string }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected" };
  try {
    const resp = await sPost("PositionBook", { uid: state.userId, actid: state.userId }, state.susertoken);
    if (resp.stat !== "Ok" && !Array.isArray(resp)) return { ok: false, error: resp?.emsg ?? "Position book failed" };
    return { ok: true, positions: Array.isArray(resp) ? resp : [] };
  } catch (err: any) {
    return { ok: false, error: err?.message };
  }
}

export async function getFunds(): Promise<{ ok: boolean; funds?: any; error?: string }> {
  if (!state.susertoken || !state.userId) return { ok: false, error: "Not connected" };
  try {
    const resp = await sPost("Limits", { uid: state.userId, actid: state.userId, prd: "C", seg: "EQ", exch: "NSE" }, state.susertoken);
    if (resp.stat !== "Ok") return { ok: false, error: resp.emsg ?? "Limits failed" };
    return { ok: true, funds: resp };
  } catch (err: any) {
    return { ok: false, error: err?.message };
  }
}

export async function searchScrip(query: string, exchange = "NSE"): Promise<{ tsym: string; token: string; cname?: string; exch?: string; instname?: string }[]> {
  if (!state.susertoken || !state.userId) return [];
  try {
    const resp = await sPost("SearchScrip", { uid: state.userId, stext: query, exch: exchange }, state.susertoken);
    if (resp.stat !== "Ok" || !Array.isArray(resp.values)) return [];
    return (resp.values as any[]).map(v => ({
      tsym: v.tsym ?? "",
      token: v.token ?? "",
      cname: v.cname ?? "",
      exch: v.exch ?? exchange,
      instname: v.instname ?? "",
    })).filter(v => v.tsym && v.token);
  } catch { return []; }
}

export async function initShoonya() {
  const hasAll = !!(
    process.env.SHOONYA_USER_ID && process.env.SHOONYA_PASSWORD &&
    process.env.SHOONYA_VENDOR_CODE && process.env.SHOONYA_APP_KEY &&
    process.env.SHOONYA_TOTP_KEY
  );
  if (hasAll) {
    logger.info("Shoonya credentials present — auto-login");
    await shoonyaLogin();
  } else {
    logger.info("Shoonya not configured (optional live feed)");
  }
}
