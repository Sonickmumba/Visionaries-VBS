import { authMetrics } from "./middleware/authMetrics.js";
import { authIngress } from "./middleware/rateLimit.js";
import { reviewsRouter } from "./modules/reviews/routes.js";
import express from "express";
import compression from "compression";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { passport } from "./auth/passport.js";
import { requestId } from "./middleware/requestId.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { sanitizeInput } from "./middleware/sanitizeInput.js";
import { sessionMiddleware } from "./middleware/session.js";
import { csrfProtection } from "./middleware/csrf.js";
import { authRouter } from "./modules/auth/routes.js";
import { cyclesRouter } from "./modules/cycles/routes.js";
import { membersRouter } from "./modules/members/routes.js";
import { declarationsRouter } from "./modules/declarations/routes.js";
import { savingsRouter } from "./modules/savings/routes.js";
import { contributionsRouter } from "./modules/contributions/routes.js";
import { loansRouter } from "./modules/loans/routes.js";
import { expensesRouter } from "./modules/expenses/routes.js";
import { penaltiesRouter } from "./modules/penalties/routes.js";
import { commonInterestRouter } from "./modules/commonInterest/routes.js";
import { closingRouter } from "./modules/closing/routes.js";
import { reportsRouter } from "./modules/reports/routes.js";
import { ledgerRouter } from "./modules/ledger/routes.js";
import { auditRouter } from "./modules/audit/routes.js";
import { overridesRouter } from "./modules/overrides/routes.js";
import { settingsRouter } from "./modules/settings/routes.js";
import { notificationsRouter } from "./modules/notifications/routes.js";
import { shareoutRouter } from "./modules/shareout/routes.js";

export const app = express();

app.use(helmet());
app.use(compression({
  threshold: 1024,
  filter(req, res) {
    if (req.path === "/api/notifications/stream") return false;
    return compression.filter(req, res);
  },
}));
if (env.nodeEnv === "production") app.set("trust proxy", 1);
const allowedOrigins = new Set([
  env.frontendOrigin,
]);
if (env.nodeEnv !== "production") {
  allowedOrigins.add("http://localhost:5173");
  allowedOrigins.add("http://127.0.0.1:5173");
  allowedOrigins.add("http://localhost:4173");
  allowedOrigins.add("http://127.0.0.1:4173");
}

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.use(requestId);
app.use("/api/auth", authMetrics.observe, authIngress);
app.use(express.json({ limit: env.requestSizeLimit }));
app.use(sanitizeInput);
app.use(morgan(env.nodeEnv === "production" ? ":method :status :response-time ms :res[x-request-id]" : "dev"));
app.use(sessionMiddleware());
app.use((req, res, next) => {
  if (req.session?.passport?.user && (!req.session.authenticatedAt ||
      Date.now() - req.session.authenticatedAt >= env.sessionMaxAgeMs)) {
    return req.session.regenerate(next);
  }
  next();
});
app.use(passport.initialize());
app.use(passport.session());
app.use(csrfProtection);

app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), requestId: req.requestId });
});

app.get("/ready", async (_req, res) => {
  try {
    const { query } = await import("./db/pool.js");
    await query("SELECT 1 FROM financial_reviews, closing_jobs LIMIT 0");
    res.json({ ready: true });
  } catch { res.status(503).json({ ready: false }); }
});

app.use("/api/reviews", reviewsRouter);
app.use("/api/auth", authRouter);
app.use("/api/cycles", cyclesRouter);
app.use("/api/members", membersRouter);
app.use("/api/declarations", declarationsRouter);
app.use("/api/savings", savingsRouter);
app.use("/api/contributions", contributionsRouter);
app.use("/api/loans", loansRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/penalties", penaltiesRouter);
app.use("/api/common-interest", commonInterestRouter);
app.use("/api/monthly-closing", closingRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/ledger", ledgerRouter);
app.use("/api/audit", auditRouter);
app.use("/api/overrides", overridesRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/shareout", shareoutRouter);

app.use(notFoundHandler);
app.use(errorHandler);
