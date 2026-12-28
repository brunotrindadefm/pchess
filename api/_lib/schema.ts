export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    nickname_norm TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS auth_attempts (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    window_start BIGINT NOT NULL,
    locked_until BIGINT NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    seed BIGINT NOT NULL,
    dataset_version TEXT NOT NULL,
    avatar_color TEXT NOT NULL,
    rating DOUBLE PRECISION NOT NULL,
    rd DOUBLE PRECISION NOT NULL,
    volatility DOUBLE PRECISION NOT NULL,
    glicko_updated_at BIGINT NOT NULL,
    streak INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    total_solved INTEGER NOT NULL DEFAULT 0,
    total_attempted INTEGER NOT NULL DEFAULT 0,
    rush_records JSONB NOT NULL DEFAULT '{"3m":0,"5m":0,"survival":0}'::jsonb,
    daily_completed JSONB NOT NULL DEFAULT '{}'::jsonb,
    bucket_cursors JSONB NOT NULL DEFAULT '{}'::jsonb,
    theme_cursors JSONB NOT NULL DEFAULT '{}'::jsonb,
    preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS seen_puzzles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    puzzle_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('solved', 'failed')),
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, puzzle_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_seen_user_ts ON seen_puzzles(user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS mistake_queue (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    puzzle_id TEXT NOT NULL,
    bucket_key TEXT NOT NULL,
    puzzle_rating INTEGER NOT NULL,
    themes JSONB NOT NULL DEFAULT '[]'::jsonb,
    fail_count INTEGER NOT NULL DEFAULT 1,
    success_streak INTEGER NOT NULL DEFAULT 0,
    box SMALLINT NOT NULL DEFAULT 0 CHECK (box BETWEEN 0 AND 4),
    mastered BOOLEAN NOT NULL DEFAULT FALSE,
    next_review_at BIGINT NOT NULL,
    last_failed_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, puzzle_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mistakes_due ON mistake_queue(user_id, mastered, next_review_at)`,
  `CREATE INDEX IF NOT EXISTS idx_mistakes_updated ON mistake_queue(user_id, updated_at)`,
];

export const SCHEMA_SQL = SCHEMA_STATEMENTS.join(';\n\n') + ';\n';
