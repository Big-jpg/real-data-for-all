import { describe, expect, it } from "vitest";
import { insightsResponse, salesResponse } from "./analytics-response";
import { readExplorerUrl, writeExplorerUrl } from "./explorer-url";

const suburbs = [
  { suburb_key: "alkimos", suburb: "Alkimos", canonical_postcode: "6038", sale_count: "5" },
  { suburb_key: "hocking", suburb: "Hocking", canonical_postcode: "6065", sale_count: 10 },
];

describe("explorer links", () => {
  it("round-trips a rolling selection without changing unrelated parameters", () => {
    const params = new URLSearchParams("view=discover&suburb=alkimos&compare=hocking&months=6&bedrooms=4&calendar=complete&utm_campaign=review");
    const state = readExplorerUrl(params, suburbs);
    expect(state).toEqual({ view: "discover", suburb: "alkimos", compare: "hocking", months: 6, bedrooms: "4", calendar: "complete" });
    expect(writeExplorerUrl(params, state)).toBe(`/?${params}`);
    expect(writeExplorerUrl(params, { ...state, suburb: "hocking" })).not.toContain("compare=");
  });

  it("uses defaults for invalid, unknown and repeated selections", () => {
    const params = new URLSearchParams("view=map&suburb=unknown&compare=hocking&months=6&months=24&bedrooms=9&calendar=today");
    expect(writeExplorerUrl(params, readExplorerUrl(params, suburbs))).toBe("/?suburb=hocking");
  });
});

describe("analytical response compatibility", () => {
  it("accepts a cached sale row without price disclosure and rejects invalid counts", () => {
    const row = { suburb: "Hocking", postcode: "6065", sale_month: "2026-04-01", sale_count: "4",
      median_price_aud: "850000", average_price_aud: null, minimum_price_aud: null, maximum_price_aud: null };
    expect(salesResponse.parse({ data: [row] }).data[0].priced_sales).toBeUndefined();
    expect(salesResponse.safeParse({ data: [{ ...row, priced_sales: "missing" }] }).success).toBe(false);
  });

  it("normalises a suburb insights response without rolling observations", () => {
    const summary = { sale_count: 0, priced_sales: 0, median_price_aud: null, average_price_aud: null,
      land_sample: 0, land_price_correlation: null, median_land_size_sqm: null };
    expect(insightsResponse.parse({ summary, bedrooms: [] })).toEqual({ summary, bedrooms: [], rolling: null });
  });
});
