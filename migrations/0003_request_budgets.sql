-- GitHub Profile Analytics
-- Author: Jazzzzz
-- License: MIT
-- Introduced in version 0.7.0
CREATE TABLE IF NOT EXISTS api_request_budgets (
    scope TEXT PRIMARY KEY NOT NULL CHECK (scope IN ('counting','reading','login')),
    minute_window INTEGER NOT NULL,
    minute_count INTEGER NOT NULL CHECK (minute_count >= 0),
    day_window INTEGER NOT NULL,
    day_count INTEGER NOT NULL CHECK (day_count >= 0)
);
