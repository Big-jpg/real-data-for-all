"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { cohortsResponse, suburbsResponse } from "@/lib/analytics-response";
import { bedrooms, readExplorerUrl, views, writeExplorerUrl, type ExplorerState } from "@/lib/explorer-url";
import { datesFor, periods, suburbName, type DateRange, type Suburb } from "@/lib/market-view";
import { suburbCohorts, type CohortBasis } from "@/lib/suburb-cohorts";
import { AnnualMarketAppreciation } from "./AnnualMarketAppreciation";
import { ExploreAnalysis } from "./ExploreAnalysis";
import { MarketDiscovery } from "./MarketDiscovery";
import { SuburbCohortComparison } from "./SuburbCohortComparison";
import { SuburbHeatmap } from "./SuburbHeatmap";
import { useAnalytics } from "./useAnalytics";

export default function SalesExplorer() {
  const search = useSearchParams().toString();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const catalogue = useAnalytics("/api/analytics/suburbs", suburbsResponse);
  const suburbs = useMemo(() => catalogue.data?.data ?? [], [catalogue.data]);
  const state = useMemo(() => readExplorerUrl(params, suburbs), [params, suburbs]);
  const { view, suburb, compare } = state;
  const anchor = suburbs.find(item => item.suburb_key === suburb);
  const compared = suburbs.find(item => item.suburb_key === compare);
  const comparisonChoices = useMemo(() => suburbs.filter(item => item.suburb_key !== suburb), [suburbs, suburb]);
  const range = datesFor(state.months, new Date(), state.calendar);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const previousView = useRef(view);

  useEffect(() => {
    if (!catalogue.data) return;
    const canonical = writeExplorerUrl(params, state);
    if (canonical !== location.pathname + location.search) history.replaceState(null, "", canonical + location.hash);
  }, [catalogue.data, params, state]);

  useEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    viewHeading.current?.focus();
  }, [view]);

  function update(change: Partial<ExplorerState>) {
    const currentParams = new URLSearchParams(location.search);
    const current = readExplorerUrl(currentParams, suburbs);
    const href = writeExplorerUrl(currentParams, { ...current, ...change });
    if (catalogue.data === null) {
      // A catalogue failure must not destroy suburb keys in a rolling link.
      const pending = new URL(href, location.origin);
      for (const key of ["suburb", "compare"]) {
        for (const value of currentParams.getAll(key)) pending.searchParams.append(key, value);
      }
      if (pending.pathname + pending.search !== location.pathname + location.search) history.pushState(null, "", pending.pathname + pending.search);
    } else if (href !== location.pathname + location.search) {
      history.pushState(null, "", href);
    }
  }

  function chooseComparison(key: string) {
    if (!anchor || !comparisonChoices.some(item => item.suburb_key === key)) return;
    update({ compare: key, view: "explore" });
  }

  return <section className="explorer" aria-label="Perth house sales">
    <nav className="analysis-nav" aria-label="Analysis views">
      {views.map(option => <button key={option.key} type="button" aria-current={option.key === view ? "page" : undefined}
        onClick={() => update({ view: option.key })}>{option.label}</button>)}
    </nav>

    {view !== "market" && <div className="dashboard-toolbar">
      <div className="suburb-selection">
        <SuburbPicker label="Anchor" suburbs={suburbs} selected={anchor} onSelect={item => update({ suburb: item.suburb_key })} />
        {view === "explore" && <div className="comparison-selection">
          <SuburbPicker label="Compare" suburbs={comparisonChoices} selected={compared} onSelect={item => chooseComparison(item.suburb_key)} />
          {compared && <button className="remove-comparison" type="button" aria-label="Remove comparison suburb" onClick={() => update({ compare: null })}>×</button>}
        </div>}
      </div>
      <div className="toolbar-filters">
        <fieldset className="filter-group"><legend>Window</legend><div className="segmented" aria-label="Calendar-month window">
          {periods.map(months => <button key={months} type="button" aria-pressed={state.months === months} onClick={() => update({ months })}>{months}m</button>)}
        </div></fieldset>
        <label className="calendar-filter">Calendar months
          <select value={state.calendar} onChange={event => update({ calendar: event.target.value === "complete" ? "complete" : "current" })}>
            <option value="current">Include current month</option>
            <option value="complete">Complete months</option>
          </select>
        </label>
        <fieldset className="filter-group"><legend>Bedrooms</legend><div className="segmented" aria-label="Bedroom filter">
          {bedrooms.map(value => <button key={value} type="button" aria-pressed={state.bedrooms === value} onClick={() => update({ bedrooms: value })}>{value === "all" ? "All" : value}</button>)}
        </div></fieldset>
      </div>
    </div>}

    {catalogue.failed && view !== "market" && <div className="service-error" role="alert">
      <span>Suburb search is temporarily unavailable.</span><button type="button" onClick={catalogue.retry}>Retry suburb search</button>
    </div>}
    {catalogue.data && !suburbs.length && view !== "market" && <p role="status">No suburb observations are available.</p>}

    {view === "explore" && <ExploreAnalysis anchor={anchor} compared={compared} range={range} state={state}
      headingRef={viewHeading} onBedroom={bedrooms => update({ bedrooms })} catalogueLoading={catalogue.loading} />}
    {view === "discover" && <DiscoverAnalysis anchor={anchor} range={range} state={state} headingRef={viewHeading} onCompare={chooseComparison} />}
    {view === "market" && <div className="market-view">
      <h1 ref={viewHeading} tabIndex={-1}>Perth market</h1>
      <SuburbHeatmap suburbs={suburbs} anchorKey={suburb}
        onExplore={key => update({ suburb: key, view: "explore" })} onCompare={chooseComparison} />
      <AnnualMarketAppreciation />
    </div>}
  </section>;
}

function DiscoverAnalysis({ anchor, range, state, headingRef, onCompare }: {
  anchor: Suburb | undefined;
  range: DateRange;
  state: ExplorerState;
  headingRef: React.Ref<HTMLHeadingElement>;
  onCompare: (key: string) => void;
}) {
  const [basis, setBasis] = useState<CohortBasis>("combined");
  const [advanced, setAdvanced] = useState(false);
  const query = new URLSearchParams(range);
  query.set("months", String(state.months));
  if (state.bedrooms !== "all") query.set("bedrooms", state.bedrooms);
  const request = useAnalytics(anchor ? `/api/analytics/suburb-cohorts?${query}` : null, cohortsResponse);
  const rows = request.data?.data;
  const anchorKey = anchor?.suburb_key ?? null;
  const cohort = useMemo(() => rows && advanced ? suburbCohorts(rows, anchorKey) : null, [rows, anchorKey, advanced]);
  return <div className="discover-view">
    <h1 ref={headingRef} tabIndex={-1}>Discover suburbs</h1>
    {anchor && <>
      <div className="segmented discovery-mode" role="group" aria-label="Discovery method">
        <button type="button" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>Affordability and change</button>
        <button type="button" aria-pressed={advanced} onClick={() => setAdvanced(true)}>Advanced matching</button>
      </div>
      {advanced ? <SuburbCohortComparison cohort={cohort} anchorLabel={suburbName(anchor.suburb)} basis={basis} comparisonKey={state.compare}
        error={request.failed ? "Cohort peers are temporarily unavailable." : null}
        onBasisChange={setBasis} onCompare={onCompare} onRetry={request.retry} />
        : rows ? <MarketDiscovery rows={rows} anchorKey={anchor.suburb_key} comparisonKey={state.compare} onCompare={onCompare} />
          : request.failed ? <div className="service-error" role="alert"><span>Market discovery is temporarily unavailable.</span>
            <button type="button" onClick={request.retry}>Retry</button></div>
          : <p role="status">Loading market discovery…</p>}
    </>}
  </div>;
}

function SuburbPicker({ label, suburbs, selected, onSelect }: {
  label: "Anchor" | "Compare";
  suburbs: Suburb[];
  selected: Suburb | undefined;
  onSelect: (suburb: Suburb) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const details = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    return (search ? suburbs.filter(suburb => `${suburb.suburb} ${suburb.canonical_postcode}`.toLowerCase().includes(search))
      : suburbs.toSorted((a, b) => Number(b.sale_count) - Number(a.sale_count))).slice(0, 10);
  }, [suburbs, query]);
  const name = label === "Compare" ? "Search comparison suburb or postcode" : "Search suburb or postcode";
  const selectedLabel = selected ? suburbName(selected.suburb) : "Choose suburb";
  const inputId = `${label.toLowerCase()}-suburb-search`;
  const listId = `${inputId}-options`;

  function close() {
    if (details.current) {
      details.current.open = false;
      details.current.querySelector("summary")?.focus();
    }
  }

  function choose(suburb: Suburb) {
    onSelect(suburb);
    setQuery("");
    close();
  }

  function onInputKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && matches.length) {
      event.preventDefault();
      choose(matches[active] ?? matches[0]);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(active + 1, matches.length - 1) : active <= 0 ? matches.length - 1 : active - 1;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    }
  }

  return <details className="suburb-picker" ref={details}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onToggle={event => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      setActive(-1);
      if (expanded) input.current?.focus();
    }}>
    <summary className="picker-trigger" aria-label={`${label === "Anchor" ? "Anchor suburb" : label}: ${selectedLabel}`}>
      <span>{label}</span><strong>{selectedLabel}</strong><span aria-hidden="true">⌄</span>
    </summary>
    <div className="picker-panel">
      <label className="sr-only" htmlFor={inputId}>{name}</label>
      <input id={inputId} ref={input} type="search" role="combobox" aria-expanded={open} aria-controls={listId}
        aria-autocomplete="list" aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setActive(-1); }}
        onKeyDown={onInputKey} placeholder="Suburb or postcode" autoComplete="off" />
      <div id={listId} className="picker-results" ref={list} role="listbox" aria-label={name}>
        {matches.map((suburb, index) => <button type="button" role="option" tabIndex={-1} id={`${listId}-${index}`}
          key={suburb.suburb_key} data-active={index === active} aria-selected={selected?.suburb_key === suburb.suburb_key}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(suburb)}>
          <strong>{suburbName(suburb.suburb)}</strong><span>{suburb.canonical_postcode}</span>
        </button>)}
      </div>
      {!matches.length && <p className="picker-empty" role="status">No matching suburb</p>}
    </div>
  </details>;
}
