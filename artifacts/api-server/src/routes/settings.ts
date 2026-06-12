import { Router } from "express";
import { db } from "@workspace/db";
import { appSettingsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { shoonyaLogin, getShoonyaStatus } from "../lib/shoonya.js";
import { getNextAutoReconnectIST } from "../lib/scheduler.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";

const router = Router();

const SHOONYA_KEYS = [
  "SHOONYA_USER_ID",
  "SHOONYA_PASSWORD",
  "SHOONYA_VENDOR_CODE",
  "SHOONYA_APP_KEY",
  "SHOONYA_TOTP_KEY",
] as const;

const SENSITIVE_KEYS = new Set(["SHOONYA_PASSWORD", "SHOONYA_APP_KEY", "SHOONYA_TOTP_KEY"]);

function mask(key: string, value: string): string {
  if (!SENSITIVE_KEYS.has(key)) return value;
  if (value.length <= 4) return "****";
  return value.slice(0, 2) + "*".repeat(value.length - 4) + value.slice(-2);
}

// GET /api/settings/shoonya — return current config (masked) + connection status
router.get("/settings/shoonya", async (req, res) => {
  refreshStaleStocks().catch(() => {});
  try {
    const rows = await db
      .select()
      .from(appSettingsTable)
      .where(eq(appSettingsTable.key, "SHOONYA_USER_ID"))
      .then(() =>
        db
          .select({ key: appSettingsTable.key, value: appSettingsTable.value })
          .from(appSettingsTable)
      );

    const stored: Record<string, string> = {};
    for (const row of rows) {
      if ((SHOONYA_KEYS as readonly string[]).includes(row.key)) {
        stored[row.key] = row.value;
      }
    }

    // Merge with env vars (env takes precedence for display)
    const config: Record<string, { value: string; masked: string; source: "db" | "env" | "none" }> = {};
    for (const key of SHOONYA_KEYS) {
      const envVal = process.env[key];
      const dbVal = stored[key];
      if (envVal) {
        config[key] = { value: "", masked: mask(key, envVal), source: "env" };
      } else if (dbVal) {
        config[key] = { value: "", masked: mask(key, dbVal), source: "db" };
      } else {
        config[key] = { value: "", masked: "", source: "none" };
      }
    }

    const status = getShoonyaStatus();
    const nextAutoReconnect = status.connected ? null : getNextAutoReconnectIST();
    res.json({ config, status, nextAutoReconnect });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch settings");
    res.status(500).json({ error: "Failed to fetch settings" });
  }
});

const saveSchema = z.object({
  SHOONYA_USER_ID:    z.string().min(1),
  SHOONYA_PASSWORD:   z.string().min(1),
  SHOONYA_VENDOR_CODE: z.string().min(1),
  SHOONYA_APP_KEY:    z.string().min(1),
  SHOONYA_TOTP_KEY:   z.string().min(1),
});

// POST /api/settings/shoonya — save credentials and attempt login
router.post("/settings/shoonya", async (req, res) => {
  const parsed = saveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "All 5 fields are required", details: parsed.error.issues });
    return;
  }

  const creds = parsed.data;

  try {
    // Upsert all 5 keys
    for (const [key, value] of Object.entries(creds)) {
      await db
        .insert(appSettingsTable)
        .values({ key, value })
        .onConflictDoUpdate({
          target: appSettingsTable.key,
          set: { value, updatedAt: new Date() },
        });
    }

    // Store in process.env so the running process picks them up without restart
    for (const [key, value] of Object.entries(creds)) {
      process.env[key] = value;
    }

    // Attempt Shoonya login with new credentials
    const result = await shoonyaLogin();
    const status = getShoonyaStatus();

    if (result.ok) {
      req.log.info("Shoonya credentials saved and login successful");
      res.json({ ok: true, message: "Credentials saved. Login successful!", status });
    } else {
      req.log.warn({ error: result.error }, "Shoonya credentials saved but login failed");
      res.json({ ok: false, message: `Credentials saved but login failed: ${result.error}`, status });
    }
  } catch (err) {
    req.log.error({ err }, "Failed to save settings");
    res.status(500).json({ error: "Failed to save credentials" });
  }
});

export default router;
