-- Native app sign-in (design: native-apps §2, §8). The system browser signs in; the callback seals
-- the claims here and mints a one-time code; the app's WebView trades the code for a session.
CREATE TABLE auth_native_flows (
  id TEXT PRIMARY KEY,
  -- b64url(SHA-256(verifier)): the app proves it started the flow.
  challenge TEXT NOT NULL,
  -- The app's own state, echoed on the return link.
  state TEXT NOT NULL,
  -- SHA-256 of the __Host-wallet_native cookie the app set in its WebView before starting.
  bind_hash TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  next TEXT,
  -- The query's step_up; every native flow is a fresh login whatever it says.
  step_up INTEGER NOT NULL DEFAULT 0 CHECK (step_up IN (0, 1)),
  -- Which sign-in the exchange calls and the strength it makes.
  provider TEXT NOT NULL,
  amr TEXT NOT NULL CHECK (amr IN ('oidc', 'magic_link', 'breakglass')),
  created_at INTEGER NOT NULL,
  -- The whole flow: start to exchange.
  expires_at INTEGER NOT NULL,
  -- Set when the callback finished: the code's hash, its own 60 s expiry, and the sealed claims.
  code_hash TEXT,
  code_expires_at INTEGER,
  kek_version INTEGER,
  iv BLOB,
  wrapped_dek BLOB,
  ciphertext BLOB,
  CHECK (
    (code_hash IS NULL AND code_expires_at IS NULL AND kek_version IS NULL AND iv IS NULL
      AND wrapped_dek IS NULL AND ciphertext IS NULL)
    OR (code_hash IS NOT NULL AND code_expires_at IS NOT NULL AND kek_version IS NOT NULL
      AND iv IS NOT NULL AND wrapped_dek IS NOT NULL AND ciphertext IS NOT NULL)
  )
);
CREATE UNIQUE INDEX auth_native_flows_code ON auth_native_flows (code_hash) WHERE code_hash IS NOT NULL;
CREATE INDEX auth_native_flows_expiry ON auth_native_flows (expires_at);

-- The Polaris ID round trip of a native flow points at its row; null for a web sign-in.
ALTER TABLE oidc_flows ADD COLUMN native_id TEXT;

-- Where a session was made. `lifetimeFor` applies the app limits on create and on every touch.
ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT 'web' CHECK (client IN ('web', 'app'));
