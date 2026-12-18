import express from "express";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { archiveExpiredNotifications, countUnreadNotifications, listNotifications, markNotificationsRead, streamNotifications } from "../../services/notificationService.js";

export const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);

const inboxSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().uuid().optional(),
  filter: z.enum(["all", "unread", "declarations", "loans", "financial"]).optional(),
  includeCount: z.enum(["0", "1"]).optional().transform(value => value !== "0"),
});

const readReceiptSchema = z.object({
  notificationIds: z.array(z.string().uuid()).min(1).max(100),
});

notificationsRouter.get("/", async (req, res, next) => {
  try {
    const result = await listNotifications(query, {
      user: req.user,
      ...inboxSchema.parse(req.query),
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

notificationsRouter.get("/unread-count", async (req, res, next) => {
  try {
    const unreadCount = await countUnreadNotifications(query, { user: req.user });
    res.json({ unreadCount });
  } catch (error) {
    next(error);
  }
});

notificationsRouter.get("/stream", (req, res) => {
  streamNotifications(req, res, query);
});

const read = all => async (req, res, next) => {
  try {
    const result = await markNotificationsRead(query, {
      user: req.user,
      all,
      notificationIds: req.body?.notificationIds,
    });
    if (req.query.includeCount !== "0") result.unreadCount = await countUnreadNotifications(query, { user: req.user });
    res.json(result);
  } catch (error) {
    next(error);
  }
};
notificationsRouter.post("/read", validate(readReceiptSchema), read(false));
notificationsRouter.post("/read-all", read(true));

notificationsRouter.post("/archive-expired", requireRole("ADMIN"), async (req, res, next) => {
  try {
    const result = await archiveExpiredNotifications(query, {
      reason: req.body?.reason || "Manual retention archive",
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});
