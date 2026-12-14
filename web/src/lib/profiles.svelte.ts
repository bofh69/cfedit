// The user's sync profiles, shared by the views that show them (the Sync
// dialog and each Test server tab), so a change made in one shows in all.

import { untrack } from "svelte";
import {
  deleteProfile,
  listProfiles,
  saveProfile,
  type ProfileDraft,
  type SyncProfile,
} from "./sync";

/** How often the list is loaded again while a view shows it, for the
 * agents' status. */
const EVERY = 30_000;

class Profiles {
  /** The profiles, by name; `null` until first loaded. */
  list = $state.raw<SyncProfile[] | null>(null);
  /** Why the list could not be loaded. */
  error = $state<string | null>(null);
  /** The generations are being brought up to date, so the status may be
   * out of date for a moment. */
  checking = $state(false);

  /** Answers older than the last change are dropped. */
  #asked = 0;
  #users = 0;
  #timer: ReturnType<typeof setInterval> | undefined;

  /** Loads the list: as stored at once (when there is none yet), then with
   * the generations brought up to date. `quiet`, for the loads now and
   * then, does not say it is checking. */
  async refresh(quiet = false) {
    const n = ++this.#asked;
    if (!quiet) this.checking = true;
    try {
      if (this.list === null) {
        const quick = await listProfiles();
        if (n === this.#asked && this.list === null) this.list = quick;
      }
      const fresh = await listProfiles(true);
      if (n !== this.#asked) return;
      this.list = fresh;
      this.error = null;
    } catch (e) {
      if (n === this.#asked) this.error = (e as Error).message;
    } finally {
      if (n === this.#asked) this.checking = false;
    }
  }

  /** Saves a profile (a new one without `id`), and shows it at once. */
  async save(draft: ProfileDraft, id?: number): Promise<SyncProfile> {
    const p = await saveProfile(draft, id);
    this.#asked++;
    this.list = [...(this.list ?? []).filter((x) => x.id !== p.id), p].sort(
      (a, b) => a.name.localeCompare(b.name),
    );
    void this.refresh();
    return p;
  }

  async remove(id: number) {
    await deleteProfile(id);
    this.#asked++;
    this.list = (this.list ?? []).filter((x) => x.id !== id);
    void this.refresh();
  }

  /** For a view that shows the profiles, from its script: while `when`
   * is true, loads them, and again now and then while the page is in
   * view. */
  use(when: () => boolean = () => true) {
    $effect(() => {
      if (!when()) return;
      // Untracked: refresh reads the list, and the effect must not run
      // again (and load again) each time an answer changes it.
      untrack(() => {
        if (this.#users++ === 0) {
          void this.refresh();
          this.#timer = setInterval(() => {
            if (document.visibilityState === "visible") void this.refresh(true);
          }, EVERY);
        }
      });
      return () => {
        if (--this.#users === 0) clearInterval(this.#timer);
      };
    });
  }
}

export const profiles = new Profiles();
