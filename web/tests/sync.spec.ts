import { describe, expect, it } from "vitest";
import {
  describeStatus,
  firstProfile,
  formatPins,
  lays,
  withOverlay,
  parsePins,
  type SyncProfile,
} from "../src/lib/sync";

const base: SyncProfile = {
  id: 1,
  name: "home",
  include: ["maps/**"],
  pins: {},
  overlays: [],
  generation: 4,
  status: null,
  status_at: null,
};

describe("describeStatus", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("says when no agent reported", () => {
    expect(describeStatus(base, now)).toBe("No cfsync agent has reported yet.");
  });
  it("says in sync, where and when", () => {
    const p = {
      ...base,
      status: {
        generation: 4,
        changed: 1,
        conflicts: [],
        errors: [],
        agent: "cf",
      },
      status_at: "2026-12-10T11:55:00Z",
    };
    expect(describeStatus(p, now)).toBe("In sync on cf, 5 minutes ago.");
  });
  it("says behind, with problems", () => {
    const p = {
      ...base,
      status: {
        generation: 2,
        changed: 0,
        conflicts: ["a"],
        errors: ["b", "c"],
        agent: null,
      },
      status_at: "2026-12-10T12:00:00Z",
    };
    expect(describeStatus(p, now)).toBe(
      "Behind (at 2 of 4), just now; 1 conflict, 2 errors.",
    );
  });
});

describe("pins", () => {
  it("read and write repository commit lines", () => {
    const pins = parsePins(
      " crossfire-maps abc123 \n\nbad\ncrossfire-arch v1.75\n",
    );
    expect(pins).toEqual({
      "crossfire-maps": "abc123",
      "crossfire-arch": "v1.75",
    });
    expect(parsePins(formatPins(pins))).toEqual(pins);
  });
});

describe("withOverlay", () => {
  const p = { ...base, overlays: [{ kind: "request" as const, id: 2 }] };
  const copy = { kind: "copy" as const, id: 7 };

  it("adds an overlay at the end, once", () => {
    const d = withOverlay(p, copy, true);
    expect(d.overlays).toEqual([{ kind: "request", id: 2 }, copy]);
    expect(withOverlay({ ...p, ...d }, copy, true).overlays).toEqual(
      d.overlays,
    );
    expect(d).toEqual({
      name: "home",
      include: ["maps/**"],
      pins: {},
      overlays: d.overlays,
    });
    expect(lays({ ...p, ...d }, copy)).toBe(true);
  });

  it("takes one off, by kind and id", () => {
    const both = { ...p, overlays: [...p.overlays, copy] };
    expect(withOverlay(both, { kind: "copy", id: 2 }, false).overlays).toEqual(
      both.overlays,
    );
    expect(withOverlay(both, copy, false).overlays).toEqual(p.overlays);
    expect(lays(p, copy)).toBe(false);
  });

  it("makes a first profile with the overlay alone", () => {
    expect(firstProfile(copy)).toEqual({
      name: "Test server",
      include: ["maps/**", "arch/**"],
      pins: {},
      overlays: [copy],
    });
  });
});
