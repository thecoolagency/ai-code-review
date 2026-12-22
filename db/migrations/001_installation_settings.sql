-- Per-installation settings for the GitHub App.
--
-- One row per GitHub App installation. openai_api_key holds an AES-256-GCM
-- envelope produced by src/crypto.ts, never a plaintext key: the master key
-- lives in the ENCRYPTION_KEY environment variable so that a database dump on
-- its own does not reveal customer credentials.
--
-- Apply over the provider's direct (session-mode) connection string, not the
-- pooled one the running App uses:
--   psql "$DIRECT_DATABASE_URL" -f db/migrations/001_installation_settings.sql

CREATE TABLE IF NOT EXISTS installation_settings (
  -- GitHub installation ids are numeric and outgrow INTEGER.
  installation_id  BIGINT PRIMARY KEY,

  -- Encrypted envelope, or NULL when the customer has not set a key yet.
  openai_api_key   TEXT,

  -- Per-installation overrides. NULL means "fall back to the deployment
  -- default", which keeps a fresh row behaving like the old env-var setup.
  max_patch_length INTEGER,
  ignore_paths     TEXT,

  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON COLUMN installation_settings.openai_api_key IS
  'AES-256-GCM envelope (v1.<iv>.<tag>.<ciphertext>), never plaintext';
