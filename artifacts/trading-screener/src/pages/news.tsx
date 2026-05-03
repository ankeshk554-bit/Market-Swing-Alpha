import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer, RadialBarChart, RadialBar,
} from "recharts";
import {
  Newspaper, TrendingUp, TrendingDown, Minus, ExternalLink,
  Search, RefreshCw, Clock,
} from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/* ── Types ────────────────────────────────────────────────── */
interface Sentiment {
  score: number;
  label: "BULLISH" | "BEARISH" | "NEUTRAL";
  strength: "STRONG" | "MODERATE" | "WEAK";
  matchedBullish: string[];
  matchedBearish: string[];
}
interface Article {
  uuid: string; title: string; publisher: string;
  link: string; publishedAt: string;
  relatedTickers: string[]; sentiment: Sentiment;
  summary?: string;
}
interface Aggregate {
  overall: number; label: "BULLISH" | "BEARISH" | "NEUTRAL";
  bullishCount: number; bearishCount: number; neutralCount: number;
}
interface NewsData { articles: Article[]; aggregate: Aggregate; fetchedAt: string; symbol?: string }

/* ── Helpers ──────────────────────────────────────────────── */
function timeAgo(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function sentimentColor(label: string) {
  if (label === "BULLISH") return "text-emerald-400";
  if (label === "BEARISH") return "text-rose-400";
  return "text-slate-400";
}
function sentimentBorder(label: string) {
  if (label === "BULLISH") return "border-l-emerald-500";
  if (label === "BEARISH") return "border-l-rose-500";
  return "border-l-slate-600";
}
function sentimentBadge(label: string, strength: string) {
  const base = "text-xs font-semibold px-2 py-0.5 rounded-full border";
  if (label === "BULLISH") return `${base} bg-emerald-950/60 text-emerald-400 border-emerald-500/30`;
  if (label === "BEARISH") return `${base} bg-rose-950/60 text-rose-400 border-rose-500/30`;
  return `${base} bg-slate-800/60 text-slate-400 border-slate-600/30`;
}

function SentimentGauge({ score, label }: { score: number; label: string }) {
  const abs = Math.min(100, Math.abs(score));
  const pct = ((score + 100) / 200) * 100;
  const gaugeColor = label === "BULLISH" ? "#10b981" : label === "BEARISH" ? "#f43f5e" : "#64748b";
  return (
    <div className="flex flex-col items-center justify-center py-2">
      <div className="relative">
        <svg width={120} height={70} viewBox="0 0 120 70">
          {/* background arc */}
          <path d="M 10 65 A 50 50 0 0 1 110 65" fill="none" stroke="#1e293b" strokeWidth={10} strokeLinecap="round" />
          {/* foreground arc */}
          <path
            d="M 10 65 A 50 50 0 0 1 110 65"
            fill="none"
            stroke={gaugeColor}
            strokeWidth={10}
            strokeLinecap="round"
            strokeDasharray={`${(pct / 100) * 157} 157`}
            opacity={0.85}
          />
          {/* needle */}
          <line
            x1="60" y1="65"
            x2={60 + 40 * Math.cos(Math.PI * (1 - pct / 100))}
            y2={65 - 40 * Math.sin(Math.PI * (1 - pct / 100))}
            stroke="#e2e8f0" strokeWidth={2} strokeLinecap="round"
          />
          <circle cx="60" cy="65" r="4" fill="#e2e8f0" />
        </svg>
      </div>
      <div className={`text-2xl font-bold mt-1 ${sentimentColor(label)}`}>
        {score > 0 ? "+" : ""}{score.toFixed(0)}
      </div>
      <div className="text-xs text-muted-foreground">Sentiment Score</div>
    </div>
  );
}

function ArticleCard({ article }: { article: Article }) {
  const s = article.sentiment;
  const Icon = s.label === "BULLISH" ? TrendingUp : s.label === "BEARISH" ? TrendingDown : Minus;
  return (
    <a href={article.link} target="_blank" rel="noopener noreferrer"
      className={`block group border-l-4 ${sentimentBorder(s.label)} bg-card hover:bg-muted/40 rounded-r-lg p-3 transition-colors`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium leading-snug group-hover:text-primary transition-colors line-clamp-2">
            {article.title}
          </p>
          {article.summary && article.summary.trim() !== article.title.trim() && (
            <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
              {article.summary}
            </p>
          )}
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <span className="text-xs text-muted-foreground">{article.publisher}</span>
            <span className="text-muted-foreground/40 text-xs">·</span>
            <span className="text-xs text-muted-foreground flex items-center gap-0.5">
              <Clock className="h-3 w-3" />{timeAgo(article.publishedAt)}
            </span>
            {article.relatedTickers.slice(0, 3).map((t, i) => (
              <Badge key={`${t}-${i}`} variant="outline" className="text-xs py-0 h-4 px-1">{t}</Badge>
            ))}
          </div>
          {(s.matchedBullish.length > 0 || s.matchedBearish.length > 0) && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {s.matchedBullish.slice(0, 3).map(kw => (
                <span key={kw} className="text-[10px] bg-emerald-950/50 text-emerald-400 border border-emerald-500/20 rounded px-1 py-0.5">{kw}</span>
              ))}
              {s.matchedBearish.slice(0, 3).map(kw => (
                <span key={kw} className="text-[10px] bg-rose-950/50 text-rose-400 border border-rose-500/20 rounded px-1 py-0.5">{kw}</span>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className={sentimentBadge(s.label, s.strength)}>
            {s.strength === "STRONG" ? "⚡ " : ""}{s.label}
          </span>
          <span className={`text-sm font-bold font-mono ${sentimentColor(s.label)}`}>
            {s.score > 0 ? "+" : ""}{s.score.toFixed(0)}
          </span>
          <ExternalLink className="h-3 w-3 text-muted-foreground/40 group-hover:text-muted-foreground transition-colors" />
        </div>
      </div>
    </a>
  );
}

/* ── Main Component ───────────────────────────────────────── */
export default function News() {
  const [searchSymbol, setSearchSymbol] = useState("");
  const [activeSymbol, setActiveSymbol] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | "BULLISH" | "BEARISH" | "NEUTRAL">("ALL");

  const marketQuery = useQuery<NewsData>({
    queryKey: ["news-market"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/news`); if (!r.ok) throw new Error(); return r.json(); },
    refetchInterval: 15 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
  });

  const stockQuery = useQuery<NewsData>({
    queryKey: ["news-stock", activeSymbol],
    queryFn: async () => { const r = await fetch(`${BASE}/api/news/${activeSymbol}`); if (!r.ok) throw new Error(); return r.json(); },
    enabled: !!activeSymbol,
    refetchInterval: 15 * 60 * 1000,
  });

  const data = activeSymbol ? stockQuery.data : marketQuery.data;
  const isLoading = activeSymbol ? stockQuery.isLoading : marketQuery.isLoading;
  const agg = data?.aggregate;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = searchSymbol.trim().toUpperCase();
    if (sym) { setActiveSymbol(sym); setFilter("ALL"); }
  };

  const filtered = (data?.articles ?? []).filter(a =>
    filter === "ALL" || a.sentiment.label === filter
  );

  const pieData = agg ? [
    { name: "Bullish", value: agg.bullishCount, color: "#10b981" },
    { name: "Neutral", value: agg.neutralCount, color: "#64748b" },
    { name: "Bearish", value: agg.bearishCount, color: "#f43f5e" },
  ].filter(d => d.value > 0) : [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <Newspaper className="h-7 w-7 text-primary" />
            {activeSymbol ? `${activeSymbol} News` : "Market News & Sentiment"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {activeSymbol
              ? `Latest headlines for ${activeSymbol} with AI-powered sentiment scoring`
              : "Real-time Indian market news scored for bullish/bearish sentiment"}
          </p>
        </div>
        <div className="flex gap-2">
          <form onSubmit={handleSearch} className="flex gap-2">
            <Input
              placeholder="Search symbol (e.g. TCS)"
              value={searchSymbol}
              onChange={e => setSearchSymbol(e.target.value)}
              className="w-40 h-9 text-sm"
            />
            <Button type="submit" size="sm" className="h-9">
              <Search className="h-3.5 w-3.5 mr-1" /> Search
            </Button>
          </form>
          {activeSymbol && (
            <Button variant="outline" size="sm" className="h-9"
              onClick={() => { setActiveSymbol(null); setSearchSymbol(""); setFilter("ALL"); }}>
              ← Market
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-9"
            onClick={() => { marketQuery.refetch(); stockQuery.refetch(); }}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Sentiment Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Gauge */}
        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm">Overall Sentiment</CardTitle>
            <CardDescription className="text-xs">
              {isLoading ? "Loading…" : `${data?.articles.length ?? 0} articles analysed`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-32" /> : agg ? (
              <>
                <SentimentGauge score={agg.overall} label={agg.label} />
                <div className={`text-center text-sm font-bold mt-1 ${sentimentColor(agg.label)}`}>
                  {agg.label}
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>

        {/* Breakdown donut */}
        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm">Sentiment Breakdown</CardTitle>
            <CardDescription className="text-xs">Distribution across headlines</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-32" /> : agg && pieData.length > 0 ? (
              <div className="flex items-center gap-4">
                <ResponsiveContainer width={100} height={110}>
                  <PieChart>
                    <Pie data={pieData} dataKey="value" cx="50%" cy="50%" innerRadius={28} outerRadius={45} paddingAngle={3}>
                      {pieData.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
                    </Pie>
                    <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="space-y-2 flex-1">
                  {[
                    { label: "Bullish", count: agg.bullishCount, color: "bg-emerald-500" },
                    { label: "Neutral", count: agg.neutralCount, color: "bg-slate-500" },
                    { label: "Bearish", count: agg.bearishCount, color: "bg-rose-500" },
                  ].map(item => (
                    <div key={item.label} className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <div className={`h-2 w-2 rounded-full ${item.color}`} />
                        <span className="text-muted-foreground">{item.label}</span>
                      </div>
                      <span className="font-semibold">{item.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : <div className="h-32 flex items-center justify-center text-muted-foreground text-xs">No data</div>}
          </CardContent>
        </Card>

        {/* Quick stats */}
        <Card>
          <CardHeader className="pb-0">
            <CardTitle className="text-sm">Signal Summary</CardTitle>
            <CardDescription className="text-xs">Sentiment-based trading signal</CardDescription>
          </CardHeader>
          <CardContent className="pt-3 space-y-3">
            {isLoading ? <Skeleton className="h-32" /> : agg ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Market Mood</span>
                  <span className={`font-bold text-sm ${sentimentColor(agg.label)}`}>{agg.label}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Bull/Bear Ratio</span>
                  <span className="font-mono text-sm">{agg.bearishCount > 0 ? (agg.bullishCount / agg.bearishCount).toFixed(1) : "∞"}:1</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Consensus</span>
                  <span className="text-sm font-medium">
                    {agg.overall >= 40 ? "Strong Buy" :
                     agg.overall >= 15 ? "Buy" :
                     agg.overall >= -15 ? "Hold" :
                     agg.overall >= -40 ? "Caution" : "Sell"}
                  </span>
                </div>
                {data?.fetchedAt && (
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">Updated</span>
                    <span className="text-xs text-muted-foreground">{timeAgo(data.fetchedAt)}</span>
                  </div>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Filter + Feed */}
      <div>
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="text-sm text-muted-foreground">Filter:</span>
          {(["ALL", "BULLISH", "BEARISH", "NEUTRAL"] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                filter === f
                  ? f === "BULLISH" ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                  : f === "BEARISH" ? "bg-rose-500/20 text-rose-400 border-rose-500/40"
                  : f === "NEUTRAL" ? "bg-slate-500/20 text-slate-400 border-slate-500/40"
                  : "bg-primary/20 text-primary border-primary/40"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground"
              }`}>
              {f} {f !== "ALL" && agg ? `(${f === "BULLISH" ? agg.bullishCount : f === "BEARISH" ? agg.bearishCount : agg.neutralCount})` : ""}
            </button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">{filtered.length} articles</span>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-20" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground text-sm flex flex-col items-center gap-3">
            <Newspaper className="h-10 w-10 text-muted-foreground/30" />
            <p>No {filter !== "ALL" ? filter.toLowerCase() + " " : ""}articles found.</p>
            {activeSymbol && <p className="text-xs">Try a different symbol or check back later.</p>}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map(article => (
              <ArticleCard key={article.uuid} article={article} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
