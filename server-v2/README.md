# Vibezzz V2 API

Server for ڤايبز / Vibezzz: phone sign-in, families and friends groups, outings, chat, offers, server-checked QR redemption, merchants, subscriptions.

- `schema.sql` – database (Cloudflare D1 / SQLite)
- `src/app.js` – all routes, permissions and business rules
- `src/promo.js` – promotion engine (offer hours, discount maths, quotas)
- `src/util.js` – crypto, validation, Baghdad time
- `src/worker.js` – Cloudflare Workers entry
- `test/` – 30 tests: functional, security, load/race, promotion rules
- `docs/ARCHITECTURE.md` – decisions and why

Run the tests (Node 22, nothing to install):

```
npm test
```

Nothing is deployed. `wrangler.toml` is a template.
