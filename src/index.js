
/**
 * GitHub Profile Analytics
 *
 * Author: Jazzzzz
 * License: MIT
 * Version: 0.1.0
 *
 * Core profile counter and statistics engine.
 */

const VERSION = "0.1.0";
const PROJECT = "GitHub Profile Analytics";

function json(data, status = 200) {
    return Response.json(data, {
        status,
        headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
        }
    });
}

function validUsername(username) {
    return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/
        .test(username) && !username.includes("--");
}

async function getProfile(db, username) {
    return await db.prepare(`
        SELECT
            id,
            username,
            total_views,
            cooldown_seconds,
            created_at,
            updated_at
        FROM profiles
        WHERE username = ?
    `).bind(username).first();
}

async function countView(db, username) {
    const profile = await getProfile(db, username);

    if (!profile) {
        return json({
            status: "error",
            message: "Profile not registered."
        }, 404);
    }

    const today = new Date().toISOString().slice(0, 10);

    const results = await db.batch([
        db.prepare(`
            UPDATE profiles
            SET
                total_views = total_views + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).bind(profile.id),

        db.prepare(`
            INSERT INTO daily_stats (
                profile_id,
                stat_date,
                views,
                suppressed_views
            )
            VALUES (?, ?, 1, 0)
            ON CONFLICT (profile_id, stat_date)
            DO UPDATE SET views = views + 1
        `).bind(profile.id, today),

        db.prepare(`
            SELECT username, total_views
            FROM profiles
            WHERE id = ?
        `).bind(profile.id),

        db.prepare(`
            SELECT views
            FROM daily_stats
            WHERE profile_id = ?
            AND stat_date = ?
        `).bind(profile.id, today)
    ]);

    return json({
        status: "success",
        username: results[2].results[0].username,
        counted: true,
        total_views: results[2].results[0].total_views,
        today_views: results[3].results[0].views,
        counting_mode: "total",
        timestamp: new Date().toISOString()
    });
}

async function getStats(db, username) {
    const profile = await getProfile(db, username);

    if (!profile) {
        return json({
            status: "error",
            message: "Profile not registered."
        }, 404);
    }

    const today = new Date().toISOString().slice(0, 10);

    const stats = await db.prepare(`
        SELECT views, suppressed_views
        FROM daily_stats
        WHERE profile_id = ?
        AND stat_date = ?
    `).bind(profile.id, today).first();

    return json({
        status: "success",
        username: profile.username,
        total_views: profile.total_views,
        today_views: stats?.views ?? 0,
        today_suppressed: stats?.suppressed_views ?? 0,
        cooldown_seconds: profile.cooldown_seconds,
        counting_mode: "total",
        created_at: profile.created_at,
        updated_at: profile.updated_at
    });
}

export default {
    async fetch(request, env) {
        try {
            const url = new URL(request.url);
            const path = url.pathname.replace(/\/+$/, "") || "/";

            if (request.method !== "GET") {
                return json({
                    status: "error",
                    message: "Method not allowed."
                }, 405);
            }

            if (path === "/") {
                return json({
                    project: PROJECT,
                    version: VERSION,
                    author: "Jazzzzz",
                    license: "MIT",
                    status: "online",
                    repository:
                        "https://github.com/Jazzzzz-hub/github-profile-analytics",
                    endpoints: {
                        health: "/health",
                        count: "/api/count/{username}",
                        stats: "/api/stats/{username}"
                    }
                });
            }

            if (path === "/health") {
                const result = await env.DB
                    .prepare("SELECT 1 AS connected")
                    .first();

                return json({
                    status: "online",
                    version: VERSION,
                    database: result?.connected === 1
                        ? "connected"
                        : "unknown"
                });
            }

            const match = path.match(
                /^\/api\/(count|stats)\/([^/]+)$/
            );

            if (!match) {
                return json({
                    status: "error",
                    message: "Endpoint not found."
                }, 404);
            }

            const action = match[1];
            const username = match[2];

            if (!validUsername(username)) {
                return json({
                    status: "error",
                    message: "Invalid GitHub username."
                }, 400);
            }

            if (action === "count") {
                return await countView(env.DB, username);
            }

            return await getStats(env.DB, username);

        } catch (error) {
            console.error("Application error:", error);

            return json({
                status: "error",
                message: "Internal server error."
            }, 500);
        }
    }
};
