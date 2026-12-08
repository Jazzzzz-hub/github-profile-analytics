
/**
 * GitHub Profile Analytics
 *
 * Author: Jazzzzz
 * License: MIT
 * Version: 0.5.1
 *
 * Core profile counter and statistics engine.
 */

const VERSION = "0.5.1";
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
    if (!response.ok) return response;
    return renderBadge(db, username, params);
}

async function analytics(db, username, params) {
    const raw = params.get("days") || "30";
    if (!["7", "30", "90"].includes(raw)) return json({status:"error", message:"days must be 7, 30 or 90"},400);
    const days = Number(raw);
    const now = new Date();
    const date = offset => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()+offset)).toISOString().slice(0,10);
    const today = date(0);
    const result = await db.batch([
        db.prepare("SELECT username,total_views,cooldown_seconds FROM profiles WHERE username=?").bind(username),
        db.prepare(`SELECT COALESCE(SUM(d.suppressed_views),0) AS suppressed FROM daily_stats d JOIN profiles p ON p.id=d.profile_id WHERE p.username=?`).bind(username),
        db.prepare(`SELECT d.stat_date,d.views,d.suppressed_views FROM daily_stats d JOIN profiles p ON p.id=d.profile_id WHERE p.username=? AND d.stat_date BETWEEN ? AND ? ORDER BY d.stat_date`).bind(username,date(1-Math.max(days,30)),today)
    ]);
    const profile = result[0].results[0];
    if (!profile) return json({status:"error",message:"Profile not registered."},404);
    const map = new Map(result[2].results.map(r=>[r.stat_date,r]));
    const series = Array.from({length:days},(_,i)=> {const day=date(i-days+1); const row=map.get(day); return {date:day,views:row?.views??0,suppressed:row?.suppressed_views??0};});
    const sum = n => Array.from({length:n},(_,i)=>map.get(date(-i))?.views??0).reduce((a,b)=>a+b,0);
    return json({status:"success",endpoint:"analytics",version:VERSION,username:profile.username,timezone:"UTC",counting_mode:"cooldown",cooldown_seconds:profile.cooldown_seconds,total_views:profile.total_views,total_suppressed:result[1].results[0].suppressed,today_views:sum(1),last_7_days:sum(7),last_30_days:sum(30),days,series});
}

function dashboard() {
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub Profile Analytics</title><style>
    :root{color-scheme:dark;--bg:#0d1117;--panel:#161b22;--text:#e6edf3;--muted:#9ba7b5;--line:#30363d;--accent:#58a6ff}body.light{color-scheme:light;--bg:#f6f8fa;--panel:white;--text:#24292f;--muted:#57606a;--line:#d0d7de;--accent:#0969da}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px system-ui}main{max-width:1060px;margin:auto;padding:32px 20px}header,.toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between}h1{font-size:26px;margin:0}h2{font-size:17px}p,small{color:var(--muted)}a{color:var(--accent)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:20px 0}.panel,.metric{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:18px;margin-bottom:14px}.metric strong{display:block;font-size:27px;margin-top:8px}button,input,select{font:inherit;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:8px}button{cursor:pointer}input{max-width:100%}#chart{display:flex;align-items:end;gap:3px;height:190px;border-bottom:1px solid var(--line);padding-top:8px}.day{flex:1;min-width:0;display:flex;align-items:end;gap:1px;height:100%}.bar{flex:1;border-radius:2px 2px 0 0}.accepted{background:#238636}.suppressed{background:#d29922}.legend{display:flex;justify-content:space-between;gap:12px;margin-top:10px;color:var(--muted)}#markdown{width:100%;margin:12px 0}#preview{max-width:100%}footer{color:var(--muted);margin-top:20px}form{display:flex;gap:8px;flex-wrap:wrap}#error{color:#f85149}
    </style></head><body><main><header><div><h1>GitHub Profile Analytics</h1><p>v0.5.1 / Developed by Jazzzzz</p></div><button id="theme">Toggle theme</button></header><form id="form"><input id="user" value="Jazzzzz-hub" aria-label="GitHub username" required><select id="days" aria-label="Date range"><option>7</option><option selected>30</option><option>90</option></select><button>Load analytics</button></form><p id="error" role="alert"></p><div class="grid" id="metrics"></div><section class="panel"><div class="toolbar"><h2>Daily activity (UTC)</h2><button id="csv" disabled>Export CSV</button></div><p id="scale"></p><div id="chart" aria-label="Daily accepted and suppressed requests"></div><div class="legend"><span id="start"></span><span>Green: accepted / Gold: suppressed</span><span id="end"></span></div></section><section class="panel"><h2>Badge customiser</h2><form id="badgeform"><select id="label" aria-label="Badge label"><option>Profile Views</option><option>GitHub Views</option><option>Profile Hits</option><option>Profile Activity</option><option>Total Views</option><option>Accepted Views</option><option>Profile Requests</option><option>View Count</option><option value="custom">Custom Label</option></select><input id="customLabel" maxlength="40" placeholder="Enter custom label" aria-label="Custom badge label" hidden disabled><input id="color" type="color" value="#238636" aria-label="Badge colour"><select id="style" aria-label="Badge style"><option>flat</option><option>flat-square</option><option>for-the-badge</option></select><button>Preview</button></form><p><img id="preview" alt="Read-only badge preview"></p><input id="markdown" readonly aria-label="GitHub Markdown"><button id="copy">Copy Markdown</button><p>Preview and analytics requests never increment the counter.</p></section><footer>Counts represent cooldown-filtered requests, not unique visitors. GitHub caching may prevent requests from reaching the service. <a href="https://github.com/Jazzzzz-hub/github-profile-analytics">Source code</a></footer></main><script src="/dashboard.js"></script></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
}

function dashboardScript() {
    const code = String.raw`const $=id=>document.getElementById(id);let data=null;let active="Jazzzzz-hub";let requestId=0;
    function preview(){const label=$("label").value==="custom"?($("customLabel").value.trim()||"Profile Views"):$("label").value;const q=new URLSearchParams({label,color:$("color").value.slice(1),style:$("style").value});const path=encodeURIComponent(active)+"?"+q;$("preview").src="/api/badge/"+path;$("markdown").value="![Profile Views]("+location.origin+"/api/live/"+path+")";}
    async function load(){const id=++requestId;$("error").textContent="";$("csv").disabled=true;try{const res=await fetch("/api/analytics/"+encodeURIComponent($("user").value.trim())+"?days="+$("days").value);const d=await res.json();if(id!==requestId)return;if(!res.ok)throw Error(d.message||"Unable to load analytics");data=d;active=d.username;$("metrics").replaceChildren();for(const [label,val] of [["Lifetime accepted",d.total_views],["Today",d.today_views],["Last 7 days",d.last_7_days],["Last 30 days",d.last_30_days],["Lifetime suppressed",d.total_suppressed],["Cooldown",d.cooldown_seconds+"s"]]){const box=document.createElement("div");box.className="metric";const title=document.createElement("small");title.textContent=label;const value=document.createElement("strong");value.textContent=val;box.append(title,value);$("metrics").append(box)}const max=Math.max(1,...d.series.map(x=>Math.max(x.views,x.suppressed)));$("scale").textContent="Chart maximum: "+max+" requests per day";$("chart").replaceChildren();for(const row of d.series){const day=document.createElement("div");day.className="day";day.title=row.date+": "+row.views+" accepted, "+row.suppressed+" suppressed";for(const [key,cls] of [["views","accepted"],["suppressed","suppressed"]]){const bar=document.createElement("div");bar.className="bar "+cls;bar.style.height=(row[key]/max*100)+"%";day.append(bar)}$("chart").append(day)}$("start").textContent=d.series[0].date;$("end").textContent=d.series.at(-1).date;$("csv").disabled=false;preview()}catch(e){if(id===requestId){data=null;$("metrics").replaceChildren();$("chart").replaceChildren();$("error").textContent=e.message}}}
    $("label").onchange=()=>{const custom=$("label").value==="custom";$("customLabel").hidden=!custom;$("customLabel").disabled=!custom;if(custom)$("customLabel").focus();preview()};$("customLabel").oninput=preview;$("form").onsubmit=e=>{e.preventDefault();load()};$("badgeform").onsubmit=e=>{e.preventDefault();preview()};$("theme").onclick=()=>document.body.classList.toggle("light");$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("markdown").value);$("copy").textContent="Copied"}catch{$("markdown").select()}};$("csv").onclick=()=>{if(!data)return;const csv=["date,accepted,suppressed",...data.series.map(x=>[x.date,x.views,x.suppressed].join(","))].join("\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));const a=document.createElement("a");a.href=url;a.download="profile-analytics.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};load();`;
    return new Response(code,{headers:{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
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

            if (path === "/dashboard") return dashboard();
            if (path === "/dashboard.js") return dashboardScript();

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
                        live: "/api/live/{username}",
                        analytics: "/api/analytics/{username}?days=30",
                        dashboard: "/dashboard"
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
                /^\/api\/(count|stats|badge|live|analytics)\/([^/]+)$/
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

            if (action === "live") return renderLiveBadge(env.DB, username, url.searchParams);
            if (action === "analytics") return analytics(env.DB, username, url.searchParams);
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
