import { describe, expect, it } from "vitest";
import { errorMessage } from "../src/lib/session.svelte";

describe("errorMessage", () => {
  it("prefers the server's own message", async () => {
    const res = new Response(JSON.stringify({ error: "wrong password" }), {
      status: 401,
    });
    expect(await errorMessage(res)).toBe("wrong password");
  });

  it("explains nginx's limit on sign-in attempts", async () => {
    const res = new Response("<html>429 Too Many Requests</html>", {
      status: 429,
    });
    expect(await errorMessage(res)).toMatch(/Too many attempts/);
  });
});
