
-- GitHub Profile Analytics
-- Author: Jazzzzz
-- License: MIT
-- Migration: 0001_initial_schema
--
-- Core profile counter, historical statistics
-- and request cooldown database architecture.

-- Registered GitHub profiles
CREATE TABLE IF NOT EXISTS profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    total_views INTEGER NOT NULL DEFAULT 0
        CHECK (total_views >= 0),
    cooldown_seconds INTEGER NOT NULL DEFAULT 60
        CHECK (cooldown_seconds >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Daily aggregated statistics
CREATE TABLE IF NOT EXISTS daily_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL,
    stat_date TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0
        CHECK (views >= 0),
    suppressed_views INTEGER NOT NULL DEFAULT 0
        CHECK (suppressed_views >= 0),

    FOREIGN KEY (profile_id)
        REFERENCES profiles(id)
        ON DELETE CASCADE,

    UNIQUE (profile_id, stat_date)
);

-- Request cooldown records
CREATE TABLE IF NOT EXISTS request_cooldowns (
    profile_id INTEGER NOT NULL,
    request_hash TEXT NOT NULL,
    last_counted_at INTEGER NOT NULL,

    PRIMARY KEY (profile_id, request_hash),

    FOREIGN KEY (profile_id)
        REFERENCES profiles(id)
        ON DELETE CASCADE
);

-- Cooldown timestamp index
CREATE INDEX IF NOT EXISTS idx_cooldowns_timestamp
ON request_cooldowns (last_counted_at);
