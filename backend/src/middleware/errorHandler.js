import { ZodError } from "zod";

export function notFoundHandler(req, res, next) {
  next(Object.assign(new Error(`Route not found: ${req.method} ${req.originalUrl}`), { status: 404 }));
}

export function errorHandler(error, req, res, next) {
  if (error.code === "PASSWORD_BUSY") {
    res.set("Retry-After", "5");
    return res.status(503).json({ error: "Sign-in service busy. Please try again in 5 seconds.", requestId: req.requestId });
  }
  if (error.code === "VB001") return res.status(409).json({ error: "This month is locked." });
  if (error.code === "VB005") return res.status(409).json({ error: "Exit pending settlement. New contributions, savings and loans are on hold for this month." });
  if (error.code === "VB004") return res.status(409).json({ error: "Select a financial month to verify participation." });
  if (error.code === "VB003") return res.status(409).json({ error: "This action requires active cycle participation. Refresh the member status before continuing." });
  if (error.code === "VB002") return res.status(409).json({ error: "Repayment exceeds the outstanding loan balance." });
  if (["one_disbursement_per_request", "one_reversal_per_transaction"].includes(error.constraint)) {
    return res.status(409).json({ error: "This transaction has already been processed." });
  }
  if (error.code === "23505" && error.constraint === "one_current_penalty_assessment") {
    return res.status(409).json({ error: "This penalty has already been assessed for the member and month." });
  }
  if (error.code === "23505" && error.constraint === "declarations_cycle_month_id_cycle_member_id_key") {
    return res.status(409).json({ error: "A declaration already exists for this member and month. Refresh the queue." });
  }
  if (error instanceof ZodError) {
    return res.status(400).json({
      error: "Validation failed",
      details: error.flatten(),
      requestId: req.requestId,
    });
  }

  const status = error.status || 500;
  const message = status >= 500 ? "Internal server error" : error.message;

  if (status >= 500) {
    console.error("Request failed", { requestId: req.requestId, status, code: error.code });
  }

  return res.status(status).json({
    error: message,
    details: error.details || null,
    requestId: req.requestId,
  });
}
