import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  CheckCircle2, XCircle, Loader2, Eye, EyeOff, Wifi, WifiOff, RefreshCw, Settings2,
  KeyRound, ShieldCheck, AlertTriangle, ServerCrash, Clock, RotateCcw,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { toast } from "sonner";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface CredConfig {
  masked: string;
  source: "db" | "env" | "none";
}

interface ShoonyaStatus {
  connected: boolean;
  wsReady: boolean;
  userId: string | null;
  connectedAt: string | null;
  error: string | null;
}

interface SettingsResponse {
  config: Record<string, CredConfig>;
  status: ShoonyaStatus;
  nextAutoReconnect: string | null;
}

interface FyersSettingsResponse {
  redirectUri: string;
  status: {
    configured: boolean;
    authorized: boolean;
    connected: boolean;
    wsReady: boolean;
    connectedAt: number | null;
    error: string | null;
  };
}

interface SaveResponse {
  ok: boolean;
  message: string;
  status: ShoonyaStatus;
}

// ─── Error classifier ─────────────────────────────────────────────────────────

function classifyError(err: string | null): {
  kind: "broker_down" | "timeout" | "bad_creds" | "missing" | "other" | null;
  title: string;
  detail: string;
} {
  if (!err) return { kind: null, title: "", detail: "" };
  if (err.startsWith("broker_server_down")) {
    const code = err.split("_").pop() ?? "502";
    return {
      kind: "broker_down",
      title: `Shoonya API server is unavailable (HTTP ${code})`,
      detail:
        "This is a problem on Shoonya's end — not your credentials. It typically happens when markets are closed (weekends / holidays), when the API is under maintenance, or during peak login times just before market open (9:00–9:15 AM IST). Your saved credentials are correct. Try reconnecting after market hours or retry closer to 9:15 AM IST on a trading day.",
    };
  }
  if (err === "broker_timeout") {
    return {
      kind: "timeout",
      title: "Connection timed out",
      detail:
        "The request to Shoonya's API timed out after 12 seconds. This can happen during heavy server load around market open. Try again in a few minutes.",
    };
  }
  if (err === "credentials_missing") {
    return { kind: "missing", title: "Credentials not configured", detail: "Enter all 5 fields below and click Save & Connect." };
  }
  if (err.toLowerCase().includes("invalid") || err.toLowerCase().includes("wrong") || err.toLowerCase().includes("incorrect")) {
    return {
      kind: "bad_creds",
      title: "Invalid credentials",
      detail: "One or more credentials are incorrect. Double-check your User ID, Password, Vendor Code, App Key, and TOTP Secret.",
    };
  }
  return { kind: "other", title: "Login failed", detail: err };
}

const FIELDS = [
  {
    key: "SHOONYA_USER_ID",
    label: "User ID",
    placeholder: "e.g. FA12345",
    sensitive: false,
    hint: "Your Shoonya / Finvasia login User ID",
  },
  {
    key: "SHOONYA_PASSWORD",
    label: "Password",
    placeholder: "Your login password",
    sensitive: true,
    hint: "Your Shoonya account password",
  },
  {
    key: "SHOONYA_VENDOR_CODE",
    label: "Vendor Code",
    placeholder: "e.g. FA12345_U",
    sensitive: false,
    hint: "From Shoonya API developer portal — usually UserID_U",
  },
  {
    key: "SHOONYA_APP_KEY",
    label: "App Key",
    placeholder: "API key from developer portal",
    sensitive: true,
    hint: "API App Key from the Shoonya developer portal",
  },
  {
    key: "SHOONYA_TOTP_KEY",
    label: "TOTP Secret Key",
    placeholder: "Base32 secret (not the 6-digit code)",
    sensitive: true,
    hint: "The base32 secret from when you set up your authenticator app — NOT the 6-digit OTP",
  },
] as const;

function SourceBadge({ source }: { source: "db" | "env" | "none" }) {
  if (source === "env") return <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 bg-blue-500/20 text-blue-300 border-blue-500/30">env var</Badge>;
  if (source === "db")  return <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 bg-emerald-500/20 text-emerald-300 border-emerald-500/30">saved</Badge>;
  return <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 bg-muted text-muted-foreground">not set</Badge>;
}

export default function Settings() {
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({
    SHOONYA_USER_ID: "",
    SHOONYA_PASSWORD: "",
    SHOONYA_VENDOR_CODE: "",
    SHOONYA_APP_KEY: "",
    SHOONYA_TOTP_KEY: "",
  });
  const [visible, setVisible] = useState<Record<string, boolean>>({});

  const fyersQuery = useQuery<FyersSettingsResponse>({
    queryKey: ["settings-fyers"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/settings/fyers`);
      if (!r.ok) throw new Error("Failed to load FYERS settings");
      return r.json();
    },
    refetchInterval: 10_000,
    staleTime: 5_000,
  });

  const { data, isLoading, refetch } = useQuery<SettingsResponse>({
    queryKey: ["settings-shoonya"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/settings/shoonya`);
      if (!r.ok) throw new Error("Failed to load settings");
      return r.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const retry = useMutation<{ ok: boolean; error?: string }, Error>({
    mutationFn: async () => {
      const r = await fetch(`${BASE}/api/live/connect`, { method: "POST" });
      if (!r.ok) throw new Error("Request failed");
      return r.json();
    },
    onSuccess: (result) => {
      if (result.ok) {
        toast.success("Connected to Shoonya!");
      } else {
        toast.error("Retry failed — broker may still be down");
      }
      qc.invalidateQueries({ queryKey: ["settings-shoonya"] });
      qc.invalidateQueries({ queryKey: ["shoonya-status"] });
    },
    onError: () => toast.error("Retry request failed"),
  });

  const save = useMutation<SaveResponse, Error, Record<string, string>>({
    mutationFn: async (body) => {
      const r = await fetch(`${BASE}/api/settings/shoonya`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const err = await r.json();
        throw new Error(err.error ?? "Save failed");
      }
      return r.json();
    },
    onSuccess: (result) => {
      if (result.ok) {
        toast.success(result.message);
      } else {
        toast.error(result.message);
      }
      qc.invalidateQueries({ queryKey: ["settings-shoonya"] });
      qc.invalidateQueries({ queryKey: ["shoonya-status"] });
      // Clear the form
      setForm({ SHOONYA_USER_ID: "", SHOONYA_PASSWORD: "", SHOONYA_VENDOR_CODE: "", SHOONYA_APP_KEY: "", SHOONYA_TOTP_KEY: "" });
    },
    onError: (err) => toast.error(err.message),
  });

  const disconnectFyers = useMutation({
    mutationFn: async () => {
      const r = await fetch(`${BASE}/api/settings/fyers`, { method: "DELETE" });
      if (!r.ok) throw new Error("Failed to disconnect FYERS");
      return r.json();
    },
    onSuccess: () => {
      toast.success("FYERS disconnected");
      qc.invalidateQueries({ queryKey: ["settings-fyers"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const missing = FIELDS.filter(f => !form[f.key]?.trim());
    if (missing.length > 0) {
      toast.error(`Please fill in: ${missing.map(f => f.label).join(", ")}`);
      return;
    }
    const trimmed: Record<string, string> = {};
    for (const [k, v] of Object.entries(form)) trimmed[k] = v.trim();
    save.mutate(trimmed);
  };

  const status = data?.status;
  const config = data?.config ?? {};
  const allConfigured = FIELDS.every(f => config[f.key]?.source !== "none");
  const errInfo = classifyError(status?.error ?? null);
  const nextAutoReconnect = data?.nextAutoReconnect ?? null;

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Settings2 className="h-6 w-6" /> Settings
        </h1>
        <p className="text-muted-foreground mt-1">
          Manage live market data and your Shoonya / Finvasia trading connection.
        </p>
      </div>

      <Card className={`border ${
        fyersQuery.data?.status.connected
          ? "border-emerald-500/30 bg-emerald-950/20"
          : "border-border"
      }`}>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            {fyersQuery.data?.status.connected
              ? <><Wifi className="h-4 w-4 text-emerald-400" /><span className="text-emerald-300">FYERS live market data connected</span></>
              : <><WifiOff className="h-4 w-4 text-muted-foreground" /><span>FYERS live market data</span></>
            }
            <Badge
              variant="secondary"
              className={`ml-auto ${fyersQuery.data?.status.connected ? "bg-emerald-500/15 text-emerald-300" : ""}`}
            >
              {fyersQuery.data?.status.connected
                ? "Live"
                : fyersQuery.data?.status.authorized
                ? "Authorized · connecting"
                : fyersQuery.data?.status.configured
                ? "Ready to connect"
                : "Credentials missing"}
            </Badge>
          </CardTitle>
          <CardDescription>
            Connect your FYERS account to stream live NSE quotes. This is market-data access only; order placement remains with Shoonya.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0 space-y-4">
          <div className="rounded-md border bg-muted/20 p-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              Register this callback URL in your FYERS API app before authorizing:
            </p>
            <code className="block break-all rounded bg-background px-2 py-1.5 text-xs">
              {fyersQuery.data?.redirectUri ?? "Loading callback URL…"}
            </code>
            <p className="text-xs text-muted-foreground">
              FYERS market-data APIs and the live data stream do not require a static IP. FYERS requires one only for order placement.
            </p>
          </div>

          {fyersQuery.data?.status.connectedAt && (
            <p className="text-xs text-muted-foreground">
              Live stream connected since{" "}
              {new Date(fyersQuery.data.status.connectedAt).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          )}
          {fyersQuery.data?.status.error && (
            <Alert className="border-amber-500/30 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <AlertTitle className="text-amber-300 text-sm">
                {fyersQuery.data.status.error === "token_expired"
                  ? "FYERS authorization expired"
                  : "FYERS connection needs attention"}
              </AlertTitle>
              <AlertDescription className="text-xs text-muted-foreground">
                Reconnect your FYERS account to resume live market updates.
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={() => window.location.assign(`${BASE}/api/settings/fyers/authorize`)}
              disabled={!fyersQuery.data?.status.configured || disconnectFyers.isPending}
              className="gap-2"
            >
              {fyersQuery.data?.status.connected ? "Reconnect FYERS" : "Connect FYERS"}
            </Button>
            {fyersQuery.data?.status.authorized && (
              <Button
                variant="outline"
                onClick={() => disconnectFyers.mutate()}
                disabled={disconnectFyers.isPending}
              >
                {disconnectFyers.isPending ? "Disconnecting…" : "Disconnect"}
              </Button>
            )}
            {!fyersQuery.data?.status.configured && (
              <span className="text-xs text-muted-foreground">
                Add FYERS_APP_ID and FYERS_APP_SECRET in Replit Secrets.
              </span>
            )}
            {fyersQuery.isError && (
              <span className="text-xs text-rose-400">Could not load FYERS connection status.</span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Connection status card */}
      <Card className={`border ${
        status?.connected           ? "border-emerald-500/30 bg-emerald-950/20"
        : errInfo.kind === "broker_down" || errInfo.kind === "timeout"
                                    ? "border-amber-500/30 bg-amber-950/20"
        : allConfigured             ? "border-amber-500/30 bg-amber-950/20"
        :                             "border-border"
      }`}>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            {status?.connected
              ? <><Wifi className="h-4 w-4 text-emerald-400" /><span className="text-emerald-300">Connected to Shoonya</span></>
              : errInfo.kind === "broker_down"
              ? <><ServerCrash className="h-4 w-4 text-amber-400" /><span className="text-amber-300">Shoonya API server down</span></>
              : errInfo.kind === "timeout"
              ? <><Clock className="h-4 w-4 text-amber-400" /><span className="text-amber-300">Connection timed out</span></>
              : allConfigured
              ? <><WifiOff className="h-4 w-4 text-amber-400" /><span className="text-amber-300">Configured — not connected</span></>
              : <><WifiOff className="h-4 w-4 text-muted-foreground" /><span className="text-muted-foreground">Not configured</span></>
            }
            <Button
              variant="ghost" size="icon"
              className="ml-auto h-6 w-6"
              onClick={() => refetch()}
              disabled={isLoading}
            >
              <RefreshCw className={`h-3 w-3 ${isLoading ? "animate-spin" : ""}`} />
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0 space-y-3">
          {status?.connected && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                Logged in as <span className="font-mono text-foreground">{status.userId}</span>
              </p>
              {status.connectedAt && (
                <p className="text-xs text-muted-foreground">
                  Since {new Date(status.connectedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                </p>
              )}
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                WebSocket:
                {status.wsReady
                  ? <span className="text-emerald-400 flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />Ready</span>
                  : <span className="text-amber-400 flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Not ready</span>
                }
              </div>
            </div>
          )}

          {/* Structured error for broker_down / timeout */}
          {!status?.connected && (errInfo.kind === "broker_down" || errInfo.kind === "timeout") && (
            <div className="space-y-3">
              <Alert className="border-amber-500/30 bg-amber-500/10">
                <ServerCrash className="h-4 w-4 text-amber-400" />
                <AlertTitle className="text-amber-300 text-sm">{errInfo.title}</AlertTitle>
                <AlertDescription className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  {errInfo.detail}
                </AlertDescription>
              </Alert>

              {/* Auto-reconnect schedule */}
              {nextAutoReconnect && (
                <div className="flex items-center gap-2 rounded-md border border-blue-500/20 bg-blue-500/10 px-3 py-2">
                  <Clock className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                  <p className="text-xs text-blue-300">
                    Auto-reconnect scheduled for{" "}
                    <span className="font-semibold text-blue-200">{nextAutoReconnect}</span>
                    {" "}— the app will log in automatically when markets open.
                  </p>
                </div>
              )}

              {allConfigured && (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2 border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                  onClick={() => retry.mutate()}
                  disabled={retry.isPending}
                >
                  {retry.isPending
                    ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Retrying…</>
                    : <><RotateCcw className="h-3.5 w-3.5" /> Retry Now</>
                  }
                </Button>
              )}
            </div>
          )}

          {/* Bad credentials */}
          {!status?.connected && errInfo.kind === "bad_creds" && (
            <Alert variant="destructive" className="border-rose-500/30">
              <XCircle className="h-4 w-4" />
              <AlertTitle className="text-sm">{errInfo.title}</AlertTitle>
              <AlertDescription className="text-xs mt-1">{errInfo.detail}</AlertDescription>
            </Alert>
          )}

          {/* Other errors */}
          {!status?.connected && errInfo.kind === "other" && (
            <p className="text-xs text-rose-400 flex items-center gap-1.5">
              <XCircle className="h-3 w-3 shrink-0" />{errInfo.detail}
            </p>
          )}

          {!status?.connected && !status?.error && !allConfigured && (
            <p className="text-xs text-muted-foreground">
              Enter your credentials below to enable live data, positions, and order placement.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Credentials form */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <KeyRound className="h-4 w-4" /> Shoonya API Credentials
          </CardTitle>
          <CardDescription>
            Get your API credentials from{" "}
            <a href="https://shoonya.com/developer" target="_blank" rel="noopener noreferrer" className="underline text-primary hover:text-primary/80">
              shoonya.com/developer
            </a>
            . Credentials are stored encrypted in your database.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Current values summary */}
          {data && (
            <div className="mb-5 rounded-lg border bg-muted/30 p-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2.5">Current Configuration</p>
              <div className="space-y-1.5">
                {FIELDS.map(f => (
                  <div key={f.key} className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{f.label}</span>
                    <div className="flex items-center gap-1.5">
                      {config[f.key]?.source !== "none" && (
                        <span className="text-xs font-mono text-foreground/70">{config[f.key]?.masked}</span>
                      )}
                      <SourceBadge source={config[f.key]?.source ?? "none"} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <Separator className="mb-5" />

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Fill in all fields below to update your credentials. Leave blank to keep existing values.
            </div>

            {FIELDS.map(f => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={f.key} className="text-sm">{f.label}</Label>
                <div className="relative">
                  <Input
                    id={f.key}
                    type={f.sensitive && !visible[f.key] ? "password" : "text"}
                    placeholder={
                      config[f.key]?.source !== "none"
                        ? `Current: ${config[f.key]?.masked} (leave blank to keep)`
                        : f.placeholder
                    }
                    value={form[f.key]}
                    onChange={e => setForm(prev => ({ ...prev, [f.key]: e.target.value }))}
                    className="pr-8 font-mono text-sm"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  {f.sensitive && (
                    <button
                      type="button"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() => setVisible(v => ({ ...v, [f.key]: !v[f.key] }))}
                    >
                      {visible[f.key] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">{f.hint}</p>
              </div>
            ))}

            <div className="pt-2 flex items-center gap-3">
              <Button type="submit" disabled={save.isPending} className="gap-2">
                {save.isPending
                  ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving & Connecting…</>
                  : <><CheckCircle2 className="h-4 w-4" /> Save & Connect</>
                }
              </Button>
              {save.isSuccess && (
                <span className={`text-xs flex items-center gap-1 ${save.data?.ok ? "text-emerald-400" : "text-amber-400"}`}>
                  {save.data?.ok
                    ? <><CheckCircle2 className="h-3.5 w-3.5" /> Connected!</>
                    : <><AlertTriangle className="h-3.5 w-3.5" /> Saved but login failed</>
                  }
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Help */}
      <Card className="border-dashed">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-muted-foreground">Where to find each credential</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground space-y-2">
          <p><span className="font-semibold text-foreground">User ID & Password</span> — your regular Shoonya login credentials</p>
          <p><span className="font-semibold text-foreground">Vendor Code</span> — shown in the API portal after activating API access, usually your UserID followed by <code className="bg-muted px-1 rounded">_U</code></p>
          <p><span className="font-semibold text-foreground">App Key</span> — generated in the Shoonya developer portal when you create an app</p>
          <p><span className="font-semibold text-foreground">TOTP Secret</span> — the base32 key shown when you first enable 2FA (scan it with Google Authenticator or Authy and save the secret). This is <em>not</em> the 6-digit code — it's the underlying 32-character key used to generate it.</p>
        </CardContent>
      </Card>
    </div>
  );
}
