import type { Response } from "express";
import { logger } from "./logger.js";

export interface SseClient {
  id: string;
  res: Response;
}

export interface SseEvent {
  type: "signal" | "refresh_complete" | "market_open" | "market_close" | "heartbeat" | "autotrade_trigger" | "watchlist_alert" | "quote_refresh" | "broker_connected" | "broker_connect_failed";
  data: Record<string, unknown>;
}

const clients = new Map<string, SseClient>();

export function addSseClient(id: string, res: Response): void {
  clients.set(id, { id, res });
  logger.info({ clientId: id, total: clients.size }, "SSE client connected");
}

export function removeSseClient(id: string): void {
  clients.delete(id);
  logger.info({ clientId: id, total: clients.size }, "SSE client disconnected");
}

export function broadcastEvent(event: SseEvent): void {
  if (clients.size === 0) return;
  const payload = `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
  for (const [id, client] of clients) {
    try {
      client.res.write(payload);
    } catch {
      clients.delete(id);
    }
  }
}

export function getClientCount(): number {
  return clients.size;
}
