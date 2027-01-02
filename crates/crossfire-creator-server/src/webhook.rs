//! Verification of push webhooks from GitHub, GitLab and SourceForge
//! (Allura), which only need to tell Crossfire Creator to fetch.

use axum::http::HeaderMap;
use hmac::{Hmac, KeyInit, Mac};

fn decode_hex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name)?.to_str().ok()
}

/// Compares two byte strings in time independent of where they differ.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Checks a webhook request against the shared secret. Accepts:
/// - GitHub: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the body>`
/// - SourceForge/Allura: `X-Allura-Signature: sha1=<hex HMAC-SHA1 of the body>`
/// - GitLab: `X-Gitlab-Token: <secret>`
pub fn verify(secret: &str, headers: &HeaderMap, body: &[u8]) -> bool {
    if let Some(sig) = header(headers, "x-hub-signature-256") {
        let Some(sig) = sig.strip_prefix("sha256=").and_then(decode_hex) else {
            return false;
        };
        let mut mac = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
        mac.update(body);
        return mac.verify_slice(&sig).is_ok();
    }
    if let Some(sig) = header(headers, "x-allura-signature") {
        let Some(sig) = sig.strip_prefix("sha1=").and_then(decode_hex) else {
            return false;
        };
        let mut mac = Hmac::<sha1::Sha1>::new_from_slice(secret.as_bytes()).expect("any key");
        mac.update(body);
        return mac.verify_slice(&sig).is_ok();
    }
    if let Some(token) = header(headers, "x-gitlab-token") {
        return constant_time_eq(token.as_bytes(), secret.as_bytes());
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn with(name: &'static str, value: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(name, HeaderValue::from_str(value).unwrap());
        h
    }

    #[test]
    fn github_signature() {
        let mut mac = Hmac::<sha2::Sha256>::new_from_slice(b"s3cret").unwrap();
        mac.update(b"{}");
        let sig = format!("sha256={}", hex(&mac.finalize().into_bytes()));
        assert!(verify("s3cret", &with("x-hub-signature-256", &sig), b"{}"));
        assert!(!verify("other", &with("x-hub-signature-256", &sig), b"{}"));
        assert!(!verify(
            "s3cret",
            &with("x-hub-signature-256", &sig),
            b"{ }"
        ));
        assert!(!verify(
            "s3cret",
            &with("x-hub-signature-256", "sha256=zz"),
            b"{}"
        ));
    }

    #[test]
    fn allura_signature() {
        let mut mac = Hmac::<sha1::Sha1>::new_from_slice(b"s3cret").unwrap();
        mac.update(b"payload");
        let sig = format!("sha1={}", hex(&mac.finalize().into_bytes()));
        assert!(verify(
            "s3cret",
            &with("x-allura-signature", &sig),
            b"payload"
        ));
        assert!(!verify(
            "nope",
            &with("x-allura-signature", &sig),
            b"payload"
        ));
    }

    #[test]
    fn gitlab_token_and_missing_headers() {
        assert!(verify("s3cret", &with("x-gitlab-token", "s3cret"), b""));
        assert!(!verify("s3cret", &with("x-gitlab-token", "s3cre"), b""));
        assert!(!verify("s3cret", &HeaderMap::new(), b""));
    }
}
