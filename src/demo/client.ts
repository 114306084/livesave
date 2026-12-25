import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeText } from "@/contracts/browse";
import { demoTables, type DemoTables } from "./data";
import { demoPicture } from "./picture";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: Error | null; count: number | null };

/** The text that the database column search_normalized holds. */
function searchText(row: Row) {
  const values = [row.title, row.summary, ...Object.values((row.extracted_fields ?? {}) as Row)];
  return normalizeText(values.filter((value) => typeof value === "string").join("\n")).toLowerCase();
}

/** Answers the few kinds of query the library sends, from memory. Anything else fails loudly in the tests. */
class DemoQuery implements PromiseLike<Result> {
  private filters: ((row: Row) => boolean)[] = [];
  private sorts: { key: string; ascending: boolean }[] = [];
  private window: [number, number] | null = null;
  private single = false;
  private head = false;
  private action: { kind: "select" | "delete" } | { kind: "insert" | "update"; values: Row } = { kind: "select" };

  constructor(private tables: DemoTables, private table: keyof DemoTables) {}

  select(_columns?: string, options?: { head?: boolean }) { this.head = options?.head ?? false; return this; }
  insert(values: Row) { this.action = { kind: "insert", values }; return this; }
  update(values: Row) { this.action = { kind: "update", values }; return this; }
  delete() { this.action = { kind: "delete" }; return this; }
  eq(key: string, value: unknown) {
    if (key === "card_collections.collection_id") {
      return this.where((row) => this.tables.card_collections.some((link) => link.card_id === row.id && link.collection_id === value));
    }
    return this.where((row) => row[key] === value);
  }
  is(key: string, value: null) { return this.where((row) => row[key] === value); }
  in(key: string, values: unknown[]) { return this.where((row) => values.includes(row[key])); }
  ilike(_key: "search_normalized", pattern: string) {
    const wanted = pattern.slice(1, -1).replace(/\\([\\%_])/g, "$1").toLowerCase();
    return this.where((row) => searchText(row).includes(wanted));
  }
  order(key: string, options?: { ascending?: boolean }) { this.sorts.push({ key, ascending: options?.ascending ?? true }); return this; }
  range(from: number, to: number) { this.window = [from, to]; return this; }
  maybeSingle() { this.single = true; return this; }
  abortSignal() { return this; }
  overrideTypes() { return this; }

  then<A = Result, B = never>(done?: ((value: Result) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.run()).then(done, failed);
  }

  private where(filter: (row: Row) => boolean) { this.filters.push(filter); return this; }

  private run(): Result {
    const rows = this.tables[this.table] as Row[];
    if (this.action.kind === "insert") {
      const { name } = this.action.values;
      if (name !== undefined && rows.some((row) => row.name === name)) return { data: null, error: new Error("duplicate"), count: null };
      rows.push({ id: crypto.randomUUID(), preset_key: null, ...this.action.values });
      return { data: null, error: null, count: null };
    }
    const found = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.action.kind === "update") {
      const { values } = this.action;
      for (const row of found) {
        Object.assign(row, values);
        // The database records when a person last checked a card.
        if (this.table === "cards") row.human_reviewed_at = new Date().toISOString();
      }
    }
    if (this.action.kind === "delete") {
      if (this.table === "categories" && found.some(({ id }) => this.tables.cards.some((card) => card.category_id === id))) {
        return { data: null, error: new Error("in use"), count: null };
      }
      (this.tables[this.table] as Row[]) = rows.filter((row) => !found.includes(row));
    }
    const sorted = [...found].sort((a, b) => {
      for (const { key, ascending } of this.sorts) {
        const order = String(a[key]).localeCompare(String(b[key]), "zh-Hant");
        if (order) return ascending ? order : -order;
      }
      return 0;
    });
    const page = this.window ? sorted.slice(this.window[0], this.window[1] + 1) : sorted;
    const data = structuredClone(page).map((row) => this.table === "cards"
      ? { ...row, card_images: this.tables.card_images.filter(({ card_id }) => card_id === row.id) } : row);
    return { data: this.head ? null : this.single ? data[0] ?? null : data, error: null, count: found.length };
  }
}

/** Stands in for Supabase on the public demo page. Changes live in this tab and vanish on reload. */
export function createDemoClient(tables = demoTables()) {
  const urls = new Map<string, string>();
  function pictureUrl(path: string) {
    const image = tables.images.find(({ object_path }) => object_path === path);
    if (!image) return null;
    if (!urls.has(path)) urls.set(path, URL.createObjectURL(new Blob([demoPicture(image)], { type: "image/svg+xml" })));
    return urls.get(path)!;
  }
  return {
    from: (table: keyof DemoTables) => new DemoQuery(tables, table),
    storage: { from: () => ({
      createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: pictureUrl(path) })), error: null }),
    }) },
  } as unknown as SupabaseClient;
}
