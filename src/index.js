
/**
 * GitHub Profile Analytics
 *
 * Author: Jazzzzz
 * License: MIT
 * Version: 0.1.0
 *
 * Core profile counter and statistics engine.
 */

const VERSION = "0.2.0";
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
                        badge: "/api/badge/{username}"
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
                /^\/api\/(count|stats|badge)\/([^/]+)$/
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

            if (action === "badge") {
                return await renderBadge(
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
