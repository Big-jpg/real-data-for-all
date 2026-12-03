import { describe, expect, it } from "vitest";
import { fixedHeatmapThresholds, heatmapBin } from "./heatmap-scale";
import { datesFor, indexMedianPrices, lowPriceSample, monthlyData, monthlyDisclosureLabel, monthlySalesLabel, monthlySeries, salesCsv, variance, type Insights, type SaleRow } from "./market-view";

function saleRow(overrides: Partial<SaleRow>): SaleRow {
  return {
    suburb: "Hocking",
    postcode: "6065",
    sale_month: "2026-04-01",
    sale_count: "4",
    median_price_aud: null,
    average_price_aud: null,
    minimum_price_aud: null,
    maximum_price_aud: null,
    ...overrides,
  };
}

function insights(overrides: Partial<Insights>): Insights {
  return {
    summary: { sale_count: 4, priced_sales: 0, median_price_aud: null, average_price_aud: null, land_sample: 0, land_price_correlation: null, median_land_size_sqm: null },
    rolling: null,
    bedrooms: [],
    ...overrides,
  };
}

describe("market view data contracts", () => {
  it("indexes both suburbs in the same month and leaves later missing prices as gaps", () => {
    const priced = (month: string, median: number | null) => saleRow({ sale_month: month, median_price_aud: median });
    const series = monthlySeries([
      { key: "a", label: "A", insights: null, rows: [priced("2026-04-01", 500), priced("2026-05-01", 800), priced("2026-06-01", null), priced("2026-07-01", 880)] },
      { key: "b", label: "B", insights: null, rows: [priced("2026-04-01", 0), priced("2026-05-01", 1600), priced("2026-06-01", 1520), priced("2026-07-01", 1600)] },
    ], { from: "2026-04-01", to: "2026-07-31" });
    const result = indexMedianPrices(series);
    expect(result?.baseMonth).toBe("2026-05-01");
    expect(result?.series.map(item => item.months.map(month => month.median))).toEqual([
      [null, 100, null, 110], [null, 100, 95, 100],
    ]);
    expect(series[0].months[3].median).toBe(880);
    expect(indexMedianPrices(series.slice(0, 1))).toBeNull();
    expect(indexMedianPrices([series[0], { ...series[1], months: [] }])).toBeNull();
  });

  it("uses inclusive, metric-specific fixed map thresholds", () => {
    expect([1, 5, 6, 20, 21, 60, 61, 180, 181].map(value => heatmapBin(value, fixedHeatmapThresholds.volume)))
      .toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5]);
    expect([1, 1.001, 3, 3.01, 8, 8.25, 15, 15.25].map(value => heatmapBin(value, fixedHeatmapThresholds.velocity)))
      .toEqual([1, 2, 2, 3, 3, 4, 4, 5]);
  });

  it("includes the current month and changes the window at midnight in Perth", () => {
    expect(datesFor(6, new Date("2026-09-30T15:59:59Z"))).toEqual({
      from: "2026-04-01",
      to: "2026-09-30",
    });
    expect(datesFor(6, new Date("2026-09-30T16:30:00Z"))).toEqual({
      from: "2026-05-01",
      to: "2026-10-31",
    });
  });

  it("retains complete leap months and crosses the year boundary", () => {
    expect(datesFor(6, new Date("2024-02-29T16:00:00Z"))).toEqual({
      from: "2023-10-01",
      to: "2024-03-31",
    });
    expect(datesFor(12, new Date("2025-12-31T16:00:00Z"))).toEqual({
      from: "2025-02-01",
      to: "2026-01-31",
    });
  });

  it("bounds a partial November to its calendar month end", () => {
    expect(datesFor(6, new Date("2026-11-16T04:00:00Z"))).toEqual({
      from: "2026-06-01",
      to: "2026-11-30",
    });
    expect(datesFor(1, new Date("2024-02-15T04:00:00Z"))).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
  });

  it("ends a complete window at the preceding Perth month end", () => {
    expect(datesFor(1, new Date("2024-02-29T15:59:59Z"), "complete")).toEqual({ from: "2024-01-01", to: "2024-01-31" });
    expect(datesFor(1, new Date("2024-02-29T16:00:00Z"), "complete")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(datesFor(6, new Date("2026-12-31T16:00:00Z"), "complete")).toEqual({ from: "2026-07-01", to: "2026-12-31" });
  });

  it("keeps undisclosed, unavailable and absent monthly counts separate", () => {
    const months = monthlyData([
      saleRow({ priced_sales: "3", median_price_aud: 850000 }),
      saleRow({ sale_month: "2026-05-01", sale_count: 0, priced_sales: 0 }),
      saleRow({ sale_month: "2026-06-01", median_price_aud: 800000 }),
    ], { from: "2026-04-01", to: "2026-07-31" });
    expect(months.map(monthlyDisclosureLabel)).toEqual(["3", "0", "Unavailable", "\u2014"]);
    expect(months.map(monthlySalesLabel)).toEqual(["4", "0", "4", "\u2014"]);
    expect(months.map(lowPriceSample)).toEqual([true, false, false, false]);
  });

  it("distinguishes an absent month from recorded sales with undisclosed prices", () => {
    const data = monthlyData(
      [saleRow({ sale_month: "2026-05-01", sale_count: "3" }), saleRow({})],
      { from: "2026-04-01", to: "2026-06-30" },
    );

    expect(data.map(({ month }) => month)).toEqual([
      "2026-04-01", "2026-05-01", "2026-06-01",
    ]);
    expect(data[0]).toMatchObject({ sales: 4, median: null, average: null, observed: true });
    expect(data[1]).toMatchObject({ sales: 3, median: null, average: null, observed: true });
    expect(data[2]).toMatchObject({ sales: 0, median: null, average: null, observed: false });
  });

  it("uses server-calculated prices without replacing a recorded zero count", () => {
    const [pricedMonth, zeroMonth] = monthlyData(
      [saleRow({
        median_price_aud: "995000",
        average_price_aud: "1005000",
        minimum_price_aud: "900000",
        maximum_price_aud: "1200000",
      }), saleRow({ sale_month: "2026-05-01", sale_count: "0" })],
      { from: "2026-04-01", to: "2026-05-31" },
    );

    expect(pricedMonth).toMatchObject({
      sales: 4,
      median: 995000,
      average: 1005000,
      minimum: 900000,
      maximum: 1200000,
      observed: true,
    });
    expect(zeroMonth).toMatchObject({ sales: 0, median: null, average: null, observed: true });
  });

  it("keeps the selected axis when all supplied rows are outside its range", () => {
    const data = monthlyData(
      [saleRow({ sale_month: "2025-12-01", median_price_aud: "1000000" })],
      { from: "2026-01-01", to: "2026-02-28" },
    );

    expect(data.map(({ month, sales, median, average, observed }) => ({
      month, sales, median, average, observed,
    }))).toEqual([
      { month: "2026-01-01", sales: 0, median: null, average: null, observed: false },
      { month: "2026-02-01", sales: 0, median: null, average: null, observed: false },
    ]);
  });

  it("leaves unavailable comparisons undefined while allowing a current zero", () => {
    expect(variance("12", "0")).toBeNull();
    expect(variance("12", null)).toBeNull();
    expect(variance(null, "12")).toBeNull();
    expect(variance("12", "")).toBeNull();
    expect(variance("0", "12")).toBe(-100);
    expect(variance("15", "12")).toBe(25);
  });

  it("keeps two suburbs' same-month prices, counts and gaps independent", () => {
    const data = monthlySeries([
      { key: "hocking", label: "Hocking (6065)", rows: [saleRow({ median_price_aud: "900000", average_price_aud: "950000" })], insights: null },
      { key: "subiaco", label: "Subiaco (6008)", rows: [
        saleRow({ suburb: "Subiaco", postcode: "6008", sale_count: "9", median_price_aud: "1500000", average_price_aud: "1600000" }),
        saleRow({ suburb: "Subiaco", postcode: "6008", sale_month: "2026-05-01", sale_count: "2", median_price_aud: "1400000" }),
      ], insights: null },
    ], { from: "2026-04-01", to: "2026-05-31" });

    expect(data.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "hocking", label: "Hocking (6065)" },
      { key: "subiaco", label: "Subiaco (6008)" },
    ]);
    expect(data[0].months[0]).toMatchObject({ sales: 4, median: 900000, average: 950000, observed: true });
    expect(data[1].months[0]).toMatchObject({ sales: 9, median: 1500000, average: 1600000, observed: true });
    expect(data[0].months[1]).toMatchObject({ sales: 0, median: null, observed: false });
    expect(data[1].months[1]).toMatchObject({ sales: 2, median: 1400000, observed: true });
  });

  it("retains undisclosed prices and keeps each suburb's insight values attached", () => {
    const rolling = {
      current_from: "2026-04-01", current_to: "2026-09-30", prior_from: "2025-10-01", prior_to: "2026-03-31",
      current_sale_count: 4, current_priced_sales: 0, current_median_price_aud: null,
      prior_sale_count: 6, prior_priced_sales: 6, prior_median_price_aud: "800000",
    };
    const bedrooms = [{ segment_label: "3", sale_count: 4, median_price_aud: null }];
    const data = monthlySeries([
      { key: "hocking", label: "Hocking (6065)", rows: [saleRow({})], insights: insights({ rolling, bedrooms }) },
      { key: "subiaco", label: "Subiaco (6008)", rows: [], insights: null },
    ], { from: "2026-04-01", to: "2026-04-30" });

    expect(data[0].months[0]).toMatchObject({ sales: 4, median: null, average: null, minimum: null, maximum: null, observed: true });
    expect(data[0].rolling).toEqual(rolling);
    expect(data[0].bedrooms).toEqual(bedrooms);
    expect(data[1].months[0]).toMatchObject({ sales: 0, median: null, observed: false });
    expect(data[1].rolling).toBeNull();
    expect(data[1].bedrooms).toEqual([]);
  });

  it("exports suburb identity and missing prices in deterministic month/suburb/postcode order", () => {
    const rows = [
      saleRow({ suburb: "Subiaco", postcode: "6008", sale_month: "2026-05-01", sale_count: 0 }),
      saleRow({ suburb: "Hocking", postcode: "6066", sale_count: 2, median_price_aud: "950000" }),
      saleRow({ suburb: "Subiaco", postcode: "6008", sale_count: 9, median_price_aud: "1500000" }),
      saleRow({ suburb: "Hocking", postcode: "6065", sale_count: "4", priced_sales: "3", median_price_aud: "900000", average_price_aud: "925000", minimum_price_aud: "800000", maximum_price_aud: "1050000" }),
    ];
    const original = rows.slice();
    const csv = salesCsv(rows);

    expect(csv).toBe([
      "suburb,postcode,sale_month,sale_count,median_price_aud,average_price_aud,minimum_price_aud,maximum_price_aud,priced_sales",
      '"Hocking","6065","2026-04-01","4","900000","925000","800000","1050000","3"',
      '"Hocking","6066","2026-04-01","2","950000","","","",""',
      '"Subiaco","6008","2026-04-01","9","1500000","","","",""',
      '"Subiaco","6008","2026-05-01","0","","","","",""',
    ].join("\n"));
    expect(salesCsv(rows.slice().reverse())).toBe(csv);
    expect(rows).toEqual(original);
  });

  it("quotes CSV cells containing commas, quotation marks and line breaks", () => {
    expect(salesCsv([saleRow({ suburb: 'North, "West"\nPark' })])).toBe([
      "suburb,postcode,sale_month,sale_count,median_price_aud,average_price_aud,minimum_price_aud,maximum_price_aud,priced_sales",
      '"North, ""West""\nPark","6065","2026-04-01","4","","","","",""',
    ].join("\n"));
    expect(salesCsv([])).toBe("suburb,postcode,sale_month,sale_count,median_price_aud,average_price_aud,minimum_price_aud,maximum_price_aud,priced_sales");
  });
});
