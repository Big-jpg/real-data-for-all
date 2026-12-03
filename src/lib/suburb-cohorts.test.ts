import { describe, expect, it } from "vitest";
import { marketMovement, suburbCohorts, type CohortRow } from "./suburb-cohorts";

function row(key: string, sales: number, price: number | null, priced = 10): CohortRow {
  return { suburb_key: key, suburb: key, canonical_postcode: "6000", sale_count: String(sales), median_price_aud: price, priced_sales: String(priced) };
}

describe("suburb cohorts", () => {
  it("uses the distinct nearest matches and keeps only non-dominated combined trade-offs", () => {
    const result = suburbCohorts([
      row("anchor", 100, 1000), row("volume", 100, 1400), row("price", 50, 1000),
      row("balanced", 95, 1050), row("dominated", 90, 1100),
    ], "anchor");
    expect(result.sales[0].key).toBe("volume");
    expect(result.price[0].key).toBe("price");
    expect(result.combined.map(peer => peer.key)).toEqual(["balanced", "volume", "price"]);
    expect(result.distribution.find(peer => peer.key === "dominated")?.onFrontier).toBe(false);
  });

  it("matches proportional gaps symmetrically and retains equal frontier points", () => {
    const result = suburbCohorts([row("anchor", 100, 1000), row("down", 50, 1000), row("up", 200, 1000)], "anchor");
    expect(result.sales.map(peer => peer.salesGap)).toEqual([Math.log(2), Math.log(2)]);
    expect(result.combined.map(peer => peer.key)).toEqual(["down", "up"]);
  });

  it("keeps sparsely priced observations available for volume matching", () => {
    const rows = [row("anchor", 60, 1000), row("sparse", 59, 1000, 9), row("unpriced", 58, null, 0), row("empty", 0, null, 0)];
    const result = suburbCohorts(rows, "anchor");
    expect(result.sales.map(peer => peer.key)).toEqual(["sparse", "unpriced"]);
    expect(result.price).toEqual([]);
    expect(result.combined).toEqual([]);
    expect(suburbCohorts(rows, "sparse").price).toEqual([]);
    expect(suburbCohorts(rows, "empty").anchor).toBeNull();
  });

  it("orders movement candidates by median, requiring positive prices and both disclosure samples", () => {
    const prior = { prior_median_price_aud: "800000", prior_priced_sales: "10", prior_sale_count: 15 };
    const result = marketMovement([
      { ...row("high", 31, 900000), ...prior },
      { ...row("low", 25, 600000), ...prior },
      { ...row("prior-sparse", 20, 700000), ...prior, prior_priced_sales: 9 },
      { ...row("current-sparse", 20, 700000, 9), ...prior },
      { ...row("zero-prior", 20, 700000), ...prior, prior_median_price_aud: 0 },
      { ...row("zero-current", 20, 0), ...prior },
      row("cached", 20, 700000),
    ]);
    expect(result.map(({ key, change }) => [key, change])).toEqual([["low", -25], ["high", 12.5]]);
  });
});
