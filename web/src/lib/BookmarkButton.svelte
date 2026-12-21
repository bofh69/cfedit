<script lang="ts">
  // The star that bookmarks a file, so the file panel lists it.
  import IconButton from "./IconButton.svelte";
  import { isBookmarked, toggleBookmark } from "./bookmarks.svelte";

  let { path, tip = "start" }: { path: string; tip?: "start" | "end" } =
    $props();
  const on = $derived(isBookmarked(path));
</script>

<IconButton
  icon="star"
  label="Bookmark"
  hint={on
    ? "Bookmarked: the file panel lists it. Click to take the bookmark away"
    : "List this file among your bookmarks in the file panel"}
  active={on}
  {tip}
  onclick={() => toggleBookmark(path)}
/>
