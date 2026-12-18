-- An API token for Prometheus metrics: it may only GET /metrics.
ALTER TABLE api_token ADD COLUMN metrics INTEGER NOT NULL DEFAULT 0;
