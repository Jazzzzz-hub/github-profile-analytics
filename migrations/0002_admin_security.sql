
-- GitHub Profile Analytics
-- Author: Jazzzzz
-- License: MIT
-- Migration: 0002_admin_security
-- Introduced in version 0.6.1
--
-- Administrator authentication, session management,
-- login protection and administrative audit logging.

-- Administrator sessions
CREATE TABLE IF NOT EXISTS admin_sessions (
    session_hash TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    CHECK (expires_at > created_at)
);

-- Administrator login attempt protection
CREATE TABLE IF NOT EXISTS admin_login_attempts (
    identifier_hash TEXT PRIMARY KEY NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0
        CHECK (failed_attempts >= 0),
    first_attempt_at INTEGER NOT NULL,
    last_attempt_at INTEGER NOT NULL,
    blocked_until INTEGER NOT NULL DEFAULT 0
);

-- Administrative audit logs
CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    target_username TEXT,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Session expiration index
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry
ON admin_sessions (expires_at);

-- Login attempt protection index
CREATE INDEX IF NOT EXISTS idx_admin_login_blocked
ON admin_login_attempts (blocked_until);

-- Administrative audit log index
CREATE INDEX IF NOT EXISTS idx_admin_audit_created
ON admin_audit_logs (created_at);
