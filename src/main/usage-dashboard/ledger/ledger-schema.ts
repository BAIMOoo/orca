export const LEDGER_SCHEMA_VERSION = 2
export const LEDGER_PARSER_VERSION = 1
export const LEDGER_ATTRIBUTION_VERSION = 1
export const LEDGER_PRICING_VERSION = 1
export const LEDGER_BUCKET_VERSION = 1

const tokens = `
  uncached_input_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_write_tokens INTEGER NOT NULL,
  cache_write_1h_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER NOT NULL,
  context_tokens INTEGER NOT NULL
`
const money = `
  cost_nanodollars INTEGER NOT NULL,
  cache_savings_nanodollars INTEGER NOT NULL
`

export const LEDGER_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS root (
  root_id TEXT PRIMARY KEY, provider TEXT NOT NULL, discovery_gen INTEGER NOT NULL,
  last_complete_gen INTEGER NOT NULL, status TEXT NOT NULL, gap_code TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS source (
  file_id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, physical_key TEXT NOT NULL,
  file_gen INTEGER NOT NULL, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
  ctime_ns INTEGER NOT NULL, wal_fingerprint TEXT, prefix_digest TEXT,
  byte_offset INTEGER NOT NULL, parser_state_json TEXT,
  managed INTEGER NOT NULL, source_rank INTEGER NOT NULL,
  status TEXT NOT NULL, corrupt_flag INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL,
  UNIQUE(provider, physical_key)
) STRICT;
CREATE TABLE IF NOT EXISTS source_path (
  root_id TEXT NOT NULL REFERENCES root(root_id),
  path_key TEXT NOT NULL,
  file_id INTEGER NOT NULL REFERENCES source(file_id) ON DELETE CASCADE,
  PRIMARY KEY(root_id, path_key)
) STRICT;
CREATE INDEX IF NOT EXISTS source_path_file ON source_path(file_id);
CREATE TABLE IF NOT EXISTS cwd (
  cwd_id INTEGER PRIMARY KEY, normalized_cwd TEXT NOT NULL UNIQUE,
  resolved_orca INTEGER NOT NULL, catalog_version TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS dependency (
  parent_file_id INTEGER NOT NULL REFERENCES source(file_id) ON DELETE CASCADE,
  child_file_id INTEGER NOT NULL REFERENCES source(file_id) ON DELETE CASCADE,
  dep_kind TEXT NOT NULL,
  PRIMARY KEY(parent_file_id, child_file_id, dep_kind)
) STRICT;
CREATE INDEX IF NOT EXISTS dependency_child ON dependency(child_file_id);
CREATE TABLE IF NOT EXISTS candidate (
  file_id INTEGER NOT NULL REFERENCES source(file_id) ON DELETE CASCADE,
  file_gen INTEGER NOT NULL, ordinal INTEGER NOT NULL, sub_index INTEGER NOT NULL,
  provider TEXT NOT NULL, event_key TEXT NOT NULL, session_id TEXT NOT NULL,
  event_ms INTEGER NOT NULL, cwd_id INTEGER REFERENCES cwd(cwd_id), raw_model TEXT,
  ${tokens}, managed_source INTEGER NOT NULL, inheritance_json TEXT,
  PRIMARY KEY(file_id, file_gen, ordinal, sub_index)
) STRICT;
CREATE INDEX IF NOT EXISTS candidate_event ON candidate(provider, event_key, file_id, ordinal, sub_index);
CREATE INDEX IF NOT EXISTS candidate_cwd ON candidate(cwd_id, file_id);
CREATE TABLE IF NOT EXISTS fact (
  scope TEXT NOT NULL, provider TEXT NOT NULL, event_key TEXT NOT NULL,
  winner_file_id INTEGER NOT NULL, session_id TEXT NOT NULL,
  model_family TEXT NOT NULL, raw_model TEXT, event_ms INTEGER NOT NULL,
  ${tokens}, ${money}, unpriced INTEGER NOT NULL,
  PRIMARY KEY(scope, provider, event_key)
) STRICT;
CREATE INDEX IF NOT EXISTS fact_time ON fact(scope, provider, event_ms);
CREATE INDEX IF NOT EXISTS fact_session ON fact(scope, provider, session_id, event_ms DESC);
CREATE INDEX IF NOT EXISTS fact_model_session ON fact(scope, provider, model_family, session_id, event_ms DESC);
CREATE INDEX IF NOT EXISTS fact_future ON fact(event_ms, scope, provider, session_id);
CREATE TABLE IF NOT EXISTS bin (
  scope TEXT NOT NULL, provider TEXT NOT NULL, bin_start_utc INTEGER NOT NULL,
  model_family TEXT NOT NULL, raw_model_key TEXT NOT NULL,
  ${tokens}, ${money}, unpriced_count INTEGER NOT NULL, event_count INTEGER NOT NULL,
  PRIMARY KEY(scope, provider, bin_start_utc, model_family, raw_model_key)
) STRICT;
CREATE TABLE IF NOT EXISTS session_last (
  scope TEXT NOT NULL, provider TEXT NOT NULL, level TEXT NOT NULL,
  model_key TEXT NOT NULL, session_id TEXT NOT NULL, last_ms INTEGER NOT NULL,
  PRIMARY KEY(scope, provider, level, model_key, session_id)
) STRICT;
CREATE INDEX IF NOT EXISTS session_last_suffix ON session_last(scope, provider, level, last_ms, model_key);
CREATE INDEX IF NOT EXISTS session_last_session ON session_last(scope, provider, session_id);
CREATE TABLE IF NOT EXISTS published_block (
  scope TEXT NOT NULL, provider TEXT NOT NULL, block_version TEXT NOT NULL,
  block_json TEXT NOT NULL,
  PRIMARY KEY(scope, provider, block_version)
) STRICT;
CREATE TABLE IF NOT EXISTS publication (
  epoch TEXT NOT NULL, revision INTEGER NOT NULL, as_of_ms INTEGER NOT NULL,
  indexed_at_ms INTEGER NOT NULL, last_reconciled_ms INTEGER NOT NULL,
  zone TEXT NOT NULL, calendar_version INTEGER NOT NULL, pricing_version INTEGER NOT NULL,
  attribution_version INTEGER NOT NULL, manifest_json TEXT NOT NULL,
  is_current INTEGER NOT NULL CHECK (is_current IN (0, 1)),
  PRIMARY KEY(epoch, revision)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS publication_current ON publication(is_current) WHERE is_current = 1;
CREATE TABLE IF NOT EXISTS dirty (
  dirty_seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
  target_key TEXT NOT NULL, payload_json TEXT NOT NULL, created_at_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS dirty_target ON dirty(kind, target_key, dirty_seq);
`

export const LEDGER_TABLES = [
  'dirty',
  'publication',
  'published_block',
  'session_last',
  'bin',
  'fact',
  'candidate',
  'dependency',
  'cwd',
  'source_path',
  'source',
  'root',
  'meta'
] as const
