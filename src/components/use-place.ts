import { useSearchParams } from "next/navigation";

export type View = "library" | "inbox" | "imports" | "groups";
const keys = ["view", "category", "collection", "all", "place", "kind", "search", "card", "draft"] as const;
type Place = Partial<Record<(typeof keys)[number], string>>;

function address(place: Place) {
  const params = new URLSearchParams(Object.entries(place).filter(([, value]) => value));
  return `${window.location.pathname}${params.size ? `?${params}` : ""}`;
}

function here(): Place {
  return Object.fromEntries(new URLSearchParams(window.location.search));
}

/** Where the person is in the app. It lives in the address, so the back button and a reload both work. */
export function usePlace() {
  const params = useSearchParams();
  const value = (key: (typeof keys)[number]) => params.get(key) ?? "";
  const asked = value("view");
  return {
    ...(Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<(typeof keys)[number], string>),
    view: (["inbox", "imports", "groups"].includes(asked) ? asked : "library") as View,
  };
}

/** Opens a new place, which the back button leaves again. */
export function goTo(place: Place) {
  const next = address(place);
  if (next !== `${window.location.pathname}${window.location.search}`) window.history.pushState(null, "", next);
}

/** Changes part of the current place, without a step for the back button. */
export function adjust(change: Place) {
  window.history.replaceState({ under: window.history.state?.under }, "", address({ ...here(), ...change }));
}

/** Opens something on top of the current place. Moving from one to the next stays a single step back. */
export function openOver(key: "card" | "draft", id: string) {
  if (here()[key]) adjust({ [key]: id });
  else {
    const under = address(here());
    window.history.pushState({ under }, "", address({ ...here(), [key]: id }));
  }
}

export function closeOver(key: "card" | "draft") {
  if (!here()[key]) return;
  // Step back when that leads to the same place without it. Filters may have changed in the meantime.
  if (window.history.state?.under === address({ ...here(), [key]: "" })) window.history.back();
  else adjust({ [key]: "" });
}
