-- Storage for Idempotency-Key replay protection on booking mutations.
--
-- Keys are scoped to a hashed actor identity and a fixed operation name, so one
-- account cannot replay or observe another account's request. The stored body is
-- the response the caller already received; expires_at bounds retention and lets
-- expired rows be reclaimed and reused.

CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  response_status SMALLINT,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, operation, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_expires_at_idx ON idempotency_keys (expires_at);
