import crypto from "node:crypto";
import { createRequire } from "node:module";
import { db, appSettingsTable, stocksTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { INDEX_UNIVERSE, STOCK_UNIVERSE } from "./stockUniverse.js";
import { logger } from "./logger.js";
import { broadcastEvent } from "./sseManager.js";

const require = createRequire(import.meta.url);
const fyersSdk = require("fyers-api-v3") as {
  fyersModel: new (options?: { path?: string; enableLogging?: boolean }) => {
    setAppId(appId: string): void;
    setRedirectUrl(url: string): void;
    setAccessToken(token: string): void;
    generateAuthCode(options: { client_id: string; redirect_uri: string; state: string }): string;
    generate_access_token(options: {
      client_id: string;
      secret_key: string;
      auth_code: string;
    }): Promise<{ s?: string; access_token?: string }>;
    getQuotes(symbols: string[]): Promise<unknown>;
  };
  fyersDataSocket: new (accessToken: string, path?: string, enableLogging?: boolean) => FyersSocket;
};

interface FyersSocket {
  on(event: string, listener: (...args: any[]) => void): void;
  removeAllListeners?(): void;
  subscribe(symbols: string[], depth?: boolean, channel?: number): void;
  mode(mode: number, channel?: number): void;
  connect(): void;
  close?(): void;
  disconnect?(): void;
  autoreconnect?(): void;
  autoReconnect?(attempts?: number): void;
  FullMode: number;
}

export interface FyersQuote {
  symbol: string;
  exchange: string;
  lp: number;
  h: number | null;
  l: number | null;
  o: number | null;
  c: number | null;
  v: number | null;
  pc: number | null;
  ch: number | null;
  chp: number | null;
  ts: number;
}

interface FyersPublicStatus {
  configured: boolean;
  authorized: boolean;
  connected: boolean;
  wsReady: boolean;
  connectedAt: number | null;
  error: string | null;
}

const ACCESS_TOKEN_SETTING = "FYERS_ACCESS_TOKEN_ENCRYPTED";
const QUOTE_TTL_MS = 90_000;
const QUOTE_SNAPSHOT_TTL_MS = 15_000;
const FYERS_INDEX_SYMBOLS: Record<string, string> = {
  "^NSEI": "NSE:NIFTY50-INDEX",
  "^BSESN": "BSE:SENSEX-INDEX",
  "^NSMIDCP": "NSE:NIFTYMIDCAP100-INDEX",
};
const state: {
  accessToken: string | null;
  socket: FyersSocket | null;
  wsReady: boolean;
  connectedAt: number | null;
  error: string | null;
} = {
  accessToken: null,
  socket: null,
  wsReady: false,
  connectedAt: null,
  error: null,
};

const quoteCache = new Map<string, FyersQuote>();
const quoteSubscribers = new Map<string, Set<(quote: FyersQuote) => void>>();
const pendingMarketUpdates = new Map<string, FyersQuote>();
let marketUpdateTimer: ReturnType<typeof setTimeout> | null = null;
let quoteSnapshotAt = 0;
let quoteSnapshotInFlight: Promise<void> | null = null;

function getAppId(): string | null {
  return process.env.FYERS_APP_ID?.trim() || null;
}

function getAppSecret(): string | null {
  return process.env.FYERS_APP_SECRET?.trim() || null;
}

function getEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("FYERS token encryption is not configured");
  return crypto.createHash("sha256").update(secret).digest();
}

function encryptToken(token: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptToken(value: string): string {
  const [version, ivPart, tagPart, encryptedPart] = value.split(".");
  if (version !== "v1" || !ivPart || !tagPart || !encryptedPart) {
    throw new Error("Stored FYERS authorization is invalid");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivPart, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function accessTokenIsExpired(token: string): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) return false;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof claims.exp === "number" && claims.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

function makeClient() {
  return new fyersSdk.fyersModel({ path: "", enableLogging: false });
}

export function getFyersStatus(): FyersPublicStatus {
  const configured = Boolean(getAppId() && getAppSecret());
  return {
    configured,
    authorized: Boolean(state.accessToken),
    connected: state.wsReady,
    wsReady: state.wsReady,
    connectedAt: state.connectedAt,
    error: state.error,
  };
}

export function getFyersAuthorizationUrl(redirectUri: string, oauthState: string): string {
  const appId = getAppId();
  if (!appId || !getAppSecret()) {
    throw new Error("FYERS_APP_ID and FYERS_APP_SECRET must be configured in Replit Secrets");
  }
  const client = makeClient();
  client.setAppId(appId);
  client.setRedirectUrl(redirectUri);
  return client.generateAuthCode({
    client_id: appId,
    redirect_uri: redirectUri,
    state: oauthState,
  });
}

export async function authorizeFyers(authCode: string): Promise<void> {
  const appId = getAppId();
  const appSecret = getAppSecret();
  if (!appId || !appSecret) {
    throw new Error("FYERS_APP_ID and FYERS_APP_SECRET must be configured in Replit Secrets");
  }

  try {
    const response = await makeClient().generate_access_token({
      client_id: appId,
      secret_key: appSecret,
      auth_code: authCode,
    });
    if (response?.s !== "ok" || typeof response.access_token !== "string") {
      state.error = "authorization_failed";
      throw new Error("FYERS did not return a valid access token");
    }

    const encryptedToken = encryptToken(response.access_token);
    await db
      .insert(appSettingsTable)
      .values({ key: ACCESS_TOKEN_SETTING, value: encryptedToken })
      .onConflictDoUpdate({
        target: appSettingsTable.key,
        set: { value: encryptedToken, updatedAt: new Date() },
      });

    state.error = null;
    startFyersSocket(response.access_token);
  } catch (error) {
    if (!state.error) state.error = "authorization_failed";
    throw error;
  }
}

export async function initFyers(): Promise<void> {
  const rows = await db
    .select({ value: appSettingsTable.value })
    .from(appSettingsTable)
    .where(eq(appSettingsTable.key, ACCESS_TOKEN_SETTING))
    .limit(1);
  if (!rows[0]?.value) return;

  try {
    const token = decryptToken(rows[0].value);
    if (accessTokenIsExpired(token)) {
      state.error = "token_expired";
      return;
    }
    startFyersSocket(token);
  } catch {
    state.error = "stored_authorization_unavailable";
    logger.warn("Stored FYERS authorization could not be loaded");
  }
}

export async function disconnectFyers(): Promise<void> {
  const socket = state.socket;
  state.socket = null;
  state.accessToken = null;
  state.wsReady = false;
  state.connectedAt = null;
  state.error = null;
  if (socket) {
    socket.removeAllListeners?.();
    socket.close?.();
    socket.disconnect?.();
  }
  await db.delete(appSettingsTable).where(eq(appSettingsTable.key, ACCESS_TOKEN_SETTING));
  quoteCache.clear();
}

export function getFyersQuote(symbol: string): FyersQuote | null {
  const quote = getCachedFyersQuote(symbol);
  if (!quote || Date.now() - quote.ts > QUOTE_TTL_MS) return null;
  return quote;
}

/** Returns the most recently received FYERS quote, including the last close outside market hours. */
export function getCachedFyersQuote(symbol: string): FyersQuote | null {
  return quoteCache.get(symbol.toUpperCase()) ?? null;
}

/**
 * Refreshes a small REST snapshot when the WebSocket has not supplied quotes yet.
 * This seeds the same cache used by live ticks, so dashboard views share one quote.
 */
export async function refreshFyersQuoteSnapshot(symbols?: string[]): Promise<void> {
  const appId = getAppId();
  if (!state.accessToken || !appId) return;
  if (quoteSnapshotInFlight) return quoteSnapshotInFlight;

  const internalSymbols = symbols?.length
    ? symbols
    : [
        ...STOCK_UNIVERSE.filter((stock) => stock.exchange === "NSE").map((stock) => stock.symbol),
        ...INDEX_UNIVERSE.map((index) => index.symbol),
      ];
  if (internalSymbols.every((symbol) => getFyersQuote(symbol))) return;
  if (Date.now() - quoteSnapshotAt < QUOTE_SNAPSHOT_TTL_MS) return;

  const fyersSymbols = [...new Set(internalSymbols.map(toFyersSymbol))];

  const client = makeClient();
  client.setAppId(appId);
  client.setAccessToken(state.accessToken);

  quoteSnapshotAt = Date.now();
  quoteSnapshotInFlight = (async () => {
    for (let i = 0; i < fyersSymbols.length; i += 50) {
      const response = await client.getQuotes(fyersSymbols.slice(i, i + 50));
      for (const item of normalizeMessages(response)) {
        const quote = parseQuote(item);
        if (quote) acceptQuote(quote);
      }
    }
  })()
    .catch(() => {
      logger.warn("FYERS quote snapshot request failed");
    })
    .finally(() => {
      quoteSnapshotInFlight = null;
    });

  await quoteSnapshotInFlight;
}

export function subscribeFyersLive(
  symbol: string,
  callback: (quote: FyersQuote) => void,
): (() => void) | null {
  if (!state.accessToken) return null;
  const key = symbol.toUpperCase();
  const subscribers = quoteSubscribers.get(key) ?? new Set();
  subscribers.add(callback);
  quoteSubscribers.set(key, subscribers);
  if (state.wsReady && state.socket) {
    const instrument = toFyersSymbol(key);
    state.socket.subscribe([instrument], false, 1);
    state.socket.mode(state.socket.FullMode, 1);
  }
  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0) quoteSubscribers.delete(key);
  };
}

function startFyersSocket(token: string): void {
  const appId = getAppId();
  if (!appId) {
    state.error = "credentials_missing";
    return;
  }
  state.socket?.removeAllListeners?.();
  state.socket?.close?.();
  state.socket?.disconnect?.();
  state.wsReady = false;
  state.connectedAt = null;
  state.accessToken = token;

  try {
    const socket = new fyersSdk.fyersDataSocket(`${appId}:${token}`, "", false);
    state.socket = socket;

    socket.on("connect", () => {
      state.wsReady = true;
      state.connectedAt = Date.now();
      state.error = null;
      const symbols = new Set(
        STOCK_UNIVERSE
          .filter((stock) => stock.exchange === "NSE")
          .map((stock) => `NSE:${stock.symbol}-EQ`),
      );
      for (const index of INDEX_UNIVERSE) symbols.add(toFyersSymbol(index.symbol));
      for (const symbol of quoteSubscribers.keys()) {
        symbols.add(toFyersSymbol(symbol));
      }
      socket.subscribe([...symbols], false, 1);
      socket.mode(socket.FullMode, 1);
      if (socket.autoReconnect) socket.autoReconnect(6);
      else socket.autoreconnect?.();
      logger.info({ symbols: symbols.size }, "FYERS live market-data stream connected");
      void refreshFyersQuoteSnapshot();
    });

    socket.on("message", handleFyersMessage);
    socket.on("error", () => {
      state.wsReady = false;
      state.error = "websocket_error";
      logger.warn("FYERS live market-data stream reported an error");
    });
    socket.on("close", () => {
      state.wsReady = false;
      state.connectedAt = null;
      if (state.accessToken) state.error = "websocket_disconnected";
    });
    socket.connect();
  } catch {
    state.socket = null;
    state.wsReady = false;
    state.connectedAt = null;
    state.error = "websocket_start_failed";
    logger.warn("FYERS live market-data stream could not be started");
  }
}

function handleFyersMessage(message: unknown): void {
  for (const item of normalizeMessages(message)) {
    const quote = parseQuote(item);
    if (!quote) continue;
    acceptQuote(quote);
  }
}

function acceptQuote(quote: FyersQuote): void {
  quoteCache.set(quote.symbol, quote);
  queueMarketUpdate(quote);
  for (const subscriber of quoteSubscribers.get(quote.symbol) ?? []) {
    try {
      subscriber(quote);
    } catch {
      // An individual SSE client closing must not affect other subscribers.
    }
  }
  void persistQuote(quote);
}

function queueMarketUpdate(quote: FyersQuote): void {
  pendingMarketUpdates.set(quote.symbol, quote);
  if (marketUpdateTimer) return;
  marketUpdateTimer = setTimeout(() => {
    const quotes = [...pendingMarketUpdates.values()];
    pendingMarketUpdates.clear();
    marketUpdateTimer = null;
    broadcastEvent({
      type: "quote_refresh",
      data: {
        provider: "fyers",
        symbols: quotes.map((quote) => quote.symbol),
        quotes,
        timestamp: new Date().toISOString(),
      },
    });
  }, 1_000);
}

function normalizeMessages(message: unknown): Record<string, unknown>[] {
  let value: unknown = message;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value)) return [];
  if (Array.isArray(value.d)) return value.d.filter(isRecord);
  return [value];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseQuote(item: Record<string, unknown>): FyersQuote | null {
  const values = isRecord(item.v) ? item.v : item;
  const rawSymbol = String(item.symbol ?? item.n ?? values.symbol ?? "");
  const normalizedFyersSymbol = rawSymbol.toUpperCase();
  const [exchange, instrument = ""] = normalizedFyersSymbol.split(":");
  const symbol = Object.entries(FYERS_INDEX_SYMBOLS)
    .find(([, fyersSymbol]) => fyersSymbol === normalizedFyersSymbol)?.[0]
    ?? instrument.replace(/-EQ$/, "");
  const lp = asNumber(values.ltp ?? values.lp);
  if (!exchange || !symbol || lp === null || lp <= 0) return null;

  const pc = asNumber(values.prev_close_price ?? values.prevClosePrice ?? values.pc ?? values.c);
  const ch = asNumber(values.ch ?? values.change) ?? (pc === null ? null : lp - pc);
  const chp = asNumber(values.chp ?? values.change_pct) ??
    (pc === null || pc === 0 || ch === null ? null : (ch / pc) * 100);
  return {
    symbol,
    exchange,
    lp,
    h: asNumber(values.high_price ?? values.h),
    l: asNumber(values.low_price ?? values.lo ?? values.l),
    o: asNumber(values.open_price ?? values.o),
    c: asNumber(values.prev_close_price ?? values.c),
    v: asNumber(values.vol_traded_today ?? values.v),
    pc,
    ch,
    chp,
    ts: Date.now(),
  };
}

function toFyersSymbol(symbol: string): string {
  const normalized = symbol.toUpperCase();
  const indexSymbol = FYERS_INDEX_SYMBOLS[normalized];
  if (indexSymbol) return indexSymbol;
  return `NSE:${normalized}-EQ`;
}

async function persistQuote(quote: FyersQuote): Promise<void> {
  try {
    await db
      .update(stocksTable)
      .set({
        currentPrice: quote.lp,
        change: Number((quote.ch ?? 0).toFixed(2)),
        changePct: Number((quote.chp ?? 0).toFixed(2)),
        volume: Math.floor(quote.v ?? 0),
        updatedAt: new Date(quote.ts),
      })
      .where(eq(stocksTable.symbol, quote.symbol));
  } catch {
    logger.warn({ symbol: quote.symbol }, "Failed to persist FYERS quote");
  }
}
