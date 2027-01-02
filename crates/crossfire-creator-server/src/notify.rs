//! Notifications of what happens to review requests, and announcements to
//! every user, in the app and by e-mail.
//!
//! Who is told: of a new (or resubmitted) request, everyone whose grants
//! let them review all its files (administrators only through grants, so
//! they are not told of every request); of everything else (reviews,
//! comments, commits, withdrawals, changed files), the author and everyone
//! who has commented on or reviewed the request. Never the one who did it,
//! nor anyone disabled or who can no longer see the request.
//!
//! Announcements go to every user who is not disabled: those administrators
//! write with `POST /notifications` (kind `announcement`; not to the one who
//! wrote it, and e-mailed only if they ask for it), and news of changes to
//! Crossfire Creator itself (kind `news`; never e-mailed), which migrations add, see
//! AGENTS.md.
//!
//! `GET /me/notifications` lists the newest with the number unread, `POST
//! /me/notifications/read` marks some (or a request's, or all) read, and
//! `/me/notifications/settings` says and sets whether to e-mail them.
//!
//! With `[mail]` in the config, a job sends each user with notifications
//! still unread after `delay` one e-mail with all of them, to the address
//! an administrator set for them or a sign-in provider verified (never to
//! one users set themselves, which could be anyone's).

use crate::access::{self, Permission};
use crate::admin::require_admin;
use crate::api::{ApiError, ApiResult, SharedState};
use crate::audit;
use crate::auth::CurrentUser;
use crate::config::{MailConfig, MailSecurity};
use axum::{Json, Router, extract::State, http::StatusCode, routing::get, routing::post};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::BTreeSet;

/// Notifications listed at most.
const MAX_LISTED: i64 = 50;
/// The most of a comment kept with its notification.
const MAX_BODY: usize = 300;
/// The longest announcement, in characters.
const MAX_ANNOUNCEMENT: usize = 2000;
/// Notifications are kept this long.
const KEEP_DAYS: i64 = 90;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/notifications", post(announce))
        .route("/me/notifications", get(list))
        .route("/me/notifications/read", post(mark_read))
        .route(
            "/me/notifications/settings",
            get(settings).put(set_settings),
        )
}

/// The start of a text, cut at a character boundary.
fn excerpt(text: &str) -> String {
    let text = text.trim();
    match text.char_indices().nth(MAX_BODY) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    }
}

/// Whether the rules let the user review every path.
fn may_review(rules: &access::Access, paths: &[String]) -> bool {
    !paths.is_empty()
        && paths
            .iter()
            .all(|p| rules.can(p, Permission::Read) && rules.can(p, Permission::Review))
}

/// The users to tell of `kind` on the request, not counting `actor`.
async fn recipients(
    pool: &SqlitePool,
    request: i64,
    actor: i64,
    kind: &str,
) -> sqlx::Result<Vec<i64>> {
    let author: Option<Option<i64>> =
        sqlx::query_scalar("SELECT author_id FROM review_request WHERE id = ?")
            .bind(request)
            .fetch_optional(pool)
            .await?;
    let Some(author) = author else {
        return Ok(Vec::new());
    };
    let paths: Vec<String> =
        sqlx::query_scalar("SELECT path FROM request_file WHERE request_id = ?")
            .bind(request)
            .fetch_all(pool)
            .await?;
    let users: Vec<(i64, bool)> =
        sqlx::query_as("SELECT id, is_admin FROM user WHERE disabled = 0 AND id != ?")
            .bind(actor)
            .fetch_all(pool)
            .await?;
    let mut out = BTreeSet::new();
    if matches!(kind, "submit" | "resubmit") {
        for (id, _) in &users {
            if Some(*id) != author && may_review(&access::load(pool, *id, false).await?, &paths) {
                out.insert(*id);
            }
        }
    }
    if kind != "submit" {
        let mut taking_part: Vec<i64> = sqlx::query_scalar(
            "SELECT DISTINCT author_id FROM review_comment
             WHERE request_id = ? AND author_id IS NOT NULL",
        )
        .bind(request)
        .fetch_all(pool)
        .await?;
        taking_part.extend(author);
        for id in taking_part {
            let Some((_, admin)) = users.iter().find(|(u, _)| *u == id) else {
                continue; // the actor, or disabled
            };
            if Some(id) == author
                || *admin
                || may_review(&access::load(pool, id, false).await?, &paths)
            {
                out.insert(id);
            }
        }
    }
    Ok(out.into_iter().collect())
}

/// Tells those who should know that `actor` did `kind` (`submit`,
/// `comment`, `approve`, `commit`, `files`, …) on the request. Failures are
/// logged: a notification is never worth failing what happened.
pub async fn event(state: &SharedState, request: i64, actor: &CurrentUser, kind: &str, body: &str) {
    let pool = &state.store.pool;
    let done = async {
        let body = excerpt(body);
        for user in recipients(pool, request, actor.id, kind).await? {
            sqlx::query(
                "INSERT INTO notification (user_id, request_id, kind, actor, body, email)
                 VALUES (?, ?, ?, ?, ?, 1)",
            )
            .bind(user)
            .bind(request)
            .bind(kind)
            .bind(&actor.display_name)
            .bind(&body)
            .execute(pool)
            .await?;
        }
        Ok::<_, sqlx::Error>(())
    }
    .await;
    if let Err(e) = done {
        tracing::warn!("notifying of {kind} on request {request}: {e}");
    }
}

#[derive(Deserialize)]
struct Announcement {
    message: String,
    /// E-mail it too, as notifications about requests are.
    #[serde(default)]
    email: bool,
}

#[derive(Serialize)]
struct Announced {
    /// How many users were told.
    users: u64,
}

/// Tells every other user something (administrators only).
async fn announce(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<Announcement>,
) -> ApiResult<(StatusCode, Json<Announced>)> {
    require_admin(&user)?;
    let message = req.message.replace("\r\n", "\n").trim().to_string();
    if message.is_empty() {
        return Err(ApiError::bad_request("the message is empty"));
    }
    if message.chars().count() > MAX_ANNOUNCEMENT {
        return Err(ApiError::bad_request(format!(
            "the message is longer than {MAX_ANNOUNCEMENT} characters"
        )));
    }
    if message
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
    {
        return Err(ApiError::bad_request("the message has control characters"));
    }
    let pool = &state.store.pool;
    let users = sqlx::query(
        "INSERT INTO notification (user_id, kind, actor, body, email)
         SELECT id, 'announcement', ?, ?, ? FROM user WHERE disabled = 0 AND id != ?",
    )
    .bind(&user.display_name)
    .bind(&message)
    .bind(req.email)
    .bind(user.id)
    .execute(pool)
    .await?
    .rows_affected();
    audit::record(
        pool,
        Some(&user),
        "announcement_sent",
        None,
        serde_json::json!({ "message": message, "email": req.email, "users": users }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(Announced { users })))
}

/// Deletes notifications older than [`KEEP_DAYS`].
pub async fn purge(pool: &SqlitePool) -> sqlx::Result<u64> {
    Ok(sqlx::query(
        "DELETE FROM notification WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)",
    )
    .bind(format!("-{KEEP_DAYS} days"))
    .execute(pool)
    .await?
    .rows_affected())
}

#[derive(Serialize, sqlx::FromRow)]
struct Note {
    id: i64,
    /// The request it is about; none for announcements and news.
    request_id: Option<i64>,
    /// The request's title.
    title: Option<String>,
    kind: String,
    actor: String,
    body: String,
    created_at: String,
    read: bool,
}

#[derive(Serialize)]
struct Listed {
    unread: i64,
    notifications: Vec<Note>,
}

async fn list(State(state): State<SharedState>, user: CurrentUser) -> ApiResult<Json<Listed>> {
    let pool = &state.store.pool;
    let unread: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notification WHERE user_id = ? AND read_at IS NULL",
    )
    .bind(user.id)
    .fetch_one(pool)
    .await?;
    let notifications: Vec<Note> = sqlx::query_as(
        "SELECT n.id, n.request_id, r.title, n.kind, n.actor, n.body, n.created_at,
             n.read_at IS NOT NULL AS read
         FROM notification n LEFT JOIN review_request r ON r.id = n.request_id
         WHERE n.user_id = ? ORDER BY n.id DESC LIMIT ?",
    )
    .bind(user.id)
    .bind(MAX_LISTED)
    .fetch_all(pool)
    .await?;
    Ok(Json(Listed {
        unread,
        notifications,
    }))
}

#[derive(Deserialize)]
struct MarkRead {
    /// These notifications …
    #[serde(default)]
    ids: Vec<i64>,
    /// … or those of a request (when it is opened) …
    request_id: Option<i64>,
    /// … or all of them.
    #[serde(default)]
    all: bool,
}

async fn mark_read(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<MarkRead>,
) -> ApiResult<StatusCode> {
    let pool = &state.store.pool;
    if req.all {
        sqlx::query(
            "UPDATE notification SET read_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE user_id = ? AND read_at IS NULL",
        )
        .bind(user.id)
        .execute(pool)
        .await?;
    }
    if let Some(r) = req.request_id {
        sqlx::query(
            "UPDATE notification SET read_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE user_id = ? AND request_id = ? AND read_at IS NULL",
        )
        .bind(user.id)
        .bind(r)
        .execute(pool)
        .await?;
    }
    if req.ids.len() > 500 {
        return Err(ApiError::bad_request("too many notifications at once"));
    }
    for id in req.ids {
        sqlx::query(
            "UPDATE notification SET read_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE user_id = ? AND id = ? AND read_at IS NULL",
        )
        .bind(user.id)
        .bind(id)
        .execute(pool)
        .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
struct Settings {
    /// The user wants notifications by e-mail.
    email: bool,
    /// Where they would go: the user's git e-mail address …
    address: Option<String>,
    /// … which an administrator set or a sign-in provider verified (only
    /// such an address is e-mailed).
    address_trusted: bool,
    /// The server sends e-mail at all (`[mail]`).
    mail: bool,
}

async fn settings(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Settings>> {
    let (email, address, trusted): (bool, Option<String>, bool) = sqlx::query_as(
        "SELECT email_notifications, git_email, git_email_trusted FROM user WHERE id = ?",
    )
    .bind(user.id)
    .fetch_one(&state.store.pool)
    .await?;
    Ok(Json(Settings {
        email,
        address_trusted: trusted && address.is_some(),
        address,
        mail: state.mail,
    }))
}

#[derive(Deserialize)]
struct SetSettings {
    email: bool,
}

async fn set_settings(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<SetSettings>,
) -> ApiResult<Json<Settings>> {
    if user.token.is_some() {
        return Err(ApiError::forbidden(
            "API tokens cannot change your notification settings",
        ));
    }
    sqlx::query("UPDATE user SET email_notifications = ? WHERE id = ?")
        .bind(req.email)
        .bind(user.id)
        .execute(&state.store.pool)
        .await?;
    settings(State(state), user).await
}

/// One notification, in words, for an e-mail.
fn sentence(kind: &str, actor: &str, title: &str) -> String {
    let t = format!("“{title}”");
    match kind {
        "submit" => format!("{actor} asks for a review of {t}"),
        "resubmit" => format!("{actor} submitted {t} again"),
        "approve" => format!("{actor} approved {t}"),
        "request_changes" => format!("{actor} asked for changes to {t}"),
        "reject" => format!("{actor} rejected {t}"),
        "withdraw" => format!("{actor} withdrew {t}"),
        "commit" => format!("{t} was committed to git"),
        "commit_failed" => format!("{t} could not be committed"),
        "files" => format!("{actor} changed the files of {t}"),
        "announcement" => format!("Announcement from {actor}"),
        "news" => "News about CF Creator".to_string(),
        _ => format!("{actor} commented on {t}"),
    }
}

#[derive(sqlx::FromRow)]
struct Pending {
    id: i64,
    user_id: i64,
    request_id: Option<i64>,
    kind: String,
    actor: String,
    body: String,
    title: String,
    display_name: String,
    git_email: Option<String>,
    git_email_trusted: bool,
    email_notifications: bool,
    disabled: bool,
}

/// A connection to the SMTP server, opened for the first e-mail and kept
/// for the rest.
struct Smtp<'a> {
    mail: &'a MailConfig,
    conn: Option<lettre::transport::smtp::client::AsyncSmtpConnection>,
}

impl<'a> Smtp<'a> {
    fn new(mail: &'a MailConfig) -> Self {
        Smtp { mail, conn: None }
    }

    /// Connects, protects the connection as `security` says, and signs in.
    /// With `certificate`, any certificate gets through the TLS handshake
    /// (whose signature is still checked), and then it must be that one:
    /// nothing, the password least of all, is sent before.
    async fn connect(
        m: &MailConfig,
    ) -> anyhow::Result<lettre::transport::smtp::client::AsyncSmtpConnection> {
        use lettre::transport::smtp::{
            authentication::{Credentials, Mechanism},
            client::{AsyncSmtpConnection, TlsParameters},
            extension::ClientId,
        };
        let hello = ClientId::default();
        let tls = || -> anyhow::Result<TlsParameters> {
            Ok(TlsParameters::builder(m.host.clone())
                .dangerous_accept_invalid_certs(m.pinned.is_some())
                .build()?)
        };
        let timeout = Some(std::time::Duration::from_secs(60));
        let server = (m.host.as_str(), m.port());
        let mut conn = match m.security {
            MailSecurity::Tls => {
                AsyncSmtpConnection::connect_tokio1(server, timeout, &hello, Some(tls()?), None)
                    .await?
            }
            MailSecurity::Starttls => {
                let mut c =
                    AsyncSmtpConnection::connect_tokio1(server, timeout, &hello, None, None)
                        .await?;
                c.starttls(tls()?, &hello).await?;
                c
            }
            MailSecurity::None => {
                AsyncSmtpConnection::connect_tokio1(server, timeout, &hello, None, None).await?
            }
        };
        if let Some(pinned) = &m.pinned
            && conn.peer_certificate()? != *pinned
        {
            conn.abort().await;
            anyhow::bail!("the SMTP server's certificate is not the one in mail.certificate");
        }
        if let Some(user) = &m.username {
            let credentials =
                Credentials::new(user.clone(), m.password.clone().unwrap_or_default());
            conn.auth(&[Mechanism::Plain, Mechanism::Login], &credentials)
                .await?;
        }
        Ok(conn)
    }

    /// Sends the message. A message the server refuses for good is passed
    /// over (logged); other failures are errors, to try again later.
    async fn send(&mut self, message: &lettre::Message) -> anyhow::Result<bool> {
        let conn = match &mut self.conn {
            Some(c) => c,
            None => self.conn.insert(Self::connect(self.mail).await?),
        };
        match conn.send(message.envelope(), &message.formatted()).await {
            Ok(_) => Ok(true),
            Err(e) => {
                // Not used again: it may be in the middle of something.
                self.conn = None;
                if e.is_permanent() {
                    tracing::warn!("the SMTP server refused an e-mail: {e}");
                    Ok(false)
                } else {
                    Err(e.into())
                }
            }
        }
    }

    async fn quit(self) {
        if let Some(mut c) = self.conn {
            let _ = c.quit().await;
        }
    }
}

/// E-mails each user their notifications that may be e-mailed, are still
/// unread and were not e-mailed yet, when one of them is older than `delay`
/// seconds: one e-mail per user.
/// Notifications read meanwhile, and those of users who cannot or do not
/// want to be e-mailed, are passed over. Returns how many e-mails went.
pub async fn send_pending(
    pool: &SqlitePool,
    mail: &MailConfig,
    base_url: &str,
) -> anyhow::Result<usize> {
    sqlx::query(
        "UPDATE notification SET emailed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE email = 1 AND emailed_at IS NULL AND read_at IS NOT NULL",
    )
    .execute(pool)
    .await?;
    let pending: Vec<Pending> = sqlx::query_as(
        "SELECT n.id, n.user_id, n.request_id, n.kind, n.actor, n.body,
             COALESCE(r.title, '') AS title,
             u.display_name, u.git_email, u.git_email_trusted, u.email_notifications, u.disabled
         FROM notification n
         LEFT JOIN review_request r ON r.id = n.request_id
         JOIN user u ON u.id = n.user_id
         WHERE n.email = 1 AND n.emailed_at IS NULL AND n.read_at IS NULL
           AND n.user_id IN (SELECT user_id FROM notification
               WHERE email = 1 AND emailed_at IS NULL AND read_at IS NULL
                 AND created_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?))
         ORDER BY n.user_id, n.id",
    )
    .bind(format!("-{} seconds", mail.delay))
    .fetch_all(pool)
    .await?;
    let from: lettre::message::Mailbox = mail.from.parse()?;
    let mut smtp = Smtp::new(mail);
    let mut sent = 0;
    for group in pending.chunk_by(|a, b| a.user_id == b.user_id) {
        let u = &group[0];
        let last = group.last().map_or(0, |n| n.id);
        let to = match (
            &u.git_email,
            u.git_email_trusted && u.email_notifications && !u.disabled,
        ) {
            (Some(a), true) => format!(
                "{} <{a}>",
                u.display_name.replace(['<', '>', '"', '\n'], "")
            )
            .parse::<lettre::message::Mailbox>()
            .ok(),
            _ => None,
        };
        let outcome = match to {
            None => Ok(()),
            Some(to) => {
                let subject = match group {
                    [one] => format!(
                        "CF Creator: {}",
                        sentence(&one.kind, &one.actor, &one.title)
                    ),
                    many if many.iter().all(|n| n.request_id.is_some()) => {
                        format!("CF Creator: {} updates on review requests", many.len())
                    }
                    many => format!("CF Creator: {} notifications", many.len()),
                };
                let mut text = String::new();
                for n in group {
                    let what = sentence(&n.kind, &n.actor, &n.title);
                    let Some(request) = n.request_id else {
                        text.push_str(&format!("{what}:\n\n{}\n\n", n.body));
                        continue;
                    };
                    text.push_str(&format!("{what}.\n{base_url}/#request={request}\n"));
                    if !n.body.is_empty() {
                        for line in n.body.lines() {
                            text.push_str(&format!("> {line}\n"));
                        }
                    }
                    text.push('\n');
                }
                text.push_str("-- \n");
                if group.iter().any(|n| n.request_id.is_some()) {
                    text.push_str("You are told of requests you take part in or may review. ");
                }
                text.push_str(&format!(
                    "Turn the e-mails off under Notifications in CF Creator: {base_url}/\n"
                ));
                let message = lettre::Message::builder()
                    .from(from.clone())
                    .to(to)
                    .subject(subject)
                    .header(lettre::message::header::ContentType::TEXT_PLAIN)
                    .body(text)?;
                let went = smtp.send(&message).await;
                if let Ok(true) = went {
                    sent += 1;
                }
                went.map(|_| ())
            }
        };
        match outcome {
            Ok(()) => {
                sqlx::query(
                    "UPDATE notification SET emailed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE user_id = ? AND id <= ? AND email = 1 AND emailed_at IS NULL",
                )
                .bind(u.user_id)
                .bind(last)
                .execute(pool)
                .await?;
            }
            Err(e) => {
                tracing::warn!("e-mailing notifications: {e}");
                // The server is likely down for everyone: try again later.
                break;
            }
        }
    }
    smtp.quit().await;
    Ok(sent)
}

/// Sends pending notifications every minute.
pub fn spawn_mailer(pool: SqlitePool, mail: MailConfig, base_url: String) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            tick.tick().await;
            match send_pending(&pool, &mail, &base_url).await {
                Ok(0) => {}
                Ok(n) => tracing::info!("e-mailed notifications to {n} user(s)"),
                Err(e) => tracing::warn!("e-mailing notifications: {e}"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excerpts_cut_long_comments() {
        assert_eq!(excerpt("  short "), "short");
        let long = "é".repeat(400);
        let e = excerpt(&long);
        assert_eq!(e.chars().count(), MAX_BODY + 1);
        assert!(e.ends_with('…'));
    }

    #[test]
    fn sentences_say_who_did_what() {
        assert_eq!(
            sentence("approve", "Bob", "Stone floor"),
            "Bob approved “Stone floor”"
        );
        assert_eq!(sentence("commit", "Bob", "X"), "“X” was committed to git");
    }
}
