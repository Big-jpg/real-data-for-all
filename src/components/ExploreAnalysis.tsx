"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { insightsResponse, peersResponse, salesResponse, type PeerRow } from "@/lib/analytics-response";
import type { ExplorerState } from "@/lib/explorer-url";
import {
  asNumber, compactMoney, displayMoney, lowPriceSample, monthLabel, monthlyDisclosureLabel, monthlySalesLabel, monthlySeries,
  number, periodLabel, salesCsv, suburbName, variance, type BedroomFilter, type DateRange,
  type Insights, type MarketSeries, type MonthlyDatum, type SnapshotTheme, type Suburb,
} from "@/lib/market-view";
import { BedroomChart, MonthlyCharts, PeriodComparison } from "./MarketCharts";
import { useAnalytics } from "./useAnalytics";

const snapshotBackground: Record<SnapshotTheme, string> = {
  warm: "#f8efea", corporate: "#eef4fb", excel: "#eef8f0", presentation: "#fff2e8",
};

function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function scopeQuery(suburb: Suburb | undefined, range: DateRange, state: ExplorerState) {
  const query = new URLSearchParams(range);
  if (suburb) query.set("suburb_key", suburb.suburb_key);
  if (state.bedrooms !== "all") query.set("bedrooms", state.bedrooms);
  return query;
}

function useSuburbAnalysis(suburb: Suburb | undefined, range: DateRange, state: ExplorerState) {
  const scope = scopeQuery(suburb, range, state);
  scope.set("months", String(state.months));
  const sales = useAnalytics(suburb ? `/api/analytics/suburb-sales?${scope}` : null, salesResponse);
  const insights = useAnalytics(suburb ? `/api/analytics/suburb-insights?${scope}` : null, insightsResponse);
  const key = suburb?.suburb_key;
  const label = suburb ? suburbName(suburb.suburb) : "";
  const { from, to } = range;
  const monthly = useMemo(() => key && sales.data ? monthlySeries([
    { key, label, rows: sales.data.data, insights: null },
  ], { from, to })[0] : null, [key, label, sales.data, from, to]);
  const distribution = useMemo<MarketSeries | null>(() => key && insights.data ? {
    key, label, months: [], rolling: insights.data.rolling, bedrooms: insights.data.bedrooms,
  } : null, [key, label, insights.data]);
  if (!suburb) return null;
  return { key: suburb.suburb_key, label, sales, insights, monthly, distribution };
}

function RequestError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return <div className="service-error" role="alert"><span>{title} temporarily unavailable.</span>
    <button type="button" aria-label={`Retry ${title}`} onClick={onRetry}>Retry</button>
  </div>;
}

export function ExploreAnalysis({ anchor, compared, range, state, headingRef, onBedroom, catalogueLoading }: {
  anchor: Suburb | undefined;
  compared: Suburb | undefined;
  range: DateRange;
  state: ExplorerState;
  headingRef: Ref<HTMLHeadingElement>;
  onBedroom: (bedroom: BedroomFilter) => void;
  catalogueLoading: boolean;
}) {
  const primary = useSuburbAnalysis(anchor, range, state);
  const comparison = useSuburbAnalysis(compared, range, state);
  const peers = useAnalytics(anchor ? `/api/analytics/postcode-peers?${scopeQuery(anchor, range, state)}` : null, peersResponse);
  const requests = [primary, comparison].filter(item => item !== null);
  const salesLoading = catalogueLoading || requests.some(item => item.sales.loading);
  const insightsLoading = catalogueLoading || requests.some(item => item.insights.loading);
  const busy = salesLoading || insightsLoading;
  const partial = requests.some(item => item.sales.failed || item.insights.failed);
  const sales = requests.filter(item => item.sales.data !== null);
  const primaryMonthly = primary?.monthly;
  const comparedMonthly = comparison?.monthly;
  const monthly = useMemo(() => [primaryMonthly, comparedMonthly].filter(item => item != null), [primaryMonthly, comparedMonthly]);
  const primaryInsights = primary?.distribution;
  const comparedInsights = comparison?.distribution;
  const insights = useMemo(() => [primaryInsights, comparedInsights].filter(item => item != null), [primaryInsights, comparedInsights]);

  const [showAverage, setShowAverage] = useState(false);
  const [showRange, setShowRange] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const indexedPrice = Boolean(compared) && indexed;
  const context = `${anchor?.suburb_key}:${compared?.suburb_key}:${range.from}:${range.to}:${state.bedrooms}`;
  const [hovered, setHovered] = useState<{ context: string; month: string } | null>(null);
  const [pinned, setPinned] = useState<{ context: string; month: string } | null>(null);
  const pinnedMonth = pinned?.context === context ? pinned.month : null;
  const activeMonth = pinnedMonth ?? (hovered?.context === context ? hovered.month : null) ?? monthly[0]?.months.at(-1)?.month ?? null;
  const focusMonth = useCallback((month: string | null) => setHovered(month ? { context, month } : null), [context]);
  const pinMonth = useCallback((month: string) => {
    setPinned(previous => previous?.context === context && previous.month === month ? null : { context, month });
  }, [context]);

  const [theme, setTheme] = useState<SnapshotTheme>("warm");
  const [exportStatus, setExportStatus] = useState<{ context: string; message: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const snapshotRef = useRef<HTMLDivElement>(null);
  const exportVersion = useRef(0);
  useLayoutEffect(() => {
    exportVersion.current++;
  }, [activeMonth, busy, context, partial, peers.data, showAverage, showRange, indexedPrice, theme]);

  const rows = sales.flatMap(item => item.sales.data?.data ?? []);
  const canExportImage = !busy && requests.some(item => item.sales.data || item.insights.data);
  const canExportCsv = !salesLoading && rows.length > 0;
  const selectedLabel = primary?.label ?? "House sales";
  const comparisonLabel = comparison?.label;
  const imageKeys = requests.filter(item => item.sales.data || item.insights.data).map(item => item.key).join("-vs-");
  const title = comparisonLabel ? `${selectedLabel} vs ${comparisonLabel}` : selectedLabel;
  const contextLabel = `${periodLabel(range)} · ${state.bedrooms === "all" ? "All bedrooms" : `${state.bedrooms} bedrooms`}`;

  function downloadCsv() {
    if (!canExportCsv) return;
    const keys = sales.filter(item => item.sales.data?.data.length).map(item => item.key).join("-vs-");
    saveFile(new Blob([salesCsv(rows)], { type: "text/csv;charset=utf-8" }),
      `${keys}-${range.from}-${range.to}-${state.bedrooms}-bed-sales.csv`);
  }

  async function exportSnapshot(copy: boolean) {
    if (!snapshotRef.current || !canExportImage || exporting) return;
    const version = exportVersion.current;
    function status(message: string) { setExportStatus({ context, message }); }
    function snapshot() {
      if (!snapshotRef.current || version !== exportVersion.current) throw new Error("View changed");
      return snapshotRef.current;
    }

    setExporting(true);
    status("Preparing image…");
    try {
      await document.fonts?.ready;
      const { toBlob } = await import("html-to-image");
      const blob = await toBlob(snapshot(), {
        backgroundColor: snapshotBackground[theme], cacheBust: true, pixelRatio: 2,
        filter: node => !(node instanceof HTMLElement && node.matches(".service-error, [data-skip-export]")),
      });
      snapshot();
      if (!blob) throw new Error("Snapshot unavailable");
      if (copy && navigator.clipboard?.write && "ClipboardItem" in window) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          status("Image copied.");
          return;
        } catch { snapshot(); }
      }
      saveFile(blob, `${imageKeys}-${range.from}-${range.to}-${theme}.png`);
      status(copy ? "Image downloaded because clipboard access was unavailable." : "Image downloaded.");
    } catch {
      status(version !== exportVersion.current ? "View changed. Export again." : "Image export failed.");
    } finally {
      setExporting(false);
    }
  }

  return <div className="explore-view">
    <details className="export-menu"><summary>Export <span aria-hidden="true">↗</span></summary><div className="export-panel">
      <label htmlFor="snapshot-style">Image style</label>
      <select id="snapshot-style" value={theme} onChange={event => setTheme(event.target.value as SnapshotTheme)}>
        <option value="warm">Warm</option><option value="corporate">Blue</option><option value="excel">Green</option><option value="presentation">Orange</option>
      </select>
      <button type="button" disabled={!canExportImage || exporting} onClick={() => void exportSnapshot(true)}>Copy image</button>
      <button type="button" disabled={!canExportImage || exporting} onClick={() => void exportSnapshot(false)}>Download PNG</button>
      <button type="button" disabled={!canExportCsv} onClick={downloadCsv}>Download CSV</button>
      <span role="status">{exportStatus?.context === context && exportStatus.message}</span>
    </div></details>
    <div className="dashboard-snapshot" data-snapshot-theme={theme} ref={snapshotRef} aria-busy={busy}>
      <header className="dashboard-title">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>{title}<span>{anchor?.canonical_postcode}{compared && ` / ${compared.canonical_postcode}`}</span></h1>
          <div className="context-chips">
            <span>{periodLabel(range)}</span><span>{state.bedrooms === "all" ? "All bedrooms" : `${state.bedrooms} bedrooms`}</span>
            <span>{state.calendar === "current" ? "Includes current month to date" : "Complete calendar months"}</span>
            <details className="coverage-info"><summary>Coverage ⓘ</summary><span>Recorded observations. Coverage varies by suburb and period, including complete calendar months. Prices use disclosed amounts.</span></details>
          </div>
        </div>
        <span className="update-status" role="status">{busy ? "Loading…" : partial ? "Some results unavailable" : comparisonLabel ? "Comparing 2 suburbs" : `${number.format(Number(primary?.insights.data?.summary.sale_count ?? 0))} recorded sales`}</span>
      </header>

      {requests.length > 0 && <SummaryMetrics series={requests.map(item => ({ key: item.key, label: item.label, insights: item.insights.data }))} />}
      {requests.filter(item => item.sales.failed).map(item => <RequestError key={item.key}
        title={`${item.label} monthly sales`} onRetry={item.sales.retry} />)}
      {(monthly.length > 0 || salesLoading) && <>
        <div className="chart-controls">
          {compared && <div className="segmented" role="group" aria-label="Price scale">
            <button type="button" aria-pressed={!indexedPrice} onClick={() => setIndexed(false)}>AUD</button>
            <button type="button" aria-pressed={indexedPrice} onClick={() => setIndexed(true)}>Indexed</button>
          </div>}
          {!indexedPrice && <>
            <label><input type="checkbox" checked={showAverage}
              onChange={event => setShowAverage(event.target.checked)} /> Average price</label>
            <label><input type="checkbox" checked={showRange}
              onChange={event => setShowRange(event.target.checked)} /> Observed price range</label>
          </>}
          <span>{pinnedMonth ? "Month pinned" : "Select a month"}</span>
        </div>
        <MonthlyCharts series={monthly} loading={salesLoading && monthly.length === 0}
          showAverage={!indexedPrice && showAverage} showRange={!indexedPrice && showRange} indexed={indexedPrice}
          activeMonth={activeMonth} onMonthFocus={focusMonth} onMonthSelect={pinMonth} />
        <div className="month-readouts">{monthly.map(item => <MonthReadout key={item.key} label={requests.length > 1 ? item.label : undefined}
          month={item.months.find(row => row.month === activeMonth) ?? null} pinned={Boolean(pinnedMonth)} onClear={() => setPinned(null)} />)}</div>
      </>}

      {requests.filter(item => item.insights.failed).map(item => <RequestError key={item.key}
        title={`${item.label} suburb insights`} onRetry={item.insights.retry} />)}
      {(insights.length > 0 || insightsLoading) && <div className="secondary-grid">
        <PeriodComparison series={insights} loading={insightsLoading && !insights.length} />
        <BedroomChart series={insights} activeBedroom={state.bedrooms} loading={insightsLoading && !insights.length} onSelect={onBedroom} />
      </div>}
      {anchor && <>
        {peers.failed && <RequestError title="Postcode peer analytics" onRetry={peers.retry} />}
        {!peers.failed && <PostcodePeerComparison data={peers.data?.data ?? null} selectedKey={anchor.suburb_key}
          postcode={anchor.canonical_postcode} loading={peers.loading} />}
      </>}
      {insights.length > 0 && <LandCharacteristics series={requests.flatMap(item => item.insights.data
        ? [{ key: item.key, label: item.label, summary: item.insights.data.summary }] : [])} />}
      {monthly.length > 0 && <MonthlyTable series={monthly} activeMonth={activeMonth} pinnedMonth={pinnedMonth} onSelect={pinMonth} />}
      {anchor && <footer className="dashboard-credit"><strong>Perth House Data</strong><span>{title} · {contextLabel}</span>
        <span>Recorded House observations · perthousedata.com</span></footer>}
    </div>
  </div>;
}

function LandCharacteristics({ series }: { series: { key: string; label: string; summary: Insights["summary"] }[] }) {
  return <details className="data-table land-characteristics">
    <summary>Land characteristics</summary>
    <div className="table-scroll"><table>
      <thead><tr><th scope="col">Suburb</th><th scope="col">Median lot size</th>
        <th scope="col">Price–land correlation</th><th scope="col">Correlation sample</th></tr></thead>
      <tbody>{series.map(({ key, label, summary }) => {
        const size = asNumber(summary.median_land_size_sqm);
        const correlation = asNumber(summary.land_price_correlation);
        return <tr key={key}><th scope="row">{label}</th>
          <td>{size === null ? "—" : `${number.format(size)} m²`}</td>
          <td>{correlation === null ? "—" : correlation.toFixed(2)}</td>
          <td>{number.format(Number(summary.land_sample))}</td></tr>;
      })}</tbody>
    </table></div>
    <p className="chart-method">Median lot size uses observations with lots from 50 to 10,000 m². The correlation also requires a disclosed price from $50,000 to $20 million. It measures the association between lot size and price in that sample.</p>
  </details>;
}

function MonthlyTable({ series, activeMonth, pinnedMonth, onSelect }: {
  series: MarketSeries[]; activeMonth: string | null; pinnedMonth: string | null; onSelect: (value: string) => void;
}) {
  const months = series[0].months;
  const comparing = series.length > 1;
  return <details className="data-table monthly-data">
    <summary>Monthly data <span>{months.length} months{comparing && " · 2 suburbs"}</span></summary>
    <div className="table-scroll"><table>
      <caption className="sr-only">Monthly recorded sale observations for {series.map(item => item.label).join(" and ")}</caption>
      <thead><tr><th scope="col">Month</th>{comparing && <th scope="col">Suburb</th>}
        <th scope="col">Recorded sales</th><th scope="col">Disclosed prices</th><th scope="col">Median</th>
        <th scope="col">Average</th><th scope="col">Minimum</th><th scope="col">Maximum</th></tr></thead>
      <tbody>{months.flatMap((_, index) => series.map(item => ({ item, row: item.months[index] }))).map(({ item, row }) =>
        <tr key={`${item.key}-${row.month}`} data-active={row.month === activeMonth}>
          <th scope="row"><button type="button" aria-pressed={pinnedMonth === row.month} onClick={() => onSelect(row.month)}>{row.label}</button></th>
          {comparing && <td>{item.label}</td>}
          <td>{row.observed ? monthlySalesLabel(row) : "No recorded observations"}</td><td>{monthlyDisclosureLabel(row)}</td>
          <td>{displayMoney(row.median)}{lowPriceSample(row) && <small>Small sample</small>}</td>
          <td>{displayMoney(row.average)}</td><td>{displayMoney(row.minimum)}</td><td>{displayMoney(row.maximum)}</td>
        </tr>)}</tbody>
    </table></div>
  </details>;
}

const metricLabels = ["Median price", "Average price", "Recorded sales", "Price disclosure rate"] as const;

function SummaryMetrics({ series }: { series: { key: string; label: string; insights: Insights | null }[] }) {
  const results = series.map(({ key, label, insights }) => {
    const summary = insights?.summary;
    const rolling = insights?.rolling;
    const sales = asNumber(summary?.sale_count ?? null);
    const priced = asNumber(summary?.priced_sales ?? null);
    const disclosure = sales && priced !== null ? `${(100 * priced / sales).toFixed(0)}%` : "—";
    return {
      key, label,
      values: [displayMoney(summary?.median_price_aud ?? null), displayMoney(summary?.average_price_aud ?? null),
        sales === null ? "—" : number.format(sales), disclosure],
      captions: [deltaText(variance(rolling?.current_median_price_aud ?? null, rolling?.prior_median_price_aud ?? null)),
        priced === null ? "" : `${number.format(priced)} disclosed prices`,
        deltaText(variance(rolling?.current_sale_count ?? null, rolling?.prior_sale_count ?? null)),
        sales === null || priced === null ? "" : `${number.format(priced)} / ${number.format(sales)} priced`],
    };
  });
  return <div className="suburb-metrics"><div className="metric-grid" aria-label="Suburb summary">
    {metricLabels.map((metric, index) => <article className="metric-card" key={metric}>
      <h2 className="metric-label">{metric}</h2>
      {results.map(({ key, label, values, captions }) => <div className="metric-series" key={key}>
        {results.length > 1 && <span className="metric-series-label">{label}</span>}
        <strong className="metric-value">{values[index]}</strong>
        {captions[index] && <span className="metric-caption">{captions[index]}</span>}
      </div>)}
    </article>)}
  </div></div>;
}

function deltaText(value: number | null) {
  return value === null ? "" : `${value > 0 ? "+" : ""}${value.toFixed(1)}% vs previous period`;
}

function PostcodePeerComparison({ data, selectedKey, postcode, loading }: { data: PeerRow[] | null; selectedKey: string; postcode: string; loading: boolean }) {
  const selected = data?.find(row => row.suburb_key === selectedKey) ?? null;
  const countBounds = data?.length ? [
    Math.min(...data.map(row => Number(row.sale_count))),
    Math.max(...data.map(row => Number(row.sale_count))),
  ] as const : null;
  const priceBounds = data?.flatMap(row => [row.minimum_price_aud, row.maximum_price_aud])
    .filter((value): value is number | string => value != null)
    .map(Number) ?? [];
  const typicalBounds = data?.flatMap(row => [row.p10_price_aud, row.p90_price_aud])
    .filter((value): value is number | string => value != null)
    .map(Number) ?? [];
  const priceRange = (values: number[]) => values.length ? `${displayMoney(Math.min(...values))} – ${displayMoney(Math.max(...values))}` : "—";
  const percentile = (value: number | string | null) => value == null ? "—" : `P${Math.round(Number(value))}`;
  const selectedSummary = selected
    ? `${number.format(Number(selected.sale_count))} sales · ${data && data.length > 1 ? `${percentile(selected.sale_count_percentile)} by sales` : "no peer areas"}`
    : "Selected suburb peer analysis";

  return <details className="data-table peer-comparison" aria-busy={loading}>
    <summary><span>Postcode peer comparison · {postcode}</span><span>{loading ? "Loading…" : `${data?.length ?? 0} areas · ${selectedSummary}`}</span></summary>
    {loading ? <p className="peer-note">Calculating peer distributions for the selected period and bedroom filter…</p> : data?.length ? <>
      <p className="peer-note">Postcode-level comparison of recorded house sales for the selected filters, including the selected suburb. Percentiles describe relative position within this group, not a forecast.</p>
      <div className="peer-range-grid">
        <div><span>Sales per suburb</span><strong>{countBounds ? `${number.format(countBounds[0])} – ${number.format(countBounds[1])}` : "—"}</strong></div>
        <div><span>Observed price bounds</span><strong>{priceRange(priceBounds)}</strong></div>
        <div><span>Combined 10th–90th price span</span><strong>{priceRange(typicalBounds)}</strong></div>
        <div><span>Selected suburb · median</span><strong>{selected ? displayMoney(selected.median_price_aud) : "—"}</strong></div>
      </div>
      <PostcodeRanges data={data} selectedKey={selectedKey} />
      <div className="table-scroll"><table>
        <caption className="sr-only">Suburb sales and price distributions in postcode {postcode}</caption>
        <thead><tr><th scope="col">Suburb</th><th scope="col">Sales</th><th scope="col">Price disclosure rate</th><th scope="col">Median</th><th scope="col">Average</th><th scope="col">Observed range</th><th scope="col">P10</th><th scope="col">P90</th><th scope="col">Sales percentile</th><th scope="col">Median percentile</th></tr></thead>
        <tbody>{data.map(row => {
          const sales = Number(row.sale_count);
          const priced = Number(row.priced_sales);
          const coverage = sales ? `${Math.round(priced / sales * 100)}%` : "—";
          return <tr key={row.suburb_key} data-active={row.suburb_key === selectedKey}>
            <th scope="row">{suburbName(row.suburb)}</th>
            <td>{number.format(sales)}</td>
            <td>{coverage}</td>
            <td>{displayMoney(row.median_price_aud)}</td>
            <td>{displayMoney(row.average_price_aud)}</td>
            <td>{priceRange([row.minimum_price_aud, row.maximum_price_aud].filter((value): value is number | string => value != null).map(Number))}</td>
            <td>{displayMoney(row.p10_price_aud)}</td><td>{displayMoney(row.p90_price_aud)}</td>
            <td>{percentile(row.sale_count_percentile)}</td>
            <td>{percentile(row.median_price_percentile)}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </> : <p className="peer-note">No peer sales are available for these filters.</p>}
  </details>;
}

function PostcodeRanges({ data, selectedKey }: { data: PeerRow[]; selectedKey: string }) {
  const ranges = data.flatMap(row => {
    const min = asNumber(row.minimum_price_aud), max = asNumber(row.maximum_price_aud);
    const p10 = asNumber(row.p10_price_aud), p90 = asNumber(row.p90_price_aud), median = asNumber(row.median_price_aud);
    return min === null || max === null || p10 === null || p90 === null || median === null
      ? [] : [{ key: row.suburb_key, label: suburbName(row.suburb), min, max, p10, p90, median }];
  });
  if (!ranges.length) return null;
  const minimum = Math.min(...ranges.map(row => row.min));
  const maximum = Math.max(...ranges.map(row => row.max));
  const padding = Math.max((maximum - minimum) * 0.03, 1);
  const start = Math.max(0, minimum - padding);
  const end = maximum + padding;
  const position = (value: number) => (value - start) / (end - start) * 100;

  return <figure className="postcode-ranges" aria-hidden="true">
    <figcaption>Observed price ranges (AUD). The heavy line spans P10 to P90. The dot marks the median.</figcaption>
    <div className="postcode-range-axis"><span>{compactMoney.format(minimum)}</span><span>{compactMoney.format(maximum)}</span></div>
    {ranges.map(row => <div className="postcode-range-row" key={row.key} data-active={row.key === selectedKey}>
      <span>{row.label}</span>
      <div className="postcode-range-track">
        <i className="postcode-range-full" style={{ left: `${position(row.min)}%`, width: `${position(row.max) - position(row.min)}%` }} />
        <i className="postcode-range-core" style={{ left: `${position(row.p10)}%`, width: `${position(row.p90) - position(row.p10)}%` }} />
        <i className="postcode-range-median" style={{ left: `${position(row.median)}%` }} />
      </div>
    </div>)}
  </figure>;
}

function MonthReadout({ month, label, pinned, onClear }: { month: MonthlyDatum | null; label?: string; pinned: boolean; onClear: () => void }) {
  return <div className="month-readout" aria-label={label ? `${label} selected month details` : "Selected month details"}>
    <strong>{label && <span>{label} · </span>}{month ? monthLabel(month.month) : "Month details"}</strong>
    <dl>
      <div><dt>Recorded sales</dt><dd>{monthlySalesLabel(month)}</dd></div>
      <div><dt>Disclosed prices</dt><dd>{monthlyDisclosureLabel(month)}</dd></div>
      <div><dt>Median</dt><dd>{displayMoney(month?.median ?? null)}</dd></div>
      <div><dt>Average</dt><dd>{displayMoney(month?.average ?? null)}</dd></div>
      <div><dt>Price range</dt><dd>{month?.minimum == null ? "—" : `${displayMoney(month.minimum)} – ${displayMoney(month.maximum)}`}</dd></div>
    </dl>
    {lowPriceSample(month) && <span className="month-empty">Small price sample</span>}
    {pinned && <button type="button" onClick={onClear}>Clear selection</button>}
    {month && !month.observed && <span className="month-empty">No recorded observations</span>}
  </div>;
}

