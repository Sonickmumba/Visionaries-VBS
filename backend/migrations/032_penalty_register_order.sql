-- Match the default administrator register, including its stable page tie-breaker.
CREATE INDEX penalty_register_order ON penalties
  ((status IN ('ASSESSED','PARTIALLY_PAID')) DESC, assessed_at DESC, id DESC);
