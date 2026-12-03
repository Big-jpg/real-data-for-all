"use client";

import { useMemo, useState } from "react";
import { dot, ruleY } from "@tanstack/charts";
import { Chart, type ChartDefinition } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { compactMoney, displayMoney, minimumPricedSales, number, suburbName } from "@/lib/market-view";
import { marketMovement, type CohortRow, type MarketMovement } from "@/lib/suburb-cohorts";

const percent = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1, signDisplay: "exceptZero" });

export function MarketDiscovery({ rows, anchorKey, comparisonKey, onCompare }: {
  rows: CohortRow[];
  anchorKey: string;
  comparisonKey: string | null;
  onCompare: (key: string) => void;
}) {
  const [maximum, setMaximum] = useState("");
  const [minimumChange, setMinimumChange] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const movement = useMemo(() => marketMovement(rows), [rows]);
  const anchor = movement.find(row => row.key === anchorKey);
  const maxPrice = maximum === "" ? Infinity : Number(maximum);
  const minChange = minimumChange === "" ? -Infinity : Number(minimumChange);
  const candidates = useMemo(() => movement.filter(row => row.key !== anchorKey &&
    row.median <= maxPrice && row.change >= minChange), [movement, anchorKey, maxPrice, minChange]);

  const chart = useMemo<ChartDefinition<MarketMovement, number, number>>(() => {
    const plotted = anchor ? [...candidates, anchor] : candidates;
    const prices = plotted.map(row => row.median);
    const changes = plotted.map(row => row.change);
    const lowerPrice = prices.length ? Math.min(...prices) : 0;
    const upperPrice = Math.max(1, ...prices);
    const pricePadding = Math.max((upperPrice - lowerPrice) * 0.08, upperPrice * 0.04);
    const minimumChange = Math.min(0, ...changes);
    const maximumChange = Math.max(0, ...changes);
    const changePadding = Math.max(2, (maximumChange - minimumChange) * 0.1);
    const maxSales = Math.max(1, ...movement.map(row => row.sales));
    const radius = (row: MarketMovement) => Math.sqrt(9 + 160 * row.sales / maxSales);
    return {
      marks: [
        ruleY([0], { stroke: "var(--muted)", strokeDasharray: "4 4" }),
        dot(candidates, { id: "Candidate suburbs", x: "median", y: "change", key: "key", r: radius,
          fill: "var(--secondary)", fillOpacity: 0.7, stroke: "var(--ink)", strokeOpacity: 0.35 }),
        ...(anchor ? [dot([anchor], { id: "Anchor suburb", x: "median", y: "change", key: "key", r: radius,
          fill: "var(--accent)", stroke: "var(--ink)", strokeWidth: 2 })] : []),
      ],
      keyboard: true, motion: false, svgAnimation: false,
      margin: { left: 56, right: 24, top: 20, bottom: 36 },
      scales: {
        x: { scale: scaleLinear().domain([Math.max(0, lowerPrice - pricePadding), upperPrice + pricePadding]),
          grid: true, axis: { ticks: { count: 4, format: value => compactMoney.format(value) } } },
        y: { scale: scaleLinear().domain([minimumChange - changePadding, maximumChange + changePadding]),
          grid: true, axis: { ticks: { count: 5, format: value => `${percent.format(value)}%` } } },
      },
      tooltip: { use: tooltip, motion: false, className: "market-tooltip", content: points => {
        const row = points[0]?.datum;
        return { title: row ? suburbName(row.suburb) : undefined, rows: row ? [
          { label: "Median price", value: displayMoney(row.median) },
          { label: "Median-price change", value: `${percent.format(row.change)}%` },
          { label: "Recorded sales", value: number.format(row.sales) },
          { label: "Disclosed prices · current / prior", value: `${number.format(row.priced)} / ${number.format(row.priorPriced)}` },
        ] : [] };
      } },
    };
  }, [anchor, candidates, movement]);
  const ordered = anchor ? [...candidates, anchor].sort((a, b) => a.median - b.median || a.key.localeCompare(b.key)) : candidates;

  return <section className="discovery-market" aria-labelledby="market-discovery-title">
    <header><h2 id="market-discovery-title">Affordability and price movement</h2>
      <p>Each period requires at least {minimumPricedSales} disclosed prices. Changes in the mix of houses sold can move the median. Repeat-sales appreciation is available in Perth market.</p>
    </header>
    <div className="discovery-filters">
      <label>Maximum median price (AUD)<input type="number" min="0" inputMode="numeric"
        value={maximum} onChange={event => setMaximum(event.target.value)} /></label>
      <label>Minimum median-price change (%)<input type="number" step="any" inputMode="decimal"
        value={minimumChange} onChange={event => setMinimumChange(event.target.value)} /></label>
      <p role="status">{number.format(candidates.length)} {candidates.length === 1 ? "candidate" : "candidates"}</p>
    </div>
    {ordered.length > 0 && <figure>
      <figcaption>Median price (horizontal) and median-price change (vertical). Bubble area reflects recorded sales. {anchor ? "The outlined rose point is the anchor." : "The anchor has insufficient price observations."}</figcaption>
      <Chart definition={chart} className="chart-host" height={310}
        ariaLabel="Suburb median price and change since the preceding window" ariaDescription="Horizontal position is price in Australian dollars. Vertical position is percentage change. Press Enter to highlight a row in the results table."
        onSelect={point => setSelected(point?.datum.key ?? null)} />
    </figure>}
    {candidates.length === 0 && <p className="discovery-empty">{movement.length === 0
      ? "No suburbs have sufficient disclosed prices in both periods."
      : "No candidates match these filters."}</p>}
    {ordered.length > 0 && <div className="table-scroll">
      <table>
        <caption className="sr-only">Suburbs ordered by median price</caption>
        <thead><tr><th scope="col">Suburb</th><th scope="col">Median</th><th scope="col">Change</th>
          <th scope="col">Recorded sales</th><th scope="col">Disclosures current / prior</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
        <tbody>{ordered.map(row => <tr key={row.key} data-active={row.key === selected || row.key === comparisonKey}>
          <th scope="row">{suburbName(row.suburb)} <small>{row.postcode}{row.key === anchorKey && " · Anchor"}</small></th>
          <td>{displayMoney(row.median)}</td><td>{percent.format(row.change)}%</td><td>{number.format(row.sales)}</td>
          <td>{number.format(row.priced)} / {number.format(row.priorPriced)}</td>
          <td>{row.key !== anchorKey && <button type="button" onClick={() => onCompare(row.key)}
            aria-label={`Compare with ${suburbName(row.suburb)}`}>Compare</button>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
