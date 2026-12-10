import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../src/index.js';
function setup(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO profiles(username,cooldown_seconds) VALUES ('test-user',60),('total-user',0)");
 const DB={prepare(q){let args=[];const stmt=sql.prepare(q);const obj={bind(...a){args=a;return obj},async first(){return stmt.get(...args)??null},async run(){return {meta:stmt.run(...args)}},async all(){return obj.execute()},execute(){return {results:stmt.columns().length?stmt.all(...args):(stmt.run(...args),[])}}};return obj},async batch(stmts){sql.exec('BEGIN');try{const r=stmts.map(s=>s.execute());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 const env={DB,ADMIN_PASSWORD:'local-test-password-only-123',SESSION_SECRET:'local-test-secret-not-for-production-1234567890'};
 const request=(path,init)=>worker.fetch(new Request('https://test.invalid'+path,init),env);
 return {sql,request,env};
}
test('public routes and validation',async()=>{const {request}=setup();assert.equal((await (await request('/')).json()).version,'1.0.0');assert.equal((await request('/dashboard')).status,200);assert.equal((await request('/dashboard.js')).status,200);assert.equal((await request('/health')).status,200);assert.equal((await request('/api/stats/bad--name')).status,400);assert.equal((await request('/api/analytics/test-user?days=8')).status,400);assert.equal((await request('/api/stats/missing')).status,404)});
test('cooldown, total, read-only and analytics',async()=>{const {request,sql}=setup();const count=async u=>(await (await request('/api/count/'+u)).json());assert.equal((await count('test-user')).counted,true);assert.equal((await count('test-user')).counted,false);for(let i=1;i<=5;i++)assert.equal((await count('total-user')).total_views,i);const badge=await request('/api/badge/test-user');assert.match(badge.headers.get('content-type'),/svg/);assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='test-user'").get().total_views,1);assert.equal((await request('/api/live/test-user')).status,200);const a=await (await request('/api/analytics/test-user?days=7')).json();assert.equal(a.series.length,7);assert.equal(a.total_views,1);assert.equal(a.total_suppressed,2)});
test('counting budget exhaustion and renewal',async()=>{const {request,sql}=setup();sql.exec("INSERT INTO api_request_budgets VALUES ('counting',unixepoch()/60,60,unixepoch()/86400,60)");assert.equal((await request('/api/count/total-user')).status,429);assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='total-user'").get().total_views,0);sql.exec("UPDATE api_request_budgets SET minute_window=minute_window-1");assert.equal((await request('/api/count/total-user')).status,200);sql.exec("UPDATE api_request_budgets SET day_count=5000");assert.equal((await request('/api/count/total-user')).status,429);sql.exec("UPDATE api_request_budgets SET day_window=day_window-1");assert.equal((await request('/api/count/total-user')).status,200)});
test('authentication, origin, lockout, expiry',async()=>{const {request,sql,env}=setup();const login=(password,origin='https://test.invalid')=>request('/admin/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password})});assert.equal((await request('/admin')).status,303);assert.equal((await login(env.ADMIN_PASSWORD,'https://other.invalid')).status,403);for(let i=0;i<5;i++)assert.equal((await login('wrong')).status,401);assert.equal((await login(env.ADMIN_PASSWORD)).status,429);sql.exec('DELETE FROM admin_login_attempts');const r=await login(env.ADMIN_PASSWORD);assert.equal(r.status,303);const cookie=r.headers.get('set-cookie');assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);const headers={Cookie:cookie.split(';')[0]};assert.equal((await request('/admin',{headers})).status,200);assert.equal((await request('/admin',{headers:{Cookie:headers.Cookie+'a'}})).status,303);sql.exec('UPDATE admin_sessions SET last_activity_at=unixepoch()-1801');assert.equal((await request('/admin',{headers})).status,303)});

async function signIn(request,env){
 const r=await request('/admin/login',{method:'POST',headers:{Origin:'https://test.invalid','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.ADMIN_PASSWORD})});
 assert.equal(r.status,303);return r.headers.get('set-cookie').split(';')[0];
}
async function csrfFor(request,cookie){const r=await request('/admin',{headers:{Cookie:cookie}});assert.equal(r.status,200);return (await r.text()).match(/name="csrf" value="([a-f0-9]{64})"/)[1];}
function post(request,path,cookie,fields,origin='https://test.invalid'){return request(path,{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});}
test('password rotation invalidates existing cookies and secret placeholders fail closed',async()=>{
 const {request,env}=setup();const cookie=await signIn(request,env);assert.equal((await request('/admin',{headers:{Cookie:cookie}})).status,200);
 env.ADMIN_PASSWORD='new-local-test-password-456';assert.equal((await request('/admin',{headers:{Cookie:cookie}})).status,303);
 const fresh=await signIn(request,env);assert.equal((await request('/admin',{headers:{Cookie:fresh}})).status,200);
 env.SESSION_SECRET='REPLACE_ME'.repeat(5);assert.equal((await request('/admin')).status,503);
});
test('admin writes, confirmation, duplicate names and audit records',async()=>{
 const {request,env,sql}=setup();const cookie=await signIn(request,env),csrf=await csrfFor(request,cookie);
 const register={csrf,action:'register',username:'new-user',cooldown:'0'};
 assert.equal((await post(request,'/admin/profiles',cookie,{...register,csrf:'bad'})).status,403);
 assert.equal((await post(request,'/admin/profiles',cookie,register,'https://other.invalid')).status,403);
 assert.equal((await post(request,'/admin/profiles',cookie,register)).status,303);
 assert.equal((await post(request,'/admin/profiles',cookie,{...register,username:'NEW-USER'})).status,409);
 assert.equal((await post(request,'/admin/profiles',cookie,{csrf,action:'settings',username:'new-user',cooldown:'120'})).status,303);
 assert.equal((await post(request,'/admin/profiles',cookie,{csrf,action:'settings',username:'new-user',cooldown:'120'})).status,303);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM admin_audit_logs WHERE action='cooldown_updated'").get().n,1);
 await request('/api/count/new-user');await request('/api/count/total-user');
 assert.equal((await post(request,'/admin/reset',cookie,{csrf,username:'new-user',confirmation:'wrong'})).status,400);
 assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='new-user'").get().total_views,1);
 assert.equal((await post(request,'/admin/reset',cookie,{csrf,username:'new-user',confirmation:'new-user'})).status,303);
 assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='new-user'").get().total_views,0);
 assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='total-user'").get().total_views,1);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM daily_stats WHERE profile_id=(SELECT id FROM profiles WHERE username='new-user')").get().n,0);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM request_cooldowns WHERE profile_id=(SELECT id FROM profiles WHERE username='new-user')").get().n,0);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM admin_audit_logs WHERE action='statistics_reset'").get().n,1);
});
test('revocation blocks subsequent use and in-flight administrative mutation',async()=>{
 const {request,env,sql}=setup();const first=await signIn(request,env),second=await signIn(request,env);const csrf=await csrfFor(request,first);
 assert.equal((await post(request,'/admin/sessions',first,{csrf,action:'revoke_others'})).status,303);
 assert.equal((await request('/admin',{headers:{Cookie:second}})).status,303);
 assert.equal((await request('/admin',{headers:{Cookie:first}})).status,200);
 await request('/api/count/total-user');
 // Simulate revocation after initial authentication but immediately before the write transaction.
 const original=env.DB.batch.bind(env.DB);env.DB.batch=async statements=>{sql.exec('DELETE FROM admin_sessions');return original(statements)};
 assert.equal((await post(request,'/admin/reset',first,{csrf,username:'total-user',confirmation:'total-user'})).status,303);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM admin_audit_logs WHERE action='statistics_reset'").get().n,0);
 assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='total-user'").get().total_views,1);
});
test('strict form media type, duplicate fields and route methods',async()=>{
 const {request,env}=setup();const cookie=await signIn(request,env),csrf=await csrfFor(request,cookie);
 const headers={Cookie:cookie,Origin:'https://test.invalid','Content-Type':'application/x-www-form-urlencoded-invalid'};
 assert.equal((await request('/admin/reset',{method:'POST',headers,body:'csrf='+csrf})).status,403);
 const form=new URLSearchParams({csrf,username:'total-user',confirmation:'total-user'});form.append('username','test-user');
 assert.equal((await post(request,'/admin/reset',cookie,form)).status,403);
 assert.equal((await request('/admin/reset',{headers:{Cookie:cookie}})).status,405);
 assert.equal((await request('/admin/nonexistent',{headers:{Cookie:cookie}})).status,404);
 assert.equal((await post(request,'/admin/logout',cookie,{csrf})).status,303);
 assert.equal((await request('/admin',{headers:{Cookie:cookie}})).status,303);
});
test('SVG escapes hostile label and invalid colour; security headers present',async()=>{
 const {request}=setup();const r=await request('/api/badge/test-user?'+new URLSearchParams({label:'<script>alert(1)</script>',color:'invalid'}));const svg=await r.text();
 assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('&lt;script&gt;'));assert.ok(svg.includes('#007ec6'));assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.match(r.headers.get('content-security-policy'),/sandbox/);
 const stats=await (await request('/api/stats/test-user')).json();assert.equal(stats.total_views,0);assert.equal(stats.today_views,0);
});

test('absolute session expiry and signing-secret rotation reject existing cookies',async()=>{
 const {request,env,sql}=setup();const first=await signIn(request,env);
 sql.exec('UPDATE admin_sessions SET created_at=unixepoch()-30000,expires_at=unixepoch()-1,last_activity_at=unixepoch()');
 assert.equal((await request('/admin',{headers:{Cookie:first}})).status,303);
 const second=await signIn(request,env);env.SESSION_SECRET='different-local-test-secret-not-for-production-1234567890';
 assert.equal((await request('/admin',{headers:{Cookie:second}})).status,303);
});
test('bounded form bodies, duplicate login fields and escaped audit data',async()=>{
 const {request,env,sql}=setup();
 const headers={Origin:'https://test.invalid','Content-Type':'application/x-www-form-urlencoded'};
 assert.equal((await request('/admin/login',{method:'POST',headers,body:'password='+ 'a'.repeat(5000)})).status,400);
 assert.equal((await request('/admin/login',{method:'POST',headers,body:'password=wrong&password=duplicate'})).status,400);
 const cookie=await signIn(request,env);sql.prepare('INSERT INTO admin_audit_logs(action,details) VALUES (?,?)').run('test','<script>alert(1)</script>');
 const page=await request('/admin?view=audit',{headers:{Cookie:cookie}});const html=await page.text();
 assert.equal(page.status,200);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>alert(1)</script>'));
 assert.equal(page.headers.get('cache-control'),'no-store');assert.match(page.headers.get('content-security-policy'),/form-action 'self'/);
});


test('reading and login minute/day budgets reject and renew independently',async()=>{
 const {request,sql,env}=setup();
 const login=()=>request('/admin/login',{method:'POST',headers:{Origin:'https://test.invalid','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.ADMIN_PASSWORD})});
 sql.exec("INSERT INTO api_request_budgets VALUES ('reading',unixepoch()/60,120,unixepoch()/86400,120),('login',unixepoch()/60,20,unixepoch()/86400,20)");
 const denied=await request('/api/stats/total-user');assert.equal(denied.status,429);assert.equal((await denied.json()).scope,'reading');
 assert.equal((await login()).status,429);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM admin_sessions').get().n,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM admin_login_attempts').get().n,0);
 sql.exec('UPDATE api_request_budgets SET minute_window=minute_window-1');
 assert.equal((await request('/api/stats/total-user')).status,200);assert.equal((await login()).status,303);
 sql.exec("UPDATE api_request_budgets SET day_count=CASE scope WHEN 'reading' THEN 10000 ELSE 300 END");
 assert.equal((await request('/api/badge/total-user')).status,429);assert.equal((await login()).status,429);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM admin_sessions').get().n,1);
 sql.exec('UPDATE api_request_budgets SET day_window=day_window-1');
 assert.equal((await request('/api/badge/total-user')).status,200);assert.equal((await login()).status,303);
 assert.equal(sql.prepare("SELECT total_views FROM profiles WHERE username='total-user'").get().total_views,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM api_request_budgets WHERE day_count=1').get().n,2);
 assert.equal((await request('/api/count/total-user')).status,200);
});
