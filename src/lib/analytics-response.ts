import { z } from "zod";

const numeric = z.union([z.number(), z.string().refine(value => value.trim() !== "" && Number.isFinite(Number(value)))]);
const value = numeric.nullable();
const count = numeric.refine(value => Number.isSafeInteger(Number(value)) && Number(value) >= 0);
const date = z.string().refine(value => z.iso.date().safeParse(value.slice(0, 10)).success);
const postcode = z.string().regex(/^6\d{3}$/);
const suburbKey = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
const suburb = z.object({
  suburb_key: suburbKey,
  suburb: z.string().min(1),
  canonical_postcode: postcode,
  sale_count: count,
});
const price = z.object({
  median_price_aud: value,
  average_price_aud: value,
  minimum_price_aud: value,
  maximum_price_aud: value,
});

export const suburbsResponse = z.object({ data: suburb.array() });
export const salesResponse = z.object({ data: price.extend({
  suburb: z.string().min(1), postcode, sale_month: date, sale_count: count, priced_sales: count.optional(),
}).array() });
export const insightsResponse = z.object({
  summary: z.object({
    sale_count: count, priced_sales: count, median_price_aud: value, average_price_aud: value,
    land_sample: count, land_price_correlation: value, median_land_size_sqm: value,
  }),
  rolling: z.object({
    current_from: date, current_to: date, prior_from: date, prior_to: date,
    current_sale_count: count, current_priced_sales: count, current_median_price_aud: value,
    prior_sale_count: count, prior_priced_sales: count, prior_median_price_aud: value,
  }).nullish().transform(value => value ?? null),
  bedrooms: z.object({ segment_label: z.union([z.string(), z.number()]), sale_count: count, median_price_aud: value }).array(),
});
export const cohortsResponse = z.object({ data: suburb.extend({
  priced_sales: count, median_price_aud: value,
  prior_sale_count: count.optional(), prior_priced_sales: count.optional(), prior_median_price_aud: value.optional(),
}).array() });

const postcodePeer = suburb.extend({
  ...price.shape,
  priced_sales: count,
  p10_price_aud: value,
  p90_price_aud: value,
  sale_count_percentile: value,
  median_price_percentile: value,
});
export const peersResponse = z.object({ data: postcodePeer.array() });
export type PeerRow = z.infer<typeof postcodePeer>;
