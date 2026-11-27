import { describe, expect, it } from "vitest";
import { parseOidcResult, returnAddress } from "../src/lib/oidc";

describe("coming back from a sign-in provider", () => {
  it("reads what the server sent", () => {
    expect(parseOidcResult("#oidc-signed-in=")).toEqual({ signedIn: true });
    expect(parseOidcResult("#oidc-linked=Fake+SSO")).toEqual({
      linked: "Fake SSO",
    });
    expect(
      parseOidcResult("#oidc-error=Fake+SSO+did+not+sign+you+in%3A+no%2C+%26"),
    ).toEqual({ error: "Fake SSO did not sign you in: no, &" });
    expect(parseOidcResult("#oidc-error=")).toEqual({
      error: "The sign-in failed.",
    });
    // Broken escapes are shown as they are.
    expect(parseOidcResult("#oidc-error=100%")).toEqual({ error: "100%" });
    expect(parseOidcResult("#file=maps/x")).toBeNull();
    expect(parseOidcResult("")).toBeNull();
  });

  it("puts the address back, but not a used setup link", () => {
    const signedIn = { signedIn: true } as const;
    expect(returnAddress(signedIn, "#file=maps/a")).toBe("#file=maps/a");
    expect(returnAddress(signedIn, "")).toBe("");
    expect(returnAddress(signedIn, "#setup=abc")).toBe("");
    expect(returnAddress({ error: "no" }, "#setup=abc")).toBe("#setup=abc");
    expect(returnAddress({ linked: "X" }, "#oidc-linked=X")).toBe("");
    expect(returnAddress(signedIn, "javascript:alert(1)")).toBe("");
  });
});
