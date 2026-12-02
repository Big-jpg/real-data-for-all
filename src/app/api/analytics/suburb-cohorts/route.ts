import { z } from "zod";
import { motherduck } from "@/lib/motherduck";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  bedrooms: z.coerce.number().int().min(1).max(6).optional(),
}).refine(({ from, to }) => from <= to, { path: ["to"], message: "End date must not precede start date" });

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  const { from, to, bedrooms } = parsed.data;
  const sql = motherduck();
  try {
    const dateRange = sql.unsafe(`f.sold_date BETWEEN DATE '${from}' AND DATE '${to}'`);
    const bedroomFilter = bedrooms ? sql`AND f.bedrooms=${bedrooms}` : sql``;
    const rows = await sql`
      SELECT d.suburb_key, d.suburb, d.canonical_postcode, count(*)::bigint sale_count,
        count(f.price_aud)::bigint priced_sales,
        percentile_cont(.5) WITHIN GROUP (ORDER BY f.price_aud)
          FILTER (WHERE f.price_aud IS NOT NULL)::bigint median_price_aud
      FROM suburb_sale_facts f
      JOIN suburb_dimension d ON d.suburb_key = f.suburb_key
      WHERE ${dateRange} ${bedroomFilter}
      GROUP BY d.suburb_key, d.suburb, d.canonical_postcode
      ORDER BY d.suburb_key
    `;
    return Response.json({
      data: rows,
      meta: { source: "motherduck", filters: { from, to, bedrooms: bedrooms ?? null } },
    }, { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } });
  } finally {
    await sql.end();
  }
}
