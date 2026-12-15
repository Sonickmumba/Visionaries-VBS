import crypto from "crypto";

export function requestId(req, res, next) {
  req.requestId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.headers["x-request-id"])
    ? req.headers["x-request-id"] : crypto.randomUUID();
  res.setHeader("x-request-id", req.requestId);
  next();
}
