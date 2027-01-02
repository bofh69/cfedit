//! OpenID Connect sign-in: the authorization-code flow with PKCE, `state`
//! and `nonce`, against the providers in the `[[oidc]]` configuration.
//!
//! 1. The client asks `POST /auth/oidc/{provider}` (to sign in or finish
//!    an invitation) or `POST /me/identities` (to link an account to the
//!    signed-in user) for the provider's authorization URL, and goes there.
//!    The answer also sets a short-lived cookie holding the `state`, so the
//!    callback only works in the browser that started it.
//! 2. The provider sends the browser back to
//!    `GET /auth/oidc/{provider}/callback` with a code. The server trades it
//!    (with the PKCE verifier) for an ID token, checks the token (signature
//!    against the provider's JWKS, issuer, audience, expiry and nonce), and
//!    signs in, links the account or finishes the invitation. It then sends
//!    the browser to `/#oidc-signed-in=`, `/#oidc-linked=<provider>` or
//!    `/#oidc-error=<message>` for the client to show.
//!
//! An account at a provider is its issuer and subject (`oidc_identity`).
//! What a sign-in with an account that is not linked yet does is the
//! provider's `first_sign_in` setting (see [`FirstSignIn`]).
//!
//! The provider's discovery document and keys are fetched when first
//! needed and kept for an hour; the keys are fetched again when a token is
//! signed with a key they do not have.
//!
//! GitHub (`kind = "github"`) is plain OAuth 2.0: it has no discovery
//! document and issues no ID token. Its endpoints are fixed, the code is
//! traded for an access token, and who signed in is asked from its API
//! (`/user` and `/user/emails`). The proof is then that Crossfire Creator asked
//! GitHub itself, over HTTPS, with a token only it holds. Its accounts are
//! stored like the others, under GitHub's address as the issuer and the
//! numeric user id as the subject.

use crate::api::{ApiError, ApiResult, SharedState};
use crate::audit;
use crate::auth::{self, CurrentUser};
use crate::config::{FirstSignIn, OidcConfig, ProviderKind};
use crate::store::BeginWrite;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{AppendHeaders, IntoResponse, Response},
    routing::{delete, get, post},
};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, jwk::JwkSet};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The cookie that ties a callback to the browser that started it.
const STATE_COOKIE: &str = "crossfire_creator_oidc";
/// How long the user has at the provider.
const FLOW_TTL: Duration = Duration::from_secs(10 * 60);
/// Flows kept at once; more are refused until some expire.
const MAX_FLOWS: usize = 10_000;
/// How long discovery documents and keys are kept.
const DISCOVERY_TTL: Duration = Duration::from_secs(3600);
/// Keys are fetched again for an unknown key id at most this often.
const JWKS_REFRESH: Duration = Duration::from_secs(30);
/// Allowed clock difference with the provider.
const LEEWAY_SECS: u64 = 60;
/// Signature algorithms accepted for ID tokens: public-key ones only.
const ALGORITHMS: &[Algorithm] = &[
    Algorithm::RS256,
    Algorithm::RS384,
    Algorithm::RS512,
    Algorithm::PS256,
    Algorithm::PS384,
    Algorithm::PS512,
    Algorithm::ES256,
    Algorithm::ES384,
    Algorithm::EdDSA,
];

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/auth/oidc", get(providers))
        .route("/auth/oidc/{provider}", post(start_sign_in))
        .route("/auth/oidc/{provider}/callback", get(callback))
        .route("/me/identities", get(list).post(start_link))
        .route("/me/identities/{id}", delete(remove))
}

/// What the flow is for.
#[derive(Debug, Clone)]
enum Purpose {
    SignIn,
    /// Link the account to this user.
    Link(i64),
    /// Finish the invitation or reset link with this token.
    Setup(String),
}

struct Flow {
    started: Instant,
    provider: usize,
    verifier: String,
    nonce: String,
    purpose: Purpose,
}

/// The provider's endpoints and keys.
struct Discovered {
    fetched: Instant,
    /// When the keys were last fetched again for an unknown key id.
    keys_refreshed: Option<Instant>,
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
    /// Send the client secret in the form instead of HTTP Basic.
    secret_in_form: bool,
    keys: JwkSet,
}

struct Provider {
    config: OidcConfig,
    redirect_uri: String,
    discovered: tokio::sync::Mutex<Option<Arc<Discovered>>>,
    /// GitHub's fixed endpoints and API, for `kind = "github"`.
    github: Option<GitHub>,
}

struct GitHub {
    endpoints: Arc<Discovered>,
    /// The REST API, e.g. `https://api.github.com`.
    api: String,
}

impl GitHub {
    /// The endpoints of GitHub at `base` (github.com or an Enterprise
    /// Server).
    fn new(base: &str) -> Self {
        let api = if base == "https://github.com" {
            "https://api.github.com".to_string()
        } else {
            format!("{base}/api/v3")
        };
        GitHub {
            endpoints: Arc::new(Discovered {
                fetched: Instant::now(),
                keys_refreshed: None,
                issuer: base.to_string(),
                authorization_endpoint: format!("{base}/login/oauth/authorize"),
                token_endpoint: format!("{base}/login/oauth/access_token"),
                jwks_uri: String::new(),
                secret_in_form: true,
                keys: JwkSet { keys: Vec::new() },
            }),
            api,
        }
    }
}

/// The configured providers and the sign-ins in progress.
pub struct Oidc {
    providers: Vec<Provider>,
    flows: Mutex<HashMap<String, Flow>>,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct DiscoveryDoc {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
    #[serde(default)]
    token_endpoint_auth_methods_supported: Option<Vec<String>>,
}

impl Oidc {
    /// The providers in `configs`, for a site served at `public_url`.
    pub fn new(configs: &[OidcConfig], public_url: &str) -> Self {
        let providers = configs
            .iter()
            .map(|c| {
                let issuer = c.issuer();
                if issuer.starts_with("http://") && !is_local(issuer) {
                    tracing::warn!(
                        "oidc provider {}: {issuer} is not HTTPS; tokens can be read on the way",
                        c.id
                    );
                }
                Provider {
                    redirect_uri: format!("{public_url}/api/v1/auth/oidc/{}/callback", c.id),
                    config: c.clone(),
                    discovered: Default::default(),
                    github: (c.kind == ProviderKind::Github).then(|| GitHub::new(issuer)),
                }
            })
            .collect();
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("crossfire-creator/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("the HTTP client builds");
        Oidc {
            providers,
            flows: Default::default(),
            http,
        }
    }

    fn find(&self, id: &str) -> ApiResult<usize> {
        self.providers
            .iter()
            .position(|p| p.config.id == id)
            .ok_or_else(|| ApiError::not_found("no such sign-in provider"))
    }

    fn put(&self, flow: Flow) -> ApiResult<String> {
        let mut map = self.flows.lock().expect("not poisoned");
        map.retain(|_, f| f.started.elapsed() < FLOW_TTL);
        if map.len() >= MAX_FLOWS {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "too many sign-ins at once; try again in a few minutes",
            ));
        }
        let state = auth::random_token();
        map.insert(state.clone(), flow);
        Ok(state)
    }

    fn take(&self, state: &str) -> Option<Flow> {
        self.flows
            .lock()
            .expect("not poisoned")
            .remove(state)
            .filter(|f| f.started.elapsed() < FLOW_TTL)
    }

    /// The provider's discovery document and keys, fetched when missing or
    /// old, or (`refresh_keys`) to look for a new signing key.
    async fn discovered(&self, i: usize, refresh_keys: bool) -> Result<Arc<Discovered>, String> {
        let p = &self.providers[i];
        if let Some(g) = &p.github {
            return Ok(g.endpoints.clone());
        }
        let mut cached = p.discovered.lock().await;
        if let Some(d) = cached.as_ref() {
            let fresh = d.fetched.elapsed() < DISCOVERY_TTL;
            if fresh && !refresh_keys {
                return Ok(d.clone());
            }
            if fresh && d.keys_refreshed.is_some_and(|t| t.elapsed() < JWKS_REFRESH) {
                return Ok(d.clone());
            }
            if fresh {
                let keys = self.fetch_json(&d.jwks_uri).await?;
                let keys: JwkSet = serde_json::from_value(keys)
                    .map_err(|e| format!("the provider's keys do not read: {e}"))?;
                let d = Arc::new(Discovered {
                    keys,
                    keys_refreshed: Some(Instant::now()),
                    issuer: d.issuer.clone(),
                    authorization_endpoint: d.authorization_endpoint.clone(),
                    token_endpoint: d.token_endpoint.clone(),
                    jwks_uri: d.jwks_uri.clone(),
                    secret_in_form: d.secret_in_form,
                    fetched: d.fetched,
                });
                *cached = Some(d.clone());
                return Ok(d);
            }
        }
        let issuer = p.config.issuer().trim_end_matches('/');
        let url = format!("{issuer}/.well-known/openid-configuration");
        let doc: DiscoveryDoc = serde_json::from_value(self.fetch_json(&url).await?)
            .map_err(|e| format!("the provider's discovery document does not read: {e}"))?;
        if doc.issuer.trim_end_matches('/') != issuer {
            return Err(format!(
                "the provider says its issuer is {}, not {issuer}",
                doc.issuer
            ));
        }
        let keys: JwkSet = serde_json::from_value(self.fetch_json(&doc.jwks_uri).await?)
            .map_err(|e| format!("the provider's keys do not read: {e}"))?;
        let methods = doc
            .token_endpoint_auth_methods_supported
            .unwrap_or_default();
        let secret_in_form = !methods.is_empty()
            && !methods.iter().any(|m| m == "client_secret_basic")
            && methods.iter().any(|m| m == "client_secret_post");
        let now = Instant::now();
        let d = Arc::new(Discovered {
            fetched: now,
            keys_refreshed: None,
            issuer: doc.issuer,
            authorization_endpoint: doc.authorization_endpoint,
            token_endpoint: doc.token_endpoint,
            jwks_uri: doc.jwks_uri,
            secret_in_form,
            keys,
        });
        *cached = Some(d.clone());
        Ok(d)
    }

    async fn fetch_json(&self, url: &str) -> Result<Value, String> {
        let res = self
            .http
            .get(url)
            .header(header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|e| format!("cannot reach {url}: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("{url} answered {}", res.status()));
        }
        res.json()
            .await
            .map_err(|e| format!("{url} did not answer JSON: {e}"))
    }

    /// Trades an authorization code for the token endpoint's answer.
    async fn exchange(
        &self,
        i: usize,
        d: &Discovered,
        code: &str,
        verifier: &str,
    ) -> Result<Value, String> {
        let c = &self.providers[i].config;
        let mut form = vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", &self.providers[i].redirect_uri),
            ("code_verifier", verifier),
        ];
        let mut req = self.http.post(&d.token_endpoint);
        match &c.client_secret {
            Some(secret) if !d.secret_in_form => {
                // RFC 6749 2.3.1: form-encoded, then Basic.
                let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect();
                let (id, secret): (String, String) = (enc(&c.client_id), enc(secret));
                req = req.basic_auth(id, Some(secret));
            }
            Some(secret) => {
                form.push(("client_id", &c.client_id));
                form.push(("client_secret", secret));
            }
            None => form.push(("client_id", &c.client_id)),
        }
        let res = req
            .header(header::ACCEPT, "application/json")
            .form(&form)
            .send()
            .await
            .map_err(|e| format!("cannot reach the provider's token endpoint: {e}"))?;
        let status = res.status();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        // GitHub answers errors with 200 OK.
        if !status.is_success() || body["error"].is_string() {
            let why = body["error_description"]
                .as_str()
                .or(body["error"].as_str())
                .unwrap_or("no reason given");
            return Err(format!(
                "the provider refused the sign-in code ({status}): {why}"
            ));
        }
        Ok(body)
    }

    /// Asks GitHub's API who holds the access token.
    async fn github_claims(&self, g: &GitHub, token: &str) -> Result<Claims, String> {
        let user = self
            .github_get(g, "/user", token)
            .await
            .map_err(|e| format!("cannot ask GitHub who you are: {e}"))?;
        let id = user["id"]
            .as_u64()
            .filter(|&id| id > 0)
            .ok_or("GitHub did not say who you are (no user id)")?;
        // Needs the `user:email` scope (or, for a GitHub App, the e-mail
        // permission); without it only the public address is known, and
        // it does not count as verified.
        let emails = match self.github_get(g, "/user/emails", token).await {
            Ok(v) => v,
            Err(e) => {
                tracing::info!("github: cannot read the user's e-mail addresses: {e}");
                Value::Null
            }
        };
        let (email, verified) = github_email(&emails, &user);
        let text = |v: &Value| v.as_str().map(str::to_string);
        Ok(Claims {
            sub: id.to_string(),
            aud: Value::Null,
            azp: None,
            nonce: None,
            email,
            email_verified: json!(verified),
            preferred_username: text(&user["login"]),
            name: text(&user["name"]),
        })
    }

    async fn github_get(&self, g: &GitHub, path: &str, token: &str) -> Result<Value, String> {
        let url = format!("{}{path}", g.api);
        let res = self
            .http
            .get(&url)
            .bearer_auth(token)
            .header(header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send()
            .await
            .map_err(|e| format!("cannot reach {url}: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("{url} answered {}", res.status()));
        }
        res.json()
            .await
            .map_err(|e| format!("{url} did not answer JSON: {e}"))
    }

    /// Checks an ID token and returns its claims.
    async fn validate(&self, i: usize, token: &str, nonce: &str) -> Result<Claims, String> {
        let header = jsonwebtoken::decode_header(token)
            .map_err(|e| format!("the ID token does not read: {e}"))?;
        if !ALGORITHMS.contains(&header.alg) {
            return Err(format!(
                "the ID token is signed with {:?}, which is not accepted",
                header.alg
            ));
        }
        let mut d = self.discovered(i, false).await?;
        let jwk = match find_key(&d.keys, header.kid.as_deref()) {
            Some(k) => k.clone(),
            None => {
                d = self.discovered(i, true).await?;
                find_key(&d.keys, header.kid.as_deref())
                    .cloned()
                    .ok_or("the ID token is signed with a key the provider does not list")?
            }
        };
        let key = DecodingKey::from_jwk(&jwk)
            .map_err(|e| format!("the provider's signing key does not read: {e}"))?;
        let client_id = &self.providers[i].config.client_id;
        let mut v = Validation::new(header.alg);
        v.leeway = LEEWAY_SECS;
        v.set_issuer(&[&d.issuer]);
        v.set_audience(&[client_id]);
        v.set_required_spec_claims(&["exp", "iat", "iss", "aud", "sub"]);
        let data = jsonwebtoken::decode::<Claims>(token, &key, &v)
            .map_err(|e| format!("the ID token is not valid: {e}"))?;
        let claims = data.claims;
        if !claims
            .nonce
            .as_deref()
            .is_some_and(|n| auth::same_secret(n, nonce))
        {
            return Err("the ID token is not for this sign-in (wrong nonce)".into());
        }
        // OpenID Connect Core 3.1.3.7: with more audiences, `azp` is us.
        if claims.aud.as_array().is_some_and(|a| a.len() > 1)
            && claims.azp.as_deref() != Some(client_id)
        {
            return Err("the ID token is meant for another client".into());
        }
        if claims.sub.is_empty() || claims.sub.len() > 255 {
            return Err("the ID token has no usable subject".into());
        }
        Ok(claims)
    }
}

fn is_local(url: &str) -> bool {
    url::Url::parse(url)
        .is_ok_and(|u| matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
}

/// The e-mail address to use from GitHub's `/user/emails` (the primary
/// one if verified, else any verified one) and whether it is verified;
/// else the public address from `/user`, unverified.
fn github_email(emails: &Value, user: &Value) -> (Option<String>, bool) {
    let list = emails.as_array().map(Vec::as_slice).unwrap_or_default();
    let verified = |e: &&Value| e["verified"] == json!(true);
    let pick = list
        .iter()
        .filter(verified)
        .find(|e| e["primary"] == json!(true))
        .or_else(|| list.iter().find(verified))
        .and_then(|e| e["email"].as_str());
    match pick {
        Some(e) => (Some(e.to_string()), true),
        None => (user["email"].as_str().map(str::to_string), false),
    }
}

/// The key a token names, or, when it names none, the only signing key.
fn find_key<'a>(keys: &'a JwkSet, kid: Option<&str>) -> Option<&'a jsonwebtoken::jwk::Jwk> {
    match kid {
        Some(kid) => keys.find(kid),
        None => {
            let mut signing = keys.keys.iter().filter(|k| {
                !matches!(
                    k.common.public_key_use,
                    Some(jsonwebtoken::jwk::PublicKeyUse::Encryption)
                )
            });
            let only = signing.next()?;
            signing.next().is_none().then_some(only)
        }
    }
}

/// The ID token claims Crossfire Creator uses (the standard ones are checked by
/// `jsonwebtoken`).
#[derive(Debug, Deserialize)]
struct Claims {
    sub: String,
    #[serde(default)]
    aud: Value,
    #[serde(default)]
    azp: Option<String>,
    #[serde(default)]
    nonce: Option<String>,
    #[serde(default)]
    email: Option<String>,
    /// A boolean, or from some providers the string `"true"`.
    #[serde(default)]
    email_verified: Value,
    #[serde(default)]
    preferred_username: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

impl Claims {
    /// The e-mail address, when the provider vouches for it.
    fn verified_email(&self, trust: bool) -> Option<&str> {
        let verified = trust || self.email_verified == json!(true) || self.email_verified == "true";
        self.email
            .as_deref()
            .filter(|e| verified && e.contains('@') && e.len() <= 200)
    }
}

fn pkce_challenge(verifier: &str) -> String {
    B64.encode(Sha256::digest(verifier.as_bytes()))
}

fn state_cookie(state: &SharedState, value: &str, max_age: u64) -> HeaderValue {
    let secure = if state.secure_cookies { "; Secure" } else { "" };
    // Lax: the provider sends the browser back from another site.
    HeaderValue::from_str(&format!(
        "{STATE_COOKIE}={value}; Path={}/api/v1/auth/oidc; HttpOnly; SameSite=Lax; \
         Max-Age={max_age}{secure}",
        state.base_path
    ))
    .expect("cookie values are ASCII")
}

fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix(name)?.strip_prefix('='))
        .filter(|t| !t.is_empty())
}

#[derive(Serialize)]
struct Started {
    /// Send the browser here.
    url: String,
}

/// Starts a flow: remembers it and answers with the provider's URL and
/// the state cookie.
async fn start(state: &SharedState, provider: usize, purpose: Purpose) -> ApiResult<Response> {
    let oidc = &state.oidc;
    let d = oidc.discovered(provider, false).await.map_err(|e| {
        tracing::warn!("oidc {}: {e}", oidc.providers[provider].config.id);
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            format!("cannot reach {}: {e}", oidc.providers[provider].config.name),
        )
    })?;
    let github = oidc.providers[provider].github.is_some();
    let verifier = auth::random_token();
    let nonce = auth::random_token();
    let challenge = pkce_challenge(&verifier);
    let flow_state = oidc.put(Flow {
        started: Instant::now(),
        provider,
        verifier,
        nonce: nonce.clone(),
        purpose,
    })?;
    let p = &oidc.providers[provider];
    let mut scopes = Vec::new();
    if !github {
        scopes.push("openid".to_string());
    }
    scopes.extend(p.config.scopes().into_iter().filter(|s| s != "openid"));
    let mut url = url::Url::parse(&d.authorization_endpoint)
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the provider's sign-in URL is bad"))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", &p.config.client_id)
            .append_pair("redirect_uri", &p.redirect_uri)
            .append_pair("scope", &scopes.join(" "))
            .append_pair("state", &flow_state);
        if !github {
            q.append_pair("nonce", &nonce);
        }
        q.append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        if github {
            // Do not offer to sign up for a GitHub account on the way.
            q.append_pair("allow_signup", "false");
        }
    }
    Ok((
        [(
            header::SET_COOKIE,
            state_cookie(state, &flow_state, FLOW_TTL.as_secs()),
        )],
        Json(Started { url: url.into() }),
    )
        .into_response())
}

#[derive(Serialize)]
struct ProviderInfo {
    id: String,
    name: String,
}

fn infos(state: &SharedState) -> Vec<ProviderInfo> {
    state
        .oidc
        .providers
        .iter()
        .map(|p| ProviderInfo {
            id: p.config.id.clone(),
            name: p.config.name.clone(),
        })
        .collect()
}

/// The providers to offer on the sign-in screen.
async fn providers(State(state): State<SharedState>) -> Json<Vec<ProviderInfo>> {
    Json(infos(&state))
}

#[derive(Deserialize, Default)]
struct StartSignIn {
    /// Finish this invitation or reset link with the provider's account.
    #[serde(default)]
    setup_token: Option<String>,
}

/// Starts signing in (or finishing an invitation) with a provider.
async fn start_sign_in(
    State(state): State<SharedState>,
    Path(provider): Path<String>,
    body: Option<Json<StartSignIn>>,
) -> ApiResult<Response> {
    let i = state.oidc.find(&provider)?;
    let req = body.map(|b| b.0).unwrap_or_default();
    let purpose = match req.setup_token {
        Some(token) => {
            auth::setup_user(&state.store.pool, &token).await?;
            Purpose::Setup(token)
        }
        None => Purpose::SignIn,
    };
    start(&state, i, purpose).await
}

#[derive(Deserialize)]
struct StartLink {
    provider: String,
}

/// Starts linking an account at a provider to the signed-in user.
async fn start_link(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<StartLink>,
) -> ApiResult<Response> {
    if user.session.is_none() {
        return Err(ApiError::bad_request("sign in to link an account"));
    }
    auth::require_fresh(&user)?;
    let i = state.oidc.find(&req.provider)?;
    start(&state, i, Purpose::Link(user.id)).await
}

#[derive(Deserialize)]
struct CallbackQuery {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    error_description: Option<String>,
}

/// Sends the browser back to the client, with a fragment for it to show,
/// setting `cookie` (a new session) if given and dropping the state cookie.
fn back_to_client(
    state: &SharedState,
    fragment: Option<(&str, &str)>,
    session_cookie: Option<HeaderValue>,
) -> Response {
    let location = match fragment {
        Some((key, value)) => format!(
            "{}/#{key}={}",
            state.base_path,
            url::form_urlencoded::byte_serialize(value.as_bytes()).collect::<String>()
        ),
        None => format!("{}/", state.base_path),
    };
    let mut cookies = vec![(header::SET_COOKIE, state_cookie(state, "", 0))];
    if let Some(c) = session_cookie {
        cookies.push((header::SET_COOKIE, c));
    }
    (
        StatusCode::SEE_OTHER,
        AppendHeaders(cookies),
        [
            (header::LOCATION, location),
            (header::CACHE_CONTROL, "no-store".to_string()),
        ],
    )
        .into_response()
}

/// Where the provider sends the browser back.
async fn callback(
    State(state): State<SharedState>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Response {
    match finish(&state, &provider, &headers, q).await {
        Ok(Done::SignedIn(cookie)) => {
            back_to_client(&state, Some(("oidc-signed-in", "")), Some(cookie))
        }
        Ok(Done::Linked(name)) => back_to_client(&state, Some(("oidc-linked", &name)), None),
        Err(message) => back_to_client(&state, Some(("oidc-error", &message)), None),
    }
}

enum Done {
    /// A new session's cookie.
    SignedIn(HeaderValue),
    /// The account was linked; the provider's name.
    Linked(String),
}

async fn finish(
    state: &SharedState,
    provider: &str,
    headers: &HeaderMap,
    q: CallbackQuery,
) -> Result<Done, String> {
    let oidc = &state.oidc;
    let i = oidc
        .find(provider)
        .map_err(|_| "no such sign-in provider".to_string())?;
    let name = oidc.providers[i].config.name.clone();
    let expired =
        || format!("the sign-in with {name} took too long or was already used; try again");
    let sent = q.state.as_deref().ok_or_else(expired)?;
    // The callback must come to the browser that started the flow.
    let cookie = cookie_value(headers, STATE_COOKIE).unwrap_or("");
    if !auth::same_secret(cookie, sent) {
        return Err(format!(
            "the sign-in with {name} was started in another browser or tab; try again"
        ));
    }
    let flow = oidc.take(sent).ok_or_else(expired)?;
    if flow.provider != i {
        return Err("the sign-in came back from a different provider".into());
    }
    if let Some(error) = q.error {
        let why = q.error_description.unwrap_or(error);
        return Err(format!("{name} did not sign you in: {why}"));
    }
    let code = q
        .code
        .ok_or_else(|| format!("{name} sent no sign-in code"))?;
    let failed = |why: String| {
        let pool = state.store.pool.clone();
        let provider = provider.to_string();
        async move {
            tracing::info!("oidc {provider}: sign-in failed: {why}");
            audit::record(
                &pool,
                None,
                "login_failed",
                None,
                json!({ "via": "oidc", "provider": provider, "why": why }),
            )
            .await;
            why
        }
    };
    let d = match oidc.discovered(i, false).await {
        Ok(d) => d,
        Err(e) => return Err(failed(format!("cannot reach {name}: {e}")).await),
    };
    let answer = match oidc.exchange(i, &d, &code, &flow.verifier).await {
        Ok(a) => a,
        Err(e) => return Err(failed(e).await),
    };
    let claims = match &oidc.providers[i].github {
        Some(g) => match answer["access_token"].as_str() {
            Some(token) => oidc.github_claims(g, token).await,
            None => Err("GitHub sent no access token".to_string()),
        },
        None => match answer["id_token"].as_str() {
            Some(token) => oidc.validate(i, token, &flow.nonce).await,
            None => Err("the provider sent no ID token".to_string()),
        },
    };
    let claims = match claims {
        Ok(c) => c,
        Err(e) => return Err(failed(e).await),
    };
    let account = Account {
        provider: provider.to_string(),
        issuer: d.issuer.clone(),
        claims,
    };
    let result = match flow.purpose {
        Purpose::SignIn => sign_in(state, i, &account).await,
        Purpose::Link(user_id) => link(state, user_id, &account, &name).await,
        Purpose::Setup(token) => setup(state, &token, &account).await,
    };
    match result {
        Ok(done) => Ok(done),
        Err(Refused(why)) => Err(failed(why).await),
        Err(Internal(e)) => {
            tracing::error!("oidc {provider}: {e}");
            Err("the sign-in failed on the server; see its log".into())
        }
    }
}

/// An account at a provider, as its ID token (or GitHub's API) describes
/// it.
struct Account {
    provider: String,
    issuer: String,
    claims: Claims,
}

enum Failure {
    /// Told to the user.
    Refused(String),
    Internal(String),
}
use Failure::{Internal, Refused};

impl From<sqlx::Error> for Failure {
    fn from(e: sqlx::Error) -> Self {
        Internal(e.to_string())
    }
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: i64,
    name: String,
    display_name: String,
    is_admin: bool,
    disabled: bool,
}

async fn linked_user(state: &SharedState, a: &Account) -> sqlx::Result<Option<UserRow>> {
    sqlx::query_as(
        "SELECT u.id, u.name, u.display_name, u.is_admin, u.disabled FROM oidc_identity i JOIN user u ON u.id = i.user_id \
         WHERE i.issuer = ? AND i.subject = ?",
    )
    .bind(&a.issuer)
    .bind(&a.claims.sub)
    .fetch_optional(&state.store.pool)
    .await
}

/// Links the account to a user; refused when it belongs to someone else.
async fn add_identity(
    conn: &mut sqlx::SqliteConnection,
    user_id: i64,
    a: &Account,
) -> Result<(), Failure> {
    let owner: Option<i64> =
        sqlx::query_scalar("SELECT user_id FROM oidc_identity WHERE issuer = ? AND subject = ?")
            .bind(&a.issuer)
            .bind(&a.claims.sub)
            .fetch_optional(&mut *conn)
            .await?;
    match owner {
        Some(id) if id == user_id => Ok(()),
        Some(_) => Err(Refused(
            "this account is already linked to another CF Creator user".into(),
        )),
        None => {
            sqlx::query(
                "INSERT INTO oidc_identity (user_id, provider, issuer, subject, email) \
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(user_id)
            .bind(&a.provider)
            .bind(&a.issuer)
            .bind(&a.claims.sub)
            .bind(&a.claims.email)
            .execute(&mut *conn)
            .await?;
            Ok(())
        }
    }
}

/// Starts a session and records the sign-in.
async fn session_for(
    state: &SharedState,
    user: UserRow,
    action: &str,
    details: Value,
) -> Result<Done, Failure> {
    if user.disabled {
        return Err(Refused("this CF Creator account is disabled".into()));
    }
    let s = auth::start_session(state, user.id)
        .await
        .map_err(|_| Internal("cannot start a session".into()))?;
    let actor = CurrentUser {
        id: user.id,
        name: user.name,
        display_name: user.display_name,
        is_admin: user.is_admin,
        csrf: Some(s.csrf),
        session: Some(s.hash),
        fresh: true,
        token: None,
    };
    audit::record(&state.store.pool, Some(&actor), action, None, details).await;
    Ok(Done::SignedIn(s.cookie))
}

async fn sign_in(state: &SharedState, i: usize, a: &Account) -> Result<Done, Failure> {
    let config = &state.oidc.providers[i].config;
    let details = json!({ "via": "oidc", "provider": a.provider });
    if let Some(user) = linked_user(state, a).await? {
        sqlx::query(
            "UPDATE oidc_identity SET email = ?, \
             last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
             WHERE issuer = ? AND subject = ?",
        )
        .bind(&a.claims.email)
        .bind(&a.issuer)
        .bind(&a.claims.sub)
        .execute(&state.store.pool)
        .await?;
        return session_for(state, user, "login", details).await;
    }
    let not_linked = || {
        Refused(format!(
            "this {} account is not linked to a CF Creator user. Sign in another way and link it \
             under Linked accounts, or ask an administrator for an invitation.",
            config.name
        ))
    };
    if config.first_sign_in == FirstSignIn::Link {
        return Err(not_linked());
    }
    let email = a.claims.verified_email(config.trust_email);
    let mut tx = state.store.pool.begin_write().await?;
    // The one enabled user with this e-mail address, unless they already
    // have another account at this provider.
    let matches: Vec<UserRow> = match email {
        Some(email) => {
            sqlx::query_as(
                "SELECT u.id, u.name, u.display_name, u.is_admin, u.disabled FROM user u WHERE u.git_email = ? COLLATE NOCASE \
                 AND u.git_email_trusted = 1 AND u.disabled = 0 AND NOT EXISTS (SELECT 1 FROM oidc_identity i \
                 WHERE i.user_id = u.id AND i.issuer = ?)",
            )
            .bind(email)
            .bind(&a.issuer)
            .fetch_all(&mut *tx)
            .await?
        }
        None => Vec::new(),
    };
    if matches.len() == 1 {
        let user = matches.into_iter().next().expect("one");
        add_identity(&mut tx, user.id, a).await?;
        tx.commit().await?;
        audit::record(
            &state.store.pool,
            None,
            "identity_linked",
            None,
            json!({ "user": user.name, "provider": a.provider, "via": "email" }),
        )
        .await;
        return session_for(state, user, "login", details).await;
    }
    if config.first_sign_in != FirstSignIn::Create || !matches.is_empty() {
        return Err(not_linked());
    }
    // A new user, named after the account.
    let base = user_name_from(&a.claims);
    let mut name = base.clone();
    let mut n = 1;
    loop {
        let taken: bool =
            sqlx::query_scalar("SELECT count(*) > 0 FROM user WHERE name = ? COLLATE NOCASE")
                .bind(&name)
                .fetch_one(&mut *tx)
                .await?;
        if !taken {
            break;
        }
        n += 1;
        let suffix = format!("-{n}");
        name = format!("{}{suffix}", truncate(&base, 64 - suffix.len()));
    }
    let display = a
        .claims
        .name
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty() && d.len() <= 200 && !d.chars().any(char::is_control))
        .unwrap_or(&name)
        .to_string();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO user (name, display_name, git_name, git_email) VALUES (?, ?, ?, ?) \
         RETURNING id",
    )
    .bind(&name)
    .bind(&display)
    .bind(a.claims.name.as_ref().map(|_| &display))
    .bind(email)
    .fetch_one(&mut *tx)
    .await?;
    add_identity(&mut tx, id, a).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        None,
        "user_created",
        None,
        json!({ "user": name, "via": "oidc", "provider": a.provider }),
    )
    .await;
    let user = UserRow {
        id,
        name,
        display_name: display,
        is_admin: false,
        disabled: false,
    };
    session_for(state, user, "login", details).await
}

fn truncate(s: &str, max: usize) -> &str {
    // User names are ASCII.
    &s[..s.len().min(max)]
}

/// A Crossfire Creator user name from the account: its user name, or its e-mail
/// address before the `@`, keeping the characters user names may have.
fn user_name_from(c: &Claims) -> String {
    let candidates = [
        c.preferred_username.as_deref(),
        c.email.as_deref().and_then(|e| e.split('@').next()),
    ];
    for s in candidates.into_iter().flatten() {
        let clean: String = s
            .chars()
            .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
            .collect();
        if !clean.is_empty() {
            return truncate(&clean, 64).to_string();
        }
    }
    "user".into()
}

async fn link(
    state: &SharedState,
    user_id: i64,
    a: &Account,
    provider_name: &str,
) -> Result<Done, Failure> {
    let mut conn = state.store.pool.acquire().await?;
    add_identity(&mut conn, user_id, a).await?;
    drop(conn);
    let user: UserRow =
        sqlx::query_as("SELECT id, name, display_name, is_admin, disabled FROM user WHERE id = ?")
            .bind(user_id)
            .fetch_one(&state.store.pool)
            .await?;
    let actor = CurrentUser {
        id: user.id,
        name: user.name,
        display_name: user.display_name,
        is_admin: user.is_admin,
        csrf: None,
        session: None,
        fresh: true,
        token: None,
    };
    audit::record(
        &state.store.pool,
        Some(&actor),
        "identity_linked",
        None,
        json!({ "provider": a.provider, "email": a.claims.email }),
    )
    .await;
    Ok(Done::Linked(provider_name.to_string()))
}

/// Finishes an invitation or reset link: links the account, uses up the
/// link, ends the user's other sessions and signs in.
async fn setup(state: &SharedState, token: &str, a: &Account) -> Result<Done, Failure> {
    let row = auth::setup_user(&state.store.pool, token)
        .await
        .map_err(|_| {
            Refused(
                "the invitation has expired or was already used; ask an administrator for a new one"
                    .into(),
            )
        })?;
    let mut tx = state.store.pool.begin_write().await?;
    auth::claim_setup_token(&mut *tx, row.id, token)
        .await
        .map_err(|_| Refused("the invitation was already used".into()))?;
    add_identity(&mut tx, row.id, a).await?;
    sqlx::query("DELETE FROM session WHERE user_id = ?")
        .bind(row.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let user = UserRow {
        id: row.id,
        name: row.name,
        display_name: row.display_name,
        is_admin: row.is_admin,
        disabled: row.disabled,
    };
    session_for(
        state,
        user,
        "identity_linked",
        json!({ "provider": a.provider, "via": "setup link" }),
    )
    .await
}

// ── The user's linked accounts ─────────────────────────────────────────

#[derive(Serialize, sqlx::FromRow)]
struct IdentityInfo {
    id: i64,
    provider: String,
    /// The provider's display name, or its id when it is no longer
    /// configured.
    #[sqlx(skip)]
    provider_name: String,
    email: Option<String>,
    created_at: String,
    last_used_at: Option<String>,
}

#[derive(Serialize)]
struct MyIdentities {
    providers: Vec<ProviderInfo>,
    identities: Vec<IdentityInfo>,
    has_password: bool,
    passkeys: i64,
    /// The session may link or remove accounts now, without confirming.
    fresh: bool,
}

async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<MyIdentities>> {
    let mut identities: Vec<IdentityInfo> = sqlx::query_as(
        "SELECT id, provider, email, created_at, last_used_at FROM oidc_identity \
         WHERE user_id = ? ORDER BY id",
    )
    .bind(user.id)
    .fetch_all(&state.store.pool)
    .await?;
    for i in &mut identities {
        i.provider_name = state
            .oidc
            .providers
            .iter()
            .find(|p| p.config.id == i.provider)
            .map_or_else(|| i.provider.clone(), |p| p.config.name.clone());
    }
    let (has_password, passkeys): (bool, i64) = sqlx::query_as(
        "SELECT password_hash IS NOT NULL, \
         (SELECT count(*) FROM passkey WHERE user_id = user.id) FROM user WHERE id = ?",
    )
    .bind(user.id)
    .fetch_one(&state.store.pool)
    .await?;
    Ok(Json(MyIdentities {
        providers: infos(&state),
        identities,
        has_password,
        passkeys,
        fresh: user.fresh,
    }))
}

/// Unlinks one of the user's accounts, unless it is their last way to
/// sign in.
async fn remove(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    if user.session.is_none() {
        return Err(ApiError::bad_request("sign in to manage linked accounts"));
    }
    auth::require_fresh(&user)?;
    let mut tx = state.store.pool.begin_write().await?;
    let provider: Option<String> =
        sqlx::query_scalar("SELECT provider FROM oidc_identity WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(user.id)
            .fetch_optional(&mut *tx)
            .await?;
    let provider = provider.ok_or_else(|| ApiError::not_found("no such linked account"))?;
    let others: bool = sqlx::query_scalar(
        "SELECT password_hash IS NOT NULL \
         OR EXISTS (SELECT 1 FROM passkey WHERE user_id = user.id) \
         OR EXISTS (SELECT 1 FROM oidc_identity WHERE user_id = user.id AND id != ?) \
         FROM user WHERE id = ?",
    )
    .bind(id)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;
    if !others {
        return Err(ApiError::conflict(
            "this is your only way to sign in; set a password or add a passkey first",
        ));
    }
    sqlx::query("DELETE FROM oidc_identity WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "identity_removed",
        None,
        json!({ "provider": provider }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Unlinks all of a user's accounts (for administrators). Returns how
/// many there were.
pub async fn clear(pool: &sqlx::SqlitePool, user_id: i64) -> sqlx::Result<u64> {
    Ok(sqlx::query("DELETE FROM oidc_identity WHERE user_id = ?")
        .bind(user_id)
        .execute(pool)
        .await?
        .rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claims(v: Value) -> Claims {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn pkce_matches_rfc_7636() {
        // Appendix B.
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn user_names_from_accounts() {
        let c = claims(json!({ "sub": "1", "preferred_username": "Anna Svensson!" }));
        assert_eq!(user_name_from(&c), "AnnaSvensson");
        let c = claims(json!({ "sub": "1", "email": "bo.ek@example.org" }));
        assert_eq!(user_name_from(&c), "bo.ek");
        let c = claims(json!({ "sub": "1", "preferred_username": "åäö" }));
        assert_eq!(user_name_from(&c), "user");
    }

    #[test]
    fn github_emails() {
        let user = json!({ "id": 1, "email": "public@example.org" });
        let emails = json!([
            { "email": "old@example.org", "primary": false, "verified": true },
            { "email": "main@example.org", "primary": true, "verified": true },
        ]);
        assert_eq!(
            github_email(&emails, &user),
            (Some("main@example.org".into()), true)
        );
        let emails = json!([
            { "email": "main@example.org", "primary": true, "verified": false },
            { "email": "old@example.org", "primary": false, "verified": true },
        ]);
        assert_eq!(
            github_email(&emails, &user),
            (Some("old@example.org".into()), true)
        );
        let emails = json!([{ "email": "main@example.org", "primary": true, "verified": false }]);
        assert_eq!(
            github_email(&emails, &user),
            (Some("public@example.org".into()), false)
        );
        assert_eq!(
            github_email(&Value::Null, &json!({ "id": 1 })),
            (None, false)
        );
    }

    #[test]
    fn github_endpoints() {
        let g = GitHub::new("https://github.com");
        assert_eq!(g.api, "https://api.github.com");
        assert_eq!(
            g.endpoints.token_endpoint,
            "https://github.com/login/oauth/access_token"
        );
        let g = GitHub::new("https://ghe.example.org");
        assert_eq!(g.api, "https://ghe.example.org/api/v3");
        assert_eq!(
            g.endpoints.authorization_endpoint,
            "https://ghe.example.org/login/oauth/authorize"
        );
    }

    #[test]
    fn email_needs_verifying() {
        let c = claims(json!({ "sub": "1", "email": "a@b.c" }));
        assert_eq!(c.verified_email(false), None);
        assert_eq!(c.verified_email(true), Some("a@b.c"));
        let c = claims(json!({ "sub": "1", "email": "a@b.c", "email_verified": "true" }));
        assert_eq!(c.verified_email(false), Some("a@b.c"));
        let c = claims(json!({ "sub": "1", "email": "a@b.c", "email_verified": false }));
        assert_eq!(c.verified_email(false), None);
    }
}
