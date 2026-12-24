import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { getRedisPublisherConnection, getRedisSubscriberConnection, redisEnabled } from "./redisService.js";

const MAX_EVENTS = 200;
const FANOUT_CHANNEL = "visionaries:notifications:fanout";
const clients = new Map();
const sessionsByUser = new Map();
let heartbeat;
let events = [];
let nextId = 1;
const instanceId = randomUUID();
let subscribed = false;
let subscriber;
let publisher;

function toCamelEvent(row = {}) {
  return {
    id: String(row.id),
    type: row.type,
    title: row.title,
    message: row.message,
    audience: row.audience,
    severity: row.severity,
    cycleId: row.cycle_id || null,
    cycleMonthId: row.cycle_month_id || null,
    cycleMemberId: row.cycle_member_id || null,
    sourceTable: row.source_table || null,
    sourceId: row.source_id || null,
    actionUrl: row.action_url || null,
    actionTarget: row.action_target || null,
    metadata: row.metadata || {},
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    readAt: row.read_at || null,
  };
}

function normalizeEvent(input = {}) {
  const id = input.id ? String(input.id) : String(nextId++);
  return {
    id,
    type: input.type || "SYSTEM_EVENT",
    title: input.title || "Activity update",
    message: input.message || "A new activity was recorded.",
    audience: input.audience || "ALL",
    severity: input.severity || "INFO",
    cycleId: input.cycleId || null,
    cycleMonthId: input.cycleMonthId || null,
    cycleMemberId: input.cycleMemberId || null,
    sourceTable: input.sourceTable || null,
    sourceId: input.sourceId || null,
    actionUrl: input.actionUrl || null,
    actionTarget: input.actionTarget || null,
    recipientUserIds: input.recipientUserIds || [],
    expiresAt: input.expiresAt || null,
    metadata: input.metadata || {},
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

function money(value) {
  const amount = Number(value || 0);
  return `K${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function memberLabel(context = {}) {
  return context.memberName || [context.first_name, context.last_name].filter(Boolean).join(" ") || context.member_code || "A member";
}

function monthLabel(context = {}) {
  return context.month_number ? `Month ${context.month_number}` : "the selected month";
}

function joinParts(parts) {
  const clean = parts.filter(Boolean);
  if (clean.length <= 1) return clean[0] || "submitted a declaration";
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(", ")}, and ${clean.at(-1)}`;
}

function declarationParts(metadata = {}) {
  return [
    Number(metadata.savingsAmount || 0) > 0 ? `declared ${money(metadata.savingsAmount)} savings` : "",
    Number(metadata.loanRequestAmount || 0) > 0 ? `requested a ${money(metadata.loanRequestAmount)} loan` : "",
    Number(metadata.loanTopUpAmount || 0) > 0 ? `requested a ${money(metadata.loanTopUpAmount)} loan top-up` : "",
    Number(metadata.principalRepaymentAmount || 0) > 0 ? `declared ${money(metadata.principalRepaymentAmount)} loan principal repayment` : "",
    Number(metadata.loanInterestRepaymentAmount || 0) > 0 ? `declared ${money(metadata.loanInterestRepaymentAmount)} loan interest payment` : "",
    Number(metadata.commonInterestPaymentAmount || 0) > 0 ? `declared ${money(metadata.commonInterestPaymentAmount)} common-interest payment` : "",
  ];
}

function targetFor(type) {
  if (type === "GROUP_ANNOUNCEMENT") return null;
  if (type === "DECLARATION_REMINDER") return { adminPage: "declarations", memberPage: "my-declaration" };
  if (type === "LOAN_BALANCE_REMINDER") return { adminPage: "loans", memberPage: "my-loans" };
  if (type === "PAYOUT_REMINDER") return { adminPage: "loans", memberPage: "my-loans" };
  if (type === "SHAREOUT_POSTED") return { adminPage: "shareout", memberPage: "my-shareout" };
  if (type === "SAVINGS_POSTED" || type === "CONTRIBUTION_POSTED") return { adminPage: "savings", memberPage: "my-savings" };
  if (String(type).startsWith("EXPENSE_")) return { adminPage: "expenses", memberPage: "my-reports" };
  if (type === "LEDGER_REVERSED") return { adminPage: "ledger", memberPage: "my-statement" };
  if (String(type).startsWith("DECLARATION")) {
    return { adminPage: "declarations", memberPage: "my-reports", report: "declarations" };
  }
  if (String(type).startsWith("LOAN")) {
    return { adminPage: "loans", memberPage: "my-reports", report: "loans" };
  }
  if (String(type).startsWith("COMMON_INTEREST")) {
    return { adminPage: "common-interest", memberPage: "my-reports", report: "common-interest" };
  }
  if (type === "PENALTY_CONVERTED_TO_LOAN") {
    return { adminPage: "penalties", memberPage: "my-reports", report: "converted-penalties" };
  }
  if (String(type).startsWith("PENALTY")) {
    return { adminPage: "penalties", memberPage: "my-reports", report: "penalties" };
  }
  if (String(type).startsWith("MONTHLY_CLOSING")) {
    return { adminPage: "reports", memberPage: "my-reports", report: "cycle-closing" };
  }
  return { adminPage: "reports", memberPage: "my-reports", report: "cycle-summary" };
}

function messageFor(input, context = {}) {
  const name = memberLabel(context);
  const month = monthLabel(context);
  const metadata = input.metadata || {};
  switch (input.type) {
    case "DECLARATION_REMINDER":
      return { title: `${month} declaration reminder`, message: `The declaration window for ${context.cycle_name} ends on ${metadata.deadline}. Submit your declaration if you have not already done so.` };
    case "PAYOUT_REMINDER":
      return { title: `${month} payout reminder`, message: `The payout window for ${context.cycle_name} ends on ${metadata.deadline}. Check the status of your loan request.` };
    case "LOAN_BALANCE_REMINDER":
      return { title: `${month} loan balance reminder`, message: `As of ${metadata.day}, your posted balance was ${money(metadata.amount)}. No repayment was recorded for ${month}. Please review your loan statement.` };
    case "SAVINGS_POSTED":
      return { title: "Savings deposit posted", message: `${name} saved ${money(metadata.amount)} for ${month}.` };
    case "CONTRIBUTION_POSTED":
      return { title: "Contribution posted", message: `${name} paid ${money(metadata.amount)} toward the ${metadata.contributionType === "SOCIAL_FUND" ? "social fund" : "membership fee"}.` };
    case "EXPENSE_PENDING":
      return { title: "Expense awaiting approval", message: `${metadata.category} of ${money(metadata.amount)} for ${month} needs review.` };
    case "EXPENSE_REJECTED":
      return { title: "Expense rejected", message: `${metadata.category} of ${money(metadata.amount)} for ${month} was rejected.` };
    case "EXPENSE_POSTED":
      return { title: "Group expense approved", message: `${metadata.category} of ${money(metadata.amount)} was posted for ${month}.` };
    case "LEDGER_REVERSED":
    case "EXPENSE_REVERSED":
      return { title: "Transaction reversed", message: `A ${money(metadata.amount)} ${metadata.transactionType.replaceAll("_"," ").toLowerCase()} transaction${input.cycleMemberId ? " for " + name : ""} was reversed.` };
    case "SHAREOUT_POSTED":
      return { title: "Share-out available", message: `The share-out for ${context.cycle_name} has been posted. Open the share-out statement to review it.` };
    case "PENALTY_WAIVED":
    case "PENALTY_REVERSED": {
      const action = input.type === "PENALTY_WAIVED" ? "waived" : "reversed";
      return { title: `Penalty ${action}`, message: `${name}'s ${money(metadata.amount)} penalty was ${action} for ${month}.` };
    }
    case "DECLARATION_UPDATED":
    case "DECLARATION_CANCELLED": {
      const action = input.type === "DECLARATION_UPDATED" ? "updated" : "cancelled";
      return { title: `Declaration ${action}`, message: `${name}'s declaration for ${month} was ${action}.` };
    }
    case "DECLARATION_DRAFT_SAVED":
      return {
        title: `${name} saved a declaration draft`,
        message: `${name} saved a declaration draft for ${month}.`,
      };
    case "DECLARATION_SUBMITTED":
      return {
        title: `${name} submitted a declaration`,
        message: `${name} ${joinParts(declarationParts(metadata))} for ${month}.`,
      };
    case "DECLARATION_MARKED_MISSED":
      return {
        title: `${name} missed declaration`,
        message: Number(metadata.penaltyAmount || 0) > 0
          ? `${name} was marked missed for ${month} and assessed a ${money(metadata.penaltyAmount)} penalty.`
          : `${name} was marked missed for ${month}.`,
      };
    case "DECLARATION_APPROVED":
      return {
        title: `${name} declaration approved`,
        message: `${name}'s declaration for ${month} was approved: ${joinParts(declarationParts(metadata))}.`,
      };
    case "LOAN_REQUEST_CREATED":
    case "LOAN_REQUEST_SUBMITTED":
      return {
        title: `${name} requested a loan`,
        message: `${name} requested a ${money(metadata.requestedAmount)} ${metadata.originType === "TOP_UP" ? "loan top-up" : "loan"} for ${month}.`,
      };
    case "LOAN_REQUEST_APPROVED":
      return {
        title: `${name} loan request approved`,
        message: `${name}'s ${money(metadata.approvedAmount || metadata.requestedAmount)} loan request was approved for ${month}.`,
      };
    case "LOAN_REQUEST_REJECTED":
      return {
        title: `${name} loan request rejected`,
        message: `${name}'s ${money(metadata.requestedAmount)} loan request for ${month} was rejected.`,
      };
    case "LOAN_DISBURSED":
      return {
        title: `${name} loan disbursed`,
        message: `${name}'s ${money(metadata.amount)} ${metadata.originType === "TOP_UP" ? "loan top-up" : "loan"} was disbursed for ${month}.`,
      };
    case "LOAN_REPAYMENT_POSTED": {
      const parts = [
        Number(metadata.principalAmount || 0) > 0 ? `${money(metadata.principalAmount)} loan principal` : "",
        Number(metadata.interestAmount || 0) > 0 ? `${money(metadata.interestAmount)} loan interest` : "",
      ];
      return {
        title: `${name} loan repayment posted`,
        message: `${name} paid ${joinParts(parts)} for ${month}.`,
      };
    }
    case "PENALTY_ASSESSED":
      return {
        title: `${name} penalty assessed`,
        message: `${name} was assessed a ${money(metadata.amount)} penalty for ${month}.`,
      };
    case "PENALTY_PAYMENT_POSTED":
      return {
        title: `${name} penalty payment posted`,
        message: `${name}'s penalty payment${metadata.amount ? " of " + money(metadata.amount) : ""} was posted for ${month}.`,
      };
    case "PENALTY_CONVERTED_TO_LOAN":
      return {
        title: `${name} penalty converted to loan`,
        message: `${name}'s ${money(Number(metadata.amountAssessed || 0) - Number(metadata.amountPaid || 0))} penalty was converted to a loan for ${month}.`,
      };
    case "COMMON_INTEREST_POSTED":
      return {
        title: `Common interest posted for ${month}`,
        message: `Common interest for ${month} has been posted: ${money(metadata.commonInterestPool)} shared across ${metadata.allocations || 0} allocation${Number(metadata.allocations || 0) === 1 ? "" : "s"}.`,
      };
    case "MONTHLY_CLOSING_COMPLETED":
      return {
        title: `${month} closing completed`,
        message: `${month} closing has been completed${metadata.locked ? " and locked" : ""}.`,
      };
    default:
      return { title: input.title, message: input.message };
  }
}

async function contextsFor(query, inputs) {
  const { rows } = await query(
    `SELECT m.first_name, m.last_name, m.member_code, cmn.month_number, c.name AS cycle_name
     FROM unnest($1::uuid[], $2::uuid[], $3::uuid[]) WITH ORDINALITY
       AS input(cycle_member_id, cycle_month_id, cycle_id, position)
     LEFT JOIN cycle_members cycle_member ON cycle_member.id = input.cycle_member_id
     LEFT JOIN members m ON m.id = cycle_member.member_id
     LEFT JOIN cycle_months cmn ON cmn.id = input.cycle_month_id
     LEFT JOIN cycles c ON c.id = COALESCE(cmn.cycle_id, cycle_member.cycle_id, input.cycle_id)
     ORDER BY input.position`,
    [inputs.map(e => e.cycleMemberId), inputs.map(e => e.cycleMonthId), inputs.map(e => e.cycleId)]
  );
  return rows;
}

function frame(name, data) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function removeClient(client) {
  clearTimeout(client.pending);
  clearTimeout(client.expiry);
  clients.delete(client.id);
  const sessions = sessionsByUser.get(client.user.id);
  sessions?.delete(client);
  if (!sessions?.size) sessionsByUser.delete(client.user.id);
  if (!clients.size) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
}

function send(client, message) {
  try {
    if (client.res.write(message) !== false) return;
  } catch { /* disconnected */ }
  // Bound buffered data. EventSource reconnects and reconciles the database snapshot.
  removeClient(client);
  client.res.destroy?.();
}

// The browser fetches its own authorised snapshot. Collapse a burst into one
// small invalidation per tab while preserving full events for legacy clients.
function notify(client, message) {
  if (!client.signals) return send(client, message);
  if (client.pending) return;
  client.pending = setTimeout(() => {
    client.pending = null;
    send(client, frame("read-sync", {}));
  }, 100).unref();
}

function streamStatus() {
  return { degraded: env.notificationsRedisFanoutEnabled && !fanoutReady() };
}

function heartbeatAll() {
  const message = frame("heartbeat", { ...streamStatus(), at: new Date().toISOString() });
  for (const client of clients.values()) send(client, message);
}

function audienceMatches(event, user = {}) {
  const directRecipients = event.recipientUserIds || [];
  if (directRecipients.length) return directRecipients.includes(user.id);
  return !event.audience || event.audience === "ALL" || event.audience === user.role;
}

async function persistNotifications(query, batch) {
  const params = [];
  const recipients = new Map();
  const values = batch.map(({ event, deliveryId }) => {
    const ids = [...new Set(event.recipientUserIds.filter(Boolean))];
    if (event.recipientUserIds.length && !ids.length) throw new Error("Missing direct recipients");
    recipients.set(deliveryId, ids);
    const fields = [
      event.type, event.title, event.message, event.audience, event.severity,
      event.cycleId, event.cycleMonthId, event.cycleMemberId, event.sourceTable, event.sourceId,
      event.actionUrl, event.actionTarget, event.metadata, ids.length ? "USERS" : "AUDIENCE", event.expiresAt,
    ];
    const placeholders = fields.map(value => "$" + params.push(value));
    placeholders.push("COALESCE($" + params.push(deliveryId) + "::uuid,gen_random_uuid())");
    return "(" + placeholders.join(",") + ")";
  });
  const { rows } = await query(
    `INSERT INTO notifications
      (type, title, message, audience, severity, cycle_id, cycle_month_id, cycle_member_id,
       source_table, source_id, action_url, action_target, metadata, recipient_mode, expires_at, id)
     VALUES ${values.join(",")}
     ON CONFLICT (id) DO NOTHING RETURNING *`, params
  );
  // RETURNING order is not guaranteed. Always associate private recipients by ID.
  const pairs = [];
  const saved = rows.map(row => {
    const ids = recipients.get(row.id) || recipients.get(undefined);
    if (!ids) throw new Error("Unexpected notification ID");
    const event = row.id ? toCamelEvent(row) : batch[0].event;
    for (const id of ids) pairs.push([event.id, id]);
    return ids.length ? { ...event, recipientUserIds: ids } : event;
  });
  if (pairs.length) {
    await query(
      `INSERT INTO notification_recipients (notification_id, user_id)
       SELECT * FROM unnest($1::uuid[], $2::uuid[])
       ON CONFLICT (notification_id, user_id) DO NOTHING`,
      [pairs.map(pair => pair[0]), pairs.map(pair => pair[1])]
    );
  }
  return saved;
}

export function closeSessionStreams(userId, streamKey) {
  if (!streamKey) return;
  return publishFanout({ revokeUser: userId, streamKey });
}

function disconnect(userId, streamKey) {
  for (const client of sessionsByUser.get(userId) || []) {
    if (streamKey && client.streamKey !== streamKey) continue;
    removeClient(client);
    client.res.end();
  }
}

export function revokeStreams(userId) {
  return publishFanout({ revokeUser: userId });
}

function broadcastNotification(event) {
  if (event.revokeUser) {
    return disconnect(event.revokeUser, event.streamKey);
  }
  if (!clients.size) return;
  const message = event.readSync ? frame("read-sync", {}) : frame("notification", event);
  if (event.recipientUserIds?.length) {
    for (const id of new Set(event.recipientUserIds)) {
      for (const client of sessionsByUser.get(id) || []) notify(client, message);
    }
    return;
  }
  for (const client of clients.values()) {
    if (audienceMatches(event, client.user)) notify(client, message);
  }
}

async function publishFanout(event) {
  // Always notify this process, even if its subscriber is reconnecting.
  broadcastNotification(event);
  if (publisher?.status !== "ready") return;
  try {
    await publisher.publish(FANOUT_CHANNEL, JSON.stringify({ ...event, sender: instanceId }));
  } catch (error) {
    if (subscribed) console.warn("Redis notification fanout failed", error.code || error.name);
    subscribed = false;
  }
}

export function publishNotification(input) {
  const event = normalizeEvent(input);
  events = [event, ...events].slice(0, MAX_EVENTS);
  broadcastNotification(event);
  return event;
}

// Only call after the notification and its recipients have committed.
export async function announceNotification(event) {
  events = [event, ...events.filter((item) => item.id !== event.id)].slice(0, MAX_EVENTS);
  await publishFanout(event);
  return event;
}

export async function publishPersistentNotification(db, input) {
  const query = typeof db === "function" ? db : db.query.bind(db);
  const [event] = await persistNotifications(query, [{ event: normalizeEvent(input) }]);
  return announceNotification(event);
}

function formatActivity(input, context = {}) {
  const copy = {
    ...input,
    actionTarget: input.actionTarget || targetFor(input.type),
    metadata: {
      ...(input.metadata || {}),
      memberName: memberLabel(context),
      memberCode: context.member_code || null,
      monthNumber: context.month_number || null,
      cycleName: context.cycle_name || null,
    },
  };
  return normalizeEvent({ ...copy, ...messageFor(copy, context) });
}

export async function storeActivities(query, rows) {
  const contexts = await contextsFor(query, rows.map(row => row.payload));
  return persistNotifications(query, rows.map(({ id, payload }, i) => ({
    deliveryId: id, event: formatActivity(payload, contexts[i]),
  })));
}

export async function publishActivityNotification(db, input) {
  const query = typeof db === "function" ? db : db.query.bind(db);
  const [event] = await storeActivities(query, [{ payload: input }]);
  return announceNotification(event);
}

export function recentNotifications({ limit = 50 } = {}) {
  return events.slice(0, Math.max(1, Math.min(Number(limit) || 50, MAX_EVENTS)));
}

// All inbox operations share the same visibility predicate. Financial broadcasts stay public to members.
const visible = `n.archived_at IS NULL AND (
  (n.recipient_mode = 'AUDIENCE' AND n.audience IN ('ALL', $2))
  OR EXISTS (SELECT 1 FROM notification_recipients nr
             WHERE nr.notification_id=n.id AND nr.user_id=$1)
)`;
// EXCEPT avoids a quadratic anti-join when a large bulk read precedes auto-analyze.
const unreadIds = `SELECT n.id FROM notifications n WHERE ${visible}
  EXCEPT SELECT notification_id FROM notification_read_receipts WHERE user_id=$1`;
const filters = {
  all: "TRUE",
  // A member's broadcast also remains visible in the shared group history.
  mine: `(n.recipient_mode='USERS' OR n.cycle_member_id IN (
    SELECT cm.id FROM members m JOIN cycle_members cm ON cm.member_id=m.id WHERE m.user_id=$1
  ))`,
  group: "n.recipient_mode='AUDIENCE' AND n.audience='ALL' AND n.type <> 'GROUP_ANNOUNCEMENT'",
  announcements: "n.type='GROUP_ANNOUNCEMENT'",
  unread: "r.read_at IS NULL",
  declarations: "n.type LIKE 'DECLARATION%'",
  loans: "n.type LIKE 'LOAN%'",
  financial: "n.type ~ 'PENALTY|COMMON_INTEREST|MONTHLY_CLOSING|SAVINGS|CONTRIBUTION|EXPENSE|SHAREOUT|LEDGER'",
  reminders: "n.type ~ '_REMINDER$'",
};

export async function listNotifications(db, { user, limit = 50, cursor, filter = "all", includeCount = true } = {}) {
  const runQuery = typeof db === "function" ? db : db?.query;
  const bounded = Math.max(1, Math.min(Number(limit) || 50, MAX_EVENTS));
  if (!runQuery) {
    const data = recentNotifications({ limit: bounded }).filter((event) => audienceMatches(event, user));
    return { data, unreadCount: data.length };
  }
  // Resolve the cursor in PostgreSQL to retain timestamp microseconds.
  const params = [user.id, user.role, bounded + 1];
  if (cursor) params.push(cursor);
  const { rows } = await runQuery(
    `SELECT n.*, r.read_at
     FROM notifications n
     LEFT JOIN LATERAL (
       SELECT read_at FROM notification_read_receipts
       WHERE notification_id=n.id AND user_id=$1 LIMIT 1
     ) r ON TRUE
     WHERE ${visible} AND ${filters[filter]}
       ${cursor ? "AND (n.created_at,n.id) < (SELECT created_at,id FROM notifications WHERE id=$4)" : ""}
     ORDER BY n.created_at DESC, n.id DESC
     LIMIT $3`, params
  );
  const data = rows.slice(0, bounded).map(toCamelEvent);
  const result = { data, next: rows.length > bounded ? data.at(-1).id : null };
  if (includeCount) result.unreadCount = await countUnreadNotifications(db, { user });
  return result;
}

export async function countUnreadNotifications(db, { user } = {}) {
  const runQuery = typeof db === "function" ? db : db?.query;
  if (!runQuery || !user?.id) return 0;
  const { rows } = await runQuery(
    `SELECT COUNT(*)::int AS unread_count FROM (${unreadIds}) inbox`,
    [user.id, user.role]
  );
  return Number(rows[0]?.unread_count || 0);
}

export async function markNotificationsRead(db, { user, notificationIds = [], all = false }) {
  const runQuery = typeof db === "function" ? db : db?.query;
  if (!user?.id || (!all && !notificationIds.length)) return { read: 0 };
  // One statement snapshot keeps concurrent arrivals unread. Retries cannot duplicate receipts.
  const params = [user.id, user.role];
  if (!all) params.push(notificationIds);
  const eligible = all ? unreadIds : `SELECT n.id FROM notifications n WHERE ${visible} AND n.id = ANY($3::uuid[])`;
  const { rowCount } = await runQuery(
    `INSERT INTO notification_read_receipts (notification_id, user_id)
     SELECT id, $1 FROM (${eligible}) inbox ORDER BY id
     ON CONFLICT (notification_id, user_id) DO NOTHING`, params
  );
  if (rowCount) void publishFanout({ readSync: true, recipientUserIds: [user.id] })
    .catch(error => console.warn("Read status sync failed", error.message));
  return { read: rowCount || 0 };
}

export async function archiveExpiredNotifications(db, { retentionDays = env.notificationRetentionDays, reason = "Retention policy" } = {}) {
  const runQuery = typeof db === "function" ? db : db?.query;
  if (!runQuery) return { archived: 0 };
  let archived = 0;
  for (;;) {
    const { rowCount } = await runQuery(
      `WITH expired AS (
         SELECT id FROM notifications
         WHERE archived_at IS NULL AND (
           (expires_at IS NOT NULL AND expires_at <= now())
           OR created_at < now() - ($1::int * interval '1 day')
         )
         ORDER BY created_at, id LIMIT 500 FOR UPDATE SKIP LOCKED
       )
       UPDATE notifications SET archived_at = now(), archived_reason = $2
       FROM expired WHERE notifications.id = expired.id`,
      [retentionDays, reason]
    );
    archived += rowCount || 0;
    if (rowCount !== 500) return { archived };
  }
}

function receiveFanout(channel, payload) {
  if (channel !== FANOUT_CHANNEL) return;
  try {
    const { sender, ...event } = JSON.parse(payload);
    if (sender === instanceId) return;
    if (event.revokeUser) return broadcastNotification(event);
    if (!event.readSync) {
      if (!event.id || events.some(item => item.id === event.id)) return;
      events = [event, ...events].slice(0, MAX_EVENTS);
    }
    broadcastNotification(event);
  } catch {
    // Ignore malformed pub/sub messages.
  }
}

export function fanoutReady() {
  return redisEnabled() && subscribed && subscriber?.status === "ready" && publisher?.status === "ready";
}

export async function startNotificationFanoutSubscriber() {
  if (!env.notificationsRedisFanoutEnabled || !redisEnabled()) return;
  if (!subscriber) {
    subscriber = getRedisSubscriberConnection();
    publisher = getRedisPublisherConnection();
    subscriber.on("message", receiveFanout);
    subscriber.on("close", () => { subscribed = false; });
    publisher.on("close", () => { subscribed = false; });
  }
  for (const client of [subscriber, publisher]) {
    if (client.status === "wait" || client.status === "end") await client.connect();
    if (client.status !== "ready") return;
  }
  if (subscribed) {
    // A silent network failure may leave a socket looking connected.
    try {
      await Promise.all([subscriber.ping(), publisher.ping()]);
    } catch (error) {
      subscribed = false;
      subscriber.disconnect(true);
      publisher.disconnect(true);
      throw error;
    }
  } else {
    await subscriber.subscribe(FANOUT_CHANNEL);
    subscribed = true;
    // Redis Pub/Sub has no replay. Tell clients to reconcile with PostgreSQL.
    await publishFanout({ readSync: true, audience: "ALL" });
  }
}

export function resetNotificationFanout() {
  subscriber?.off("message", receiveFanout);
  subscriber = publisher = undefined;
  subscribed = false;
}

export async function streamNotifications(req, res, db) {
  const clientId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const client = { id: clientId, user: req.user, res, signals: req.query?.signals === "1" };
  client.streamKey = req.session?.streamKey;
  if (req.session?.authenticatedAt) {
    const remaining = req.session.authenticatedAt + env.sessionMaxAgeMs - Date.now();
    client.expiry = setTimeout(() => {
      removeClient(client);
      res.end();
    }, Math.max(0, remaining)).unref();
  }
  clients.set(clientId, client);
  if (!sessionsByUser.has(req.user.id)) sessionsByUser.set(req.user.id, new Set());
  sessionsByUser.get(req.user.id).add(client);
  if (!heartbeat) heartbeat = setInterval(heartbeatAll, 25000).unref();
  req.once("close", () => removeClient(client));
  send(client, frame("ready", { clientId, ...streamStatus(), connectedAt: new Date().toISOString() }));
  // The paginated UI fetches its own snapshot on connection and reconnection.
  if (client.signals || req.query?.replay === "0") return;
  const { data } = await listNotifications(db, { user: req.user, limit: 25, includeCount: false }).catch(() => ({
    data: recentNotifications({ limit: 25 }).filter((event) => audienceMatches(event, req.user)),
  }));
  for (const event of data.reverse()) {
    if (!clients.has(clientId)) return;
    send(client, frame("notification", event));
  }
}

export function clearNotificationsForTests() {
  events = [];
  nextId = 1;
  for (const client of clients.values()) removeClient(client);
}
