-- Tomny-hosted model invocation idempotency and authoritative credit timestamps.
-- Requires 014_credit_authority.sql. Apply only through the reviewed Cloud migration lane.

ALTER TABLE hub_credit_accounts
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION hub_credit_accounts_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hub_credit_accounts_touch_updated_at ON hub_credit_accounts;
CREATE TRIGGER hub_credit_accounts_touch_updated_at
  BEFORE UPDATE ON hub_credit_accounts
  FOR EACH ROW EXECUTE FUNCTION hub_credit_accounts_touch_updated_at();

CREATE TABLE IF NOT EXISTS hub_hosted_model_invocations (
  owner_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[!-~]{8,128}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  model_id text NOT NULL CHECK (length(model_id) BETWEEN 1 AND 80),
  state text NOT NULL CHECK (state IN ('reserved','completed','failed')),
  reserved_minor bigint NOT NULL CHECK (reserved_minor BETWEEN 0 AND 9007199254740991),
  charged_minor bigint CHECK (charged_minor BETWEEN 0 AND reserved_minor),
  response_status integer CHECK (response_status BETWEEN 100 AND 599),
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id,idempotency_key),
  CHECK (
    (state='reserved' AND charged_minor IS NULL AND response_status IS NULL AND response_json IS NULL)
    OR
    (state IN ('completed','failed') AND charged_minor IS NOT NULL AND response_status IS NOT NULL AND response_json IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS hub_hosted_model_invocations_created
  ON hub_hosted_model_invocations(created_at);

ALTER TABLE hub_hosted_model_invocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_hosted_model_invocations FROM PUBLIC;

CREATE OR REPLACE FUNCTION hub_hosted_model_invocations_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hub_hosted_model_invocations_touch_updated_at ON hub_hosted_model_invocations;
CREATE TRIGGER hub_hosted_model_invocations_touch_updated_at
  BEFORE UPDATE ON hub_hosted_model_invocations
  FOR EACH ROW EXECUTE FUNCTION hub_hosted_model_invocations_touch_updated_at();
