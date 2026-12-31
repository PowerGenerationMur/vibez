-- Vibezzz V2 database (Cloudflare D1 / SQLite). All times are unix milliseconds (UTC).
-- Money is integer IQD. IDs are random 128-bit strings made by the server.
PRAGMA foreign_keys = ON;

-- ---------- people and sign-in ----------
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  phone         TEXT NOT NULL UNIQUE,          -- E.164, e.g. +9647701112233 (never sent to non-members)
  phone_hash    TEXT NOT NULL UNIQUE,          -- HMAC(pepper, phone): used for invites, never the raw phone
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  photo_key     TEXT,                          -- object key in R2, not a data URL
  avatar        TEXT,
  phone_visible INTEGER NOT NULL DEFAULT 1,    -- 1: group members may see/call the number
  lang          TEXT NOT NULL DEFAULT 'ar' CHECK (lang IN ('ar','en')),
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  created_at    INTEGER NOT NULL,
  deleted_at    INTEGER
);
CREATE TABLE otp_codes (
  phone       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,                   -- HMAC of the 6-digit code, never the code
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX otp_phone ON otp_codes(phone, created_at);
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,                -- SHA-256 of the bearer token
  user_id     TEXT NOT NULL REFERENCES users(id),
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- ---------- groups: one family per person, unlimited friends groups ----------
CREATE TABLE groups (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('family','friends')),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  invite_code TEXT NOT NULL UNIQUE,            -- 8 chars, rotatable by the owner
  owner_id    TEXT NOT NULL REFERENCES users(id),
  max_members INTEGER NOT NULL,                -- family 7, friends 15
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE TABLE group_members (
  group_id    TEXT NOT NULL REFERENCES groups(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  role        TEXT NOT NULL CHECK (role IN ('owner','admin','member')),
  status      TEXT NOT NULL CHECK (status IN ('pending','approved','removed','left')),
  full_name   TEXT,                            -- family only: triple name for the head's check
  relation    TEXT,
  joined_at   INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX gm_user ON group_members(user_id, status);
CREATE INDEX gm_group ON group_members(group_id, status);
-- one family per person, enforced by the primary key (pending or approved seat)
CREATE TABLE family_seats (user_id TEXT PRIMARY KEY REFERENCES users(id), group_id TEXT NOT NULL REFERENCES groups(id));
CREATE TABLE invites (
  id          TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES groups(id),
  phone_hash  TEXT NOT NULL,                   -- who is invited, without storing the phone again
  invited_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  UNIQUE (group_id, phone_hash)
);
CREATE INDEX invites_phone ON invites(phone_hash, used_at);

-- ---------- outings, votes, chat, location ----------
CREATE TABLE outings (
  id          TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES groups(id),
  created_by  TEXT NOT NULL REFERENCES users(id),
  place       TEXT NOT NULL CHECK (length(place) BETWEEN 1 AND 60),
  venue_id    TEXT REFERENCES venues(id),
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,                -- default starts_at + 3h
  meet_text   TEXT,
  meet_lat    REAL, meet_lng REAL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','cancelled')),
  version     INTEGER NOT NULL DEFAULT 1,      -- optimistic concurrency for edits
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX outings_group_time ON outings(group_id, starts_at);
CREATE TABLE outing_votes (
  outing_id   TEXT NOT NULL REFERENCES outings(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  vote        TEXT NOT NULL CHECK (vote IN ('yes','later')),
  status      TEXT CHECK (status IN ('home','left','way','here')),
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (outing_id, user_id)
);
CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES groups(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  outing_id   TEXT REFERENCES outings(id),
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  client_id   TEXT NOT NULL,                   -- de-duplicates resends after a dropped connection
  created_at  INTEGER NOT NULL,
  UNIQUE (group_id, user_id, client_id)
);
CREATE INDEX messages_group_time ON messages(group_id, created_at);
CREATE TABLE locations (                       -- opt-in, one row per person per outing, auto-expires
  outing_id   TEXT NOT NULL REFERENCES outings(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  lat REAL NOT NULL, lng REAL NOT NULL,
  updated_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,                -- at most 3h after sharing started
  PRIMARY KEY (outing_id, user_id)
);

-- ---------- merchants, venues, offers ----------
CREATE TABLE merchants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended','rejected')),
  verified_by TEXT REFERENCES users(id),
  verified_at INTEGER,
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE TABLE merchant_staff (
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  role        TEXT NOT NULL CHECK (role IN ('owner','cashier')),
  PRIMARY KEY (merchant_id, user_id)
);
CREATE INDEX staff_user ON merchant_staff(user_id);
CREATE TABLE venues (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name        TEXT NOT NULL,
  category    TEXT NOT NULL CHECK (category IN ('food','cafe','play','cinema','pool','fun')),
  area        TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  hours       TEXT,
  active      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX venues_geo ON venues(lat, lng);
CREATE TABLE offers (
  id            TEXT PRIMARY KEY,
  venue_id      TEXT NOT NULL REFERENCES venues(id),
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('bogo','percent','fixed')),
  percent       INTEGER CHECK (percent BETWEEN 1 AND 90),
  fixed_amount  INTEGER CHECK (fixed_amount > 0),
  max_discount  INTEGER NOT NULL CHECK (max_discount > 0),     -- cap per redemption, IQD
  min_bill      INTEGER NOT NULL DEFAULT 0,
  plans         TEXT NOT NULL DEFAULT 'family,friends',        -- which plans unlock it
  days_mask     INTEGER NOT NULL DEFAULT 127,                  -- bit 0 = Sunday
  hour_from     INTEGER NOT NULL DEFAULT 0, hour_to INTEGER NOT NULL DEFAULT 24,
  valid_from    INTEGER NOT NULL, valid_to INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused','ended')),
  version       INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX offers_venue ON offers(venue_id, status);

-- ---------- subscriptions and payments (entitlement is separate from the payment rail) ----------
CREATE TABLE subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),     -- who pays
  plan        TEXT NOT NULL CHECK (plan IN ('family','friends')),
  group_id    TEXT REFERENCES groups(id),             -- family plan covers this family
  period      TEXT NOT NULL CHECK (period IN ('month','year')),
  status      TEXT NOT NULL CHECK (status IN ('active','grace','cancelled','expired')),
  provider    TEXT NOT NULL CHECK (provider IN ('apple','google','zaincash','asiapay','manual')),
  current_period_end INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX subs_user ON subscriptions(user_id, status);
CREATE INDEX subs_group ON subscriptions(group_id, status);
CREATE TABLE payments (
  id            TEXT PRIMARY KEY,
  subscription_id TEXT REFERENCES subscriptions(id),
  provider      TEXT NOT NULL,
  provider_txn  TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'IQD',
  status        TEXT NOT NULL CHECK (status IN ('paid','refunded','failed')),
  raw_hash      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  UNIQUE (provider, provider_txn)              -- a webhook delivered twice is applied once
);

-- ---------- QR tokens and redemptions ----------
CREATE TABLE qr_tokens (
  jti         TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  offer_id    TEXT NOT NULL REFERENCES offers(id),
  group_id    TEXT REFERENCES groups(id),
  outing_id   TEXT REFERENCES outings(id),
  plan        TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX qr_user ON qr_tokens(user_id, created_at);
CREATE TABLE redemptions (
  id            TEXT PRIMARY KEY,
  jti           TEXT NOT NULL UNIQUE REFERENCES qr_tokens(jti),   -- a token pays out once
  user_id       TEXT NOT NULL REFERENCES users(id),
  group_id      TEXT REFERENCES groups(id),
  outing_id     TEXT REFERENCES outings(id),
  offer_id      TEXT NOT NULL REFERENCES offers(id),
  venue_id      TEXT NOT NULL REFERENCES venues(id),
  merchant_id   TEXT NOT NULL REFERENCES merchants(id),
  cashier_id    TEXT NOT NULL REFERENCES users(id),
  plan          TEXT NOT NULL,
  usage_key     TEXT NOT NULL,                 -- what the monthly quota counts (see docs)
  month         TEXT NOT NULL,                 -- YYYY-MM in Asia/Baghdad
  bill_amount   INTEGER NOT NULL CHECK (bill_amount >= 0),
  discount      INTEGER NOT NULL CHECK (discount >= 0),
  status        TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done','voided')),
  created_at    INTEGER NOT NULL
);
CREATE INDEX red_user_month ON redemptions(user_id, month);
CREATE INDEX red_group_month ON redemptions(group_id, offer_id, month);
CREATE INDEX red_merchant_time ON redemptions(merchant_id, created_at);

-- ---------- safety nets ----------
CREATE TABLE idempotency (
  user_id   TEXT NOT NULL,
  key       TEXT NOT NULL,
  status    INTEGER NOT NULL,
  body      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE rate_limits (
  bucket    TEXT PRIMARY KEY,
  count     INTEGER NOT NULL,
  reset_at  INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id        TEXT PRIMARY KEY,
  actor_id  TEXT,
  action    TEXT NOT NULL,
  target    TEXT,
  detail    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX audit_target ON audit_log(target, created_at);
