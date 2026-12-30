-- Persist only the minimum account-linked restriction needed for cross-platform safety.
-- No exact ages, birthdays, Apple identifiers, or declaration/verification method.
CREATE TABLE IF NOT EXISTS account_age_access (
 owner_id TEXT PRIMARY KEY NOT NULL,
 band TEXT NOT NULL CHECK(band IN ('under13','13-15','16-17')),
 observed_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS prevent_deleted_age_access BEFORE INSERT ON account_age_access
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE owner_id=NEW.owner_id)
BEGIN
 SELECT RAISE(ABORT, 'Account is being removed');
END;
-- The deletion service erases this row only after the identity provider
-- confirms closure. A failed closure must not restore cloud access.
