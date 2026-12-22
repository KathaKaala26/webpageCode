import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { defaultProductImage, wixImage } from "@/lib/products";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

// Admin edits bypass this entirely via updateTag("catalog") — see src/lib/pricing.ts's
// cachedCatalogData comment for why this number only bounds staleness for out-of-band DB
// changes, not normal admin edits, and why it shouldn't be dropped much further.
//
// Tried scoping these to a per-slug tag (constructing unstable_cache fresh per request instead
// of once at module scope) to shrink an edit's invalidation blast radius — reverted during a
// live incident where this exact route hung with no response at all even after the underlying
// Postgres connection-pool issue was confirmed resolved (healthy CPU/RAM, connections well under
// the pooler's cap). Calling unstable_cache() freshly per-request isn't the documented pattern
// (it's meant to be defined once at module scope, as below), and reverting this file specifically
// — with every other change from the incident left in place — was what restored the route.
// Correct behavior over the stampede-prevention optimization until that pattern is verified safe.
const cachedImageOverride = unstable_cache(
  (slug: string) => prisma.productImage.findUnique({ where: { slug } }),
  ["catalog:product-image"],
  { tags: ["catalog"], revalidate: 300 }
);

const cachedCreatedProductImage = unstable_cache(
  (slug: string) => prisma.product.findUnique({ where: { slug }, select: { image: true } }),
  ["catalog:created-product-image"],
  { tags: ["catalog"], revalidate: 300 }
);

// Additional gallery images (position 2/3, requested via ?n=2 / ?n=3) — see
// prisma/schema.prisma's ProductGalleryImage comment. Position 1 (no ?n, or any other value)
// keeps using the two lookups above, completely unchanged.
const cachedGalleryImage = unstable_cache(
  (slug: string, position: number) => prisma.productGalleryImage.findUnique({ where: { slug_position: { slug, position } } }),
  ["catalog:product-gallery-image"],
  { tags: ["catalog"], revalidate: 300 }
);

export async function GET(req: Request, { params }: Params) {
  const { slug } = await params;
  const n = new URL(req.url).searchParams.get("n");
  const position = n === "2" || n === "3" ? Number(n) : null;
  try {
    let url: string | undefined;
    if (position) {
      url = (await cachedGalleryImage(slug, position))?.url;
    } else {
      const override = await cachedImageOverride(slug);
      url = override?.url ?? defaultProductImage(slug);
      if (!url) {
        // Not a static catalogue slug — check the admin-created Product table.
        const created = await cachedCreatedProductImage(slug);
        url = created?.image;
      }
    }
    if (!url) return new NextResponse("Not found", { status: 404 });

    const upstream = await fetch(wixImage(url, 2000, 2000), { next: { revalidate: 86400, tags: ["catalog"] } });
    if (!upstream.ok || !upstream.body) {
      return new NextResponse("Image unavailable", { status: 502 });
    }

    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "image/jpeg",
        "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch (err) {
    console.error(`[img/${slug}]`, err);
    return new NextResponse("Image unavailable", { status: 502 });
  }
}
