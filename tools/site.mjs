// Puts the folder site on Cloudflare Pages, and makes the project and the database the first time. Used by .github/workflows/site.yml.
import { execFileSync } from 'node:child_process';
const { CLOUDFLARE_API_TOKEN: token, NAME = 'vibez', DIR = 'site', BRANCH = 'main' } = process.env; /* DIR site-v4 with BRANCH v4 puts a preview next to the live app */
if (!token) { console.log('::notice::The secret CLOUDFLARE_API_TOKEN is missing, so there is nothing to do yet.'); process.exit(); }
const api = async (path, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch('https://api.cloudflare.com/client/v4/' + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) }), x = await r.json();
  if (!x.success) throw Object.assign(Error(`${path.replace(/[0-9a-f]{32}/g, '…')}: HTTP ${r.status} ${JSON.stringify(x.errors)}`), { status: r.status }); return x.result;
};
const accounts = await api('accounts'); if (accounts.length !== 1) throw Error(`the token reaches ${accounts.length} accounts, and must reach one`);
const at = `accounts/${accounts[0].id}/`; console.log('::add-mask::' + accounts[0].id);
// The data of families, friends groups and outings (needs "D1: Edit" on the token).
const db = (await api(at + 'd1/database?per_page=100')).find(x => x.name === NAME + '-data') || await api(at + 'd1/database', { name: NAME + '-data' });
await api(at + `d1/database/${db.uuid}/query`, { sql: 'CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, t INTEGER NOT NULL)' });
await api(at + `d1/database/${db.uuid}/query`, { sql: 'CREATE INDEX IF NOT EXISTS docs_parent ON docs (parent, t)' });
await api(at + `d1/database/${db.uuid}/query`, { sql: 'CREATE TABLE IF NOT EXISTS otp (phone TEXT PRIMARY KEY, h TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL, sent INTEGER NOT NULL, n INTEGER NOT NULL, win INTEGER NOT NULL)' });
await api(at + `d1/database/${db.uuid}/query`, { sql: 'CREATE TABLE IF NOT EXISTS phones (uid TEXT PRIMARY KEY, phone TEXT NOT NULL, t INTEGER NOT NULL)' });
const { WHATSAPP_TOKEN: waToken, WHATSAPP_PHONE_ID: waPhone, WHATSAPP_TEMPLATE: waTpl } = process.env;
const env_vars = waToken && waPhone ? { WA_TOKEN: { type: 'secret_text', value: waToken }, WA_PHONE_ID: { type: 'plain_text', value: waPhone }, WA_TEMPLATE: { type: 'plain_text', value: waTpl || 'vibez_code' } } : null;
if (!env_vars) console.log('::notice::WhatsApp codes are off: add the secrets WHATSAPP_TOKEN and WHATSAPP_PHONE_ID to turn them on.');
const settings = { compatibility_date: '2026-12-01', d1_databases: { DATA: { id: db.uuid } }, ...(env_vars && { env_vars }) }, deployment_configs = { production: settings, preview: settings };
const there = await api(at + 'pages/projects/' + NAME).catch(e => { if (e.status !== 404) throw e; return null; });
const project = there ? await api(at + 'pages/projects/' + NAME, { deployment_configs }, 'PATCH') : await api(at + 'pages/projects', { name: NAME, production_branch: 'main', deployment_configs });
execFileSync('npx', ['--yes', 'wrangler@4.177.0', 'pages', 'deploy', DIR, '--project-name=' + NAME, '--branch=' + BRANCH, '--commit-dirty=true'], { stdio: 'inherit', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accounts[0].id } });
const base = BRANCH === 'main' ? `https://${project.subdomain}/` : `https://${BRANCH}.${project.subdomain}/`; console.log('::notice::The app is at ' + base);
// The page and the data answer.
let bad = 0;
for (const [path, want] of [['', 200], ['manifest.webmanifest', 200], ['icon-512.png', 200], ['f/alexandria-ar.woff2', 200], ['api/me', 401], ['api/otp/status', 401]]) {
  let r; for (let i = 0; i < 12; i++) { try { r = await fetch(base + path); if (r.status === want) break; } catch { } await new Promise(x => setTimeout(x, 10000)); }
  const good = r?.status === want; console.log(good ? 'ok  ' : 'BAD ', '/' + path, r?.status); if (!good) bad++;
}
process.exit(bad ? 1 : 0);
