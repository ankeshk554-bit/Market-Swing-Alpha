import React, { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, TrendingUp, Star, Loader2, ExternalLink } from "lucide-react";
import { useLocation } from "wouter";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

interface SearchResult {
  symbol: string;
  name: string;
  sector?: string;
  exchange: string;
  inUniverse: boolean;
}

interface SearchResponse {
  results: SearchResult[];
  source: string;
  query: string;
}

export function UniversalSearch() {
  const [, navigate] = useLocation();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const debouncedQuery = useDebounce(query, 200);

  const { data, isFetching } = useQuery<SearchResponse>({
    queryKey: ["search", debouncedQuery],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/search?q=${encodeURIComponent(debouncedQuery)}&limit=12`);
      if (!r.ok) throw new Error("Search failed");
      return r.json();
    },
    enabled: debouncedQuery.length >= 1,
    staleTime: 10_000,
  });

  function handleSelect(symbol: string) {
    setQuery("");
    setOpen(false);
    navigate(`/stocks/${symbol}`);
  }

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const results = data?.results ?? [];

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          placeholder="Search stocks…"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => query && setOpen(true)}
          onKeyDown={e => {
            if (e.key === "Escape") { setOpen(false); setQuery(""); }
            if (e.key === "Enter" && results.length > 0) handleSelect(results[0].symbol);
          }}
          className="w-full h-8 pl-8 pr-3 text-xs bg-muted/50 border border-border/50 rounded-md focus:outline-none focus:ring-1 focus:ring-primary/50 focus:border-primary/50 placeholder:text-muted-foreground/60"
        />
        {isFetching && (
          <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3 w-3 animate-spin text-muted-foreground" />
        )}
      </div>

      {open && query && (results.length > 0 || isFetching) && (
        <div className="absolute z-50 mt-1 w-full bg-popover border border-border rounded-md shadow-lg overflow-hidden">
          {isFetching && !results.length ? (
            <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Searching…
            </div>
          ) : (
            <ul className="max-h-72 overflow-y-auto">
              {results.map((r, i) => (
                <li key={`${r.symbol}-${i}`}>
                  <button
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-muted/60 transition-colors text-left"
                    onClick={() => handleSelect(r.symbol)}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-sm text-foreground">{r.symbol}</span>
                        {r.inUniverse && (
                          <Star className="h-2.5 w-2.5 text-amber-400 fill-amber-400" />
                        )}
                        <span className="text-[9px] text-muted-foreground/60 border border-border/50 rounded px-1">{r.exchange}</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">{r.name}</div>
                    </div>
                    {r.sector && (
                      <span className="text-[9px] text-muted-foreground/60 shrink-0">{r.sector}</span>
                    )}
                  </button>
                </li>
              ))}
              {/* Always show direct NSE lookup at the bottom */}
              <li className="border-t border-border/30">
                <button
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted/60 transition-colors text-left"
                  onClick={() => handleSelect(query.toUpperCase())}
                >
                  <ExternalLink className="h-3 w-3 text-sky-400 shrink-0" />
                  <span className="text-[10px] text-muted-foreground">
                    View <span className="font-mono font-semibold text-sky-300">{query.toUpperCase()}</span> on NSE directly
                  </span>
                </button>
              </li>
              {data?.source === "local+shoonya" && results.length > 0 && (
                <li className="px-3 py-1.5 text-[9px] text-muted-foreground/50 border-t border-border/30 flex items-center gap-1">
                  <TrendingUp className="h-2.5 w-2.5" />
                  Live broker search active
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      {open && query && !isFetching && results.length === 0 && (
        <div className="absolute z-50 mt-1 w-full bg-popover border border-border rounded-md shadow-lg overflow-hidden">
          <p className="px-3 py-2 text-[11px] text-muted-foreground border-b border-border/30">
            No results for "{query}" in screener universe
          </p>
          <button
            className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-muted/60 transition-colors text-left"
            onClick={() => handleSelect(query.toUpperCase())}
          >
            <ExternalLink className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <div>
              <div className="text-sm font-mono font-semibold text-foreground">{query.toUpperCase()}</div>
              <div className="text-[10px] text-muted-foreground">View on NSE directly — works for any listed stock</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
