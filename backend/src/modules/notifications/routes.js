import { notificationDetail } from "../../services/notificationDetail.js";
import { channels } from "./channels.js";
import { financialWrite } from "../../services/idempotencyService.js";
import { enqueueActivity } from "../../services/notificationOutbox.js";
import { audit } from "../../services/auditService.js";
import express from "express";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { archiveExpiredNotifications, countUnreadNotifications, listNotifications, markNotificationsRead, streamNotifications } from "../../services/notificationService.js";

export const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);
notificationsRouter.use("/channels", channels);

const inboxSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().uuid().optional(),
  filter: z.enum(["all", "mine", "group", "announcements", "unread", "declarations", "loans", "financial", "reminders"]).optional(),
  includeCount: z.enum(["0", "1"]).optional().transform(value => value !== "0"),
});

const readReceiptSchema = z.object({
  notificationIds: z.array(z.string().uuid()).min(1).max(100),
});

notificationsRouter.post("/announcements", requireRole("ADMIN"), validate(z.object({
  title: z.string().trim().min(1).max(100),
  message: z.string().trim().min(1).max(1000),
}).strict()), async (req, res, next) => {
  try {
    const data = await financialWrite(req, res, async client => {
      await enqueueActivity(client, { type: "GROUP_ANNOUNCEMENT", audience: "ALL", ...req.body });
      await audit(client, { actorUserId: req.user.id, action: "CREATE", entityTable: "notifications",
        afterData: req.body, reason: "Group announcement", req });
      return { queued: true };
    });
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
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
  streamNotifications(req, res);
});

notificationsRouter.get("/:id/detail", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    const data = id.success && await notificationDetail(query, req.user, id.data);
    res.set("Cache-Control", "private, no-store");
    if (!data) return res.status(404).json({ message: "Notification record unavailable." });
    res.json({ data });
  } catch (error) { next(error); }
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
