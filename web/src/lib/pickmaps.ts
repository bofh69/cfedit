// The pickmaps in crossfire-maps (`editor/pickmaps`), offered as built-in
// palettes. They are read from git when first needed.

import { fileText, listFiles } from "./api";
import { paletteFromMap, type Brush } from "./brush";

export interface BuiltinPalette {
  name: string;
  path: string;
  items: Brush[];
}

let loading: Promise<BuiltinPalette[]> | null = null;

export function loadPickmaps(): Promise<BuiltinPalette[]> {
  loading ??= (async () => {
    const { files } = await listFiles("editor/pickmaps/", 500);
    const maps = files.filter((f) => /\/editor\/pickmaps\/[^/]+$/.test(f.path));
    const loaded = await Promise.all(
      maps.map(async (f) => {
        try {
          const text = await fileText(f.path);
          if (!text.startsWith("arch map")) return null;
          return {
            name: f.path.split("/").at(-1)!,
            path: f.path,
            items: paletteFromMap(text),
          };
        } catch {
          return null;
        }
      }),
    );
    return loaded
      .filter((p): p is BuiltinPalette => p !== null && p.items.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}
