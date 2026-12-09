
/**
 * GitHub Profile Analytics
 *
 * Author: Jazzzzz
 * License: MIT
 * Version: 0.9.1
 *
 * Core profile counter and statistics engine.
 */

const VERSION = "0.9.1";
const PROJECT = "GitHub Profile Analytics";

// Fixed-window budgets shared by all Worker locations through D1.
// Constant scope keys keep the limiter table bounded; no visitor IP is stored here.
const REQUEST_BUDGETS = Object.freeze({
    counting: { minute: 60, day: 5000 },
    reading: { minute: 120, day: 10000 },
    login: { minute: 20, day: 300 }
});

async function reserveRequest(db, scope) {
    const budget = REQUEST_BUDGETS[scope];
    if (!budget) throw new Error('Unknown rate limit scope');
    // All clock calculations use SQLite's clock in the same statement.
    // The conditional UPSERT is atomic, including across Worker instances.
    const row = await db.prepare(`
        INSERT INTO api_request_budgets
            (scope, minute_window, minute_count, day_window, day_count)
        VALUES (?, unixepoch()/60, 1, unixepoch()/86400, 1)
        ON CONFLICT(scope) DO UPDATE SET
            minute_count = CASE WHEN excluded.minute_window > minute_window
                THEN 1 ELSE minute_count + 1 END,
            minute_window = MAX(minute_window, excluded.minute_window),
            day_count = CASE WHEN excluded.day_window > day_window
                THEN 1 ELSE day_count + 1 END,
            day_window = MAX(day_window, excluded.day_window)
        WHERE (excluded.minute_window > minute_window OR minute_count < ?)
          AND (excluded.day_window > day_window OR day_count < ?)
        RETURNING scope
    `).bind(scope, budget.minute, budget.day).first();
    return Boolean(row);
}

function rateLimited(scope) {
    return Response.json({status:'error', code:'rate_limited',
        message:'Service request budget reached. Try again later.',
        scope, version:VERSION}, {status:429, headers:{
        'Cache-Control':'no-store', 'X-App-Version':VERSION
    }});
}

// Preserve route-specific CSP and the same-origin admin referrer policy.
function secureResponse(response) {
    const headers = new Headers(response.headers);
    headers.set('X-Content-Type-Options','nosniff');
    headers.set('X-Frame-Options','DENY');
    headers.set('X-App-Version',VERSION);
    headers.set('Strict-Transport-Security','max-age=31536000');
    headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy','same-origin');
    if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}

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
                    WHEN p.cooldown_seconds = 0 OR c.last_counted_at IS NULL
                    OR ? - c.last_counted_at
                        >= p.cooldown_seconds
                    THEN 1 ELSE 0
                END,
                CASE
                    WHEN p.cooldown_seconds > 0 AND c.last_counted_at IS NOT NULL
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
            AND (cooldown_seconds = 0 OR NOT EXISTS (
                SELECT 1
                FROM request_cooldowns c
                WHERE c.profile_id = profiles.id
                AND c.request_hash = ?
                AND ? - c.last_counted_at
                    < profiles.cooldown_seconds
            ))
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
                last_counted_at = MAX(request_cooldowns.last_counted_at, excluded.last_counted_at)
            WHERE (SELECT cooldown_seconds FROM profiles WHERE id = excluded.profile_id) = 0 OR excluded.last_counted_at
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
                    CASE WHEN p.cooldown_seconds = 0 THEN 0 ELSE p.cooldown_seconds
                    - (? - c.last_counted_at) END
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
        counting_mode: stats.cooldown_seconds === 0 ? "total" : "cooldown",
        cooldown_seconds: stats.cooldown_seconds,
        cooldown_remaining: stats.cooldown_remaining,
        endpoint: "count",
        version: VERSION,
        timestamp: now.toISOString()
    });
}


async function getStats(db, username) {
    const profile = await db.prepare(`
        SELECT p.*, COALESCE(d.views,0) AS today_views,
               COALESCE(d.suppressed_views,0) AS today_suppressed
        FROM profiles p LEFT JOIN daily_stats d
          ON d.profile_id=p.id AND d.stat_date=date('now')
        WHERE p.username=?
    `).bind(username).first();
    if (!profile) return json({status:"error",message:"Profile not registered."},404);

    return json({
        status: "success",
        endpoint: "stats",
        version: VERSION,
        username: profile.username,
        total_views: profile.total_views,
        today_views: profile.today_views,
        today_suppressed: profile.today_suppressed,
        cooldown_seconds: profile.cooldown_seconds,
        counting_mode: profile.cooldown_seconds === 0 ? "total" : "cooldown",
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
    return json({status:"success",endpoint:"analytics",version:VERSION,username:profile.username,timezone:"UTC",counting_mode:profile.cooldown_seconds===0?"total":"cooldown",cooldown_seconds:profile.cooldown_seconds,total_views:profile.total_views,total_suppressed:result[1].results[0].suppressed,today_views:sum(1),last_7_days:sum(7),last_30_days:sum(30),days,series});
}

function dashboard() {
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub Profile Analytics</title><style>
    :root{color-scheme:dark;--bg:#0d1117;--panel:#161b22;--text:#e6edf3;--muted:#9ba7b5;--line:#30363d;--accent:#58a6ff}body.light{color-scheme:light;--bg:#f6f8fa;--panel:white;--text:#24292f;--muted:#57606a;--line:#d0d7de;--accent:#0969da}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px system-ui}main{max-width:1440px;margin:auto;padding:32px 20px}header,.toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between}h1{font-size:26px;margin:0}h2{font-size:17px}p,small{color:var(--muted)}a{color:var(--accent)}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:20px 0}.panel,.metric{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:18px;margin-bottom:14px}.metric strong{display:block;font-size:27px;margin-top:8px}button,input,select{font:inherit;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:8px}button{cursor:pointer}input{max-width:100%}#chart{display:flex;align-items:end;gap:3px;height:260px;border-bottom:1px solid var(--line);padding-top:8px}.day{flex:1;min-width:0;display:flex;align-items:end;gap:1px;height:100%}.bar{flex:1;border-radius:2px 2px 0 0}.accepted{background:#238636}.suppressed{background:#d29922}.legend{display:flex;justify-content:space-between;gap:12px;margin-top:10px;color:var(--muted)}#markdown{width:100%;margin:12px 0}#preview{max-width:100%}footer{color:var(--muted);margin-top:20px}form{display:flex;gap:8px;flex-wrap:wrap}nav{display:flex;gap:18px;flex-wrap:wrap;margin:16px 0 24px}nav a{text-decoration:none}.table-wrap{overflow:auto;max-height:420px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:10px;border-bottom:1px solid var(--line)}th{position:sticky;top:0;background:var(--panel)}.outputs{display:grid;gap:8px}.outputs input{width:100%}.day:focus{outline:2px solid var(--accent)}#error{color:#f85149}.metric{margin-bottom:0}.metric strong{overflow-wrap:anywhere}.chart-frame{display:flex;gap:10px}.axis{display:flex;flex-direction:column;justify-content:space-between;color:var(--muted);font-size:12px;height:260px;text-align:right;min-width:36px}#chart{flex:1;min-width:0;background:repeating-linear-gradient(to top,transparent 0,transparent calc(25% - 1px),var(--line) calc(25% - 1px),var(--line) 25%)}[hidden]{display:none!important}.export-row{display:flex;gap:8px;align-items:center}.export-row input{flex:1;min-width:0}.export-row button{white-space:nowrap}@media(max-width:850px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:420px){.grid{grid-template-columns:1fr}.export-row{flex-wrap:wrap}.metric strong{font-size:22px}}
    </style></head><body><main><header><div><h1>GitHub Profile Analytics</h1><p>v0.9.1 / Developed by Jazzzzz</p></div><button id="theme">Toggle theme</button></header><nav><a href="#overview">Overview</a><a href="#history">History</a><a href="#badges">Badge studio</a><a href="/admin">Administration</a></nav><form id="form"><input id="user" value="Jazzzzz-hub" aria-label="GitHub username" required><select id="days" aria-label="Date range"><option>7</option><option selected>30</option><option>90</option></select><button>Load analytics</button></form><p id="error" role="alert"></p><div id="overview"></div><div class="grid" id="metrics"></div><section class="panel"><div class="toolbar"><h2>Daily activity (UTC)</h2><button id="csv" disabled>Export CSV</button></div><p id="scale"></p><div class="chart-frame"><div class="axis" id="axis" aria-hidden="true"></div><div id="chart" aria-label="Daily accepted and suppressed requests"></div></div><div class="legend"><span id="start"></span><span>Green: accepted / Gold: suppressed</span><span id="end"></span></div></section><section class="panel" id="history"><div class="toolbar"><h2>Daily statistics (UTC)</h2><label><input type="checkbox" id="hideZero"> Hide inactive days</label></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Accepted</th><th>Suppressed</th><th>Total</th></tr></thead><tbody id="historyRows"></tbody></table></div><div class="toolbar"><button id="historyPrev" type="button">Previous</button><span id="historyPage"></span><button id="historyNext" type="button">Next</button></div></section><section class="panel" id="badges"><h2>Badge studio</h2><form id="badgeform"><select id="label" aria-label="Badge label"><option>Profile Views</option><option>GitHub Views</option><option>Profile Hits</option><option>Profile Activity</option><option>Total Views</option><option>Accepted Views</option><option>Profile Requests</option><option>View Count</option><option value="custom">Custom Label</option></select><input id="customLabel" maxlength="40" placeholder="Enter custom label" aria-label="Custom badge label" hidden disabled><select id="palette" aria-label="Colour preset"><option value="238636">Green</option><option value="007ec6">Blue</option><option value="8957e5">Purple</option><option value="dc2626">Red</option><option value="f6821f">Orange</option><option value="21262d">Dark</option><option value="custom">Custom</option></select><input id="color" type="color" value="#238636" aria-label="Badge colour"><select id="style" aria-label="Badge style"><option>flat</option><option>flat-square</option><option>for-the-badge</option></select><button>Preview</button></form><p><img id="preview" alt="Read-only badge preview"></p><div class="outputs"><label>Export format <select id="exportFormat"><option value="markdown">Markdown</option><option value="htmlCode">HTML</option><option value="directUrl">Direct URL</option></select></label><div class="export-row"><input id="exportValue" readonly aria-label="Badge export code"><button id="exportCopy" type="button">Copy</button></div><input id="markdown" hidden readonly><input id="htmlCode" hidden readonly><input id="directUrl" hidden readonly></div><p>Preview and analytics requests never increment the counter.</p></section><footer>Counts represent cooldown-filtered requests, not unique visitors. GitHub caching may prevent requests from reaching the service. <a href="https://github.com/Jazzzzz-hub/github-profile-analytics">Source code</a></footer></main><script src="/dashboard.js"></script></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
}

function dashboardScript() {
    const code = String.raw`const $=id=>document.getElementById(id);let data=null;let active="Jazzzzz-hub";let requestId=0;let historyPage=1;try{document.body.classList.toggle("light",localStorage.getItem("gpa-theme")==="light")}catch{}
    function updateExport(){$("exportValue").value=$($("exportFormat").value).value;$("exportCopy").textContent="Copy";}
    function renderHistory(){const rows=data?[...data.series].reverse().filter(r=>!$("hideZero").checked||r.views+r.suppressed>0):[];const pages=Math.max(1,Math.ceil(rows.length/10));historyPage=Math.min(pages,Math.max(1,historyPage));$("historyRows").replaceChildren();for(const row of rows.slice((historyPage-1)*10,historyPage*10)){const tr=document.createElement("tr");for(const v of [row.date,row.views,row.suppressed,row.views+row.suppressed]){const td=document.createElement("td");td.textContent=v;tr.append(td)}$("historyRows").append(tr)}$("historyPage").textContent="Page "+historyPage+" of "+pages+" · "+rows.length+" days";$("historyPrev").disabled=historyPage===1;$("historyNext").disabled=historyPage===pages;}
    function preview(){const label=$("label").value==="custom"?($("customLabel").value.trim()||"Profile Views"):$("label").value;const q=new URLSearchParams({label,color:$("color").value.slice(1),style:$("style").value});const path=encodeURIComponent(active)+"?"+q;$("preview").src="/api/badge/"+path;const live=location.origin+"/api/live/"+path;$("markdown").value="![Profile Views]("+live+")";$("directUrl").value=live;$("htmlCode").value='<img alt="Profile Views" src="'+live.replace(/&/g,"&amp;")+'">';updateExport();}
    async function load(){const id=++requestId;$("error").textContent="";$("csv").disabled=true;try{const res=await fetch("/api/analytics/"+encodeURIComponent($("user").value.trim())+"?days="+$("days").value);const d=await res.json();if(id!==requestId)return;if(!res.ok)throw Error(d.message||"Unable to load analytics");data=d;active=d.username;$("metrics").replaceChildren();for(const [label,val] of [["Lifetime accepted",d.total_views],["Today",d.today_views],["Last 7 days",d.last_7_days],["Last 30 days",d.last_30_days],["Lifetime suppressed",d.total_suppressed],["Total recorded requests",d.total_views+d.total_suppressed],["Suppression rate",(d.total_views+d.total_suppressed?100*d.total_suppressed/(d.total_views+d.total_suppressed):0).toFixed(1)+"%"],["Counting mode",d.cooldown_seconds===0?"Total":d.cooldown_seconds+"s cooldown"]]){const box=document.createElement("div");box.className="metric";const title=document.createElement("small");title.textContent=label;const value=document.createElement("strong");value.textContent=val;box.append(title,value);$("metrics").append(box)}const max=Math.max(4,Math.ceil(Math.max(1,...d.series.map(x=>Math.max(x.views,x.suppressed)))/4)*4);$("axis").replaceChildren();for(let i=4;i>=0;i--){const tick=document.createElement("span");tick.textContent=max*i/4;$("axis").append(tick)}$("scale").textContent="Chart maximum: "+max+" requests per day";$("chart").replaceChildren();for(const row of d.series){const day=document.createElement("div");day.className="day";day.tabIndex=0;day.title=row.date+": "+row.views+" accepted, "+row.suppressed+" suppressed";for(const [key,cls] of [["views","accepted"],["suppressed","suppressed"]]){const bar=document.createElement("div");bar.className="bar "+cls;bar.style.height=(row[key]/max*100)+"%";day.append(bar)}day.setAttribute("aria-label",day.title);day.onfocus=day.onmouseenter=()=>{$("scale").textContent=day.title};$("chart").append(day)}historyPage=1;renderHistory();$("start").textContent=d.series[0].date;$("end").textContent=d.series.at(-1).date;$("csv").disabled=false;preview()}catch(e){if(id===requestId){data=null;$("metrics").replaceChildren();$("chart").replaceChildren();$("historyRows").replaceChildren();$("error").textContent=e.message}}}
    $("label").onchange=()=>{const custom=$("label").value==="custom";$("customLabel").hidden=!custom;$("customLabel").disabled=!custom;if(custom)$("customLabel").focus();preview()};$("customLabel").oninput=preview;$("form").onsubmit=e=>{e.preventDefault();load()};$("badgeform").onsubmit=e=>{e.preventDefault();preview()};$("theme").onclick=()=>{document.body.classList.toggle("light");try{localStorage.setItem("gpa-theme",document.body.classList.contains("light")?"light":"dark")}catch{}};$("palette").onchange=()=>{if($("palette").value!=="custom"){$("color").value="#"+$("palette").value;preview()}};$("color").onchange=()=>{$("palette").value="custom";preview()};$("exportFormat").onchange=updateExport;$("exportCopy").onclick=async()=>{try{await navigator.clipboard.writeText($("exportValue").value);$("exportCopy").textContent="Copied"}catch{$("exportValue").select()}};$("hideZero").onchange=()=>{historyPage=1;renderHistory()};$("historyPrev").onclick=()=>{historyPage--;renderHistory()};$("historyNext").onclick=()=>{historyPage++;renderHistory()};$("csv").onclick=()=>{if(!data)return;const csv=["date,accepted,suppressed",...data.series.map(x=>[x.date,x.views,x.suppressed].join(","))].join("\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));const a=document.createElement("a");a.href=url;a.download="profile-analytics.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};load();`;
    return new Response(code,{headers:{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}

const ADMIN_COOKIE = '__Host-gpa_admin';
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
async function mac(secret, value) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}
function equal(a,b) {
    if (a.length !== b.length) return false;
    let diff=0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
    return diff===0;
}
const adminHeaders = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
function adminPage(title, body, status=200) {
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{background:#0d1117;color:#e6edf3;font:16px system-ui;max-width:1440px;margin:40px auto;padding:20px}section{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:24px}input,button,select{font:inherit;padding:12px;margin:8px 0;border-radius:6px;border:1px solid #484f58}input,select{background:#0d1117;color:white;max-width:90%}section{overflow-x:auto}td{overflow-wrap:anywhere}button{background:#238636;color:white;cursor:pointer}button.danger{background:#a12b35}.reset-panel{border:1px solid #484f58;border-radius:8px;padding:16px;margin:12px 0}.reset-panel h3{margin-top:0} @media(max-width:600px){body{padding:10px;margin:10px auto}section{padding:12px}td,th{padding:6px}input,select{max-width:95%}}a{color:#58a6ff}table{width:100%;text-align:left}td,th{padding:10px;border-bottom:1px solid #30363d}small{color:#8b949e}nav{display:flex;gap:16px;flex-wrap:wrap;margin:16px 0}h2{margin-top:30px;border-top:1px solid #30363d;padding-top:18px}.budget-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.budget-card{border:1px solid #30363d;border-radius:8px;padding:16px}progress{width:100%;accent-color:#58a6ff}.admin-layout{display:grid;grid-template-columns:205px minmax(0,1fr);gap:22px}.sidebar{display:flex;flex-direction:column;gap:6px;margin:0}.sidebar a{display:block;padding:10px;border-radius:6px;text-decoration:none}.sidebar a[aria-current=page]{background:#24354a;color:#a5d3ff}.admin-content{min-width:0;overflow-x:auto}.admin-content h2:first-child{margin-top:0;border:0;padding-top:0}.summary-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.summary-grid strong{display:block;font-size:26px;margin-top:8px}@media(max-width:760px){.admin-layout{grid-template-columns:1fr}.sidebar{flex-direction:row;flex-wrap:wrap}.sidebar a{padding:7px}.summary-grid{grid-template-columns:1fr}}</style><h1>${title}</h1><section>${body}</section><p><small>GitHub Profile Analytics ${VERSION} · Jazzzzz</small></p></html>`,{status,headers:{...adminHeaders,'Content-Type':'text/html; charset=utf-8'}});
}
function loginPage(message='', status=200) {
    return adminPage('Administrator login',`<p>${message || 'Sign in to the private administration centre.'}</p><form method="post" action="/admin/login"><label for="password">Password</label><br><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256"><br><button type="submit">Sign in</button></form><p><a href="/dashboard">Public analytics</a></p>`,status);
}
function adminRedirect(location,cookie) {
    const headers={...adminHeaders,Location:location}; if(cookie) headers['Set-Cookie']=cookie;
    return new Response(null,{status:303,headers});
}
function sessionCookie(value, age) { return `${ADMIN_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`; }
async function readPassword(request) {
    if (request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded' || !request.body) return null;
    const reader=request.body.getReader(); let size=0; let body=''; const decoder=new TextDecoder();
    while(true){const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>4096){await reader.cancel(); return null;} body+=decoder.decode(value,{stream:true});}
    body+=decoder.decode(); const params=new URLSearchParams(body); if(params.getAll('password').length!==1) return null; const password=params.get('password'); return password && password.length<=256 ? password : null;
}
async function readAdminForm(request) {
    if (request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded' || !request.body) return null;
    const reader=request.body.getReader(); const decoder=new TextDecoder(); let size=0, body='';
    while(true) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>4096){await reader.cancel();return null;} body+=decoder.decode(value,{stream:true}); }
    const params=new URLSearchParams(body+decoder.decode());
    const seen=new Set(); for(const key of params.keys()){if(seen.has(key)) return null;seen.add(key);}
    return params;
}
async function adminRoute(request,env,path,url) {
    if (!env.ADMIN_PASSWORD || typeof env.ADMIN_PASSWORD !== 'string' || env.ADMIN_PASSWORD.length<20 || env.ADMIN_PASSWORD.length>256 || typeof env.SESSION_SECRET !== 'string' || env.SESSION_SECRET.length<43 || env.SESSION_SECRET.length>1024 || /^REPLACE_ME/i.test(env.ADMIN_PASSWORD) || /^REPLACE_ME/i.test(env.SESSION_SECRET)) return adminPage('Administration unavailable','Secure configuration is incomplete.',503);
    const db=env.DB;
    let now=Math.floor(Date.now()/1000);
    const secret=env.SESSION_SECRET;
    const allowed = path === '/admin' ? ['GET'] : path === '/admin/login' ? ['GET','POST'] : ['/admin/logout','/admin/profiles','/admin/sessions','/admin/reset'].includes(path) ? ['POST'] : [];
    if (!allowed.length) return adminPage('Not found','This operation is not available.',404);
    if (!allowed.includes(request.method)) return adminPage('Method not allowed','',405);
    if(request.method==='POST' && request.headers.get('Origin')!==url.origin) return adminPage('Forbidden','Invalid request origin.',403);
    const authKey=await mac(secret,'auth-v2:'+env.ADMIN_PASSWORD);
    if(path==='/admin/login') {
        if(request.method==='GET') return loginPage();
        if(request.method!=='POST') return adminPage('Method not allowed','',405);
        if (!await reserveRequest(db, 'login')) return adminPage('Too many attempts','The service login budget is exhausted. Try again later.',429);
        const password=await readPassword(request); if(password===null) return loginPage('Invalid login request.',400);
        now=Math.floor(Date.now()/1000);
        const identifier=await mac(secret,'login:'+ (request.headers.get('CF-Connecting-IP') || 'unknown'));
        // Reserve an attempt atomically before checking the password. A fifth failure blocks further attempts.
        const attempt=await db.prepare(`INSERT INTO admin_login_attempts(identifier_hash,failed_attempts,first_attempt_at,last_attempt_at,blocked_until) VALUES (?,1,?,?,0)
        ON CONFLICT(identifier_hash) DO UPDATE SET failed_attempts=CASE WHEN first_attempt_at<=? THEN 1 ELSE failed_attempts+1 END, first_attempt_at=CASE WHEN first_attempt_at<=? THEN excluded.first_attempt_at ELSE first_attempt_at END,last_attempt_at=excluded.last_attempt_at,blocked_until=CASE WHEN first_attempt_at>? AND failed_attempts>=4 THEN ? ELSE 0 END WHERE blocked_until<=? RETURNING failed_attempts`).bind(identifier,now,now,now-900,now-900,now-900,now+900,now).first();
        if(!attempt) return loginPage('Too many attempts. Try again later.',429);
        if(!equal(await mac(secret,'password:'+password),await mac(secret,'password:'+env.ADMIN_PASSWORD))) return loginPage('Invalid password.',401);
        const token=hex(crypto.getRandomValues(new Uint8Array(32)));
        const signature=await mac(authKey,'cookie:'+token), hash=await mac(authKey,'session:'+token);
        await db.batch([db.prepare('DELETE FROM admin_login_attempts WHERE identifier_hash=?').bind(identifier),db.prepare('DELETE FROM admin_sessions WHERE expires_at<=? OR last_activity_at<=?').bind(now,now-1800),db.prepare('INSERT INTO admin_sessions(session_hash,created_at,expires_at,last_activity_at) VALUES (?,?,?,?)').bind(hash,now,now+28800,now),db.prepare("INSERT INTO admin_audit_logs(action) VALUES ('login')")]);
        return adminRedirect('/admin',sessionCookie(token+'.'+signature,28800));
    }
    const cookie=(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(ADMIN_COOKIE+'='))?.slice(ADMIN_COOKIE.length+1)||'';
    const match=cookie.match(/^([a-f0-9]{64})\.([a-f0-9]{64})$/);
    if(!match || !equal(match[2],await mac(authKey,'cookie:'+match[1]))) return adminRedirect('/admin/login');
    const hash=await mac(authKey,'session:'+match[1]);
    const session=await db.prepare('UPDATE admin_sessions SET last_activity_at=MAX(last_activity_at,?) WHERE session_hash=? AND expires_at>? AND last_activity_at>? RETURNING session_hash').bind(now,hash,now,now-1800).first();
    if(!session) return adminRedirect('/admin/login',sessionCookie('',0));
    const csrf = await mac(authKey, 'admin-csrf:' + hash);
    // Guard sensitive writes at execution time, not only before form parsing.
    const liveSession = "EXISTS (SELECT 1 FROM admin_sessions WHERE session_hash=? AND expires_at>? AND last_activity_at>?)";
    let writeTime=now;
    const guarded = (sql, ...args) => db.prepare(sql.replace('/*session*/',liveSession)).bind(...args,hash,writeTime,writeTime-1800);
    const sessionCheck = () => db.prepare('SELECT 1 AS ok FROM admin_sessions WHERE session_hash=? AND expires_at>? AND last_activity_at>?').bind(hash,writeTime,writeTime-1800);
    if(path==='/admin/logout' && request.method==='POST') {
        const form = await readAdminForm(request);
        writeTime=Math.floor(Date.now()/1000);
        if (!form || !equal(form.get('csrf') || '', csrf)) return adminPage('Forbidden','Invalid form token.',403);
        await db.batch([guarded("INSERT INTO admin_audit_logs(action) SELECT 'logout' WHERE /*session*/"),guarded('DELETE FROM admin_sessions WHERE session_hash=? AND /*session*/',hash)]);
        return adminRedirect('/admin/login',sessionCookie('',0));
    }
    if (path === '/admin/profiles' && request.method === 'POST') {
        const form = await readAdminForm(request);
        writeTime=Math.floor(Date.now()/1000);
        if (!form || !equal(form.get('csrf') || '', csrf)) {
            return adminPage('Forbidden', 'Invalid form token.', 403);
        }
        const username = (form.get('username') || '').trim();
        const action = form.get('action');
        const raw = form.get('cooldown') || '';
        const cooldown = Number(raw);
        if (!validUsername(username) || !/^[0-9]+$/.test(raw) ||
            !Number.isInteger(cooldown) || (cooldown !== 0 && cooldown < 10) || cooldown > 3600) {
            return adminPage('Invalid settings', '<p>Use a valid GitHub username and total mode (0) or a cooldown between 10 and 3600 seconds.</p><a href="/admin">Return to administration</a>', 400);
        }
        if (action === 'register') {
            // The unique constraint rejects duplicate names, including case variants.
            const result = await db.batch([
                guarded('INSERT INTO profiles(username,cooldown_seconds) SELECT ?,? WHERE /*session*/ ON CONFLICT(username) DO NOTHING RETURNING id',username,cooldown),
                guarded("INSERT INTO admin_audit_logs(action,target_username,details) SELECT 'profile_registered',?,? WHERE changes()=1 AND /*session*/",username,JSON.stringify({cooldown_seconds:cooldown})), sessionCheck()
            ]);
            if (!result[2].results.length) return adminRedirect('/admin/login',sessionCookie('',0));
            if (!result[0].results.length) return adminPage('Profile already registered','<a href="/admin">Return to administration</a>',409);
        } else if (action === 'settings') {
            const result = await db.batch([
                guarded("INSERT INTO admin_audit_logs(action,target_username,details) SELECT 'cooldown_updated',username,json_object('previous_cooldown',cooldown_seconds,'new_cooldown',?) FROM profiles WHERE username=? AND cooldown_seconds<>? AND /*session*/",cooldown,username,cooldown),
                guarded('UPDATE profiles SET cooldown_seconds=?,updated_at=CURRENT_TIMESTAMP WHERE username=? AND cooldown_seconds<>? AND /*session*/',cooldown,username,cooldown),
                db.prepare('SELECT id FROM profiles WHERE username=?').bind(username),sessionCheck()
            ]);
            if (!result[3].results.length) return adminRedirect('/admin/login',sessionCookie('',0));
            if (!result[2].results.length) return adminPage('Profile not found','<a href="/admin">Return to administration</a>',404);
        } else return adminPage('Invalid action','<a href="/admin">Return to administration</a>',400);
        return adminRedirect('/admin?view=profiles');
    }
    if (path === '/admin/sessions' && request.method === 'POST') {
        const form = await readAdminForm(request);
        writeTime=Math.floor(Date.now()/1000);
        if (!form || !equal(form.get('csrf') || '', csrf)) return adminPage('Forbidden','Invalid form token.',403);
        if (form.get('action') !== 'revoke_others') return adminPage('Invalid action','',400);
        const result=await db.batch([
            guarded('DELETE FROM admin_sessions WHERE session_hash<>? AND /*session*/',hash),
            guarded("INSERT INTO admin_audit_logs(action,details) SELECT 'sessions_revoked',json_object('removed',changes()) WHERE /*session*/"),sessionCheck()
        ]);
        if (!result[2].results.length) return adminRedirect('/admin/login',sessionCookie('',0));
        return adminRedirect('/admin?view=sessions');
    }
    if (path === '/admin/reset' && request.method === 'POST') {
        const form = await readAdminForm(request);
        writeTime=Math.floor(Date.now()/1000);
        if (!form || !equal(form.get('csrf') || '', csrf)) return adminPage('Forbidden','Invalid form token.',403);
        const username = form.get('username') || '';
        if (!validUsername(username) || form.get('confirmation') !== username) return adminPage('Confirmation required','Type the exact profile username. <a href="/admin">Return</a>',400);
        const result = await db.batch([
            guarded("INSERT INTO admin_audit_logs(action,target_username,details) SELECT 'statistics_reset',username,json_object('previous_views',total_views,'previous_suppressed',(SELECT COALESCE(SUM(suppressed_views),0) FROM daily_stats WHERE profile_id=profiles.id)) FROM profiles WHERE username=? AND /*session*/",username),
            guarded('DELETE FROM daily_stats WHERE profile_id=(SELECT id FROM profiles WHERE username=?) AND /*session*/',username),
            guarded('DELETE FROM request_cooldowns WHERE profile_id=(SELECT id FROM profiles WHERE username=?) AND /*session*/',username),
            guarded('UPDATE profiles SET total_views=0,updated_at=CURRENT_TIMESTAMP WHERE username=? AND /*session*/ RETURNING id',username),sessionCheck()
        ]);
        if (!result[4].results.length) return adminRedirect('/admin/login',sessionCookie('',0));
        if (!result[3].results.length) return adminPage('Profile not found','<a href="/admin">Return</a>',404);
        return adminRedirect('/admin?view=reset');
    }
    if(path!=='/admin' || request.method!=='GET') return adminPage('Not found','This operation is not available.',404);
    await db.prepare('DELETE FROM admin_sessions WHERE expires_at<=? OR last_activity_at<=?').bind(now,now-1800).run();
    await db.prepare('DELETE FROM admin_login_attempts WHERE identifier_hash IN (SELECT identifier_hash FROM admin_login_attempts WHERE last_attempt_at<=? AND blocked_until<=? LIMIT 100)').bind(now-86400,now).run();
    const profileSearch=(url.searchParams.get('profile_search')||'').trim().slice(0,39);
    const auditSearch=(url.searchParams.get('audit_search')||'').trim().slice(0,80);
    const auditPage=Math.min(10000,Math.max(1,parseInt(url.searchParams.get('audit_page'),10)||1));
    const profilePage=Math.min(10000,Math.max(1,parseInt(url.searchParams.get('profile_page'),10)||1));
    const [profiles,audit,integrity,sessions,budgets,summary,sessionDetails] = await db.batch([
        db.prepare(`SELECT username,total_views,cooldown_seconds FROM profiles WHERE instr(lower(username),lower(?))>0 OR ?='' ORDER BY username LIMIT 21 OFFSET ?`).bind(profileSearch,profileSearch,(profilePage-1)*20),
        db.prepare(`SELECT action,target_username,details,created_at FROM admin_audit_logs WHERE ?='' OR instr(lower(action||' '||coalesce(target_username,'')||' '||coalesce(details,'')),lower(?))>0 ORDER BY id DESC LIMIT 21 OFFSET ?`).bind(auditSearch,auditSearch,(auditPage-1)*20),
        db.prepare(`SELECT p.username,p.total_views,COALESCE(SUM(d.views),0) AS daily_sum FROM profiles p LEFT JOIN daily_stats d ON d.profile_id=p.id GROUP BY p.id HAVING p.total_views<>COALESCE(SUM(d.views),0) LIMIT 100`),
        db.prepare('SELECT COUNT(*) AS total FROM admin_sessions WHERE expires_at>? AND last_activity_at>?').bind(now,now-1800),
        db.prepare('SELECT * FROM api_request_budgets'),
        db.prepare('SELECT COUNT(*) AS total,COALESCE(SUM(total_views),0) AS views FROM profiles'),
        db.prepare('SELECT created_at,expires_at,last_activity_at,CASE WHEN session_hash=? THEN 1 ELSE 0 END AS current_session FROM admin_sessions WHERE expires_at>? AND last_activity_at>? ORDER BY current_session DESC,last_activity_at DESC LIMIT 100').bind(hash,now,now-1800)
    ]);
    const options = current => [...new Set([0,10,30,60,120,300,600,900,1800,3600,current])].sort((a,b)=>a-b).map(v=>`<option value="${Number(v)}"${v===current?' selected':''}>${v===0?'Total — no cooldown':Number(v)+' seconds'}</option>`).join('');
    const token = `<input type="hidden" name="csrf" value="${csrf}">`;
    const rows=profiles.results.slice(0,20).map(p=>`<tr><td>${escapeXml(p.username)}</td><td>${Number(p.total_views)}</td><td><form method="post" action="/admin/profiles">${token}<input type="hidden" name="action" value="settings"><input type="hidden" name="username" value="${escapeXml(p.username)}"><select name="cooldown" aria-label="Cooldown for ${escapeXml(p.username)}">${options(p.cooldown_seconds)}</select> <button type="submit">Save</button></form></td></tr>`).join('');
    // Search all registered profiles, independently of the management table limit.
    const search = (url.searchParams.get('reset_search') || '').trim().slice(0, 39);
    const selected = (url.searchParams.get('reset_user') || '').trim();
    let resetResults = '';
    if (selected) {
        const p = validUsername(selected) ? await getProfile(db, selected) : null;
        if (p) {
            const name = escapeXml(p.username);
            resetResults = `<div class="reset-panel"><h3>Selected profile: ${name}</h3><p>Accepted views: ${Number(p.total_views)} · Cooldown: ${p.cooldown_seconds === 0 ? 'Total — no cooldown' : Number(p.cooldown_seconds) + ' seconds'}</p><form method="post" action="/admin/reset">${token}<input type="hidden" name="username" value="${name}"><label>Type ${name} to confirm <input name="confirmation" required maxlength="39" autocomplete="off"></label> <button class="danger" type="submit">Reset statistics</button> <a href="/admin?view=reset#danger-zone">Cancel</a></form></div>`;
        } else {
            resetResults = '<p role="status">Profile not found.</p>';
        }
    } else if (search) {
        const matches = await db.prepare("SELECT username,total_views FROM profiles WHERE instr(lower(username),lower(?))>0 ORDER BY username LIMIT 21").bind(search).all();
        const items = matches.results.slice(0, 20).map(p => `<li><a href="/admin?view=reset&reset_user=${encodeURIComponent(p.username)}#danger-zone">${escapeXml(p.username)}</a> — ${Number(p.total_views)} accepted views</li>`).join('');
        resetResults = items ? `<p>Select a profile:</p><ul>${items}</ul>${matches.results.length > 20 ? '<p>Showing the first 20 matches. Refine your search.</p>' : ''}` : '<p role="status">No matching profiles found.</p>';
    }
    const resets = `<form method="get" action="/admin"><input type="hidden" name="view" value="reset"><label for="reset-search">Search GitHub username</label><br><input id="reset-search" name="reset_search" value="${escapeXml(search || selected.slice(0,39))}" maxlength="39" placeholder="Enter or paste username" required> <button type="submit">Search</button> <a href="/admin?view=reset#danger-zone">Clear</a></form>${resetResults}`;
    const describe=a=>{try{const d=JSON.parse(a.details||'{}');if(a.action==='cooldown_updated')return d.previous_cooldown!==undefined?`Cooldown: ${d.previous_cooldown}s to ${d.new_cooldown}s`:`Cooldown: ${d.cooldown_seconds}s`;if(a.action==='sessions_revoked')return `Sessions removed: ${d.removed}`;if(a.action==='statistics_reset')return `Previous accepted: ${d.previous_views}; suppressed: ${d.previous_suppressed}`;if(a.action==='profile_registered')return `Initial cooldown: ${d.cooldown_seconds}s`;}catch{}return a.details||'-';};
    const logs=audit.results.slice(0,20).map(a=>`<tr><td>${escapeXml(a.created_at)}</td><td>${escapeXml(a.action)}</td><td>${escapeXml(a.target_username||'-')}</td><td>${escapeXml(describe(a))}</td></tr>`).join('');
    const issues=integrity.results.map(p=>`<li>${escapeXml(p.username)}: lifetime ${Number(p.total_views)}, daily sum ${Number(p.daily_sum)}</li>`).join('');
    const paging=(key,page,more,anchor)=>{const link=n=>{const q=new URLSearchParams(url.searchParams);q.set(key,String(n));return '/admin?'+escapeXml(q.toString())+'#'+anchor};return `<p>${page>1?`<a href="${link(page-1)}">Previous</a> · `:''}Page ${page}${more?` · <a href="${link(page+1)}">Next</a>`:''}</p>`};
    const budgetCards=Object.entries(REQUEST_BUDGETS).map(([scope,limits])=>{const row=budgets.results.find(x=>x.scope===scope);const m=row?.minute_window===Math.floor(now/60)?row.minute_count:0;const d=row?.day_window===Math.floor(now/86400)?row.day_count:0;return `<div class="budget-card"><strong>${escapeXml(scope)}</strong><p>Minute: ${m} / ${limits.minute}</p><progress style="accent-color:${m/limits.minute>=0.9?'#f85149':m/limits.minute>=0.7?'#d29922':'#3fb950'}" value="${m}" max="${limits.minute}"></progress><p>Day: ${d} / ${limits.day}</p><progress style="accent-color:${d/limits.day>=0.9?'#f85149':d/limits.day>=0.7?'#d29922':'#3fb950'}" value="${d}" max="${limits.day}"></progress></div>`}).join('');
    const stamp=v=>escapeXml(new Date(Number(v)*1000).toISOString().replace('T',' ').slice(0,19));
    const sessionRows=sessionDetails.results.map(x=>`<tr><td>${x.current_session?'Current session':'Other session'}</td><td>${stamp(x.created_at)}</td><td>${stamp(x.last_activity_at)}</td><td>${stamp(x.expires_at)}</td></tr>`).join('');
    const overview=`<h2>Overview</h2><div class="summary-grid"><div class="budget-card">Registered profiles<strong>${Number(summary.results[0].total)}</strong></div><div class="budget-card">Accepted views<strong>${Number(summary.results[0].views)}</strong></div><div class="budget-card">Active sessions<strong>${Number(sessions.results[0].total)}</strong></div><div class="budget-card">Counter integrity<strong>${issues?'Mismatch':'PASS'}</strong></div></div><h2>Counter consistency</h2>${issues?'<p>Mismatch detected:</p><ul>'+issues+'</ul>':'<p>Lifetime accepted totals match daily accepted totals.</p>'}`;
    const panels={overview,profiles:`<h2 id="profiles">Profile management</h2><form method="get" action="/admin"><input type="hidden" name="view" value="profiles"><input name="profile_search" maxlength="39" placeholder="Search username" aria-label="Search profiles" value="${escapeXml(profileSearch)}"> <button>Search</button> <a href="/admin?view=profiles#profiles">Clear</a></form><table><thead><tr><th>Profile</th><th>Accepted views</th><th>Cooldown</th></tr></thead><tbody>${rows}</tbody></table>${paging("profile_page",profilePage,profiles.results.length>20,"profiles")}<h2>Register profile</h2><form method="post" action="/admin/profiles">${token}<input type="hidden" name="action" value="register"><label>GitHub username <input name="username" required maxlength="39" placeholder="GitHub username"></label> <label>Cooldown <select name="cooldown">${options(60)}</select></label> <button type="submit">Register</button></form><p>Registration reserves a local counter; it does not verify GitHub account ownership.</p>`,sessions:`<h2>Session management</h2><form method="post" action="/admin/sessions">${token}<input type="hidden" name="action" value="revoke_others"><button type="submit">Revoke other sessions</button></form><table><thead><tr><th>Session</th><th>Created (UTC)</th><th>Last activity (UTC)</th><th>Expires (UTC)</th></tr></thead><tbody>${sessionRows}</tbody></table><p><small>Showing up to 100 active sessions. No session identifiers are exposed.</small></p>`,security:`<h2 id="security">Security budgets (UTC)</h2><div class="budget-grid">${budgetCards}</div><p>Service-wide accepted request reservations; not unique visitors.</p>`,audit:`<h2 id="audit">Audit logs (UTC)</h2><form method="get" action="/admin"><input type="hidden" name="view" value="audit"><input name="audit_search" maxlength="80" placeholder="Search action or username" aria-label="Search audit logs" value="${escapeXml(auditSearch)}"> <button>Search</button> <a href="/admin?view=audit#audit">Clear</a></form><table><thead><tr><th>Time</th><th>Action</th><th>Profile</th><th>Details</th></tr></thead><tbody>${logs}</tbody></table>${paging("audit_page",auditPage,audit.results.length>20,"audit")}`,reset:`<h2 id="danger-zone">Danger zone</h2><p>Reset permanently deletes historical accepted and suppressed counts and cooldown records for the selected profile. Audit history is retained.</p>${resets}`};
    const requested=url.searchParams.get('view');
    const view=Object.hasOwn(panels,requested)?requested:(selected||search?'reset':profileSearch||profilePage>1?'profiles':auditSearch||auditPage>1?'audit':'overview');
    const nav=[['overview','Overview'],['profiles','Profiles'],['security','Security'],['sessions','Sessions'],['audit','Audit logs'],['reset','Danger zone']].map(([key,label])=>`<a href="/admin?view=${key}"${view===key?' aria-current="page"':''}>${label}</a>`).join('');
    return adminPage('Administration Centre',`<p>Authenticated · ${Number(sessions.results[0].total)} active session(s)</p><div class="admin-layout"><nav class="sidebar" aria-label="Administration navigation">${nav}<a href="/dashboard">Public analytics</a><form method="post" action="/admin/logout">${token}<button type="submit">Sign out</button></form></nav><div class="admin-content">${panels[view]}</div></div>`);

}

async function routeRequest(request, env) {
        try {
            if (request.url.length > 2048) return json({status:"error",message:"Request URL too long."},414);
            const url = new URL(request.url);
            const path = url.pathname.replace(/\/+$/, "") || "/";

            if (path === "/admin" || path.startsWith("/admin/")) return await adminRoute(request, env, path, url);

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
                        dashboard: "/dashboard",
                        admin: "/admin"
                    }
                });
            }

            if (path === "/health") {
                if (!await reserveRequest(env.DB, "reading")) return rateLimited("reading");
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

            const scope = action === "count" || action === "live" ? "counting" : "reading";
            if (!await reserveRequest(env.DB, scope)) return rateLimited(scope);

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

            if (action === "live") return await renderLiveBadge(env.DB, username, url.searchParams);
            if (action === "analytics") return await analytics(env.DB, username, url.searchParams);
            return await getStats(env.DB, username);

        } catch (error) {
            console.error("Application request failed.");

            return json({
                status: "error",
                message: "Internal server error."
            }, 500);
        }
    }

export default {
    async fetch(request, env) {
        return secureResponse(await routeRequest(request, env));
    }
};
