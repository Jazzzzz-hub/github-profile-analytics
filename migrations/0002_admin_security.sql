-- Administrator security; introduced in v0.6.0 (MIT, Jazzzzz)
CREATE TABLE IF NOT EXISTS admin_sessions (session_hash TEXT PRIMARY KEY NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_activity_at INTEGER NOT NULL, CHECK(expires_at > created_at));
CREATE TABLE IF NOT EXISTS admin_login_attempts (identifier_hash TEXT PRIMARY KEY NOT NULL, failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempts >= 0), first_attempt_at INTEGER NOT NULL, last_attempt_at INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS admin_audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target_username TEXT, details TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_login_blocked ON admin_login_attempts(blocked_until);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at);
