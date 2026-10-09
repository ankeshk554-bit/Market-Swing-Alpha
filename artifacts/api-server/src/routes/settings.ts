import { Router, type Request } from "express";
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { appSettingsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { shoonyaLogin, getShoonyaStatus } from "../lib/shoonya.js";
import { getNextAutoReconnectIST } from "../lib/scheduler.js";
import { refreshStaleStocks } from "../lib/dataRefresher.js";
import {
  authorizeFyers,
  disconnectFyers,
  getFyersAuthorizationUrl,
  getFyersStatus,
} from "../lib/fyers.js";

const router = Router();
const FYERS_CALLBACK_PATH = "/api/settings/fyers/callback";

function normalizeDomain(domain: string | undefined): string | null {
  const value = domain?.split(",")[0]?.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  return value || null;
}

function isLoopbackHost(host: string | undefined): boolean {
  const hostname = host?.replace(/^\[|\]$/g, "").split(":")[0]?.toLowerCase();
  return !hostname || hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0" || hostname === "::1";
}

function getFyersRedirectUri(req: Request): string {
  const configured = process.env.FYERS_REDIRECT_URI?.trim();
  if (configured) return configured;

  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const requestHost = forwardedHost || req.get("host");
  const isLocalRequest = isLoopbackHost(requestHost);
  const host = isLocalRequest
    ? normalizeDomain(process.env.REPLIT_DOMAINS) ??
      normalizeDomain(process.env.REPLIT_DEV_DOMAIN) ??
      requestHost
    : requestHost;
  if (!host) throw new Error("Unable to determine FYERS callback host");
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = isLocalRequest && host !== requestHost
    ? "https"
    : forwardedProto || (req.secure ? "https" : "http");
  return `${protocol}://${host}${FYERS_CALLBACK_PATH}`;
}

const SHOONYA_KEYS = [
  "SHOONYA_USER_ID",
  "SHOONYA_PASSWORD",
  "SHOONYA_VENDOR_CODE",
  "SHOONYA_APP_KEY",
  "SHOONYA_TOTP_KEY",
] as const;

const SENSITIVE_KEYS = new Set(["SHOONYA_PASSWORD", "SHOONYA_APP_KEY", "SHOONYA_TOTP_KEY"]);

// GET /api/settings/fyers — public connection state and the callback URL to register in FYERS.
router.get("/settings/fyers", (req, res) => {
  try {
    res.json({ status: getFyersStatus(), redirectUri: getFyersRedirectUri(req) });
  } catch (error) {
    req.log.warn({ error }, "Unable to determine FYERS settings");
    res.status(500).json({ error: "Unable to determine FYERS callback URL" });
  }
});

// GET /api/settings/fyers/authorize — begin FYERS OAuth login.
router.get("/settings/fyers/authorize", (req, res) => {
  try {
    const redirectUri = getFyersRedirectUri(req);
    const oauthState = crypto.randomBytes(32).toString("hex");
    res.cookie("fyers_oauth_state", oauthState, {
      signed: true,
      httpOnly: true,
      secure: redirectUri.startsWith("https://"),
      sameSite: "lax",
      path: FYERS_CALLBACK_PATH,
      maxAge: 5 * 60 * 1000,
    });
    res.redirect(getFyersAuthorizationUrl(redirectUri, oauthState));
  } catch (error) {
    req.log.warn({ error }, "Unable to start FYERS authorization");
    res.status(503).send("FYERS authorization is not configured. Check the Replit Secrets and callback URL.");
  }
});

// GET /api/settings/fyers/callback — validate OAuth state and exchange the one-time auth code.
router.get("/settings/fyers/callback", async (req, res) => {
  const callbackSecure = getFyersRedirectUri(req).startsWith("https://");
  const cookieOptions = {
    path: FYERS_CALLBACK_PATH,
    httpOnly: true,
    secure: callbackSecure,
    sameSite: "lax" as const,
  };
  const clearStateCookie = () => res.clearCookie("fyers_oauth_state", cookieOptions);
  const queryState = typeof req.query.state === "string" ? req.query.state : "";
  const cookieState = req.signedCookies?.fyers_oauth_state;
  const authCode = typeof req.query.auth_code === "string" ? req.query.auth_code : "";

  if (!cookieState || typeof cookieState !== "string" || queryState !== cookieState) {
    clearStateCookie();
    res.status(400).send("FYERS authorization state did not match. Start the connection again from Settings.");
    return;
  }
  clearStateCookie();

  if (!authCode) {
    res.redirect("/settings?fyers=error");
    return;
  }

  try {
    await authorizeFyers(authCode);
    res.redirect("/settings?fyers=connected");
  } catch (error) {
    req.log.warn("FYERS authorization exchange failed");
    res.redirect("/settings?fyers=error");
  }
});

router.delete("/settings/fyers", async (req, res) => {
  try {
    await disconnectFyers();
    res.json({ ok: true });
  } catch (error) {
    req.log.error({ error }, "Failed to disconnect FYERS");
    res.status(500).json({ error: "Failed to disconnect FYERS" });
  }
});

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
