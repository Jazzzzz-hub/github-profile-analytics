
/**
 * GitHub Profile Analytics
 *
 * Author: Jazzzzz
 * License: MIT
 * Version: 0.4.0
 *
 * Core profile counter and statistics engine.
 */

const VERSION = "0.4.0";
const PROJECT = "GitHub Profile Analytics";

function json(data, status = 200) {
    return Response.json(data, {
        status,
        headers: {
            "Cache-Control": "no-store",
            "X-App-Version": VERSION,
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

    const now = new Date();
    const epoch = Math.floor(now.getTime() / 1000);
    const today = now.toISOString().slice(0, 10);
    const cooldownKey = "global";

    const results = await db.batch([
        db.prepare(`
            INSERT INTO daily_stats (
                profile_id,
                stat_date,
                views,
                suppressed_views
            )
            SELECT
                p.id,
                ?,
                CASE
                    WHEN c.last_counted_at IS NULL
                    OR ? - c.last_counted_at
                        >= p.cooldown_seconds
                    THEN 1 ELSE 0
                END,
                CASE
                    WHEN c.last_counted_at IS NOT NULL
                    AND ? - c.last_counted_at
                        < p.cooldown_seconds
                    THEN 1 ELSE 0
                END
            FROM profiles p
            LEFT JOIN request_cooldowns c
                ON c.profile_id = p.id
                AND c.request_hash = ?
            WHERE p.id = ?
            ON CONFLICT (profile_id, stat_date)
            DO UPDATE SET
                views = views + excluded.views,
                suppressed_views = suppressed_views
                    + excluded.suppressed_views
        `).bind(today, epoch, epoch, cooldownKey, profile.id),

        db.prepare(`
            UPDATE profiles
            SET
                total_views = total_views + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            AND NOT EXISTS (
                SELECT 1
                FROM request_cooldowns c
                WHERE c.profile_id = profiles.id
                AND c.request_hash = ?
                AND ? - c.last_counted_at
                    < profiles.cooldown_seconds
            )
            RETURNING id
        `).bind(profile.id, cooldownKey, epoch),

        db.prepare(`
            INSERT INTO request_cooldowns (
                profile_id,
                request_hash,
                last_counted_at
            )
            SELECT id, ?, ?
            FROM profiles
            WHERE id = ?
            ON CONFLICT (profile_id, request_hash)
            DO UPDATE SET
                last_counted_at = excluded.last_counted_at
            WHERE excluded.last_counted_at
                - request_cooldowns.last_counted_at
                >= (
                    SELECT cooldown_seconds
                    FROM profiles
                    WHERE id = excluded.profile_id
                )
        `).bind(cooldownKey, epoch, profile.id),

        db.prepare(`
            SELECT
                p.username,
                p.total_views,
                p.cooldown_seconds,
                d.views AS today_views,
                d.suppressed_views AS today_suppressed,
                MAX(
                    0,
                    p.cooldown_seconds
                    - (? - c.last_counted_at)
                ) AS cooldown_remaining
            FROM profiles p
            JOIN daily_stats d
                ON d.profile_id = p.id
                AND d.stat_date = ?
            JOIN request_cooldowns c
                ON c.profile_id = p.id
                AND c.request_hash = ?
            WHERE p.id = ?
        `).bind(epoch, today, cooldownKey, profile.id)
    ]);

    const counted = results[1].results.length > 0;
    const stats = results[3].results[0];

    return json({
        status: "success",
        username: stats.username,
        counted: counted,
        total_views: stats.total_views,
        today_views: stats.today_views,
        today_suppressed: stats.today_suppressed,
        counting_mode: "cooldown",
        cooldown_seconds: stats.cooldown_seconds,
        cooldown_remaining: stats.cooldown_remaining,
        endpoint: "count",
        version: VERSION,
        timestamp: now.toISOString()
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
        endpoint: "stats",
        version: VERSION,
        username: profile.username,
        total_views: profile.total_views,
        today_views: stats?.views ?? 0,
        today_suppressed: stats?.suppressed_views ?? 0,
        cooldown_seconds: profile.cooldown_seconds,
        counting_mode: "cooldown",
        created_at: profile.created_at,
        updated_at: profile.updated_at
    });
}

function escapeXml(value) {
    return String(value).replace(/[<>&"']/g, character => ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;"
    })[character]);
}

function validColor(value, fallback) {
    return /^[0-9a-fA-F]{6}$/.test(value || "")
        ? "#" + value
        : fallback;
}

async function renderBadge(db, username, params) {
    const profile = await getProfile(db, username);

    if (!profile) {
        return json({
            status: "error",
            message: "Profile not registered."
        }, 404);
    }

    const styles = ["flat", "flat-square", "for-the-badge"];

    const requestedStyle = params.get("style");
    const style = styles.includes(requestedStyle)
        ? requestedStyle
        : "flat";

    const color = validColor(
        params.get("color"),
        "#007ec6"
    );

    const labelColor = validColor(
        params.get("labelColor"),
        "#555555"
    );

    let label = (params.get("label") || "Profile Views")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .slice(0, 40);

    if (style === "for-the-badge") {
        label = label.toUpperCase();
    }

    const count = String(profile.total_views);

    const height = style === "for-the-badge" ? 28 : 20;
    const radius = style === "flat" ? 3 : 0;
    const fontSize = 11;

    const labelWidth = Math.max(40, label.length * 11 + 16);
    const countWidth = Math.max(30, count.length * 8 + 16);
    const width = labelWidth + countWidth;
    const textY = height / 2 + 4;

    const svg = `
<svg xmlns="http://www.w3.org/2000/svg"
     width="${width}"
     height="${height}"
     role="img"
     aria-label="${escapeXml(label)}: ${count}">

    <title>${escapeXml(label)}: ${count}</title>

    <clipPath id="badge">
        <rect width="${width}"
              height="${height}"
              rx="${radius}"/>
    </clipPath>

    <g clip-path="url(#badge)">
        <rect width="${labelWidth}"
              height="${height}"
              fill="${labelColor}"/>

        <rect x="${labelWidth}"
              width="${countWidth}"
              height="${height}"
              fill="${color}"/>
    </g>

    <g fill="#ffffff"
       text-anchor="middle"
       font-family="Verdana,Arial,sans-serif"
       font-size="${fontSize}">

        <text x="${labelWidth / 2}"
              y="${textY}">${escapeXml(label)}</text>

        <text x="${labelWidth + countWidth / 2}"
              y="${textY}">${count}</text>
    </g>
</svg>`;

    return new Response(svg.trim(), {
        status: 200,
        headers: {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "no-store, max-age=0",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy":
                "default-src 'none'; sandbox"
        }
    });
}

    async function renderLiveBadge(db, username, params) {
        const response = await countView(db, username);

        if (!response.ok) {
            return response;
        }

        return await renderBadge(db, username, params);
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
                        stats: "/api/stats/{username}",
                        badge: "/api/badge/{username}",
                        live: "/api/live/{username}"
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
                /^\/api\/(count|stats|badge|live)\/([^/]+)$/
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

            if (action === "badge") {
                    return await renderBadge(
                    env.DB,
                    username,
                    url.searchParams
                );
            }
            if (action === "live") {
                return await renderLiveBadge(
                    env.DB,
                    username,
                    url.searchParams
                );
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
