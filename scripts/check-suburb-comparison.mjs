import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { chromium } from "playwright-core";

// Local frontend smoke with synthetic API fixtures; never queries the serving database.
// Start the dev server, then run: node scripts/check-suburb-comparison.mjs http://127.0.0.1:3012
const baseUrl = new URL(process.argv[2] ?? "http://127.0.0.1:3012");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname), "Use a local development server");
const output = await fs.mkdtemp(path.join(os.tmpdir(), "perth-house-smoke-"));
const suburbs = [
  { suburb_key: "hocking", suburb: "HOCKING", canonical_postcode: "6065", sale_count: 1200 },
  { suburb_key: "alkimos", suburb: "ALKIMOS", canonical_postcode: "6038", sale_count: 800 },
  { suburb_key: "unpriced", suburb: "UNPRICED", canonical_postcode: "6000", sale_count: 30 },
  { suburb_key: "emptyvale", suburb: "EMPTYVALE", canonical_postcode: "6001", sale_count: 0 },
  { suburb_key: "pearsall", suburb: "PEARSALL", canonical_postcode: "6065", sale_count: 50 },
];
const requests = [];
const failures = [];
let failComparison = false;
let failInsights = false;
let failHeatmapMonth = false;
let delayComparison = false;
let delayedRequest;
let releaseDelayed;
let delayStarted;

function rowsFor(query) {
  const suburb = suburbs.find(item => item.suburb_key === query.get("suburb_key"));
  assert.ok(suburb, "A known suburb key must be requested");
  if (suburb.suburb_key === "emptyvale") return [];
  const cursor = new Date(`${query.get("from")}T00:00:00Z`);
  const end = new Date(`${query.get("to")}T00:00:00Z`);
  const result = [];
  let index = 0;
  while (cursor <= end) {
    const comparison = suburb.suburb_key === "alkimos";
    const missingMonth = comparison ? index === 3 : index === 2;
    if (!missingMonth) {
      const unpriced = suburb.suburb_key === "unpriced" || (comparison && index === 4);
      const median = unpriced ? null : (comparison ? 2_000_000 : 1_000_000) + index * 10_000;
      result.push({ suburb: suburb.suburb, postcode: suburb.canonical_postcode,
        sale_month: cursor.toISOString().slice(0, 10), sale_count: (comparison ? 20 : 10) + index % 4,
        priced_sales: unpriced ? 0 : index === 0 ? 3 : 10,
        median_price_aud: median, average_price_aud: median == null ? null : median + 25_000,
        minimum_price_aud: median == null ? null : median - 100_000,
        maximum_price_aud: median == null ? null : median + 100_000 });
    }
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    index++;
  }
  return result;
}

function insightsFor(query) {
  const rows = rowsFor(query);
  const count = rows.reduce((total, row) => total + row.sale_count, 0);
  const priced = rows.filter(row => row.median_price_aud != null);
  const median = priced.at(-1)?.median_price_aud ?? null;
  const priorFrom = new Date(`${query.get("from")}T00:00:00Z`);
  priorFrom.setUTCMonth(priorFrom.getUTCMonth() - Number(query.get("months")));
  const priorTo = new Date(`${query.get("from")}T00:00:00Z`);
  priorTo.setUTCDate(priorTo.getUTCDate() - 1);
  return {
    summary: { sale_count: count, priced_sales: priced.reduce((total, row) => total + row.sale_count, 0),
      median_price_aud: median, average_price_aud: median == null ? null : median + 25_000,
      land_sample: count ? 21 : 0, land_price_correlation: count ? 0.31 : null, median_land_size_sqm: count ? 500 : null },
    rolling: rows.length ? { current_from: query.get("from"), current_to: query.get("to"),
      prior_from: priorFrom.toISOString().slice(0, 10), prior_to: priorTo.toISOString().slice(0, 10),
      current_sale_count: count, current_priced_sales: priced.length,
      current_median_price_aud: median, prior_sale_count: Math.round(count * 0.8),
      prior_priced_sales: priced.length, prior_median_price_aud: median == null ? null : median - 50_000 } : null,
    bedrooms: rows.length ? [3, 4]
      .map(value => ({ segment_label: value, sale_count: query.get("suburb_key") === "alkimos" ? value * 20 : value * 10,
        median_price_aud: median })) : [],
  };
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
await context.addInitScript(() => Object.defineProperty(navigator.clipboard, "write", {
  value: async items => { document.documentElement.dataset.fixtureClipboard = items[0].types.join(","); },
}));
const page = await context.newPage();
page.on("pageerror", error => failures.push(error.message));
await context.route("**/*", async route => {
  const url = new URL(route.request().url());
  if (url.origin !== baseUrl.origin) return route.abort("blockedbyclient");
  if (!url.pathname.startsWith("/api/analytics/")) return route.continue();
  const query = url.searchParams;
  requests.push({ endpoint: url.pathname, filters: Object.fromEntries(query) });
  if (url.pathname.endsWith("/suburbs")) return route.fulfill({ json: { data: suburbs } });
  if (url.pathname.endsWith("/suburb-cohorts")) return route.fulfill({ json: { data: [
    { ...suburbs[0], priced_sales: 30, median_price_aud: 1000000, prior_sale_count: 100, prior_priced_sales: 25, prior_median_price_aud: 940000 },
    { ...suburbs[4], priced_sales: 25, median_price_aud: 800000, prior_sale_count: 40, prior_priced_sales: 20, prior_median_price_aud: 740000 },
    { ...suburbs[2], priced_sales: 0, median_price_aud: null },
  ] } });
  if (url.pathname.endsWith("/postcode-peers")) return route.fulfill({ json: { data: [suburbs[0], suburbs[4]].map((row, index) => ({
    ...row, sale_count: 30, priced_sales: 25, minimum_price_aud: 500000, p10_price_aud: 600000,
    median_price_aud: 800000 + index * 50000, average_price_aud: 820000, p90_price_aud: 960000,
    maximum_price_aud: 1000000, sale_count_percentile: 0, median_price_percentile: index * 100,
  })) } });
  if (url.pathname.endsWith("/annual-repeat-sales")) return route.fulfill({ json: { data: [] } });
  if (url.pathname.endsWith("/sales-heatmap")) {
    const month = query.get("month") ?? "2025-03";
    const window = Number(query.get("window"));
    if (failHeatmapMonth && month === "2025-02" && window === 6) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { data: [{ ...suburbs[0], postcode: "6065", sale_count: 12 }],
      meta: { firstMonth: "2025-01", latestMonth: "2025-03", month, window } } });
  }
  if (delayComparison && query.get("suburb_key") === "alkimos") {
    delayStarted?.();
    await delayedRequest;
  }
  if (query.get("suburb_key") === "alkimos" && ((failComparison && url.pathname.endsWith("/suburb-sales")) ||
    (failInsights && url.pathname.endsWith("/suburb-insights")))) return route.fulfill({ status: 503, json: { error: "Synthetic unavailable fixture" } });
  return route.fulfill({ json: url.pathname.endsWith("/suburb-sales") ? { data: rowsFor(query) } : insightsFor(query) });
});

async function ready() {
  await page.locator(".dashboard-snapshot[aria-busy=false]").waitFor();
  assert.equal(await page.locator(".service-error[role=alert]").count(), 0);
}

async function compare(name) {
  await page.locator('.comparison-selection summary[aria-label^="Compare:"]').click();
  const input = page.getByRole("combobox", { name: "Search comparison suburb or postcode", exact: true });
  await input.fill(name);
  await page.locator(".comparison-selection .picker-results").getByRole("option", { name: new RegExp(`^${name} `, "i") }).click();
}

async function chartGeometry(selector) {
  return page.locator(`${selector} svg`).evaluateAll(svgs => svgs.flatMap(svg => Array.from(svg.querySelectorAll("path, rect, circle"))
    .map(node => ({ tag: node.tagName, mark: node.closest("[data-mark-id]")?.getAttribute("data-mark-id"),
      fill: node.getAttribute("fill"), fillOpacity: Number(getComputedStyle(node).fillOpacity), stroke: node.getAttribute("stroke"), d: node.getAttribute("d"),
      x: node.getAttribute("x"), y: node.getAttribute("y"), width: node.getAttribute("width"), height: node.getAttribute("height"),
      cx: node.getAttribute("cx"), cy: node.getAttribute("cy"), dash: node.getAttribute("stroke-dasharray"),
      bounds: { x: node.getBBox().x, y: node.getBBox().y, width: node.getBBox().width, height: node.getBBox().height } }))));
}

try {
  await page.goto(baseUrl.href);
  await ready();
  assert.match(await page.locator("h1").innerText(), /^Hocking/);
  assert.equal(await page.locator(".metric-card:first-child .metric-series").count(), 1);
  assert.equal(await page.locator(".volume-card svg").count(), 1);
  const singleGeometry = await chartGeometry(".volume-card");

  await page.locator('summary[aria-label="Compare: Choose suburb"]').click();
  assert.equal(await page.locator(".comparison-selection .picker-results").getByRole("option", { name: /Hocking/ }).count(), 0);
  await page.getByRole("combobox", { name: "Search comparison suburb or postcode", exact: true }).fill("Alkimos");
  await page.locator(".comparison-selection .picker-results").getByRole("option", { name: "Alkimos 6038", exact: true }).click();
  await ready();
  assert.match(await page.locator("h1").innerText(), /Hocking vs Alkimos/);
  assert.equal(await page.locator(".metric-card:first-child .metric-series").count(), 2);
  assert.equal(await page.locator(".month-readout").count(), 2);
  await page.getByRole("checkbox", { name: "Average price", exact: true }).check();
  const pairedGeometry = await chartGeometry(".volume-card");
  const priceGeometry = await chartGeometry(".price-card");
  const periodGeometry = await chartGeometry(".comparison-metric");
  const bedroomGeometry = await chartGeometry(".bedroom-card");
  assert.ok(pairedGeometry.length > singleGeometry.length, "Comparison adds chart marks");
  assert.ok(priceGeometry.some(node => node.stroke === "var(--secondary)"), "Comparison has its own price line");
  for (const [geometry, barsPerSuburb] of [[pairedGeometry, 12], [bedroomGeometry, 2]]) {
    const primary = geometry.filter(node => node.tag === "path" && node.fill === "var(--accent)");
    const comparison = geometry.filter(node => node.tag === "path" && node.fill === "var(--secondary)");
    assert.equal(primary.length, barsPerSuburb);
    assert.equal(comparison.length, barsPerSuburb);
    assert.ok(primary.every((node, index) => node.bounds.x + node.bounds.width <= comparison[index].bounds.x), "Suburb bars sit beside each other");
  }
  assert.equal(periodGeometry.filter(node => node.tag === "path" && ["var(--accent)", "var(--secondary)"].includes(node.fill)).length, 8);
  assert.ok(priceGeometry.some(node => node.stroke === "var(--accent)" && node.dash), "Primary average is dashed");
  assert.ok(priceGeometry.some(node => node.stroke === "var(--secondary)" && node.dash), "Comparison average is dashed");
  const monthlyTable = page.locator("details.data-table").filter({ hasText: "Monthly data" });
  await monthlyTable.locator("summary").click();
  assert.equal(await monthlyTable.locator("tbody tr").count(), 24);
  assert.equal(await monthlyTable.locator("tbody tr").filter({ hasText: "Alkimos" }).count(), 12);
  assert.ok((await monthlyTable.locator("tbody").innerText()).includes("$2,110,000"));
  const firstMonth = requests.find(request => request.filters.suburb_key === "hocking").filters.from;
  const firstLabel = new Date(`${firstMonth}T00:00:00Z`).toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "UTC" });
  await monthlyTable.locator("tbody tr").filter({ hasText: "Hocking" }).getByRole("button", { name: firstLabel, exact: true }).click();
  assert.match(await page.locator(".chart-controls").innerText(), /Month pinned/);
  assert.ok((await page.locator(".month-readout").filter({ hasText: "Hocking" }).innerText()).includes("$1,000,000"));
  assert.ok((await page.locator(".month-readout").filter({ hasText: "Alkimos" }).innerText()).includes("$2,000,000"));
  const firstPoint = priceGeometry.find(node => node.tag === "circle" && node.fill === "var(--accent)");
  // Hover the chart surface: the line itself legitimately overlays its point.
  await page.locator(".price-card svg").hover({ position: { x: Number(firstPoint.cx), y: Number(firstPoint.cy) } });
  await page.locator(".market-tooltip").filter({ hasText: "Hocking · Median" }).waitFor();
  const tooltipText = await page.locator(".market-tooltip").filter({ hasText: "Hocking · Median" }).innerText();
  assert.ok(tooltipText.includes("$1,000,000") && tooltipText.includes("Alkimos · Median") && tooltipText.includes("$2,000,000"));
  await page.locator("h1").hover();
  await page.locator(".month-readout").filter({ hasText: "Hocking" }).getByRole("button", { name: "Clear selection", exact: true }).click();
  await page.locator(".export-menu summary").click();
  const csvDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV", exact: true }).click();
  const csv = await csvDownload;
  const csvPath = path.join(output, "synthetic-comparison.csv");
  await csv.saveAs(csvPath);
  const csvText = await fs.readFile(csvPath, "utf8");
  assert.ok(csvText.includes('"HOCKING","6065"') && csvText.includes('"ALKIMOS","6038"'));
  assert.match(csvText, /priced_sales/);
  assert.match(csv.suggestedFilename(), /hocking-vs-alkimos/);
  const pngDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG", exact: true }).click();
  const png = await pngDownload;
  const pngPath = path.join(output, "synthetic-comparison.png");
  await png.saveAs(pngPath);
  assert.match(png.suggestedFilename(), /hocking-vs-alkimos/);
  assert.deepEqual((await fs.readFile(pngPath)).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await page.getByRole("button", { name: "Copy image" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.fixtureClipboard === "image/png");
  await page.locator(".export-menu summary").click();

  await page.getByRole("button", { name: "Indexed", exact: true }).click();
  const priceCard = page.locator(".price-card");
  await priceCard.getByText(/100 = .*first month/).waitFor();
  assert.equal(await priceCard.locator(".chart-legend").getByText(/Average/).count(), 0);
  assert.ok((await chartGeometry(".price-card")).every(mark => !mark.mark?.includes("Average")));
  assert.equal(await priceCard.locator("svg").count(), 1);
  await page.getByRole("button", { name: "AUD", exact: true }).click();
  await page.getByRole("checkbox", { name: "Observed price range" }).check();
  await priceCard.getByText(/Shading spans/).waitFor();
  const shading = (await chartGeometry(".price-card")).filter(mark => mark.tag === "path" && mark.fillOpacity === 0.18);
  assert.deepEqual(new Set(shading.map(mark => mark.fill)), new Set(["var(--accent)", "var(--secondary)"]));
  await page.getByRole("checkbox", { name: "Observed price range" }).uncheck();
  const postcodePeers = page.locator(".peer-comparison");
  await postcodePeers.locator("summary").click();
  assert.equal(await postcodePeers.locator(".postcode-range-median").count(), 2);
  assert.ok((await postcodePeers.locator("table").innerText()).includes("$600,000"));
  await page.locator(".land-characteristics summary").click();
  assert.match(await page.locator(".land-characteristics").innerText(), /500 m².*0\.31/s);
  await page.screenshot({ path: path.join(output, "desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator(".comparison-selection").isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Mobile dashboard fits the viewport");
  await page.screenshot({ path: path.join(output, "mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1100 });

  const sharedStart = requests.length;
  await page.getByRole("button", { name: "6m", exact: true }).click();
  await ready();
  await page.locator(".toolbar-filters").getByRole("button", { name: "4", exact: true }).click();
  await ready();
  const shared = requests.slice(sharedStart).filter(request => request.filters.bedrooms === "4" && /suburb-(sales|insights)$/.test(request.endpoint));
  assert.equal(shared.length, 4);
  assert.equal(new Set(shared.map(request => JSON.stringify({ from: request.filters.from, to: request.filters.to,
    months: request.filters.months, bedrooms: request.filters.bedrooms }))).size, 1);
  assert.ok(shared.every(request => request.filters.months === "6"));
  assert.equal(await monthlyTable.locator("tbody tr").count(), 12);
  assert.equal((await chartGeometry(".bedroom-card")).filter(node => node.tag === "path" && ["var(--accent)", "var(--secondary)"].includes(node.fill)).length, 4);
  const previousEnd = shared[0].filters.to;
  await page.getByLabel("Calendar months").selectOption("complete");
  await ready();
  assert.ok(requests.filter(request => request.endpoint.endsWith("/suburb-sales")).at(-1).filters.to < previousEnd);
  assert.match(await page.locator("h1").innerText(), /Hocking vs Alkimos/);

  await page.getByRole("button", { name: "Remove comparison suburb", exact: true }).click();
  await ready();
  assert.equal(await page.locator(".metric-card:first-child .metric-series").count(), 1);
  assert.equal(await monthlyTable.locator("tbody tr").count(), 6);

  delayComparison = true;
  delayedRequest = new Promise(resolve => { releaseDelayed = resolve; });
  const started = new Promise(resolve => { delayStarted = resolve; });
  await compare("Alkimos");
  await started;
  await page.getByRole("button", { name: "Remove comparison suburb", exact: true }).click();
  await ready();
  delayComparison = false;
  releaseDelayed();
  await page.waitForFunction(() => document.querySelector(".dashboard-snapshot")?.getAttribute("aria-busy") === "false");
  assert.doesNotMatch(await page.locator("h1").innerText(), /Alkimos/);
  assert.equal(await page.locator(".metric-card:first-child .metric-series").count(), 1);

  failComparison = true;
  await compare("Alkimos");
  await page.locator(".dashboard-snapshot[aria-busy=false]").waitFor();
  await page.locator(".service-error[role=alert]").waitFor();
  assert.match(await page.locator(".service-error[role=alert]").innerText(), /Alkimos monthly sales temporarily unavailable/);
  assert.equal(await page.locator(".month-readout").count(), 1);
  assert.equal(await page.locator(".comparison-periods > div").count(), 4);
  await page.locator(".export-menu summary").click();
  assert.ok(await page.getByRole("button", { name: "Download CSV", exact: true }).isEnabled());
  assert.ok(await page.getByRole("button", { name: "Download PNG", exact: true }).isEnabled());
  const partialCsvEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV", exact: true }).click();
  assert.match((await partialCsvEvent).suggestedFilename(), /^hocking-/);
  await page.locator(".export-menu summary").click();
  failComparison = false;
  const retryStart = requests.length;
  await page.getByRole("button", { name: "Retry Alkimos monthly sales" }).click();
  await ready();
  assert.equal(requests.slice(retryStart).length, 1);
  assert.equal(await page.locator(".month-readout").count(), 2);

  await page.getByRole("button", { name: "Remove comparison suburb", exact: true }).click();
  failInsights = true;
  await compare("Alkimos");
  await page.locator(".dashboard-snapshot[aria-busy=false]").waitFor();
  await page.getByRole("button", { name: "Retry Alkimos suburb insights" }).waitFor();
  assert.equal(await page.locator(".month-readout").count(), 2);
  assert.equal(await page.locator(".comparison-periods > div").count(), 2);
  failInsights = false;
  await page.getByRole("button", { name: "Retry Alkimos suburb insights" }).click();
  await ready();

  await compare("Unpriced");
  await ready();
  assert.ok((await page.locator(".month-readout").filter({ hasText: "Unpriced" }).innerText()).includes("—"));
  await compare("Emptyvale");
  await ready();
  assert.ok((await page.locator(".month-readout").filter({ hasText: "Emptyvale" }).innerText()).includes("No recorded observations"));
  assert.equal(await monthlyTable.locator("tbody tr").count(), 12);
  await page.locator('summary[aria-label="Anchor suburb: Hocking"]').click();
  await page.getByRole("combobox", { name: "Search suburb or postcode", exact: true }).fill("Unpriced");
  await page.locator(".suburb-selection > .suburb-picker .picker-results").getByRole("option", { name: "Unpriced 6000", exact: true }).click();
  await ready();
  assert.match(await page.locator("h1").innerText(), /^Unpriced vs Emptyvale/);
  await page.getByRole("button", { name: "Remove comparison suburb", exact: true }).click();
  await ready();
  assert.equal(await page.locator(".price-card svg").count(), 0);
  assert.match(await page.locator(".price-card .chart-empty").innerText(), /No disclosed prices/);
  assert.ok(requests.every(request => !/(suburb-cohorts|sales-heatmap|annual-repeat-sales)$/.test(request.endpoint)));
  await page.goto(new URL("/?view=unknown&suburb=hocking&compare=hocking&months=7&bedrooms=9", baseUrl).href);
  await ready();
  await page.waitForURL(url => url.search === "?suburb=hocking");
  const discoverStart = requests.length;
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await page.getByRole("heading", { name: "Discover suburbs" }).waitFor();
  const discovery = page.locator(".discovery-market");
  await discovery.getByRole("button", { name: "Compare with Pearsall" }).waitFor();
  assert.equal(await discovery.locator("svg").count(), 1);
  await discovery.getByLabel("Maximum median price (AUD)").fill("700000");
  await discovery.getByText("No candidates match these filters.").waitFor();
  await discovery.getByLabel("Maximum median price (AUD)").fill("");
  await discovery.getByLabel("Minimum median-price change (%)").fill("9");
  await discovery.getByText("No candidates match these filters.").waitFor();
  await discovery.getByLabel("Minimum median-price change (%)").fill("");
  await page.getByRole("button", { name: "Advanced matching", exact: true }).click();
  await page.getByRole("button", { name: "Recorded sales", exact: true }).click();
  const recommended = page.getByRole("button", { name: "Compare Hocking with Unpriced" });
  await recommended.waitFor();
  assert.deepEqual(requests.slice(discoverStart).map(request => request.endpoint), ["/api/analytics/suburb-cohorts"]);
  await recommended.click();
  await ready();
  await page.waitForURL(url => url.searchParams.get("compare") === "unpriced");
  await page.goBack();
  await page.getByRole("heading", { name: "Discover suburbs" }).waitFor();
  await page.goForward();
  await ready();
  assert.match(await page.locator("h1").innerText(), /Hocking vs Unpriced/);
  await page.reload();
  await ready();
  assert.match(await page.locator("h1").innerText(), /Hocking vs Unpriced/);

  const marketStart = requests.length;
  await page.getByRole("button", { name: "Perth market", exact: true }).click();
  await page.getByRole("heading", { name: "Perth market", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".heatmap-section")?.getAttribute("aria-busy") === "false");
  assert.equal(await page.locator(".toolbar-filters").count(), 0);
  const marketRequests = new Set(requests.slice(marketStart).map(request => request.endpoint));
  assert.deepEqual(marketRequests, new Set(["/api/analytics/sales-heatmap", "/api/analytics/annual-repeat-sales"]));
  const map = page.locator(".heatmap-section");
  const slider = map.getByRole("slider", { name: "Month" });
  await slider.press("Home");
  await map.locator(".heatmap-timeline-heading").getByText("Jan 2025").waitFor();
  await map.getByRole("button", { name: "Play timeline" }).click();
  const fixed = map.getByRole("button", { name: "Fixed", exact: true });
  assert.equal(await fixed.getAttribute("aria-pressed"), "true");
  await map.getByRole("list", { name: "Fixed bins for sales volume" }).getByText("Over 5 to 20").waitFor();
  const hockingBoundary = map.getByRole("button", { name: /^Hocking, postcode/ });
  const colour = await hockingBoundary.getAttribute("fill");
  await map.getByRole("button", { name: "Play timeline" }).and(map.locator("button:disabled")).waitFor();
  await map.locator(".heatmap-timeline-heading").getByText("Mar 2025").waitFor();
  await page.waitForFunction(() => document.querySelector(".heatmap-section")?.getAttribute("aria-busy") === "false");
  assert.equal(await hockingBoundary.getAttribute("fill"), colour);
  await map.getByRole("button", { name: "Sales / month" }).click();
  await map.getByRole("list", { name: "Fixed bins for sales per month" }).getByText("Over 8 to 15").waitFor();

  failHeatmapMonth = true;
  await map.getByRole("button", { name: "6 months", exact: true }).click();
  await slider.press("Home");
  await map.getByRole("button", { name: "Play timeline" }).click();
  await map.getByRole("alert").filter({ hasText: "Sales activity could not be loaded" }).waitFor();
  assert.equal(await map.getByRole("button", { name: "Pause timeline" }).count(), 0);
  failHeatmapMonth = false;
  await map.getByRole("button", { name: "Retry", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".heatmap-section")?.getAttribute("aria-busy") === "false");

  await page.getByRole("button", { name: /^Alkimos, postcode/ }).press("Enter");
  await page.getByRole("button", { name: "Compare with anchor" }).click();
  await ready();
  assert.match(await page.locator("h1").innerText(), /Hocking vs Alkimos/);
  await page.getByRole("button", { name: "Perth market", exact: true }).click();
  await page.getByRole("button", { name: /^Alkimos, postcode/ }).press("Enter");
  await page.getByRole("button", { name: "Explore this suburb" }).click();
  await ready();
  assert.match(await page.locator("h1").innerText(), /^Alkimos/);
  assert.equal(new URL(page.url()).searchParams.has("compare"), false);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.comparison-selection summary[aria-label^="Compare:"]').focus();
  await page.keyboard.press("Enter");
  const comparisonInput = page.getByRole("combobox", { name: "Search comparison suburb or postcode" });
  await comparisonInput.fill("Hocking");
  await comparisonInput.press("ArrowDown");
  assert.ok(await comparisonInput.getAttribute("aria-activedescendant"));
  await comparisonInput.press("Enter");
  await ready();
  assert.match(await page.locator("h1").innerText(), /Alkimos vs Hocking/);
  await page.setViewportSize({ width: 320, height: 740 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const primaryFilter = await page.locator(".toolbar-filters").getByRole("button", { name: "4", exact: true }).boundingBox();
  assert.ok(primaryFilter.width >= 44 && primaryFilter.height >= 44);
  assert.deepEqual(failures, []);
  const report = { fixtureOnly: true, servingDatabaseQueried: false, status: "passed", browser: browser.version(),
    scenarios: ["single suburb", "comparison excludes primary", "two series with grouped geometry", "average lines", "aligned monthly table", "selected month and tooltip", "CSV identities", "PNG export",
      "desktop and mobile layout", "shared period and bedroom filters", "comparison removal", "delayed response cancellation",
      "independent sales and insights retries", "partial CSV export", "undisclosed prices", "empty comparison", "no disclosed prices",
      "URL validation, back, forward and reload", "view request isolation", "cohort and map navigation", "keyboard combobox", "indexed prices and range shading", "postcode ranges and land statistics",
      "affordability discovery", "fixed-scale playback and retry", "clipboard PNG via fixture clipboard"],
    chartGeometry: { singleVolume: singleGeometry, pairedVolume: pairedGeometry, price: priceGeometry,
      period: periodGeometry, bedrooms: bedroomGeometry }, requests, pageErrors: failures };
  await fs.writeFile(path.join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ status: report.status, scenarios: report.scenarios, output }));
} catch (error) {
  await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(output, "failure.json"), `${JSON.stringify({ message: error.message, pageErrors: failures,
    requests, visibleText: (await page.locator("body").innerText()).slice(0, 10000) }, null, 2)}\n`);
  throw error;
} finally {
  await browser.close();
}
