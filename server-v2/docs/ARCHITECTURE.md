# Vibezzz V2 — architecture and decisions

Nothing here is deployed. The code runs and is tested locally (Node 22, `npm test`, 30 tests).

## Stack
- **API:** Cloudflare Workers (`src/worker.js` → `src/app.js`). Same host family as NarraPaper.
- **Database:** Cloudflare D1 (SQLite). Schema in `schema.sql`, 22 tables, indexes on every lookup path.
- **Photos:** R2 object keys in `users.photo_key` (no data URLs in rows).
- **Client:** the current web app becomes a thin client over this API (RTL Arabic, LTR English).

## Key decisions
| Area | Decision | Why |
|---|---|---|
| Sign-in | Phone + 6-digit SMS code. Codes stored as HMAC, 5 min life, 5 tries, 3 sends per 10 min per phone, 20 per IP. Sessions are random 256-bit tokens stored as SHA-256. | No passwords to leak; stolen DB rows can't be replayed. |
| RBAC | Global role (`user`/`admin`), group role (`owner`/`admin`/`member`) + status (`pending`/`approved`/`removed`/`left`), merchant role (`owner`/`cashier`). Checked in `requireMember`, `requireStaff`, `requireAdmin` on every route. | One place to reason about permissions. |
| Privacy | Phones only to approved members and only if `phone_visible`. Triple names only to the head/admins. Family invite code only to head/admins. Invites keyed by HMAC(pepper, phone). Locations: opt-in rows that expire within 3 h, deleted on "later", removal, cancel. Merchant reports carry counts only. | Phone, location and family data are the sensitive set. |
| One family per person | `family_seats(user_id PRIMARY KEY)` written in the same transaction as the membership. | Enforced by the database, not by app code. |
| Caps 7 / 15 | `INSERT … SELECT … WHERE (count) < max` — the check and the write are one statement. | Concurrent joins can't overshoot (load test: 50 at once → exactly 7). |
| Entitlement | Decided only on the server from `subscriptions` + membership, at QR issue **and again at the till**. | A plan cancelled or a member removed after the QR was made is caught. |
| QR | `VZ2.<jti>.<exp>.<HMAC>`; 60 s life; no personal data inside; a new QR retires the old one (expires_at = 0); single use enforced by `redemptions.jti UNIQUE` + conditional insert in one transaction. | Forgery, editing, screenshots and replays fail (security tests). |
| Savings | Computed from what the cashier enters: BOGO = free item price (bill must hold two items), percent of bill, or fixed; always capped by `max_discount` and the bill. | "Real saving", not a fixed estimate. |
| Quotas | Family: 2 uses per offer per month, one outing = one use (`usage_key = f:group:outing`), one redemption per person per use. Friends: 1 per person per offer per month, group needs 3 active subscribers. Checked inside the insert. | Matches the plan rules already agreed; race-safe. |
| Payments | `subscriptions` (entitlement) is separate from `payments` (rail). Price table on the server; webhook amount must match. Wallet webhooks (Zain Cash, AsiaPay) need an HMAC signature; `UNIQUE(provider, provider_txn)` applies a webhook once. Store receipts (Apple/Google) are verified by the server through `env.verifyStore` before anything turns on. Unused paid days carry over on renewal. | No client can turn on a plan; double webhooks can't double-extend. |
| Store policy | Apple 3.1.1: unlocking in-app features needs In-App Purchase. Apple 3.1.3(e): services consumed outside the app must not use IAP. Vibezzz sits between the two, so the server supports both rails and the choice per platform is a configuration. Get Apple App Review's answer before launch. Merchant plans (B2B) are sold outside the app. | Avoid a rejection or a forced change after launch. |
| Duplicates | `Idempotency-Key` on every write that matters; chat `client_id` unique per sender; outing edits need the current `version` (409 otherwise). | Safe retries on bad networks. |
| Abuse | Rate limits on codes, joins, invites, QR, chat (30/min), merchant sign-up. 20 KB body limit. Text cleaned of control characters, length-checked, stored as text (parameterised SQL only). | |
| Time | Iraq is UTC+3 all year; months, days and hours for offers use Baghdad time. | Offer hours and monthly limits match what people see. |
| Notifications | `GET /groups/:id/feed?since=` returns new messages, changed outings and live locations per group: the source for grouped push (APNs/FCM to be added with the mobile app). | |

## Not done here (needs accounts or decisions)
- Deploy (Cloudflare account), SMS gateway, Zain Cash / AsiaPay merchant accounts, App Store / Play receipt checks, push notifications, merchant scanner app, photo upload to R2.
- Data migration from the demo (the demo's shared database has no trustworthy plan or approval data).
