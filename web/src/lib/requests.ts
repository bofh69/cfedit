// Review requests: names of their states, and their comments arranged
// as the page shows them.

import { tileKey } from "./tilekey";
import type { RequestState, ReviewComment } from "./api";

export const STATE_NAMES: Record<RequestState, string> = {
  submitted: "waiting for review",
  changes_requested: "changes requested",
  approved: "approved",
  committed: "committed",
  rejected: "rejected",
  withdrawn: "withdrawn",
};

/** What happened to a request, as said in its timeline. */
export const EVENT_NAMES: Record<
  Exclude<ReviewComment["kind"], "comment">,
  string
> = {
  submit: "submitted it for review",
  resubmit: "submitted it again",
  approve: "approved it",
  request_changes: "asked for changes",
  reject: "rejected it",
  withdraw: "withdrew it",
  commit: "committed it to git",
  commit_failed: "could not commit it",
};

/** A comment with its replies, or something that happened. */
export interface Entry {
  comment: ReviewComment;
  replies: ReviewComment[];
}

/**
 * The timeline: threads and events in the order they began, each thread
 * with its replies in order.
 */
export function timeline(comments: readonly ReviewComment[]): Entry[] {
  const out: Entry[] = [];
  const byId = new Map<number, Entry>();
  for (const c of comments) {
    if (c.parent_id !== null) {
      byId.get(c.parent_id)?.replies.push(c);
      continue;
    }
    const e: Entry = { comment: c, replies: [] };
    byId.set(c.id, e);
    out.push(e);
  }
  return out;
}

/** The tiles with unresolved comments, once each. */
export function commentedTiles(
  comments: readonly ReviewComment[],
): { x: number; y: number }[] {
  const seen = new Set<string>();
  const out: { x: number; y: number }[] = [];
  for (const c of comments) {
    if (c.x === null || c.y === null || c.resolved || c.parent_id !== null)
      continue;
    const key = tileKey(c.x, c.y);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x: c.x, y: c.y });
  }
  return out;
}

/** Where a comment is anchored, in words; `null` for the whole request. */
export function anchorOf(c: {
  x: number | null;
  y: number | null;
  arch?: string | null;
  line: number | null;
}): string | null {
  if (c.x !== null && c.y !== null)
    return c.arch
      ? `the ${c.arch} on tile ${c.x}, ${c.y}`
      : `tile ${c.x}, ${c.y}`;
  if (c.line !== null) return `line ${c.line}`;
  return null;
}
