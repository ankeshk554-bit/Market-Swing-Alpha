import { pgTable, text, serial, real, integer, timestamp, boolean, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const stocksTable = pgTable("stocks", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull().unique(),
  name: text("name").notNull(),
  exchange: text("exchange").notNull().default("NSE"),
  sector: text("sector").notNull().default("Unknown"),
  currentPrice: real("current_price"),
  change: real("change"),
  changePct: real("change_pct"),
  volume: integer("volume"),
  marketCap: real("market_cap"),
  high52w: real("high_52w"),
  low52w: real("low_52w"),
  // Technical indicators
  rsi14: real("rsi14"),
  macdLine: real("macd_line"),
  macdSignal: real("macd_signal"),
  macdHistogram: real("macd_histogram"),
  ema20: real("ema20"),
  ema50: real("ema50"),
  ema200: real("ema200"),
  bbUpper: real("bb_upper"),
  bbMiddle: real("bb_middle"),
  bbLower: real("bb_lower"),
  adx14: real("adx14"),
  atr14: real("atr14"),
  volumeRatio: real("volume_ratio"),
  stochK: real("stoch_k"),
  stochD: real("stoch_d"),
  signalType: text("signal_type"),
  setupName: text("setup_name"),
  winRate: real("win_rate"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const signalsTable = pgTable("signals", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  exchange: text("exchange").notNull().default("NSE"),
  sector: text("sector").notNull().default("Unknown"),
  currentPrice: real("current_price").notNull(),
  signalType: text("signal_type").notNull(), // BULLISH or BEARISH
  setupName: text("setup_name").notNull(),
  setupDescription: text("setup_description").notNull(),
  winRate: real("win_rate").notNull(),
  targetPrice: real("target_price").notNull(),
  stopLoss: real("stop_loss").notNull(),
  riskRewardRatio: real("risk_reward_ratio").notNull(),
  strength: text("strength").notNull(), // STRONG, MODERATE, WEAK
  indicators: jsonb("indicators").notNull().$type<Record<string, number | null>>(),
  generatedAt: timestamp("generated_at").notNull().defaultNow(),
  active: boolean("active").notNull().default(true),
});

export const watchlistTable = pgTable("watchlist", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  exchange: text("exchange").notNull().default("NSE"),
  addedAt: timestamp("added_at").notNull().defaultNow(),
  addedPrice: real("added_price").notNull(),
});

export const priceAlertsTable = pgTable("price_alerts", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  targetPrice: real("target_price").notNull(),
  condition: text("condition").notNull(), // "ABOVE" | "BELOW"
  notes: text("notes"),
  triggered: boolean("triggered").notNull().default(false),
  triggeredAt: timestamp("triggered_at"),
  triggeredPrice: real("triggered_price"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Portfolio Simulation tables
export const portfolioSettingsTable = pgTable("portfolio_settings", {
  id: serial("id").primaryKey(),
  startingCapital: real("starting_capital").notNull().default(1000000), // ₹10 lakh
  currentCash: real("current_cash").notNull().default(1000000),
  autoTrade: boolean("auto_trade").notNull().default(true),
  maxPositions: integer("max_positions").notNull().default(8),
  positionSizePct: real("position_size_pct").notNull().default(10), // 10% of capital per trade
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const portfolioPositionsTable = pgTable("portfolio_positions", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  sector: text("sector").notNull().default("Unknown"),
  signalId: integer("signal_id"),
  setupName: text("setup_name").notNull(),
  signalType: text("signal_type").notNull(), // BULLISH | BEARISH
  entryPrice: real("entry_price").notNull(),
  quantity: integer("quantity").notNull(),
  targetPrice: real("target_price").notNull(),
  stopLoss: real("stop_loss").notNull(),
  status: text("status").notNull().default("OPEN"), // OPEN | CLOSED | STOPPED | TARGET_HIT
  exitPrice: real("exit_price"),
  exitReason: text("exit_reason"),
  pnl: real("pnl"),
  pnlPct: real("pnl_pct"),
  enteredAt: timestamp("entered_at").notNull().defaultNow(),
  exitedAt: timestamp("exited_at"),
});

export const portfolioTransactionsTable = pgTable("portfolio_transactions", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(), // BUY | SELL
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  quantity: integer("quantity").notNull(),
  price: real("price").notNull(),
  amount: real("amount").notNull(), // quantity * price
  pnl: real("pnl"), // only for SELL
  pnlPct: real("pnl_pct"),
  reason: text("reason").notNull(),
  positionId: integer("position_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const portfolioSnapshotsTable = pgTable("portfolio_snapshots", {
  id: serial("id").primaryKey(),
  totalValue: real("total_value").notNull(),
  cash: real("cash").notNull(),
  investedValue: real("invested_value").notNull(),
  pnl: real("pnl").notNull(),
  pnlPct: real("pnl_pct").notNull(),
  snapshotAt: timestamp("snapshot_at").notNull().defaultNow(),
});

export const screenerPresetsTable = pgTable("screener_presets", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  criteria: jsonb("criteria").notNull().$type<Record<string, unknown>>(),
  historicalWinRate: real("historical_win_rate").notNull(),
  avgReturn: real("avg_return").notNull(),
  avgHoldingDays: integer("avg_holding_days").notNull(),
});

export const tradeJournalTable = pgTable("trade_journal", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull().default(""),
  direction: text("direction").notNull(), // "BUY" | "SELL"
  setup: text("setup").notNull().default("Manual"), // e.g. "RSI Oversold Bounce"
  entryPrice: real("entry_price").notNull(),
  exitPrice: real("exit_price"),
  quantity: integer("quantity").notNull(),
  targetPrice: real("target_price"),
  stopLoss: real("stop_loss"),
  status: text("status").notNull().default("OPEN"), // "OPEN" | "CLOSED" | "CANCELLED"
  pnl: real("pnl"),
  pnlPct: real("pnl_pct"),
  shoonyaOrderId: text("shoonya_order_id"), // linked broker order ID if placed via Shoonya
  notes: text("notes"),
  enteredAt: timestamp("entered_at").notNull().defaultNow(),
  exitedAt: timestamp("exited_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const autoTradeRulesTable = pgTable("auto_trade_rules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  symbol: text("symbol"),
  conditions: jsonb("conditions").notNull().$type<{
    minVwapScore?: number;
    requireAboveVwap?: boolean;
    requireMtfFull?: boolean;
    maxDistancePct?: number;
    requirePullback?: boolean;
    requireMarketRegimeBull?: boolean;
    requireBuyFlow?: boolean;
  }>(),
  action: jsonb("action").notNull().$type<{
    type: "BUY" | "SELL" | "ALERT_ONLY";
    quantity?: number;
    quantityMode?: "fixed" | "capital_pct";
    capitalPct?: number;
    priceType: "MKT" | "LMT";
    product: "C" | "M";
  }>(),
  enabled: boolean("enabled").notNull().default(true),
  maxTradesPerDay: integer("max_trades_per_day").notNull().default(1),
  tradesTodayCount: integer("trades_today_count").notNull().default(0),
  stopLossPct: real("stop_loss_pct"),
  takeProfitPct: real("take_profit_pct"),
  lastTriggeredAt: timestamp("last_triggered_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const autoTradeLogsTable = pgTable("auto_trade_logs", {
  id: serial("id").primaryKey(),
  ruleId: integer("rule_id").notNull(),
  ruleName: text("rule_name").notNull(),
  symbol: text("symbol").notNull(),
  action: text("action").notNull(),
  triggerReason: text("trigger_reason").notNull(),
  orderId: text("order_id"),
  status: text("status").notNull(),
  price: real("price"),
  quantity: integer("quantity"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const appSettingsTable = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertStockSchema = createInsertSchema(stocksTable).omit({ id: true, updatedAt: true });
export const insertSignalSchema = createInsertSchema(signalsTable).omit({ id: true, generatedAt: true });
export const insertWatchlistSchema = createInsertSchema(watchlistTable).omit({ id: true, addedAt: true });
export const insertPriceAlertSchema = createInsertSchema(priceAlertsTable).omit({ id: true, createdAt: true, triggeredAt: true, triggeredPrice: true });
export const insertTradeJournalSchema = createInsertSchema(tradeJournalTable).omit({ id: true, createdAt: true, enteredAt: true });

export type Stock = typeof stocksTable.$inferSelect;
export type InsertStock = z.infer<typeof insertStockSchema>;
export type Signal = typeof signalsTable.$inferSelect;
export type InsertSignal = z.infer<typeof insertSignalSchema>;
export type WatchlistItem = typeof watchlistTable.$inferSelect;
export type InsertWatchlist = z.infer<typeof insertWatchlistSchema>;
export type PriceAlert = typeof priceAlertsTable.$inferSelect;
export type InsertPriceAlert = z.infer<typeof insertPriceAlertSchema>;
export type TradeJournalEntry = typeof tradeJournalTable.$inferSelect;
export type InsertTradeJournal = z.infer<typeof insertTradeJournalSchema>;
