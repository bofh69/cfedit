<script lang="ts">
  import AccountMenu from "./lib/AccountMenu.svelte";
  import AdminView from "./lib/admin/AdminView.svelte";
  import CommandPalette from "./lib/CommandPalette.svelte";
  import { useCommands, type Command } from "./lib/commands.svelte";
  import { loadMe } from "./lib/admin";
  import CopyEditor from "./lib/CopyEditor.svelte";
  import CopyList from "./lib/CopyList.svelte";
  import FileList from "./lib/FileList.svelte";
  import FileView from "./lib/FileView.svelte";
  import RequestList from "./lib/RequestList.svelte";
  import RequestView from "./lib/RequestView.svelte";
  import { takeOidcResult } from "./lib/oidc";
  import ShortcutsDialog from "./lib/ShortcutsDialog.svelte";
  import NewFileDialog from "./lib/NewFileDialog.svelte";
  import SignIn from "./lib/SignIn.svelte";
  import { session } from "./lib/session.svelte";
  import { archIndex, type ArchIndex } from "./lib/api";
  import { inDialog, inField, listKeys, shownElement } from "./lib/keys";
  import TabBar from "./lib/TabBar.svelte";
  import TabPage from "./lib/TabPage.svelte";
  import { tabs } from "./lib/tabs.svelte";
  import { tick } from "svelte";
  import { go, parseHash, type Route } from "./lib/route";
  import { clampWidth, dragWidth, keyWidth } from "./lib/resize";
  import { loadNumber, saveString } from "./lib/storage";

  // Back from a sign-in provider: put the address back before reading it.
  const oidcResult = takeOidcResult();
  /** A failed sign-in with a provider, for the sign-in screen. */
  let oidcError = $state(
    oidcResult && "error" in oidcResult ? oidcResult.error : null,
  );
  let account: AccountMenu | undefined = $state();
  /**
   * Back from linking an account (or failing to): shown in the linked
   * accounts if the page opens signed in. When it does not, the error is for
   * the sign-in screen, and must not come up after a later sign-in.
   */
  let oidcForAccount =
    oidcResult && !("signedIn" in oidcResult) ? oidcResult : null;
  $effect(() => {
    if (!session.me || !account || !oidcForAccount) return;
    const r = oidcForAccount;
    oidcForAccount = null;
    oidcError = null;
    account.openIdentities(
      "linked" in r
        ? { notice: `Your ${r.linked} account is linked.` }
        : { error: r.error },
    );
  });

  let shortcuts: ShortcutsDialog | undefined = $state();
  let newFile: NewFileDialog | undefined = $state();

  /** A new file starts in the folder of the file on screen. */
  function startNewFile() {
    const path = shownRoute.kind === "file" ? shownRoute.path : null;
    void newFile?.open(
      path ? { folder: path.slice(0, path.lastIndexOf("/")) } : {},
    );
  }
  let palette: CommandPalette | undefined = $state();
  let route = $state<Route>(parseHash(location.hash));
  tabs.show(parseHash(location.hash));
  /** What is on screen: the tab in front, else the route (admin, none). */
  const shownRoute = $derived<Route>(tabs.current?.route ?? route);
  function panelFor(r: Route): "files" | "copies" | "requests" {
    return r.kind === "copy"
      ? "copies"
      : r.kind === "request"
        ? "requests"
        : "files";
  }
  let tab = $state<"files" | "copies" | "requests">(
    panelFor(parseHash(location.hash)),
  );
  let index = $state<ArchIndex | null>(null);
  /** Bumped when copies change, so the list reloads. */
  let copiesChanged = $state(0);
  /** Bumped when review requests change, so their list reloads. */
  let requestsChanged = $state(0);

  // The file panel's width, which the user can drag; kept in the browser.
  const NAV_DEFAULT = 320;
  const NAV_MIN = 180;
  let navWidth = $state(loadNumber("cfedit.navWidth", NAV_DEFAULT, NAV_MIN));
  let resizing = $state(false);

  function setNavWidth(w: number) {
    navWidth = clampWidth(w, NAV_MIN, window.innerWidth * 0.7);
    saveString("cfedit.navWidth", String(navWidth));
  }

  function startResize(e: PointerEvent) {
    resizing = dragWidth(e, navWidth, 1, setNavWidth, () => (resizing = false));
  }

  function resizeKey(e: KeyboardEvent) {
    const w = keyWidth(e, navWidth, NAV_DEFAULT, 1);
    if (w === null) return;
    setNavWidth(w);
    e.preventDefault();
  }

  /**
   * `/` searches the files; `G` goes to the map on the page (or the page
   * itself), so neither panel is many Tab presses away.
   */
  async function onkeydown(e: KeyboardEvent) {
    // Ctrl+S saves or edits where there is something to; elsewhere it does
    // nothing, rather than the browser's "save page".
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (inField(e) || inDialog(e) || !session.me) return;
    if (e.key === "/") {
      e.preventDefault();
      await searchFiles();
    } else if (e.key === "g" || e.key === "G") {
      e.preventDefault();
      toMain();
    }
  }

  async function searchFiles() {
    tab = "files";
    await tick();
    document
      .querySelector<HTMLElement>('input[aria-label="Search files"]')
      ?.focus();
  }

  /** Focuses the map on the page, else the page itself. */
  function toMain() {
    const target =
      shownElement("main [role=application]") ??
      shownElement("main .page") ??
      shownElement("main");
    target?.focus();
  }

  useCommands(() => {
    const me = session.me;
    if (!me) return [];
    const app = "Anywhere";
    const out: Command[] = [
      { label: "Search the files", group: app, keys: "/", run: searchFiles },
      {
        label: "Go to the map, or the page",
        group: app,
        keys: "G",
        run: toMain,
      },
      {
        label: "Keyboard shortcuts",
        group: app,
        keys: "?",
        run: () => shortcuts?.open(),
      },
      {
        label: "New file…",
        group: app,
        run: startNewFile,
      },
      {
        label: "Show the files",
        group: app,
        run: () => (tab = "files"),
      },
      {
        label: "Show my copies",
        group: app,
        run: () => (tab = "copies"),
      },
      {
        label: "Show the review requests",
        group: app,
        run: () => (tab = "requests"),
      },
    ];
    if (me.is_admin || me.can_grant)
      out.push({
        label: "Administration",
        group: app,
        run: () => go({ kind: "admin", tab: me.is_admin ? "users" : "grants" }),
      });
    return out;
  });

  /** The token of an invitation or reset link being followed. */
  let setupToken = $state(setupFrom(location.hash));

  function setupFrom(hash: string): string | null {
    const m = /^#setup=([0-9a-f]{64})$/.exec(hash);
    return m ? m[1]! : null;
  }

  loadMe()
    .then((me) => {
      session.me = me;
      if (!me) oidcForAccount = null;
    })
    .catch((e: Error) => (session.error = e.message))
    .finally(() => (session.ready = true));

  // The arch index is loaded once signed in; maps fall back to coloured
  // squares until it arrives or when the server has no arch repository.
  let signedIn = $derived(session.me !== null);
  $effect(() => {
    if (!signedIn || index) return;
    archIndex()
      .then((i) => (index = i))
      .catch((e: Error) => console.warn("arch index:", e.message));
  });

  $effect(() => {
    const onhash = () => {
      const token = setupFrom(location.hash);
      if (token) {
        setupToken = token;
        return;
      }
      // Another file or copy opens in a tab (or shows its tab); the copy
      // in front stays open, with its edits, in its own tab.
      route = parseHash(location.hash);
      tabs.show(route);
      if (route.kind === "copy") {
        tab = "copies";
        // A copy just started: the list may be on screen already.
        copiesChanged++;
      } else if (route.kind === "request") {
        tab = "requests";
        requestsChanged++;
      }
    };
    window.addEventListener("hashchange", onhash);
    return () => window.removeEventListener("hashchange", onhash);
  });
</script>

<svelte:window {onkeydown} />

{#if !session.ready}
  <p class="loading muted">Loading…</p>
{:else if session.error}
  <div class="loading" role="alert">
    <p><strong>cfedit cannot start.</strong> {session.error}</p>
    <button class="primary" onclick={() => location.reload()}>Try again</button>
  </div>
{:else if setupToken}
  <!-- Following a setup link signs in; the page then opens as usual. -->
  <SignIn
    token={setupToken}
    error={oidcError}
    ondone={() => {
      setupToken = null;
      route = parseHash(location.hash);
      tabs.show(route);
    }}
  />
{:else if !session.me}
  <SignIn error={oidcError} />
{:else}
  <div class="app" class:resizing style:--nav-width="{navWidth}px">
    <header>
      <h1>cfedit</h1>
      <button
        type="button"
        class="keys"
        title="Keyboard shortcuts (?)"
        onclick={() => shortcuts?.open()}
      >
        Shortcuts
      </button>
      <ShortcutsDialog bind:this={shortcuts} />
      <button
        type="button"
        class="keys"
        title="Search and run commands, files and arches (Ctrl+K)"
        data-palette-toggle
        onclick={() => palette?.toggle()}
      >
        Commands
      </button>
      <button
        type="button"
        class="keys"
        title="Make a new map, arch, image, dialogue, quest, scene or other file"
        onclick={startNewFile}
      >
        New file
      </button>
      <NewFileDialog
        bind:this={newFile}
        oncreated={() => (copiesChanged += 1)}
      />
      <AccountMenu bind:this={account} />
      <CommandPalette bind:this={palette} />
    </header>
    <nav>
      <div
        class="tabs"
        role="group"
        aria-label="Side panel"
        use:listKeys={{ grid: true }}
      >
        <button aria-pressed={tab === "files"} onclick={() => (tab = "files")}>
          Files
        </button>
        <button
          aria-pressed={tab === "copies"}
          onclick={() => (tab = "copies")}
        >
          My copies
        </button>
        <button
          aria-pressed={tab === "requests"}
          onclick={() => (tab = "requests")}
        >
          Requests
        </button>
      </div>
      <div class="panel">
        {#if tab === "files"}
          <FileList
            selected={shownRoute.kind === "file" ? shownRoute.path : null}
            onselect={(path) => go({ kind: "file", path })}
          />
        {:else if tab === "copies"}
          <CopyList
            selected={shownRoute.kind === "copy" ? shownRoute.id : null}
            refresh={copiesChanged}
          />
        {:else}
          <RequestList
            selected={shownRoute.kind === "request" ? shownRoute.id : null}
            refresh={requestsChanged}
          />
        {/if}
      </div>
      <!-- A focusable separator is a control (it resizes the panel). -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the file panel"
        aria-valuenow={navWidth}
        tabindex="0"
        title="Drag to resize; double-click to reset"
        onpointerdown={startResize}
        ondblclick={() => setNavWidth(NAV_DEFAULT)}
        onkeydown={resizeKey}
      ></div>
    </nav>
    <main tabindex="-1">
      <TabBar />
      <!-- The page under the tabs scrolls; the tabs stay. -->
      <div class="pages">
        <!-- Every open tab's view stays, hidden behind the one in front. -->
        {#each tabs.list as t (t.key)}
          <TabPage key={t.key}>
            <!-- The route is replaced when the tab is gone to again (at a
                 tile, say): {@const} keeps the same file or copy from
                 loading anew, which would lose a copy's unsaved edits. -->
            {#if t.route.kind === "file"}
              {@const path = t.route.path}
              {@const at = t.route.at}
              <FileView
                {path}
                {at}
                tile={t.route.tile}
                diff={t.route.diff}
                {index}
              />
            {:else if t.route.kind === "copy"}
              {@const id = t.route.id}
              <CopyEditor
                {id}
                tile={t.route.tile}
                {index}
                onchange={() => {
                  copiesChanged++;
                  requestsChanged++;
                }}
              />
            {:else}
              {@const id = t.route.id}
              <RequestView
                {id}
                tile={t.route.tile}
                {index}
                onchange={() => {
                  requestsChanged++;
                  copiesChanged++;
                }}
              />
            {/if}
          </TabPage>
        {/each}
        {#if route.kind === "admin"}
          <AdminView tab={route.tab} />
        {:else if !tabs.current}
          <p class="muted">Pick a file on the left.</p>
        {/if}
      </div>
    </main>
  </div>
{/if}

<style>
  .loading {
    padding: 24px;
  }
  .app {
    display: grid;
    grid-template-columns: var(--nav-width, 320px) 1fr;
    grid-template-rows: auto 1fr;
    height: 100vh;
  }
  header {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    gap: 12px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
  }
  h1 {
    font-size: 18px;
    margin: 0;
  }
  .keys {
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
  }
  .keys:hover {
    text-decoration: underline;
  }
  nav {
    border-right: 1px solid var(--border);
    min-height: 0;
    min-width: 0;
    background: var(--panel);
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .resize {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -4px;
    width: 8px;
    cursor: col-resize;
    z-index: 1;
    touch-action: none;
  }
  .resize:hover,
  .resize:focus-visible,
  .resizing .resize {
    background: var(--accent);
    opacity: 0.4;
    outline: none;
  }
  .resizing {
    cursor: col-resize;
    user-select: none;
  }
  .tabs {
    display: flex;
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    flex: 1;
    border: 0;
    background: none;
    padding: 8px;
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .tabs button[aria-pressed="true"] {
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  .panel {
    flex: 1;
    min-height: 0;
  }
  main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .pages {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 8px 24px 24px;
  }
  .muted {
    color: var(--muted);
  }
  @media (max-width: 700px) {
    .app {
      grid-template-columns: 1fr;
      grid-template-rows: auto 40vh 1fr;
      height: auto;
    }
    nav {
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    .resize {
      display: none;
    }
    .pages {
      padding: 8px 16px 24px;
    }
  }
</style>
