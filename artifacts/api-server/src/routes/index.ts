import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import stocksRouter from "./stocks.js";
import signalsRouter from "./signals.js";
import screenerRouter from "./screener.js";
import watchlistRouter from "./watchlist.js";
import marketRouter from "./market.js";
import notificationsRouter from "./notifications.js";
import alertsRouter from "./alerts.js";
import backtestRouter from "./backtest.js";
import portfolioRouter from "./portfolio.js";
import leaderboardRouter from "./leaderboard.js";
import newsRouter from "./news.js";
import liveRouter from "./live.js";
import journalRouter from "./journal.js";
import searchRouter from "./search.js";
import settingsRouter from "./settings.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(stocksRouter);
router.use(signalsRouter);
router.use(screenerRouter);
router.use(watchlistRouter);
router.use(marketRouter);
router.use(notificationsRouter);
router.use(alertsRouter);
router.use(backtestRouter);
router.use(portfolioRouter);
router.use(leaderboardRouter);
router.use(newsRouter);
router.use(liveRouter);
router.use(journalRouter);
router.use(searchRouter);
router.use(settingsRouter);

export default router;
