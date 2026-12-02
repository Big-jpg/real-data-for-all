"use client";

import { displayMoney, number, suburbName, variance } from "@/lib/market-view";
import { minimumPricedSales, type CohortBasis, type FrontierPeer, type SuburbCohorts } from "@/lib/suburb-cohorts";

const bases: { key: CohortBasis; label: string }[] = [
  { key: "sales", label: "Recorded sales" },
  { key: "price", label: "Median price" },
  { key: "combined", label: "Both" },
];

const descriptions: Record<CohortBasis, string> = {
  sales: "Closest by proportional difference in recorded sales.",
  price: "Closest by proportional difference in median price.",
  combined: "These peers are on the Pareto frontier. A closer match on one measure requires a larger gap on the other.",
};

const percent = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
const factor = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 });

function gapText(value: number, anchor: number) {
  const gap = variance(value, anchor);
  return gap === null ? "—" : `${percent.format(gap)}%`;
}

function CohortDistribution({ points, selectedKey }: { points: FrontierPeer[]; selectedKey: string | null }) {
  const maxSalesGap = Math.max(Math.log(1.1), ...points.map(row => row.salesGap));
  const maxPriceGap = Math.max(Math.log(1.1), ...points.map(row => row.priceGap));
  return <figure className="cohort-distribution">
    <figcaption>
      <strong>Distance from the anchor</strong>
      <span>Peers nearer the lower left are closer on both measures.</span>
    </figcaption>
    <div className="cohort-plot" aria-hidden="true">
      <span className="cohort-y-axis">Median price gap</span>
      <div className="cohort-points">
        <span className="cohort-plot-label cohort-origin">1×</span>
        <span className="cohort-plot-label cohort-max-price">{factor.format(Math.exp(maxPriceGap))}×</span>
        <span className="cohort-plot-label cohort-max-sales">{factor.format(Math.exp(maxSalesGap))}×</span>
        {points.map(row => <span key={row.key} className="cohort-point" data-frontier={row.onFrontier}
          data-selected={row.key === selectedKey}
          style={{ left: `${row.salesGap / maxSalesGap * 100}%`, bottom: `${row.priceGap / maxPriceGap * 100}%` }}
          title={`${suburbName(row.suburb)} · ${number.format(row.sales)} sales · ${displayMoney(row.median)} median`} />)}
      </div>
      <span className="cohort-x-axis">Recorded sales gap</span>
    </div>
    <div className="cohort-legend"><span>Eligible suburb</span><span>Pareto frontier</span></div>
  </figure>;
}

type Props = {
  cohort: SuburbCohorts | null;
  anchorLabel: string;
  basis: CohortBasis;
  comparisonKey: string | null;
  error: string | null;
  onBasisChange: (basis: CohortBasis) => void;
  onCompare: (key: string) => void;
  onRetry: () => void;
};

export function SuburbCohortComparison({ cohort, anchorLabel, basis, comparisonKey, error, onBasisChange, onCompare, onRetry }: Props) {
  const anchor = cohort?.anchor;
  const peers = cohort?.[basis] ?? [];
  const hasPeers = Boolean(anchor && peers.length);
  const candidateCount = basis === "sales" ? cohort?.candidates : cohort?.priceCandidates;
  return <section className="data-table cohort-panel" id="suburb-cohorts" aria-labelledby="suburb-cohort-title" aria-busy={!cohort && !error}>
    <div className="cohort-header">
      <div>
        <h2 id="suburb-cohort-title">Suburb cohorts</h2>
        {anchor && <p>{number.format(candidateCount ?? 0)} eligible peers for {anchorLabel}</p>}
      </div>
      <div className="segmented" role="group" aria-label="Match peers by">
        {bases.map(option => <button type="button" key={option.key} aria-pressed={basis === option.key}
          onClick={() => onBasisChange(option.key)}>{option.label}</button>)}
      </div>
    </div>
    {error ? <div className="cohort-state" role="status">{error} <button type="button" onClick={onRetry}>Retry</button></div>
      : !cohort ? <p className="cohort-state" role="status">Loading cohort peers…</p>
      : !anchor ? <p className="cohort-state" role="status">No recorded sales for {anchorLabel} in this selection.</p>
      : !hasPeers ? <p className="cohort-state" role="status">{basis === "sales" ? "No other suburbs have recorded sales in this selection."
        : `Price-based matching requires ${minimumPricedSales} disclosed prices per suburb, including the anchor.`}</p>
      : <div className={`cohort-results${basis === "combined" ? " cohort-with-plot" : ""}`}>
        <div className="cohort-shortlist">
          <p className="cohort-method">{descriptions[basis]}{basis !== "sales" && ` At least ${minimumPricedSales} disclosed prices per suburb.`}</p>
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Peers for {anchorLabel} using the selected window and bedroom count</caption>
              <thead><tr><th scope="col">Suburb</th><th scope="col">Recorded sales</th><th scope="col">Median price</th><th scope="col">Disclosed prices</th></tr></thead>
              <tbody>
                <tr className="cohort-anchor">
                  <th scope="row">{anchorLabel}<small>Anchor · {anchor.postcode}</small></th>
                  <td>{number.format(anchor.sales)}</td><td>{displayMoney(anchor.median)}</td><td>{number.format(anchor.priced)}</td>
                </tr>
                {peers.map(peer => <tr key={peer.key} className="cohort-peer-row" data-active={comparisonKey === peer.key}>
                  <th scope="row">
                    {suburbName(peer.suburb)}
                    <small>{peer.postcode}</small>
                    <button type="button" className="cohort-row-select" aria-label={`Compare ${anchorLabel} with ${suburbName(peer.suburb)}`}
                      aria-pressed={comparisonKey === peer.key} onClick={() => onCompare(peer.key)} />
                  </th>
                  <td>{number.format(peer.sales)}<small>{gapText(peer.sales, anchor.sales)}</small></td>
                  <td>{displayMoney(peer.median)}
                    {peer.median !== null && anchor.median !== null && <small>{gapText(peer.median, anchor.median)}</small>}
                  </td>
                  <td>{number.format(peer.priced)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </div>
        {basis === "combined" && <CohortDistribution points={cohort.distribution} selectedKey={comparisonKey} />}
      </div>}
  </section>;
}
