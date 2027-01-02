//! Metrics in the Prometheus text format, served at `/metrics`.
//!
//! A small registry of its own instead of a metrics crate: a few counters
//! and one histogram, kept behind short-lived locks.

use crate::api::SharedState;
use axum::extract::{MatchedPath, Request, State};
use axum::http::header;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// Upper bounds of the request duration buckets, in seconds.
const BUCKETS: [f64; 11] = [
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

#[derive(Default)]
struct Histogram {
    /// Counts per bucket (not cumulative); the last one is `+Inf`.
    buckets: [u64; BUCKETS.len() + 1],
    sum: f64,
    count: u64,
}

impl Histogram {
    fn observe(&mut self, seconds: f64) {
        let i = BUCKETS
            .iter()
            .position(|b| seconds <= *b)
            .unwrap_or(BUCKETS.len());
        self.buckets[i] += 1;
        self.sum += seconds;
        self.count += 1;
    }
}

pub struct Metrics {
    started: SystemTime,
    /// Requests by (method, route template, status).
    requests: Mutex<BTreeMap<(String, String, u16), u64>>,
    /// Request durations by route template.
    durations: Mutex<BTreeMap<String, Histogram>>,
    /// Copy versions saved, by why: start, save, restore, rebase.
    versions: Mutex<BTreeMap<&'static str, u64>>,
    /// Rebases refused because the changes in git conflict with the copy.
    pub rebase_conflicts: AtomicU64,
}

impl Default for Metrics {
    fn default() -> Self {
        Metrics {
            started: SystemTime::now(),
            requests: Default::default(),
            durations: Default::default(),
            versions: Default::default(),
            rebase_conflicts: AtomicU64::new(0),
        }
    }
}

impl Metrics {
    pub fn version_saved(&self, reason: &'static str) {
        *self.versions.lock().unwrap().entry(reason).or_default() += 1;
    }

    fn request(&self, method: &str, route: &str, status: u16, seconds: f64) {
        *self
            .requests
            .lock()
            .unwrap()
            .entry((method.to_string(), route.to_string(), status))
            .or_default() += 1;
        self.durations
            .lock()
            .unwrap()
            .entry(route.to_string())
            .or_default()
            .observe(seconds);
    }
}

/// Counts requests by route template (`/api/v1/copies/{id}`, not the
/// actual path, so the number of series stays small). Used as a route
/// layer, so only requests that matched a route are counted.
pub async fn track(State(state): State<SharedState>, req: Request, next: Next) -> Response {
    let route = req
        .extensions()
        .get::<MatchedPath>()
        .map_or("unmatched", |p| p.as_str())
        .to_string();
    let method = req.method().to_string();
    let start = Instant::now();
    let res = next.run(req).await;
    state.metrics.request(
        &method,
        &route,
        res.status().as_u16(),
        start.elapsed().as_secs_f64(),
    );
    res
}

/// Escapes a label value.
fn label(v: &str) -> String {
    v.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
}

fn unix(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn head(out: &mut String, name: &str, kind: &str, help: &str) {
    let _ = writeln!(out, "# HELP {name} {help}\n# TYPE {name} {kind}");
}

/// Renders every metric. Counts from the database are read now.
pub async fn render(state: &SharedState) -> Response {
    let m = &state.metrics;
    let mut out = String::new();

    head(
        &mut out,
        "crossfire_creator_build_info",
        "gauge",
        "The running version.",
    );
    let _ = writeln!(
        out,
        "crossfire_creator_build_info{{version=\"{}\"}} 1",
        env!("CARGO_PKG_VERSION")
    );
    head(
        &mut out,
        "crossfire_creator_start_time_seconds",
        "gauge",
        "When the server started, in seconds since the Unix epoch.",
    );
    let _ = writeln!(
        out,
        "crossfire_creator_start_time_seconds {}",
        unix(m.started)
    );

    head(
        &mut out,
        "crossfire_creator_http_requests_total",
        "counter",
        "API requests, by method, route and status.",
    );
    for ((method, route, status), n) in m.requests.lock().unwrap().iter() {
        let _ = writeln!(
            out,
            "crossfire_creator_http_requests_total{{method=\"{}\",route=\"{}\",status=\"{status}\"}} {n}",
            label(method),
            label(route)
        );
    }

    head(
        &mut out,
        "crossfire_creator_http_request_duration_seconds",
        "histogram",
        "How long API requests took, by route.",
    );
    for (route, h) in m.durations.lock().unwrap().iter() {
        let route = label(route);
        let mut cumulative = 0;
        for (i, n) in h.buckets.iter().enumerate() {
            cumulative += n;
            let le = BUCKETS.get(i).map_or("+Inf".to_string(), |b| b.to_string());
            let _ = writeln!(
                out,
                "crossfire_creator_http_request_duration_seconds_bucket{{route=\"{route}\",le=\"{le}\"}} {cumulative}"
            );
        }
        let _ = writeln!(
            out,
            "crossfire_creator_http_request_duration_seconds_sum{{route=\"{route}\"}} {}\ncrossfire_creator_http_request_duration_seconds_count{{route=\"{route}\"}} {}",
            h.sum, h.count
        );
    }

    head(
        &mut out,
        "crossfire_creator_copy_versions_total",
        "counter",
        "Copy versions saved, by reason: start, save, restore or rebase.",
    );
    for (reason, n) in m.versions.lock().unwrap().iter() {
        let _ = writeln!(
            out,
            "crossfire_creator_copy_versions_total{{reason=\"{reason}\"}} {n}"
        );
    }
    head(
        &mut out,
        "crossfire_creator_rebase_conflicts_total",
        "counter",
        "Requests to bring in changes from git refused because of conflicts.",
    );
    let _ = writeln!(
        out,
        "crossfire_creator_rebase_conflicts_total {}",
        m.rebase_conflicts.load(Ordering::Relaxed)
    );

    let pool = &state.store.pool;
    let copies: Vec<(String, i64)> =
        sqlx::query_as("SELECT state, COUNT(*) FROM copy GROUP BY state ORDER BY state")
            .fetch_all(pool)
            .await
            .unwrap_or_default();
    head(
        &mut out,
        "crossfire_creator_copies",
        "gauge",
        "Private copies, by state.",
    );
    for (s, n) in copies {
        let _ = writeln!(
            out,
            "crossfire_creator_copies{{state=\"{}\"}} {n}",
            label(&s)
        );
    }
    let objects: Vec<(String, i64)> = sqlx::query_as(
        "SELECT kind, COUNT(*) FROM editor_object WHERE deleted_at IS NULL \
             GROUP BY kind ORDER BY kind",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();
    head(
        &mut out,
        "crossfire_creator_editor_objects",
        "gauge",
        "Editor objects (groups, prefabs, palettes), by kind.",
    );
    for (k, n) in objects {
        let _ = writeln!(
            out,
            "crossfire_creator_editor_objects{{kind=\"{}\"}} {n}",
            label(&k)
        );
    }

    head(
        &mut out,
        "crossfire_creator_git_fetches_total",
        "counter",
        "Fetches from each repository's remote, by result.",
    );
    for r in &state.repositories {
        let s = r.fetch_stats();
        let name = label(&r.name);
        let _ = writeln!(
            out,
            "crossfire_creator_git_fetches_total{{repository=\"{name}\",result=\"ok\"}} {}\ncrossfire_creator_git_fetches_total{{repository=\"{name}\",result=\"failed\"}} {}",
            s.ok, s.failed
        );
    }
    head(
        &mut out,
        "crossfire_creator_git_last_fetch_success_seconds",
        "gauge",
        "When each repository last fetched without error, in seconds since the Unix epoch (0: not since start).",
    );
    for r in &state.repositories {
        let _ = writeln!(
            out,
            "crossfire_creator_git_last_fetch_success_seconds{{repository=\"{}\"}} {}",
            label(&r.name),
            r.fetch_stats().last_success
        );
    }

    (
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        out,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn histogram_buckets() {
        let mut h = Histogram::default();
        h.observe(0.001);
        h.observe(0.3);
        h.observe(60.0);
        assert_eq!(h.buckets[0], 1);
        assert_eq!(h.buckets[5], 0);
        assert_eq!(h.buckets[6], 1);
        assert_eq!(h.buckets[BUCKETS.len()], 1);
        assert_eq!(h.count, 3);
    }

    #[test]
    fn labels_are_escaped() {
        assert_eq!(label("a\"b\\c\nd"), "a\\\"b\\\\c\\nd");
    }
}
