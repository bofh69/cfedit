//! Passkeys: registering, signing in without a user name, the sign count,
//! finishing an invitation, never losing the last way to sign in, and
//! administrators clearing them. A small software authenticator stands in
//! for the browser and the device.

mod common;
use axum::http::StatusCode;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use common::*;
use p256::ecdsa::{Signature, SigningKey, signature::Signer};
use serde_cbor_2::Value as Cbor;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const ORIGIN: &str = "http://localhost:8080";
const ADMIN_PW: &str = "admin password";

/// One passkey on a pretend device.
struct SoftPasskey {
    key: SigningKey,
    cred_id: Vec<u8>,
    user_handle: Vec<u8>,
    counter: u32,
    origin: String,
}

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).unwrap();
    b
}

fn b64(field: &Value) -> Vec<u8> {
    B64.decode(field.as_str().unwrap()).unwrap()
}

fn client_data(kind: &str, challenge: &Value, origin: &str) -> Vec<u8> {
    json!({
        "type": kind,
        "challenge": challenge.as_str().unwrap(),
        "origin": origin,
        "crossOrigin": false,
    })
    .to_string()
    .into_bytes()
}

impl SoftPasskey {
    /// Answers `navigator.credentials.create()` with "none" attestation.
    fn create(options: &Value) -> (SoftPasskey, Value) {
        let pk = &options["publicKey"];
        assert_eq!(
            pk["authenticatorSelection"]["residentKey"], "required",
            "passkeys must be discoverable"
        );
        let rp_id = pk["rp"]["id"].as_str().unwrap();
        let key = SigningKey::from_slice(&random::<32>()).unwrap();
        let point = key.verifying_key().to_sec1_point(false);
        let cose = Cbor::Map(BTreeMap::from([
            (Cbor::Integer(1), Cbor::Integer(2)),
            (Cbor::Integer(3), Cbor::Integer(-7)),
            (Cbor::Integer(-1), Cbor::Integer(1)),
            (Cbor::Integer(-2), Cbor::Bytes(point.x().unwrap().to_vec())),
            (Cbor::Integer(-3), Cbor::Bytes(point.y().unwrap().to_vec())),
        ]));
        let cred_id = random::<16>().to_vec();
        let mut auth = Sha256::digest(rp_id.as_bytes()).to_vec();
        auth.push(0x45); // user present, user verified, attested data
        auth.extend(0u32.to_be_bytes());
        auth.extend([0u8; 16]); // AAGUID
        auth.extend((cred_id.len() as u16).to_be_bytes());
        auth.extend(&cred_id);
        auth.extend(serde_cbor_2::to_vec(&cose).unwrap());
        let attestation = Cbor::Map(BTreeMap::from([
            (Cbor::Text("fmt".into()), Cbor::Text("none".into())),
            (Cbor::Text("attStmt".into()), Cbor::Map(BTreeMap::new())),
            (Cbor::Text("authData".into()), Cbor::Bytes(auth)),
        ]));
        let credential = json!({
            "id": B64.encode(&cred_id),
            "rawId": B64.encode(&cred_id),
            "type": "public-key",
            "response": {
                "attestationObject": B64.encode(serde_cbor_2::to_vec(&attestation).unwrap()),
                "clientDataJSON": B64.encode(client_data("webauthn.create", &pk["challenge"], ORIGIN)),
            },
            "extensions": {},
        });
        let passkey = SoftPasskey {
            key,
            cred_id,
            user_handle: b64(&pk["user"]["id"]),
            counter: 0,
            origin: ORIGIN.to_string(),
        };
        (passkey, credential)
    }

    /// Answers `navigator.credentials.get()`.
    fn get(&mut self, options: &Value) -> Value {
        let pk = &options["publicKey"];
        let rp_id = pk["rpId"].as_str().unwrap();
        self.counter += 1;
        let mut auth = Sha256::digest(rp_id.as_bytes()).to_vec();
        auth.push(0x05); // user present, user verified
        auth.extend(self.counter.to_be_bytes());
        let client = client_data("webauthn.get", &pk["challenge"], &self.origin);
        let mut signed = auth.clone();
        signed.extend(Sha256::digest(&client));
        let sig: Signature = self.key.sign(&signed);
        json!({
            "id": B64.encode(&self.cred_id),
            "rawId": B64.encode(&self.cred_id),
            "type": "public-key",
            "response": {
                "authenticatorData": B64.encode(&auth),
                "clientDataJSON": B64.encode(&client),
                "signature": B64.encode(sig.to_der().as_bytes()),
                "userHandle": B64.encode(&self.user_handle),
            },
            "extensions": {},
        })
    }
}

async fn setup_with(public_url: Option<&str>) -> (tempfile::TempDir, axum::Router, Session) {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let extra = public_url
        .map(|u| format!("public_url = {u:?}\n"))
        .unwrap_or_default();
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
    (dir, app, admin)
}

async fn setup() -> (tempfile::TempDir, axum::Router, Session) {
    setup_with(Some(ORIGIN)).await
}

/// Registers a passkey for a signed-in user.
async fn add_passkey(app: &axum::Router, s: &Session, name: &str) -> (SoftPasskey, i64) {
    let r = s.post(app, "/api/v1/me/passkeys/options", json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let (passkey, credential) = SoftPasskey::create(&r.json()["options"]);
    let r = s
        .post(
            app,
            "/api/v1/me/passkeys",
            json!({
                "challenge_id": r.json()["challenge_id"],
                "credential": credential,
                "name": name,
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["name"], name);
    (passkey, r.json()["id"].as_i64().unwrap())
}

/// Signs in with a passkey; the session, or the failed reply.
async fn passkey_login(app: &axum::Router, passkey: &mut SoftPasskey) -> Result<Session, Reply> {
    let r = post_json(app, "/api/v1/auth/passkey/options", json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let credential = passkey.get(&r.json()["options"]);
    let (r, s) = session_from(
        app,
        "/api/v1/auth/passkey/login",
        json!({ "challenge_id": r.json()["challenge_id"], "credential": credential }),
    )
    .await;
    s.ok_or(r)
}

/// Makes a session old, as if it signed in long ago.
async fn age_sessions(dir: &tempfile::TempDir) {
    let store = crossfire_creator_server::store::Store::open(&dir.path().join("data"))
        .await
        .unwrap();
    sqlx::query("UPDATE session SET authenticated_at = '2000-01-01T00:00:00Z'")
        .execute(&store.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn passkeys_register_and_sign_in() {
    let (_dir, app, admin) = setup().await;
    let r = admin.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(r["enabled"], true);
    assert_eq!(r["has_password"], true);
    assert_eq!(r["passkeys"], json!([]));

    let (mut passkey, id) = add_passkey(&app, &admin, "Laptop").await;
    let r = admin.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(r["passkeys"][0]["name"], "Laptop");
    assert!(r["passkeys"][0]["last_used_at"].is_null());

    // Sign in with no user name.
    let s = passkey_login(&app, &mut passkey).await.ok().unwrap();
    let me = s.get(&app, "/api/v1/auth/me").await.json();
    assert_eq!(me["name"], "local");
    let r = s.get(&app, "/api/v1/me/passkeys").await.json();
    assert!(r["passkeys"][0]["last_used_at"].is_string());

    // Rename it.
    let r = s
        .send(
            &app,
            "PATCH",
            &format!("/api/v1/me/passkeys/{id}"),
            json!({ "name": "Work laptop" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["name"], "Work laptop");
    let r = s
        .send(
            &app,
            "PATCH",
            &format!("/api/v1/me/passkeys/{id}"),
            json!({ "name": "  " }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    // The same passkey cannot be registered twice: the browser is told to
    // exclude it.
    let r = s.post(&app, "/api/v1/me/passkeys/options", json!({})).await;
    let excluded = &r.json()["options"]["publicKey"]["excludeCredentials"];
    assert_eq!(excluded[0]["id"], B64.encode(&passkey.cred_id));

    // A sign count that goes backwards means a cloned passkey.
    passkey.counter = 0;
    let r = passkey_login(&app, &mut passkey).await.err().unwrap();
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    passkey.counter = 10;
    assert!(passkey_login(&app, &mut passkey).await.is_ok());

    // An answer for another site is refused.
    passkey.origin = "http://evil.example".into();
    let r = passkey_login(&app, &mut passkey).await.err().unwrap();
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    passkey.origin = ORIGIN.into();

    // Each challenge works once.
    let r = post_json(&app, "/api/v1/auth/passkey/options", json!({})).await;
    let body = json!({
        "challenge_id": r.json()["challenge_id"],
        "credential": passkey.get(&r.json()["options"]),
    });
    let first = post_json(&app, "/api/v1/auth/passkey/login", body.clone()).await;
    assert_eq!(first.status, StatusCode::OK, "{}", first.body);
    let again = post_json(&app, "/api/v1/auth/passkey/login", body).await;
    assert_eq!(again.status, StatusCode::GONE);

    // An unknown passkey is refused.
    let mut stranger = SoftPasskey {
        key: SigningKey::from_slice(&random::<32>()).unwrap(),
        cred_id: random::<16>().to_vec(),
        user_handle: passkey.user_handle.clone(),
        counter: 0,
        origin: ORIGIN.into(),
    };
    let r = passkey_login(&app, &mut stranger).await.err().unwrap();
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);

    // The audit log has the sign-ins and the failures.
    let events = admin.get(&app, "/api/v1/events?limit=100").await.json();
    let actions: Vec<&str> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["type"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"passkey_added"), "{actions:?}");
    assert!(actions.contains(&"login_failed"));
    assert!(
        events
            .as_array()
            .unwrap()
            .iter()
            .any(|e| { e["type"] == "login" && e["payload"]["via"] == "passkey" }),
        "{events}"
    );
}

#[tokio::test]
async fn changes_need_a_recent_sign_in() {
    let (dir, app, admin) = setup().await;
    let (_passkey, id) = add_passkey(&app, &admin, "Phone").await;
    age_sessions(&dir).await;
    let r = admin.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(r["fresh"], false);
    for (method, uri) in [
        ("POST", "/api/v1/me/passkeys/options".to_string()),
        ("DELETE", format!("/api/v1/me/passkeys/{id}")),
        ("DELETE", "/api/v1/auth/password".to_string()),
    ] {
        let r = admin.send(&app, method, &uri, json!({})).await;
        assert_eq!(
            r.status,
            StatusCode::FORBIDDEN,
            "{method} {uri}: {}",
            r.body
        );
    }
    // Renaming is fine.
    let r = admin
        .send(
            &app,
            "PATCH",
            &format!("/api/v1/me/passkeys/{id}"),
            json!({ "name": "Old phone" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK);

    let r = admin
        .post(&app, "/api/v1/auth/confirm", json!({ "password": "wrong" }))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = admin
        .post(
            &app,
            "/api/v1/auth/confirm",
            json!({ "password": ADMIN_PW }),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let r = admin
        .post(&app, "/api/v1/me/passkeys/options", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
}

#[tokio::test]
async fn the_last_way_to_sign_in_stays() {
    let (_dir, app, admin) = setup().await;
    // No passkey yet: the password must stay.
    let r = admin
        .send(&app, "DELETE", "/api/v1/auth/password", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    let (mut first, first_id) = add_passkey(&app, &admin, "First").await;
    let r = admin
        .send(&app, "DELETE", "/api/v1/auth/password", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let r = post_json(
        &app,
        "/api/v1/auth/login",
        json!({ "name": "local", "password": ADMIN_PW }),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    let r = admin.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(r["has_password"], false);

    // The only passkey cannot go.
    let r = admin
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/me/passkeys/{first_id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    // With a second one it can.
    let (mut second, _) = add_passkey(&app, &admin, "Second").await;
    let r = admin
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/me/passkeys/{first_id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert!(passkey_login(&app, &mut first).await.is_err());
    assert!(passkey_login(&app, &mut second).await.is_ok());

    // Someone else's passkey is not found.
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
    let bob = bob.unwrap();
    let mine = admin.get(&app, "/api/v1/me/passkeys").await.json();
    let id = mine["passkeys"][0]["id"].as_i64().unwrap();
    let r = bob
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/me/passkeys/{id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    // A user without a password sets one again without the current one.
    let me = admin.get(&app, "/api/v1/auth/me").await.json();
    assert_eq!(me["has_password"], false);
    let r = admin
        .post(
            &app,
            "/api/v1/auth/password",
            json!({ "new": "a new admin password" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["has_password"], true);
    login(&app, "local", "a new admin password").await;
}

#[tokio::test]
async fn invitations_finish_with_a_passkey() {
    let (_dir, app, admin) = setup().await;
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "carol" }))
        .await;
    let carol_id = r.json()["user"]["id"].as_i64().unwrap();
    let token = r.json()["setup_token"].as_str().unwrap().to_string();

    let r = post_json(
        &app,
        "/api/v1/auth/setup/passkey/options",
        json!({ "token": token }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["options"]["publicKey"]["user"]["name"], "carol");
    let (mut passkey, credential) = SoftPasskey::create(&r.json()["options"]);
    let (r, s) = session_from(
        &app,
        "/api/v1/auth/setup/passkey",
        json!({
            "token": token,
            "challenge_id": r.json()["challenge_id"],
            "credential": credential,
            "name": "Carol's phone",
        }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["name"], "carol");
    let carol = s.unwrap();
    let mine = carol.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(mine["has_password"], false);
    assert_eq!(mine["passkeys"][0]["name"], "Carol's phone");

    // The link is used up.
    let r = post_json(
        &app,
        "/api/v1/auth/setup/passkey/options",
        json!({ "token": token }),
    )
    .await;
    assert_eq!(r.status, StatusCode::GONE);

    assert!(passkey_login(&app, &mut passkey).await.is_ok());

    // Administrators see how many passkeys a user has and can clear them.
    let users = admin.get(&app, "/api/v1/users").await.json();
    let row = users
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["name"] == "carol")
        .unwrap()
        .clone();
    assert_eq!(row["passkeys"], 1);
    assert_eq!(row["has_password"], false);
    let r = carol
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/users/{carol_id}/passkeys"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = admin
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/users/{carol_id}/passkeys"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["passkeys"], 0);
    assert!(passkey_login(&app, &mut passkey).await.is_err());
}

#[tokio::test]
async fn disabled_users_cannot_use_passkeys() {
    let (_dir, app, admin) = setup().await;
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "dave" }))
        .await;
    let id = r.json()["user"]["id"].as_i64().unwrap();
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (_, dave) = session_from(
        &app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": "dave password" }),
    )
    .await;
    let (mut passkey, _) = add_passkey(&app, &dave.unwrap(), "Key").await;
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{id}"),
            json!({
                "name": "dave",
                "display_name": "Dave",
                "is_admin": false,
                "disabled": true,
                "groups": [],
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = passkey_login(&app, &mut passkey).await.err().unwrap();
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn passkeys_need_a_host_name() {
    let (_dir, app, admin) = setup_with(None).await;
    let r = post_json(&app, "/api/v1/auth/passkey/options", json!({})).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = admin.get(&app, "/api/v1/me/passkeys").await.json();
    assert_eq!(r["enabled"], false);
    let r = admin
        .post(&app, "/api/v1/me/passkeys/options", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}
