import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Layout } from "@/components/layout";
import NotFound from "@/pages/not-found";

import Home from "@/pages/home";
import Signals from "@/pages/signals";
import Screener from "@/pages/screener";
import Stocks from "@/pages/stocks";
import StockDetail from "@/pages/stock-detail";
import Watchlist from "@/pages/watchlist";
import Alerts from "@/pages/alerts";
import Backtest from "@/pages/backtest";
import Portfolio from "@/pages/portfolio";
import Leaderboard from "@/pages/leaderboard";
import News from "@/pages/news";
import Journal from "@/pages/journal";
import Positions from "@/pages/positions";
import Orders from "@/pages/orders";
import Settings from "@/pages/settings";
import AutoTrade from "@/pages/autotrade";
import HeatMap from "@/pages/heatmap";
import OptionsChain from "@/pages/options";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  },
});

function Router() {
  return (
    <Layout>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/signals" component={Signals} />
        <Route path="/screener" component={Screener} />
        <Route path="/stocks" component={Stocks} />
        <Route path="/stocks/:symbol" component={StockDetail} />
        <Route path="/watchlist" component={Watchlist} />
        <Route path="/alerts" component={Alerts} />
        <Route path="/backtest" component={Backtest} />
        <Route path="/portfolio" component={Portfolio} />
        <Route path="/leaderboard" component={Leaderboard} />
        <Route path="/news" component={News} />
        <Route path="/journal" component={Journal} />
        <Route path="/positions" component={Positions} />
        <Route path="/orders" component={Orders} />
        <Route path="/settings" component={Settings} />
        <Route path="/autotrade" component={AutoTrade} />
        <Route path="/heatmap" component={HeatMap} />
        <Route path="/options" component={OptionsChain} />
        <Route component={NotFound} />
      </Switch>
    </Layout>
  );
}

function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
