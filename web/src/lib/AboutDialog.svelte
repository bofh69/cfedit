<script lang="ts">
  // What cfedit is, its licence and source, and the projects it is built
  // on, with links.
  import { CREDITS } from "./credits";
  import pkg from "../../package.json";

  let dialog: HTMLDialogElement | undefined = $state();

  export function open() {
    dialog?.showModal();
  }

  const REPO = "https://github.com/bofh69/cfedit";
</script>

<dialog bind:this={dialog} aria-labelledby="about-title">
  <div class="body">
    <h2 id="about-title">About cfedit</h2>
    <p>
      cfedit {pkg.version}: a web editor for Crossfire's maps, arches, faces,
      treasure lists, quests, dialogues and scenes, kept in git.
    </p>
    <p>
      Free software under the
      <a href="{REPO}/blob/main/LICENSE" target="_blank" rel="noreferrer">
        GNU General Public License, version 2
      </a>. The source is at
      <a href={REPO} target="_blank" rel="noreferrer">{REPO}</a>.
    </p>
    <h3>Credits</h3>
    <p class="muted">cfedit is built on, and with, these projects. Thanks!</p>
    {#each CREDITS as g (g.title)}
      <section aria-label={g.title}>
        <h4>{g.title}</h4>
        <ul>
          {#each g.credits as c (c.name)}
            <li>
              <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a>
              {#if c.licence}<span class="licence">{c.licence}</span>{/if}
              <span class="what">{c.what}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
  <div class="buttons">
    <button class="primary" onclick={() => dialog?.close()}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(560px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    padding: 0;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .body {
    overflow: auto;
    padding: 16px 16px 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  h3 {
    font-size: 14px;
    margin: 8px 0 0;
  }
  h4 {
    font-size: 13px;
    margin: 4px 0;
    color: var(--muted);
    font-weight: 600;
  }
  p {
    margin: 0;
  }
  ul {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  li {
    font-size: 13px;
  }
  .licence {
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0 3px;
    margin-left: 4px;
    color: var(--muted);
    white-space: nowrap;
  }
  .what::before {
    content: " — ";
  }
  .muted {
    color: var(--muted);
  }
  .buttons {
    display: flex;
    gap: 8px;
    padding: 8px 16px 16px;
  }
</style>
