import { z } from "zod";
import { motherduck } from "@/lib/motherduck";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  months: z.coerce.number().int().min(1).max(120).optional(),
  bedrooms: z.coerce.number().int().min(1).max(6).optional(),
}).refine(({ from, to }) => from <= to, { path: ["to"], message: "End date must not precede start date" });

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  const { from, to, months, bedrooms } = parsed.data;
  const sql = motherduck();
  try {
    // Date and interval literals are constrained by the query schema.
    const currentFrom = sql.unsafe(`DATE '${from}'`);
    const currentTo = sql.unsafe(`DATE '${to}'`);
    const priorFrom = months
      ? sql.unsafe(`(DATE '${from}' - INTERVAL '${months} months')::date`)
      : sql.unsafe(`(DATE '${from}' - (((DATE '${to}' - DATE '${from}') + 1)::integer))::date`);
    const current = sql`f.sold_date >= p.current_from`;
    const prior = sql`f.sold_date < p.current_from`;
    const bedroomFilter = bedrooms ? sql`AND f.bedrooms=${bedrooms}` : sql``;
    const rows = await sql`
      WITH periods AS (SELECT ${currentFrom} current_from, ${currentTo} current_to, ${priorFrom} prior_from)
      SELECT d.suburb_key, d.suburb, d.canonical_postcode,
        count(*) FILTER (WHERE ${current})::bigint sale_count,
        count(f.price_aud) FILTER (WHERE ${current})::bigint priced_sales,
        percentile_cont(.5) WITHIN GROUP (ORDER BY f.price_aud)
          FILTER (WHERE ${current} AND f.price_aud IS NOT NULL)::bigint median_price_aud,
        count(*) FILTER (WHERE ${prior})::bigint prior_sale_count,
        count(f.price_aud) FILTER (WHERE ${prior})::bigint prior_priced_sales,
        percentile_cont(.5) WITHIN GROUP (ORDER BY f.price_aud)
          FILTER (WHERE ${prior} AND f.price_aud IS NOT NULL)::bigint prior_median_price_aud
      FROM suburb_sale_facts f
      JOIN suburb_dimension d ON d.suburb_key = f.suburb_key
      CROSS JOIN periods p
      WHERE f.sold_date BETWEEN p.prior_from AND p.current_to ${bedroomFilter}
      GROUP BY d.suburb_key, d.suburb, d.canonical_postcode
      HAVING count(*) FILTER (WHERE ${current}) > 0
      ORDER BY d.suburb_key
    `;
    return Response.json({
      data: rows,
      meta: { source: "motherduck", filters: { from, to, months: months ?? null, bedrooms: bedrooms ?? null } },
    }, { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } });
  } finally {
    await sql.end();
  }
}
