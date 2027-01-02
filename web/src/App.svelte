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
  import { go, goToFile, parseHash, type Route } from "./lib/route";
  import { bookmarks, recentMaps } from "./lib/bookmarks.svelte";
  import IconButton from "./lib/IconButton.svelte";
  import Pane from "./lib/Pane.svelte";
  import PaneTabs from "./lib/PaneTabs.svelte";
  import { panes } from "./lib/panes.svelte";
  import Tour from "./lib/Tour.svelte";
  import { tour } from "./lib/tour.svelte";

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
    panes.setCollapsed("left", false);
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
        label: "Map editor keys…",
        group: app,
        run: () => account?.openKeymap(),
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
    for (const p of bookmarks())
      out.push({ label: p, group: "Bookmark", run: () => void goToFile(p) });
    for (const p of recentMaps())
      out.push({ label: p, group: "Recent map", run: () => void goToFile(p) });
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
  // The introduction, the first time the app opens in this browser.
  $effect(() => {
    if (signedIn) void tick().then(() => tour.startOnce());
  });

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
    <p><strong>CF Creator cannot start.</strong> {session.error}</p>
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
  <div class="app">
    <header class="menubar">
      <h1>CF Creator</h1>
      <TabBar />
      <div class="tools">
        <span data-palette-toggle data-tour="commands">
          <IconButton
            icon="command"
            flat
            tip="end"
            label="Commands"
            shortcut="Ctrl+K"
            hint="Search and run commands, files and arches"
            onclick={() => palette?.toggle()}
          />
        </span>
        <span class="contents" data-tour="shortcuts">
          <IconButton
            icon="keyboard"
            flat
            tip="end"
            label="Shortcuts"
            shortcut="?"
            hint="The keyboard shortcuts"
            onclick={() => shortcuts?.open()}
          />
        </span>
      </div>
      <AccountMenu bind:this={account} />
      <ShortcutsDialog bind:this={shortcuts} />
      <NewFileDialog
        bind:this={newFile}
        oncreated={() => (copiesChanged += 1)}
      />
      <CommandPalette bind:this={palette} />
      <Tour />
    </header>
    <div class="body">
      <Pane side="left" label="the file panel" initial={300} min={160}>
        <nav>
          <div
            class="tabs"
            role="group"
            aria-label="Side panel"
            {@attach listKeys({ grid: true })}
          >
            <span class="newfile" data-tour="newfile">
              <IconButton
                icon="newfile"
                flat
                label="New file"
                hint="Make a new map, arch, image, dialogue, quest, scene or other file"
                onclick={startNewFile}
              />
            </span>
            <button
              data-tour="files"
              aria-pressed={tab === "files"}
              onclick={() => (tab = "files")}
            >
              Files
            </button>
            <button
              data-tour="copies"
              aria-pressed={tab === "copies"}
              onclick={() => (tab = "copies")}
            >
              My copies
            </button>
            <button
              data-tour="requests"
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
        </nav>
      </Pane>
      <div class="center">
        <main tabindex="-1" data-tour="main">
          <!-- The page scrolls inside the editor's place; the window does not. -->
          <div class="pages">
            <!-- Every open tab's view stays, hidden behind the one in front. -->
            {#each tabs.list as t (t.key)}
              <TabPage key={t.key}>
                <!-- The route is replaced when the tab is gone to again (at a
                     tile, say): $derived keeps the same file or copy from
                     loading anew, which would lose a copy's unsaved edits. -->
                {#if t.route.kind === "file"}
                  {const path = $derived(t.route.path)}
                  {const at = $derived(t.route.at)}
                  <FileView
                    {path}
                    {at}
                    tile={t.route.tile}
                    diff={t.route.diff}
                    {index}
                  />
                {:else if t.route.kind === "copy"}
                  {const id = $derived(t.route.id)}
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
                  {const id = $derived(t.route.id)}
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
        <Pane
          side="bottom"
          label="the bottom pane"
          initial={200}
          min={60}
          empty={panes.shown("bottom").length === 0}
        >
          <PaneTabs side="bottom" label="Bottom pane" />
        </Pane>
      </div>
      <Pane
        side="right"
        label="the side pane"
        initial={340}
        min={200}
        empty={panes.shown("right").length === 0}
      >
        <PaneTabs side="right" label="Side pane" />
      </Pane>
    </div>
  </div>
{/if}

<style>
  .loading {
    padding: 24px;
  }
  /* The whole window, and no more: the panes and the page scroll inside. */
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    /* Not even scrolled into by focus or a tooltip off the edge. */
    overflow: clip;
  }
  .menubar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 8px 0 12px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
  }
  h1 {
    font-size: 16px;
    margin: 0 8px 0 0;
    flex: none;
  }
  .tools {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  nav {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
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
  .newfile {
    display: flex;
    align-items: center;
    padding-left: 4px;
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
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .pages {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 6px 12px 8px;
    display: flex;
    flex-direction: column;
  }
  .muted {
    color: var(--muted);
  }
  .contents {
    display: contents;
  }
</style>
