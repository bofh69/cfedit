// Notifications of what happens to review requests, announcements from
// administrators and news about Crossfire Creator: the API, and the
// latest list, read when someone signs in, every minute, when the window
// comes to the front, and after anything that may change it.

import { request } from "./api";
import { session } from "./session.svelte";

const BASE = "api/v1";
const EVERY_MS = 60 * 1000;

export type NotificationKind =
  | "submit"
  | "resubmit"
  | "approve"
  | "request_changes"
  | "reject"
  | "withdraw"
  | "commit"
  | "commit_failed"
  | "comment"
  | "files"
  | "announcement"
  | "news";

export interface Notification {
  id: number;
  /** The request it is about; null for announcements and news. */
  request_id: number | null;
  /** The request's title. */
  title: string | null;
  kind: NotificationKind;
  /** Who did it. */
  actor: string;
  /** The start of the comment or note that came with it, or the whole
   * announcement. */
  body: string;
  created_at: string;
  read: boolean;
}

export interface NotificationList {
  unread: number;
  /** The newest first. */
  notifications: Notification[];
}

export interface NotificationSettings {
  /** You want them by e-mail too. */
  email: boolean;
  /** Your git e-mail address, where they would go … */
  address: string | null;
  /** … which an administrator set or a sign-in provider verified. */
  address_trusted: boolean;
  /** The server sends e-mail at all. */
  mail: boolean;
}

/** What happened, in words, after who did it. */
export function whatHappened(n: Notification): string {
  const t = `“${n.title}”`;
  switch (n.kind) {
    case "submit":
      return `${n.actor} asks for a review of ${t}`;
    case "resubmit":
      return `${n.actor} submitted ${t} again`;
    case "approve":
      return `${n.actor} approved ${t}`;
    case "request_changes":
      return `${n.actor} asked for changes to ${t}`;
    case "reject":
      return `${n.actor} rejected ${t}`;
    case "withdraw":
      return `${n.actor} withdrew ${t}`;
    case "commit":
      return `${t} was committed to git`;
    case "commit_failed":
      return `${t} could not be committed`;
    case "files":
      return `${n.actor} changed the files of ${t}`;
    case "announcement":
      return `Announcement from ${n.actor}`;
    case "news":
      return "News about CF Creator";
    default:
      return `${n.actor} commented on ${t}`;
  }
}

export async function listNotifications(): Promise<NotificationList> {
  return (
    await request(`${BASE}/me/notifications`)
  ).json() as Promise<NotificationList>;
}

/** Marks notifications read: some, a request's, or all. */
export async function markRead(which: {
  ids?: number[];
  request_id?: number;
  all?: boolean;
}): Promise<void> {
  await request(`${BASE}/me/notifications/read`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(which),
  });
}

export async function notificationSettings(): Promise<NotificationSettings> {
  return (
    await request(`${BASE}/me/notifications/settings`)
  ).json() as Promise<NotificationSettings>;
}

export async function setNotificationSettings(s: {
  email: boolean;
}): Promise<NotificationSettings> {
  return (
    await request(`${BASE}/me/notifications/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(s),
    })
  ).json() as Promise<NotificationSettings>;
}

export const notifications = $state<{ latest: NotificationList | null }>({
  latest: null,
});

/** Reads the notifications again. */
export async function refreshNotifications(): Promise<void> {
  if (!session.me || session.me.single_user) {
    notifications.latest = null;
    return;
  }
  try {
    notifications.latest = await listNotifications();
  } catch {
    // Not now: the next time.
  }
}

/** Marks a request's notifications read, when it is opened. */
export async function openedRequest(id: number): Promise<void> {
  const unread = notifications.latest?.notifications.some(
    (n) => n.request_id === id && !n.read,
  );
  if (!unread) return;
  try {
    await markRead({ request_id: id });
  } catch {
    return;
  }
  await refreshNotifications();
}

/** Keeps the list fresh while mounted; returns the cleanup. */
export function watchNotifications(): () => void {
  void refreshNotifications();
  const timer = setInterval(() => void refreshNotifications(), EVERY_MS);
  const onfocus = () => void refreshNotifications();
  window.addEventListener("focus", onfocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onfocus);
  };
}
