CREATE TABLE IF NOT EXISTS account_plans (
 owner_id TEXT PRIMARY KEY NOT NULL,
 account_token TEXT UNIQUE NOT NULL,
 transaction_id TEXT UNIQUE,
 environment TEXT,
 purchased_at INTEGER NOT NULL DEFAULT 0,
 verified_at INTEGER NOT NULL DEFAULT 0,
 expires_at INTEGER NOT NULL DEFAULT 0,
 month TEXT NOT NULL DEFAULT '',
 audio_ms INTEGER NOT NULL DEFAULT 0,
 questions INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS prevent_deleted_plan BEFORE INSERT ON account_plans
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE owner_id=NEW.owner_id)
BEGIN
 SELECT RAISE(ABORT, 'Account is being removed');
END;
CREATE TRIGGER IF NOT EXISTS purge_plan AFTER INSERT ON account_deletions BEGIN
 DELETE FROM account_plans WHERE owner_id=NEW.owner_id;
END;
