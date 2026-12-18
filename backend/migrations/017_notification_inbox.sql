CREATE INDEX notifications_inbox_order ON notifications(created_at DESC, id DESC)
  WHERE archived_at IS NULL;
CREATE INDEX notification_receipts_by_user ON notification_read_receipts(user_id, notification_id);
