import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { startScheduler, startBrokerAutoReconnect } from "./lib/scheduler";
import { initShoonya } from "./lib/shoonya";
import { initFyers } from "./lib/fyers";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(cookieParser(process.env.SESSION_SECRET));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

startScheduler();
startBrokerAutoReconnect();
initShoonya().catch(() => { /* optional — silently skip if not configured */ });
initFyers().catch(() => {
  logger.warn("FYERS market-data authorization could not be restored");
});

export default app;
