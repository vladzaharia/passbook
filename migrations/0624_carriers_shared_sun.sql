-- The Test physical issuer has no tenant keyset, UID import or Live activation path.
CREATE TABLE shared_sun_media (
  id TEXT PRIMARY KEY NOT NULL,
  issuer_ref TEXT NOT NULL CHECK (issuer_ref = 'passbook-test'),
  mode TEXT NOT NULL CHECK (mode = 'test'),
  environment_id TEXT NOT NULL UNIQUE,
  target_digest TEXT NOT NULL UNIQUE CHECK (length(target_digest) = 64 AND target_digest NOT GLOB '*[^a-f0-9]*'),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 4 AND 64 AND slug GLOB 'pb-*'
    AND slug NOT GLOB '*[^a-z0-9-]*'),
  counter INTEGER NOT NULL DEFAULT 0 CHECK (counter BETWEEN 0 AND 16777215),
  state TEXT NOT NULL DEFAULT 'stock' CHECK (state IN ('stock','assigned','lost')),
  created_at INTEGER NOT NULL
);
CREATE TRIGGER shared_sun_stock_only BEFORE INSERT ON shared_sun_media
WHEN NEW.state <> 'stock' OR NEW.counter <> 0
BEGIN SELECT RAISE(ABORT, 'invalid issuer stock'); END;

CREATE TABLE shared_sun_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  media_id TEXT NOT NULL UNIQUE REFERENCES shared_sun_media(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL CHECK (generation = 1),
  issued_at INTEGER NOT NULL
);
CREATE INDEX shared_sun_assignment_account ON shared_sun_assignments(user_id);
CREATE TRIGGER shared_sun_assign_once BEFORE INSERT ON shared_sun_assignments
WHEN NOT EXISTS (SELECT 1 FROM shared_sun_media m JOIN users u ON u.id = NEW.user_id
  WHERE m.id = NEW.media_id AND m.state = 'stock' AND u.status = 'active')
BEGIN SELECT RAISE(ABORT, 'issuer assignment unavailable'); END;
CREATE TRIGGER shared_sun_assigned AFTER INSERT ON shared_sun_assignments
BEGIN UPDATE shared_sun_media SET state = 'assigned' WHERE id = NEW.media_id; END;
CREATE TRIGGER shared_sun_media_transition BEFORE UPDATE ON shared_sun_media
WHEN NEW.id <> OLD.id OR NEW.target_digest <> OLD.target_digest OR NEW.slug <> OLD.slug
  OR NEW.issuer_ref <> OLD.issuer_ref OR NEW.mode <> OLD.mode OR NEW.environment_id <> OLD.environment_id
  OR NEW.created_at <> OLD.created_at OR NEW.counter <> OLD.counter
  OR NOT ((OLD.state = 'stock' AND NEW.state = 'assigned' AND EXISTS (
      SELECT 1 FROM shared_sun_assignments a WHERE a.media_id = NEW.id))
    OR (OLD.state IN ('stock','assigned') AND NEW.state = 'lost'))
BEGIN SELECT RAISE(ABORT, 'invalid issuer transition'); END;

-- The tenant record carries only its own beneficiary and a digest of its independently minted handle.
CREATE TABLE shared_sun_handles (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  handle_digest TEXT NOT NULL UNIQUE CHECK (length(handle_digest) = 64),
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  UNIQUE (org_id, mode, id),
  FOREIGN KEY (org_id, mode, pass_id, relationship_id, relationship_generation)
    REFERENCES profile_relationships(org_id, mode, pass_id, id, relationship_generation) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, subject_id) REFERENCES credential_subjects(org_id, mode, id)
);
CREATE UNIQUE INDEX shared_sun_handle_current ON shared_sun_handles(org_id, mode, relationship_id)
  WHERE ended_at IS NULL;
CREATE INDEX shared_sun_handle_lookup ON shared_sun_handles(org_id, mode, handle_digest);
CREATE TRIGGER shared_sun_handle_end BEFORE UPDATE ON shared_sun_handles
WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.ended_at < OLD.created_at
  OR NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode OR NEW.pass_id <> OLD.pass_id
  OR NEW.relationship_id <> OLD.relationship_id OR NEW.relationship_generation <> OLD.relationship_generation
  OR NEW.subject_id <> OLD.subject_id OR NEW.handle_digest <> OLD.handle_digest OR NEW.created_at <> OLD.created_at
  OR NEW.owner_generation <> OLD.owner_generation OR NEW.credential_generation <> OLD.credential_generation
BEGIN SELECT RAISE(ABORT, 'issuer handle can only end'); END;

-- Only the physical issuer joins a handle to its inventory. No media or account reference is on the handle.
CREATE TABLE shared_sun_components (
  id TEXT PRIMARY KEY NOT NULL,
  assignment_id TEXT NOT NULL REFERENCES shared_sun_assignments(id) ON DELETE CASCADE,
  handle_id TEXT NOT NULL UNIQUE REFERENCES shared_sun_handles(id) ON DELETE CASCADE
);
CREATE INDEX shared_sun_components_assignment ON shared_sun_components(assignment_id);
CREATE TRIGGER shared_sun_component_authority BEFORE INSERT ON shared_sun_components
WHEN NOT EXISTS (
  SELECT 1 FROM shared_sun_assignments a JOIN shared_sun_media m ON m.id = a.media_id
    JOIN shared_sun_handles h ON h.id = NEW.handle_id
    JOIN profile_relationships r ON r.id = h.relationship_id AND r.subject_id = h.subject_id
    JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
    JOIN test_people person ON person.id = l.test_person_id AND person.user_id = a.user_id
    JOIN users u ON u.id = a.user_id AND u.status = 'active'
    JOIN passes p ON p.id = h.pass_id AND p.owner_generation = h.owner_generation
      AND p.credential_generation = h.credential_generation
    JOIN credential_subjects s ON s.id = h.subject_id AND s.status = 'active'
  WHERE a.id = NEW.assignment_id AND m.state = 'assigned' AND h.ended_at IS NULL
    AND r.ended_at IS NULL AND r.owner_generation = p.owner_generation AND person.status = 'active'
    AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')
    AND NOT EXISTS (SELECT 1 FROM shared_sun_components c JOIN shared_sun_handles prior ON prior.id = c.handle_id
      WHERE c.assignment_id = a.id AND prior.org_id = h.org_id AND prior.mode = h.mode AND prior.ended_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'issuer beneficiary mismatch'); END;
