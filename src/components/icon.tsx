const paths = {
  class_notes: "M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1zM14.5 6.5l3 3",
  food: "M3 11h18a9 9 0 0 1-5 8H8a9 9 0 0 1-5-8zM9 3c-1 1.5 1 2.5 0 4.5M14 3c-1 1.5 1 2.5 0 4.5",
  travel: "M12 21c-4-4.5-6-7.7-6-11a6 6 0 0 1 12 0c0 3.3-2 6.5-6 11zM12 8v4",
  lodging: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6",
  event: "M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM14 7v2M14 11v2M14 15v2",
  shopping: "M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2",
  other: "M12 4l8 8-8 8-8-8z",
  heart: "M12 20S4 15 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5",
  plus: "M12 5v14M5 12h14",
  inbox: "M4 5h16v14H4zM4 13h4l1.5 3h5L16 13h4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  next: "M9 5l7 7-7 7",
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d={paths[name]} /></svg>
  );
}
