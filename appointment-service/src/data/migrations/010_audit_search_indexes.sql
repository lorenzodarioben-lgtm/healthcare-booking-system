-- Indexes for the administrator audit search.
--
-- Each one backs a filter the API actually exposes, always combined with the
-- occurred_at DESC ordering the endpoint always applies:
--   actor  - "what did this account do", the most common investigation
--   action - "show every sign-in failure" or "every authorization denial"
--   result - only the non-success rows are worth an index; successes dominate the
--            table and are already served by the occurred_at index from 009.
-- No index is added for target_type, which is low cardinality and is only ever a
-- secondary narrowing of one of the above.

CREATE INDEX IF NOT EXISTS security_audit_events_actor_idx ON security_audit_events (actor, occurred_at DESC) WHERE actor IS NOT NULL;
CREATE INDEX IF NOT EXISTS security_audit_events_action_idx ON security_audit_events (action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS security_audit_events_unsuccessful_idx ON security_audit_events (occurred_at DESC) WHERE result <> 'success';
