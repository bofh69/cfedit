<script lang="ts">
  // A face's image, or an animation played frame by frame. Faces without
  // an image in the arch repository show a dashed box with their name.
  import { faceUrl, type ArchIndex } from "./api";

  let {
    face,
    frames,
    index,
    size = 64,
    speed = 250,
    caption = true,
    fit = false,
    width,
  }: {
    /** One face to show. */
    face?: string;
    /** Or an animation's frames, played in turn. */
    frames?: string[];
    index: ArchIndex | null;
    /** The size of one map tile, in pixels; larger images keep their shape. */
    size?: number;
    /** Milliseconds per animation frame. */
    speed?: number;
    caption?: boolean;
    /** Shrink larger images (big faces, smoothing sheets) to fit `size`. */
    fit?: boolean;
    /** With `fit`, the widest the image may be (default: `size`). */
    width?: number;
  } = $props();

  let frame = $state(0);
  let failed = $state<Record<string, true>>({});

  $effect(() => {
    const n = frames?.length ?? 0;
    frame = 0;
    if (n < 2) return;
    const t = setInterval(() => (frame = (frame + 1) % n), speed);
    return () => clearInterval(t);
  });

  const shown = $derived(frames ? frames[frame % frames.length] : face);
  const scale = $derived(size / (index?.tile_size ?? 32));
</script>

<figure class="preview">
  {#if shown && index && !failed[shown]}
    <img
      src={faceUrl(shown, index.commit)}
      alt={shown}
      onload={(e) => {
        const img = e.currentTarget as HTMLImageElement;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const k = fit ? Math.min(scale, (width ?? size) / w, size / h) : scale;
        img.style.width = `${w * k}px`;
        img.style.height = `${h * k}px`;
      }}
      onerror={() => (failed = { ...failed, [shown]: true })}
    />
  {:else}
    <span
      class="none"
      style:width="{size}px"
      style:height="{size}px"
      title={shown ? `No image for ${shown}` : "No face"}
    >
      {shown ? "no image" : "none"}
    </span>
  {/if}
  {#if caption && shown}
    <figcaption>
      <code>{shown}</code>{#if frames && frames.length > 1}<span class="muted">
          · frame {(frame % frames.length) + 1}/{frames.length}
        </span>{/if}
    </figcaption>
  {/if}
</figure>

<style>
  .preview {
    margin: 0;
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
  img {
    image-rendering: pixelated;
    display: block;
    background: repeating-conic-gradient(var(--border) 0 25%, transparent 0 50%)
      0 0 / 16px 16px;
  }
  .none {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px dashed var(--border);
    color: var(--muted);
    font-size: 11px;
    text-align: center;
  }
  figcaption {
    font-size: 11px;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--muted);
  }
</style>
