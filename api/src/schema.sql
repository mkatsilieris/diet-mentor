-- Idempotent schema. Executed on every API start.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_resets (
  token      TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);

-- What the calorie needs are computed from (the weight lives in weigh_ins, because it changes).
CREATE TABLE IF NOT EXISTS profiles (
  user_id    INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sex        TEXT NOT NULL CHECK (sex IN ('male', 'female')),
  birth_date DATE NOT NULL,
  height_cm  REAL NOT NULL,
  activity   TEXT NOT NULL CHECK (activity IN ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One weight per calendar day.
CREATE TABLE IF NOT EXISTS weigh_ins (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  kg      REAL NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- What was eaten and when. "day" is the calendar day of the person, "eaten_time" their wall clock.
CREATE TABLE IF NOT EXISTS food_entries (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  eaten_time TIME NOT NULL,
  name       TEXT NOT NULL,
  kcal       INT NOT NULL CHECK (kcal >= 0),
  -- optional; when every entry of a day has it, the glycogen estimate uses carbs instead of calories
  carbs_g    REAL CHECK (carbs_g >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS food_entries_user_day_idx ON food_entries(user_id, day);

-- Diet sessions: from started_on until ended_on (inclusive); ended_on NULL = running now.
CREATE TABLE IF NOT EXISTS diets (
  id              SERIAL PRIMARY KEY,
  user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  started_on      DATE NOT NULL,
  ended_on        DATE,
  planned_days    INT CHECK (planned_days > 0),
  -- the pace asked for; the daily calorie target follows from it
  rate_kg_week    REAL NOT NULL,
  start_weight_kg REAL,
  goal_weight_kg  REAL,
  end_weight_kg   REAL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ended_on IS NULL OR ended_on >= started_on)
);
CREATE INDEX IF NOT EXISTS diets_user_idx ON diets(user_id, started_on DESC);
-- at most one running diet per person
CREATE UNIQUE INDEX IF NOT EXISTS diets_one_active_idx ON diets(user_id) WHERE ended_on IS NULL;

-- Key/value settings of the installation (the Web Push key pair lives here).
CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Browsers / phones that asked for Web Push notifications.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           SERIAL PRIMARY KEY,
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT UNIQUE NOT NULL,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  failures     INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

-- What each person wants to be told, and when (wall clock times 'HH:MM' in DISPLAY_TZ).
CREATE TABLE IF NOT EXISTS notification_settings (
  user_id         INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reminders       BOOLEAN NOT NULL DEFAULT true,
  reminder_times  TEXT[] NOT NULL,
  motivation      BOOLEAN NOT NULL DEFAULT true,
  motivation_time TEXT NOT NULL,
  weekly          BOOLEAN NOT NULL DEFAULT true,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- "Eat something" when too long passed since the last meal, between the two times of the day.
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS energy         BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS energy_gap_min INT NOT NULL DEFAULT 240;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS energy_from    TEXT NOT NULL DEFAULT '08:00';
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS energy_until   TEXT NOT NULL DEFAULT '21:30';

-- Every notification, written before it is sent: the key makes sure it goes out once per person.
-- Rows without a title are keys that were taken without sending (not needed, or the baseline).
CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dedupe     TEXT NOT NULL,
  kind       TEXT NOT NULL,
  title      TEXT,
  body       TEXT,
  sent       INT NOT NULL DEFAULT 0,
  suppressed TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe)
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);

-- The meal plan: which share of the day's calories is due by which hour (see lib/pace.ts).
-- meals is a list of {time 'HH:MM', name, pct}; people without a row follow the default plan.
CREATE TABLE IF NOT EXISTS meal_plans (
  user_id       INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  meals         JSONB NOT NULL,
  grace_min     INT NOT NULL DEFAULT 45,
  tolerance_pct INT NOT NULL DEFAULT 5,
  notify        BOOLEAN NOT NULL DEFAULT true,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notes for the coaching, written by the person ('me') or by Claude through a token ('claude').
-- The kind places them (see lib/notes.ts): about = who the person is (with a topic), day = one day,
-- month = its first..last day, period = a range (a trip next week), diet = one diet session.
CREATE TABLE IF NOT EXISTS notes (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('about', 'day', 'month', 'period', 'diet')),
  topic      TEXT CHECK (topic IN ('character', 'habits', 'food', 'health', 'motivation', 'coaching', 'other')),
  starts_on  DATE,
  ends_on    DATE,
  diet_id    INT REFERENCES diets(id) ON DELETE CASCADE,
  title      TEXT,
  body       TEXT NOT NULL,
  author     TEXT NOT NULL CHECK (author IN ('me', 'claude')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'about') = (topic IS NOT NULL)),
  CHECK ((kind IN ('day', 'month', 'period')) = (starts_on IS NOT NULL AND ends_on IS NOT NULL)),
  CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CHECK ((kind = 'diet') = (diet_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS notes_user_idx ON notes(user_id, kind, starts_on);

-- Personal access tokens (Profile > Claude): let a program act as the person without their password.
-- Only the SHA-256 of the token is kept; "hint" is its first characters, to recognise it in a list.
CREATE TABLE IF NOT EXISTS api_tokens (
  id           SERIAL PRIMARY KEY,
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT UNIQUE NOT NULL,
  hint         TEXT NOT NULL,
  scope        TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens(user_id);
