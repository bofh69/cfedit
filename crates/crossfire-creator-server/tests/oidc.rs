//! OpenID Connect sign-in against a small fake provider served on a local
//! port: discovery, PKCE, state and nonce, ID token checks (signature,
//! issuer, audience, expiry, nonce), linking accounts, finishing an
//! invitation, the `first_sign_in` settings, and never losing the last way
//! to sign in.

mod common;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use common::*;
use http_body_util::BodyExt;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tower::ServiceExt;

const ORIGIN: &str = "http://localhost:8080";
const ADMIN_PW: &str = "admin password";
const CLIENT_ID: &str = "crossfire-creator-test";
const CLIENT_SECRET: &str = "s3cret&=";
// Throw-away keys made for these tests only.
const RSA_PEM: &str = include_str!("keys/oidc-rsa.pem");
const EC_PEM: &str = include_str!("keys/oidc-ec.pem");
const RSA_N: &str = "o53YFVOLHObUP2ZAq4OwM45OIq6RS0GgZRIWaVn_ADJuFI7RBd1CDmGGa8z8Gup75_Mi3JE_gPT-aLHLCS0EiSZlIPfBS7-BMcMrCAAVVp7mFxwh9pdRP_r55jJcpmNjZuvoYcKg7A-dbWc6nJFfo7Sc8ow9gN2uIyOrBP8ZfSz6N8YrmO2MWt2sXQpubOVrujuDxqDKIYVy_9ujC1aMk8JRcFV-kkJsKGp5Y5OzrMIJbKX989ZzIyOuqjZLnqT9bBe4_ya8_qargsL-YSF0zlwrsZqaj39v9DbgpDqd83c05OYlg0f5guAlfziKVbc4Vf5TCfvTqbMeiUCoJ2YyPw";
const EC_X: &str = "iS4_Pkt2Pm822s4Yj4ulhAL6hQkV8H3MCNv8vHpSpIU";
const EC_Y: &str = "BQwCgrAuJI9MNKMAnktgg6pYW3oOY3H0rZYqXNeLI5w";

/// What the fake provider puts in (or does to) the next ID token.
#[derive(Clone, Default)]
struct Token {
    /// Claims to set or (with `null`) remove.
    claims: Value,
    /// Sign with the EC key instead of the RSA one.
    ec: bool,
    /// Break the signature.
    tamper: bool,
    /// Sign with HMAC using the client secret (must be refused).
    hmac: bool,
}

struct Grant {
    challenge: String,
    redirect_uri: String,
    nonce: String,
    token: Token,
}

#[derive(Default)]
struct FakeState {
    issuer: String,
    grants: Mutex<HashMap<String, Grant>>,
    /// The JWKS also lists the EC key.
    with_ec: Mutex<bool>,
    jwks_fetches: Mutex<usize>,
}

/// A fake OpenID Connect provider on a random local port.
struct Fake {
    state: Arc<FakeState>,
}

impl Fake {
    async fn start() -> Fake {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let issuer = format!(
            "http://127.0.0.1:{}/realm",
            listener.local_addr().unwrap().port()
        );
        let state = Arc::new(FakeState {
            issuer: issuer.clone(),
            ..Default::default()
        });
        let s = state.clone();
        let app = axum::Router::new()
            .route(
                "/realm/.well-known/openid-configuration",
                routing::get({
                    let issuer = issuer.clone();
                    move || async move {
                        axum::Json(json!({
                            "issuer": issuer,
                            "authorization_endpoint": format!("{issuer}/authorize"),
                            "token_endpoint": format!("{issuer}/token"),
                            "jwks_uri": format!("{issuer}/jwks"),
                            "response_types_supported": ["code"],
                            "subject_types_supported": ["public"],
                            "id_token_signing_alg_values_supported": ["RS256", "ES256"],
                        }))
                    }
                }),
            )
            .route(
                "/realm/jwks",
                routing::get({
                    let s = s.clone();
                    move || async move {
                        *s.jwks_fetches.lock().unwrap() += 1;
                        let mut keys = vec![json!({
                            "kty": "RSA", "kid": "rsa1", "use": "sig", "alg": "RS256",
                            "n": RSA_N, "e": "AQAB",
                        })];
                        if *s.with_ec.lock().unwrap() {
                            keys.push(json!({
                                "kty": "EC", "kid": "ec1", "use": "sig", "alg": "ES256",
                                "crv": "P-256", "x": EC_X, "y": EC_Y,
                            }));
                        }
                        axum::Json(json!({ "keys": keys }))
                    }
                }),
            )
            .route("/realm/token", routing::post(token_endpoint))
            .with_state(s);
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Fake { state }
    }

    fn issuer(&self) -> &str {
        &self.state.issuer
    }

    /// The `[[oidc]]` configuration for this provider.
    fn config(&self, id: &str, first_sign_in: &str) -> String {
        format!(
            "[[oidc]]\nid = {id:?}\nname = \"Fake SSO\"\nissuer = {:?}\nclient_id = {CLIENT_ID:?}\n\
             client_secret = {CLIENT_SECRET:?}\nfirst_sign_in = {first_sign_in:?}\n",
            self.issuer()
        )
    }

    /// Plays the provider's sign-in page: checks the authorization URL
    /// Crossfire Creator sent the browser to, and approves it for `sub` with `token`.
    /// Returns the callback query (`code` and `state`).
    fn approve(&self, url: &str, sub: &str, mut token: Token) -> String {
        let url = url::Url::parse(url).unwrap();
        assert_eq!(
            url.as_str().split('?').next().unwrap(),
            format!("{}/authorize", self.issuer())
        );
        let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(q["response_type"], "code");
        assert_eq!(q["client_id"], CLIENT_ID);
        assert_eq!(q["code_challenge_method"], "S256");
        assert!(
            q["scope"].split(' ').any(|s| s == "openid"),
            "{}",
            q["scope"]
        );
        assert!(q["redirect_uri"].starts_with(&format!("{ORIGIN}/api/v1/auth/oidc/")));
        let mut claims =
            json!({ "sub": sub, "email": format!("{sub}@example.org"), "email_verified": true });
        if let Value::Object(extra) = token.claims.take() {
            for (k, v) in extra {
                claims[k] = v;
            }
        }
        token.claims = claims;
        let code = format!("code-{}", rand_hex());
        self.state.grants.lock().unwrap().insert(
            code.clone(),
            Grant {
                challenge: q["code_challenge"].clone(),
                redirect_uri: q["redirect_uri"].clone(),
                nonce: q["nonce"].clone(),
                token,
            },
        );
        format!("code={code}&state={}", q["state"])
    }
}

fn rand_hex() -> String {
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).unwrap();
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

async fn token_endpoint(
    axum::extract::State(s): axum::extract::State<Arc<FakeState>>,
    headers: axum::http::HeaderMap,
    axum::Form(form): axum::Form<HashMap<String, String>>,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    let refuse = |why: &str| {
        (
            StatusCode::BAD_REQUEST,
            axum::Json(json!({ "error": "invalid_grant", "error_description": why })),
        )
            .into_response()
    };
    // client_secret_basic, form-encoded first.
    let basic = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Basic "))
        .and_then(|v| base64::engine::general_purpose::STANDARD.decode(v).ok())
        .and_then(|v| String::from_utf8(v).ok());
    let expected = format!("{CLIENT_ID}:{}", "s3cret%26%3D");
    if basic.as_deref() != Some(expected.as_str()) {
        return refuse("bad client credentials");
    }
    if form.get("grant_type").map(String::as_str) != Some("authorization_code") {
        return refuse("bad grant type");
    }
    let Some(grant) = form
        .get("code")
        .and_then(|c| s.grants.lock().unwrap().remove(c))
    else {
        return refuse("unknown code");
    };
    let verifier = form.get("code_verifier").cloned().unwrap_or_default();
    if B64.encode(Sha256::digest(verifier.as_bytes())) != grant.challenge {
        return refuse("PKCE verifier does not match");
    }
    if form.get("redirect_uri") != Some(&grant.redirect_uri) {
        return refuse("redirect_uri differs");
    }
    let t = grant.token;
    let mut claims = json!({
        "iss": s.issuer,
        "aud": CLIENT_ID,
        "iat": now(),
        "exp": now() + 300,
        "nonce": grant.nonce,
    });
    for (k, v) in t.claims.as_object().unwrap() {
        if v.is_null() {
            claims.as_object_mut().unwrap().remove(k);
        } else {
            claims[k] = v.clone();
        }
    }
    let mut jwt = if t.hmac {
        jsonwebtoken::encode(
            &Header::new(Algorithm::HS256),
            &claims,
            &EncodingKey::from_secret(CLIENT_SECRET.as_bytes()).unwrap(),
        )
    } else if t.ec {
        let mut h = Header::new(Algorithm::ES256);
        h.kid = Some("ec1".into());
        jsonwebtoken::encode(
            &h,
            &claims,
            &EncodingKey::from_ec_pem(EC_PEM.as_bytes()).unwrap(),
        )
    } else {
        let mut h = Header::new(Algorithm::RS256);
        h.kid = Some("rsa1".into());
        jsonwebtoken::encode(
            &h,
            &claims,
            &EncodingKey::from_rsa_pem(RSA_PEM.as_bytes()).unwrap(),
        )
    }
    .unwrap();
    if t.tamper {
        // Same header and signature, different claims.
        let mut parts: Vec<String> = jwt.split('.').map(str::to_string).collect();
        claims["sub"] = json!("someone-else");
        parts[1] = B64.encode(claims.to_string());
        jwt = parts.join(".");
    }
    axum::Json(json!({ "access_token": "at", "token_type": "Bearer", "id_token": jwt }))
        .into_response()
}

struct Reply2 {
    status: StatusCode,
    location: Option<String>,
    cookies: Vec<String>,
    body: String,
}

async fn raw(app: &axum::Router, req: Request<Body>) -> Reply2 {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let location = res
        .headers()
        .get("location")
        .map(|v| v.to_str().unwrap().to_string());
    let cookies = res
        .headers()
        .get_all("set-cookie")
        .iter()
        .map(|v| v.to_str().unwrap().to_string())
        .collect();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Reply2 {
        status,
        location,
        cookies,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

/// The `name=value` of the cookie called `name` that a reply sets.
fn cookie(r: &Reply2, name: &str) -> Option<String> {
    r.cookies
        .iter()
        .map(|c| c.split(';').next().unwrap().to_string())
        .find(|c| c.starts_with(&format!("{name}=")) && c.len() > name.len() + 1)
}

/// A started flow: where to send the browser, and its state cookie.
struct Started {
    url: String,
    state_cookie: String,
}

async fn start(app: &axum::Router, uri: &str, session: Option<&Session>, body: Value) -> Started {
    let mut req = Request::post(uri).header("content-type", "application/json");
    if let Some(s) = session {
        req = req
            .header("cookie", &s.cookie)
            .header("x-csrf-token", &s.csrf);
    }
    let r = raw(app, req.body(Body::from(body.to_string())).unwrap()).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let state_cookie = cookie(&r, "crossfire_creator_oidc").expect("a state cookie");
    assert!(r.cookies[0].contains("SameSite=Lax") && r.cookies[0].contains("HttpOnly"));
    let url = serde_json::from_str::<Value>(&r.body).unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    Started { url, state_cookie }
}

/// Comes back from the provider: the callback's redirect.
async fn callback(app: &axum::Router, provider: &str, query: &str, cookie: &str) -> Reply2 {
    let req = Request::get(format!("/api/v1/auth/oidc/{provider}/callback?{query}"))
        .header("cookie", cookie)
        .body(Body::empty())
        .unwrap();
    let r = raw(app, req).await;
    assert_eq!(r.status, StatusCode::SEE_OTHER, "{}", r.body);
    r
}

/// The error the callback sent the browser back with, if any.
fn error_of(r: &Reply2) -> Option<String> {
    let loc = r.location.as_deref().unwrap();
    let v = loc.strip_prefix("/#oidc-error=")?;
    Some(
        url::form_urlencoded::parse(format!("e={v}").as_bytes())
            .next()
            .unwrap()
            .1
            .into_owned(),
    )
}

/// Signs in with the provider as `sub`; returns the session, or the error.
async fn sign_in(
    app: &axum::Router,
    fake: &Fake,
    sub: &str,
    token: Token,
) -> Result<Session, String> {
    let s = start(app, "/api/v1/auth/oidc/fake", None, json!({})).await;
    let q = fake.approve(&s.url, sub, token);
    let r = callback(app, "fake", &q, &s.state_cookie).await;
    if let Some(e) = error_of(&r) {
        return Err(e);
    }
    assert_eq!(r.location.as_deref(), Some("/#oidc-signed-in="));
    let session = cookie(&r, "crossfire_creator_session").expect("a session cookie");
    let me = raw(
        app,
        Request::get("/api/v1/auth/me")
            .header("cookie", &session)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
    let csrf = serde_json::from_str::<Value>(&me.body).unwrap()["csrf"]
        .as_str()
        .unwrap()
        .to_string();
    Ok(Session {
        cookie: session,
        csrf,
    })
}

/// Links `sub` at the provider to a signed-in user.
async fn link(app: &axum::Router, fake: &Fake, s: &Session, sub: &str) -> Reply2 {
    let st = start(
        app,
        "/api/v1/me/identities",
        Some(s),
        json!({ "provider": "fake" }),
    )
    .await;
    let q = fake.approve(&st.url, sub, Token::default());
    callback(app, "fake", &q, &st.state_cookie).await
}

async fn setup(first_sign_in: &str) -> (tempfile::TempDir, Fake, axum::Router, Session) {
    let fake = Fake::start().await;
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let extra = format!(
        "public_url = {ORIGIN:?}\n{}",
        fake.config("fake", first_sign_in)
    );
    let app = app_with(&data, &extra).await;
    let store = crossfire_creator_server::store::Store::open(&data)
        .await
        .unwrap();
    assert!(
        crossfire_creator_server::auth::set_password(&store.pool, 1, ADMIN_PW)
            .await
            .is_ok()
    );
    let admin = login(&app, "local", ADMIN_PW).await;
    (dir, fake, app, admin)
}

async fn me(app: &axum::Router, s: &Session) -> Value {
    s.get(app, "/api/v1/auth/me").await.json()
}

#[tokio::test]
async fn providers_are_listed_for_the_sign_in_screen() {
    let (_dir, _fake, app, _admin) = setup("link").await;
    let r = get(&app, "/api/v1/auth/oidc").await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json(), json!([{ "id": "fake", "name": "Fake SSO" }]));
    let r = post_json(&app, "/api/v1/auth/oidc/nope", json!({})).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_linked_account_signs_in() {
    let (_dir, fake, app, admin) = setup("link").await;
    // Not linked yet: refused.
    let e = sign_in(&app, &fake, "alice", Token::default())
        .await
        .unwrap_err();
    assert!(e.contains("not linked"), "{e}");

    // The administrator links an account from their account menu.
    let r = link(&app, &fake, &admin, "alice").await;
    assert_eq!(r.location.as_deref(), Some("/#oidc-linked=Fake+SSO"));
    assert!(
        cookie(&r, "crossfire_creator_session").is_none(),
        "linking keeps the session"
    );
    let mine = admin.get(&app, "/api/v1/me/identities").await.json();
    assert_eq!(mine["providers"][0]["id"], "fake");
    assert_eq!(mine["identities"][0]["provider_name"], "Fake SSO");
    assert_eq!(mine["identities"][0]["email"], "alice@example.org");

    // Now it signs in as them, with RS256 and with ES256.
    let s = sign_in(&app, &fake, "alice", Token::default())
        .await
        .unwrap();
    assert_eq!(me(&app, &s).await["name"], "local");
    *fake.state.with_ec.lock().unwrap() = true;
    let s = sign_in(
        &app,
        &fake,
        "alice",
        Token {
            ec: true,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(me(&app, &s).await["name"], "local");
    // The EC key was new: the keys were fetched again.
    assert_eq!(*fake.state.jwks_fetches.lock().unwrap(), 2);

    // The same account cannot be linked to another user.
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "bob" }))
        .await;
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (_, bob) = session_from(
        &app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": "bob password" }),
    )
    .await;
    let e = error_of(&link(&app, &fake, &bob.unwrap(), "alice").await).unwrap();
    assert!(e.contains("already linked to another"), "{e}");

    // The audit log has it.
    let events = admin.get(&app, "/api/v1/events").await.json();
    let types: Vec<&str> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["type"].as_str().unwrap())
        .collect();
    assert!(types.contains(&"identity_linked"), "{types:?}");
}

#[tokio::test]
async fn bad_id_tokens_are_refused() {
    let (_dir, fake, app, admin) = setup("link").await;
    link(&app, &fake, &admin, "alice").await;
    let cases: Vec<(Token, &str)> = vec![
        (
            Token {
                tamper: true,
                ..Default::default()
            },
            "not valid",
        ),
        (
            Token {
                hmac: true,
                ..Default::default()
            },
            "not accepted",
        ),
        (
            Token {
                claims: json!({ "iss": "https://evil.example" }),
                ..Default::default()
            },
            "not valid",
        ),
        (
            Token {
                claims: json!({ "aud": "another-client" }),
                ..Default::default()
            },
            "not valid",
        ),
        (
            Token {
                claims: json!({ "exp": now() - 3600 }),
                ..Default::default()
            },
            "not valid",
        ),
        (
            Token {
                claims: json!({ "exp": null }),
                ..Default::default()
            },
            "not valid",
        ),
        (
            Token {
                claims: json!({ "nonce": "0123" }),
                ..Default::default()
            },
            "wrong nonce",
        ),
        (
            Token {
                claims: json!({ "nonce": null }),
                ..Default::default()
            },
            "wrong nonce",
        ),
        (
            Token {
                claims: json!({ "aud": [CLIENT_ID, "other"], "azp": "other" }),
                ..Default::default()
            },
            "another client",
        ),
        // Signed with the EC key, which the provider does not list.
        (
            Token {
                ec: true,
                ..Default::default()
            },
            "does not list",
        ),
    ];
    for (token, want) in cases {
        let e = sign_in(&app, &fake, "alice", token).await.unwrap_err();
        assert!(e.contains(want), "wanted {want:?} in {e:?}");
    }
    // More audiences are fine when `azp` is us.
    let ok = Token {
        claims: json!({ "aud": [CLIENT_ID, "other"], "azp": CLIENT_ID }),
        ..Default::default()
    };
    assert!(sign_in(&app, &fake, "alice", ok).await.is_ok());
    let events = admin.get(&app, "/api/v1/events").await.json();
    assert!(events.to_string().contains("login_failed"));
}

#[tokio::test]
async fn the_callback_needs_the_browser_and_flow_that_started_it() {
    let (_dir, fake, app, admin) = setup("link").await;
    link(&app, &fake, &admin, "alice").await;

    // Another browser (without the state cookie) cannot finish it.
    let s = start(&app, "/api/v1/auth/oidc/fake", None, json!({})).await;
    let q = fake.approve(&s.url, "alice", Token::default());
    let r = callback(&app, "fake", &q, "crossfire_creator_oidc=0000").await;
    assert!(error_of(&r).unwrap().contains("another browser"));
    let r = callback(&app, "fake", &q, "").await;
    assert!(error_of(&r).unwrap().contains("another browser"));
    // The right browser still can, once.
    let r = callback(&app, "fake", &q, &s.state_cookie).await;
    assert_eq!(r.location.as_deref(), Some("/#oidc-signed-in="));
    let r = callback(&app, "fake", &q, &s.state_cookie).await;
    assert!(error_of(&r).unwrap().contains("already used"));

    // A code with the wrong PKCE verifier: start two flows, swap codes.
    let a = start(&app, "/api/v1/auth/oidc/fake", None, json!({})).await;
    let b = start(&app, "/api/v1/auth/oidc/fake", None, json!({})).await;
    let qa = fake.approve(&a.url, "alice", Token::default());
    let qb = fake.approve(&b.url, "alice", Token::default());
    let code_a = qa.split('&').next().unwrap();
    let state_b = qb.split('&').nth(1).unwrap();
    let r = callback(
        &app,
        "fake",
        &format!("{code_a}&{state_b}"),
        &b.state_cookie,
    )
    .await;
    assert!(error_of(&r).unwrap().contains("PKCE"), "{:?}", error_of(&r));

    // The provider says no.
    let s = start(&app, "/api/v1/auth/oidc/fake", None, json!({})).await;
    let state = url::Url::parse(&s.url)
        .unwrap()
        .query_pairs()
        .find(|(k, _)| k == "state")
        .unwrap()
        .1
        .into_owned();
    let r = callback(
        &app,
        "fake",
        &format!("error=access_denied&error_description=User+cancelled&state={state}"),
        &s.state_cookie,
    )
    .await;
    assert_eq!(
        error_of(&r).as_deref(),
        Some("Fake SSO did not sign you in: User cancelled")
    );
}

#[tokio::test]
async fn an_invitation_finishes_with_the_provider() {
    let (_dir, fake, app, admin) = setup("link").await;
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "carol" }))
        .await;
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    // A bad token is refused before going to the provider.
    let r = post_json(
        &app,
        "/api/v1/auth/oidc/fake",
        json!({ "setup_token": "ab" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    let s = start(
        &app,
        "/api/v1/auth/oidc/fake",
        None,
        json!({ "setup_token": token }),
    )
    .await;
    let q = fake.approve(&s.url, "carol-sub", Token::default());
    let r = callback(&app, "fake", &q, &s.state_cookie).await;
    assert_eq!(
        r.location.as_deref(),
        Some("/#oidc-signed-in="),
        "{:?}",
        error_of(&r)
    );
    assert!(cookie(&r, "crossfire_creator_session").is_some());
    // The link is used up; carol signs in with the provider from now on.
    let r = post_json(
        &app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": "12345678" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::GONE);
    let carol = sign_in(&app, &fake, "carol-sub", Token::default())
        .await
        .unwrap();
    let me = me(&app, &carol).await;
    assert_eq!(me["name"], "carol");
    assert_eq!(me["has_password"], false);

    // Her only way in cannot be removed...
    let mine = carol.get(&app, "/api/v1/me/identities").await.json();
    let id = mine["identities"][0]["id"].as_i64().unwrap();
    assert_eq!(mine["fresh"], true);
    let r = carol
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/me/identities/{id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    // ...until she has a password.
    let r = carol
        .post(
            &app,
            "/api/v1/auth/password",
            json!({ "new": "carol password" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let carol = login(&app, "carol", "carol password").await;
    let r = carol
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/me/identities/{id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    assert!(
        sign_in(&app, &fake, "carol-sub", Token::default())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_password_can_go_once_an_account_is_linked() {
    let (_dir, fake, app, admin) = setup("link").await;
    let r = admin
        .send(&app, "DELETE", "/api/v1/auth/password", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    link(&app, &fake, &admin, "root").await;
    let r = admin
        .send(&app, "DELETE", "/api/v1/auth/password", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    // Administrators see and clear linked accounts.
    let users = admin.get(&app, "/api/v1/users").await.json();
    assert_eq!(users[0]["identities"], 1);
    let r = admin
        .send(&app, "DELETE", "/api/v1/users/1/identities", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["identities"], 0);
}

#[tokio::test]
async fn linking_needs_a_recent_sign_in() {
    let (dir, fake, app, admin) = setup("link").await;
    // Age the session.
    let store = crossfire_creator_server::store::Store::open(&dir.path().join("data"))
        .await
        .unwrap();
    sqlx::query("UPDATE session SET authenticated_at = '2000-01-01T00:00:00Z'")
        .execute(&store.pool)
        .await
        .unwrap();
    let r = admin
        .post(&app, "/api/v1/me/identities", json!({ "provider": "fake" }))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    // Without the CSRF token, never.
    let r = send(
        &app,
        "POST",
        "/api/v1/me/identities",
        &[
            ("cookie", &admin.cookie),
            ("content-type", "application/json"),
        ],
        json!({ "provider": "fake" }).to_string(),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    drop(fake);
}

#[tokio::test]
async fn first_sign_in_by_email_links_the_matching_user() {
    let (_dir, fake, app, admin) = setup("email").await;
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "dave" }))
        .await;
    let id = r.json()["user"]["id"].as_i64().unwrap();
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{id}"),
            json!({
                "name": "dave", "display_name": "Dave", "git_email": "Dave@Example.org",
                "is_admin": false, "disabled": false, "groups": [],
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    // An unverified address does not count.
    let unverified = Token {
        claims: json!({ "email_verified": false }),
        ..Default::default()
    };
    assert!(sign_in(&app, &fake, "dave", unverified).await.is_err());
    let s = sign_in(&app, &fake, "dave", Token::default())
        .await
        .unwrap();
    assert_eq!(me(&app, &s).await["name"], "dave");
    // Another account with the same address is not linked to dave too.
    let e = sign_in(
        &app,
        &fake,
        "dave2",
        Token {
            claims: json!({ "email": "dave@example.org" }),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(e.contains("not linked"), "{e}");
    // Nobody with that address: no new user either.
    assert!(
        sign_in(&app, &fake, "erin", Token::default())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn an_e_mail_users_set_themselves_links_no_sign_in() {
    let (_dir, fake, app, admin) = setup("email").await;
    // The administrator sets their own git e-mail to erin's address.
    let r = admin
        .send(
            &app,
            "PUT",
            "/api/v1/auth/git",
            json!({ "git_name": "Local", "git_email": "erin@example.org" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let e = sign_in(&app, &fake, "erin", Token::default())
        .await
        .unwrap_err();
    assert!(e.contains("not linked"), "{e}");
    let r = admin.get(&app, "/api/v1/users").await;
    let me_row = r.json()["users"]
        .as_array()
        .or(r.json().as_array())
        .unwrap()
        .iter()
        .find(|u| u["id"] == 1)
        .unwrap()
        .clone();
    assert_eq!(me_row["git_email_trusted"], false, "{me_row}");
}

#[tokio::test]
async fn first_sign_in_can_create_users() {
    let (_dir, fake, app, admin) = setup("create").await;
    let claims = json!({ "preferred_username": "local", "name": "Frida Local" });
    let s = sign_in(
        &app,
        &fake,
        "f1",
        Token {
            claims,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let m = me(&app, &s).await;
    // `local` is taken.
    assert_eq!(m["name"], "local-2");
    assert_eq!(m["display_name"], "Frida Local");
    assert_eq!(m["is_admin"], false);
    // The next time it is the same user.
    let s = sign_in(&app, &fake, "f1", Token::default()).await.unwrap();
    assert_eq!(me(&app, &s).await["name"], "local-2");
    // A disabled user cannot sign in this way either.
    let users = admin.get(&app, "/api/v1/users").await.json();
    let id = users
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["name"] == "local-2")
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{id}"),
            json!({
                "name": "local-2", "display_name": "Frida Local",
                "is_admin": false, "disabled": true, "groups": [],
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let e = sign_in(&app, &fake, "f1", Token::default())
        .await
        .unwrap_err();
    assert!(e.contains("disabled"), "{e}");
}

// ── GitHub: plain OAuth 2.0, who signed in comes from its API ──────────

#[derive(Clone)]
struct GhUser {
    id: u64,
    login: String,
    emails: Value,
}

struct GhGrant {
    challenge: String,
    redirect_uri: String,
    user: GhUser,
}

#[derive(Default)]
struct GhState {
    grants: Mutex<HashMap<String, GhGrant>>,
    tokens: Mutex<HashMap<String, GhUser>>,
    /// `/user/emails` answers 404, as without the e-mail permission.
    no_emails: Mutex<bool>,
}

/// A fake GitHub Enterprise Server: the OAuth endpoints under
/// `/login/oauth` and the API under `/api/v3`.
struct FakeGitHub {
    base: String,
    state: Arc<GhState>,
}

impl FakeGitHub {
    async fn start() -> FakeGitHub {
        use axum::response::IntoResponse;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!(
            "http://127.0.0.1:{}/gh",
            listener.local_addr().unwrap().port()
        );
        let state = Arc::new(GhState::default());
        type S = axum::extract::State<Arc<GhState>>;
        fn bearer(s: &GhState, headers: &axum::http::HeaderMap) -> Option<GhUser> {
            let token = headers
                .get("authorization")?
                .to_str()
                .ok()?
                .strip_prefix("Bearer ")?;
            s.tokens.lock().unwrap().get(token).cloned()
        }
        let app = axum::Router::new()
            .route(
                "/gh/login/oauth/access_token",
                routing::post(
                    |axum::extract::State(s): S,
                     headers: axum::http::HeaderMap,
                     axum::Form(form): axum::Form<HashMap<String, String>>| async move {
                        // GitHub answers errors with 200 OK.
                        let refuse = |why: &str| {
                            axum::Json(json!({ "error": "bad_verification_code", "error_description": why }))
                        };
                        if headers.get("accept").and_then(|v| v.to_str().ok()) != Some("application/json") {
                            return "access_token=form-encoded".into_response();
                        }
                        if form.get("client_id").map(String::as_str) != Some(CLIENT_ID)
                            || form.get("client_secret").map(String::as_str) != Some(CLIENT_SECRET)
                        {
                            return refuse("bad client credentials").into_response();
                        }
                        let Some(grant) = form.get("code").and_then(|c| s.grants.lock().unwrap().remove(c)) else {
                            return refuse("The code passed is incorrect or expired.").into_response();
                        };
                        let verifier = form.get("code_verifier").cloned().unwrap_or_default();
                        if B64.encode(Sha256::digest(verifier.as_bytes())) != grant.challenge {
                            return refuse("PKCE verifier does not match").into_response();
                        }
                        if form.get("redirect_uri") != Some(&grant.redirect_uri) {
                            return refuse("redirect_uri differs").into_response();
                        }
                        let token = format!("gho_{}", rand_hex());
                        s.tokens.lock().unwrap().insert(token.clone(), grant.user);
                        axum::Json(json!({ "access_token": token, "token_type": "bearer", "scope": "read:user,user:email" }))
                            .into_response()
                    },
                ),
            )
            .route(
                "/gh/api/v3/user",
                routing::get(|axum::extract::State(s): S, headers: axum::http::HeaderMap| async move {
                    match bearer(&s, &headers) {
                        Some(u) => axum::Json(json!({
                            "id": u.id, "login": u.login, "name": format!("{} Hub", u.login),
                            "email": null,
                        }))
                        .into_response(),
                        None => StatusCode::UNAUTHORIZED.into_response(),
                    }
                }),
            )
            .route(
                "/gh/api/v3/user/emails",
                routing::get(|axum::extract::State(s): S, headers: axum::http::HeaderMap| async move {
                    if *s.no_emails.lock().unwrap() {
                        return StatusCode::NOT_FOUND.into_response();
                    }
                    match bearer(&s, &headers) {
                        Some(u) => axum::Json(u.emails).into_response(),
                        None => StatusCode::UNAUTHORIZED.into_response(),
                    }
                }),
            )
            .with_state(state.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        FakeGitHub { base, state }
    }

    fn config(&self, first_sign_in: &str) -> String {
        format!(
            "[[oidc]]\nid = \"github\"\nname = \"GitHub\"\nkind = \"github\"\nurl = {:?}\n\
             client_id = {CLIENT_ID:?}\nclient_secret = {CLIENT_SECRET:?}\n\
             first_sign_in = {first_sign_in:?}\n",
            self.base
        )
    }

    /// Plays GitHub's authorization page for `user`; returns the callback
    /// query.
    fn approve(&self, url: &str, user: GhUser) -> String {
        self.approve_for(ORIGIN, url, user)
    }

    /// As `approve`, for a Crossfire Creator served at `public_url`.
    fn approve_for(&self, public_url: &str, url: &str, user: GhUser) -> String {
        let url = url::Url::parse(url).unwrap();
        assert_eq!(
            url.as_str().split('?').next().unwrap(),
            format!("{}/login/oauth/authorize", self.base)
        );
        let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(q["client_id"], CLIENT_ID);
        assert_eq!(q["scope"], "read:user user:email");
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["allow_signup"], "false");
        assert!(!q.contains_key("nonce"), "GitHub gets no nonce");
        assert_eq!(
            q["redirect_uri"],
            format!("{public_url}/api/v1/auth/oidc/github/callback")
        );
        let code = rand_hex();
        self.state.grants.lock().unwrap().insert(
            code.clone(),
            GhGrant {
                challenge: q["code_challenge"].clone(),
                redirect_uri: q["redirect_uri"].clone(),
                user,
            },
        );
        format!("code={code}&state={}", q["state"])
    }
}

fn gh_user(id: u64, login: &str, verified: bool) -> GhUser {
    GhUser {
        id,
        login: login.into(),
        emails: json!([
            { "email": format!("{login}@example.org"), "primary": true, "verified": verified },
        ]),
    }
}

async fn gh_sign_in(app: &axum::Router, gh: &FakeGitHub, user: GhUser) -> Result<Session, String> {
    let s = start(app, "/api/v1/auth/oidc/github", None, json!({})).await;
    let q = gh.approve(&s.url, user);
    let r = callback(app, "github", &q, &s.state_cookie).await;
    if let Some(e) = error_of(&r) {
        return Err(e);
    }
    let cookie = cookie(&r, "crossfire_creator_session").expect("a session cookie");
    let me = raw(
        app,
        Request::get("/api/v1/auth/me")
            .header("cookie", &cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let csrf = serde_json::from_str::<Value>(&me.body).unwrap()["csrf"]
        .as_str()
        .unwrap()
        .to_string();
    Ok(Session { cookie, csrf })
}

#[tokio::test]
async fn github_signs_in_through_its_api() {
    let gh = FakeGitHub::start().await;
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let app = app_with(
        &data,
        &format!("public_url = {ORIGIN:?}\n{}", gh.config("email")),
    )
    .await;
    let store = crossfire_creator_server::store::Store::open(&data)
        .await
        .unwrap();
    assert!(
        crossfire_creator_server::auth::set_password(&store.pool, 1, ADMIN_PW)
            .await
            .is_ok()
    );
    let admin = login(&app, "local", ADMIN_PW).await;
    let r = get(&app, "/api/v1/auth/oidc").await;
    assert_eq!(r.json(), json!([{ "id": "github", "name": "GitHub" }]));

    // A user whose git e-mail GitHub vouches for is linked on first sign-in.
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "dave" }))
        .await;
    let id = r.json()["user"]["id"].as_i64().unwrap();
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{id}"),
            json!({
                "name": "dave", "display_name": "Dave", "git_email": "dave@example.org",
                "is_admin": false, "disabled": false, "groups": [],
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let e = gh_sign_in(&app, &gh, gh_user(4242, "dave", false))
        .await
        .unwrap_err();
    assert!(e.contains("not linked"), "{e}");
    let s = gh_sign_in(&app, &gh, gh_user(4242, "dave", true))
        .await
        .unwrap();
    assert_eq!(me(&app, &s).await["name"], "dave");
    let (issuer, subject): (String, String) =
        sqlx::query_as("SELECT issuer, subject FROM oidc_identity WHERE user_id = ?")
            .bind(id)
            .fetch_one(&store.pool)
            .await
            .unwrap();
    assert_eq!(
        (issuer.as_str(), subject.as_str()),
        (gh.base.as_str(), "4242")
    );

    // The account is the user id, not the login or the address: renamed,
    // and without the e-mail permission, it still signs in as dave.
    *gh.state.no_emails.lock().unwrap() = true;
    let s = gh_sign_in(&app, &gh, gh_user(4242, "dave-renamed", true))
        .await
        .unwrap();
    assert_eq!(me(&app, &s).await["name"], "dave");
    // Without verified addresses, nobody is matched by e-mail.
    let e = gh_sign_in(&app, &gh, gh_user(77, "dave", true))
        .await
        .unwrap_err();
    assert!(e.contains("not linked"), "{e}");
    *gh.state.no_emails.lock().unwrap() = false;

    // Linking from the account menu.
    let st = start(
        &app,
        "/api/v1/me/identities",
        Some(&admin),
        json!({ "provider": "github" }),
    )
    .await;
    let q = gh.approve(&st.url, gh_user(1, "boss", true));
    let r = callback(&app, "github", &q, &st.state_cookie).await;
    assert_eq!(r.location.as_deref(), Some("/#oidc-linked=GitHub"));
    let s = gh_sign_in(&app, &gh, gh_user(1, "boss", true))
        .await
        .unwrap();
    assert_eq!(me(&app, &s).await["name"], "local");

    // A refused code (GitHub says so with 200 OK) is reported.
    let st = start(&app, "/api/v1/auth/oidc/github", None, json!({})).await;
    let q = gh.approve(&st.url, gh_user(1, "boss", true));
    let q = q.replacen("code=", "code=x", 1);
    let e = error_of(&callback(&app, "github", &q, &st.state_cookie).await).unwrap();
    assert!(e.contains("incorrect or expired"), "{e}");
}

#[tokio::test]
async fn github_signs_in_under_a_path() {
    // Behind a proxy that serves Crossfire Creator at /crossfire-creator/ and strips that path:
    // the callback URL, cookie paths and redirects all carry it.
    let gh = FakeGitHub::start().await;
    let dir = tempfile::tempdir().unwrap();
    let public_url = format!("{ORIGIN}/crossfire-creator");
    let app = app_with(
        &dir.path().join("data"),
        &format!("public_url = \"{public_url}/\"\n{}", gh.config("create")),
    )
    .await;
    let s = start(&app, "/api/v1/auth/oidc/github", None, json!({})).await;
    let r = raw(
        &app,
        Request::post("/api/v1/auth/oidc/github")
            .header("content-type", "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert!(
        r.cookies[0].contains("Path=/crossfire-creator/api/v1/auth/oidc;"),
        "{:?}",
        r.cookies
    );
    let q = gh.approve_for(&public_url, &s.url, gh_user(9, "newbie", true));
    let r = callback(&app, "github", &q, &s.state_cookie).await;
    assert_eq!(
        r.location.as_deref(),
        Some("/crossfire-creator/#oidc-signed-in=")
    );
    let session = r
        .cookies
        .iter()
        .find(|c| {
            c.starts_with("crossfire_creator_session=")
                && !c.starts_with("crossfire_creator_session=;")
        })
        .expect("a session cookie");
    assert!(session.contains("; Path=/crossfire-creator/;"), "{session}");
    let cookie = cookie(&r, "crossfire_creator_session").unwrap();
    let me = raw(
        &app,
        Request::get("/api/v1/auth/me")
            .header("cookie", &cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(
        serde_json::from_str::<Value>(&me.body).unwrap()["name"],
        "newbie"
    );
}

#[test]
fn github_configuration_is_checked() {
    let base = "[[oidc]]\nid = \"gh\"\nname = \"GitHub\"\nkind = \"github\"\nclient_id = \"x\"\n";
    let ok = format!("{base}client_secret = \"y\"\n");
    assert!(crossfire_creator_server::config::Config::from_toml(&ok).is_ok());
    // GitHub needs the secret, and has no issuer.
    assert!(crossfire_creator_server::config::Config::from_toml(base).is_err());
    let issuer = format!("{ok}issuer = \"https://github.com\"\n");
    assert!(crossfire_creator_server::config::Config::from_toml(&issuer).is_err());
    // `url` is only for GitHub.
    let oidc = "[[oidc]]\nid = \"k\"\nname = \"K\"\nissuer = \"https://k.example.org\"\n\
                client_id = \"x\"\nurl = \"https://k.example.org\"\n";
    assert!(crossfire_creator_server::config::Config::from_toml(oidc).is_err());
}
