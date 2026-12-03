import { periods, type BedroomFilter, type CalendarWindow, type Suburb } from "./market-view";

export const views = [
  { key: "explore", label: "Explore" },
  { key: "discover", label: "Discover" },
  { key: "market", label: "Perth market" },
] as const;
export const bedrooms = ["all", "1", "2", "3", "4", "5", "6"] as const;

export type ExplorerState = {
  view: typeof views[number]["key"];
  suburb: string | null;
  compare: string | null;
  months: typeof periods[number];
  bedrooms: BedroomFilter;
  calendar: CalendarWindow;
};

function single(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : null;
}

export function readExplorerUrl(params: URLSearchParams, suburbs: Suburb[]): ExplorerState {
  const known = new Set(suburbs.map(suburb => suburb.suburb_key));
  const defaultSuburb = suburbs.reduce<Suburb | null>((best, suburb) =>
    !best || Number(suburb.sale_count) > Number(best.sale_count) ? suburb : best, null)?.suburb_key ?? null;
  const requestedSuburb = single(params, "suburb");
  const suburb = requestedSuburb && known.has(requestedSuburb) ? requestedSuburb : defaultSuburb;
  const compare = single(params, "compare");
  const view = single(params, "view");
  const bedroom = single(params, "bedrooms");
  return {
    view: views.find(option => option.key === view)?.key ?? "explore",
    suburb,
    compare: compare && compare !== suburb && known.has(compare) ? compare : null,
    months: periods.find(months => String(months) === single(params, "months")) ?? 12,
    bedrooms: bedrooms.find(option => option === bedroom) ?? "all",
    calendar: single(params, "calendar") === "complete" ? "complete" : "current",
  };
}

export function writeExplorerUrl(params: URLSearchParams, state: ExplorerState) {
  const next = new URLSearchParams(params);
  const values = {
    view: state.view === "explore" ? null : state.view,
    suburb: state.suburb,
    compare: state.compare === state.suburb ? null : state.compare,
    months: state.months === 12 ? null : String(state.months),
    bedrooms: state.bedrooms === "all" ? null : state.bedrooms,
    calendar: state.calendar === "current" ? null : state.calendar,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  const query = next.toString();
  return query ? `/?${query}` : "/";
}
