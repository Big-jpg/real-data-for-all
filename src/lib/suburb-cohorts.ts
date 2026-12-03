import { asNumber, minimumPricedSales, variance, type Value } from "./market-view";

export type CohortBasis = "sales" | "price" | "combined";
export type CohortRow = {
  suburb_key: string;
  suburb: string;
  canonical_postcode: string;
  sale_count: number | string;
  priced_sales: number | string;
  median_price_aud: Value;
  prior_sale_count?: number | string;
  prior_priced_sales?: number | string;
  prior_median_price_aud?: Value;
};

export { minimumPricedSales } from "./market-view";
const sampleSize = 5;

function metrics(row: CohortRow) {
  return {
    key: row.suburb_key,
    suburb: row.suburb,
    postcode: row.canonical_postcode,
    sales: Number(row.sale_count),
    priced: Number(row.priced_sales),
    median: asNumber(row.median_price_aud),
  };
}

export type CohortMetrics = ReturnType<typeof metrics>;
export type CohortPeer = CohortMetrics & { salesGap: number; priceGap: number | null };
export type FrontierPeer = CohortPeer & { priceGap: number; onFrontier: boolean };

function hasPriceSample(row: CohortMetrics): row is CohortMetrics & { median: number } {
  return row.priced >= minimumPricedSales && row.median !== null && row.median > 0;
}

export function marketMovement(rows: CohortRow[]) {
  return rows.flatMap(row => {
    const current = metrics(row);
    const prior = asNumber(row.prior_median_price_aud ?? null);
    const priorPriced = Number(row.prior_priced_sales ?? 0);
    if (!hasPriceSample(current) || prior === null || prior <= 0 || priorPriced < minimumPricedSales) return [];
    const change = variance(current.median, prior);
    return change === null ? [] : [{ ...current, priorPriced, change }];
  }).sort((a, b) => a.median - b.median || a.key.localeCompare(b.key));
}

export type MarketMovement = ReturnType<typeof marketMovement>[number];

// Equal proportional gaps count equally in either direction (e.g. twice or half).
const logGap = (value: number, anchor: number) => Math.log(Math.max(value, anchor) / Math.min(value, anchor));

export function suburbCohorts(rows: CohortRow[], anchorKey: string | null) {
  const observed = rows.map(metrics).filter(row => row.sales > 0);
  const anchor = observed.find(row => row.key === anchorKey) ?? null;
  if (!anchor) return { anchor, candidates: 0, priceCandidates: 0, sales: [], price: [], combined: [], distribution: [] };

  const peers: CohortPeer[] = observed.filter(row => row.key !== anchor.key).map(row => ({
    ...row,
    salesGap: logGap(row.sales, anchor.sales),
    priceGap: hasPriceSample(row) && hasPriceSample(anchor) ? logGap(row.median, anchor.median) : null,
  }));
  const priced = peers.filter((row): row is CohortPeer & { priceGap: number } => row.priceGap !== null);
  const distribution: FrontierPeer[] = priced.map(row => ({
    ...row,
    onFrontier: !priced.some(other => other.salesGap <= row.salesGap && other.priceGap <= row.priceGap
      && (other.salesGap < row.salesGap || other.priceGap < row.priceGap)),
  }));
  const byKey = (a: CohortPeer, b: CohortPeer) => a.key.localeCompare(b.key);
  return {
    anchor,
    candidates: peers.length,
    priceCandidates: priced.length,
    sales: peers.sort((a, b) => a.salesGap - b.salesGap
      || (a.priceGap ?? Number.MAX_VALUE) - (b.priceGap ?? Number.MAX_VALUE) || byKey(a, b)).slice(0, sampleSize),
    price: priced.sort((a, b) => a.priceGap - b.priceGap || a.salesGap - b.salesGap || byKey(a, b)).slice(0, sampleSize),
    combined: distribution.filter(row => row.onFrontier)
      .sort((a, b) => Math.hypot(a.salesGap, a.priceGap) - Math.hypot(b.salesGap, b.priceGap) || byKey(a, b))
      .slice(0, sampleSize),
    distribution,
  };
}

export type SuburbCohorts = ReturnType<typeof suburbCohorts>;
