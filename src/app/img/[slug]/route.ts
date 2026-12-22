import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { defaultProductImage, wixImage } from "@/lib/products";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

// Admin edits bypass this entirely via updateTag(`img:${slug}`) (see revalidateCatalog() in
// src/app/admin/actions.ts) — this number only bounds staleness for out-of-band DB changes, not
// normal admin edits, and shouldn't be dropped much further.
//
// Tagged per-slug (`img:${slug}`), NOT the catalog-wide "catalog" tag used elsewhere: the admin
// page renders an <img> for every position of every product, each a separate call into one of
// the three caches below. Tagging all of them "catalog" meant any single edit anywhere —
// including an unrelated price change — invalidated every product's image cache at once, so the
// next admin page load had to recompute dozens of these concurrently, opening that many
// Postgres connections at once and blowing past Supabase's session-pool cap (pool_size: 15, the
// same ceiling documented in src/lib/prisma.ts's buildClient() comment). Scoping the tag to the
// one slug that actually changed keeps an edit's invalidation blast radius to that product's 1-3
// images instead of the whole catalog.
function cachedImageOverride(slug: string) {
  return unstable_cache(
    (s: string) => prisma.productImage.findUnique({ where: { slug: s } }),
    ["catalog:product-image", slug],
    { tags: [`img:${slug}`], revalidate: 300 }
  )(slug);
}

function cachedCreatedProductImage(slug: string) {
  return unstable_cache(
    (s: string) => prisma.product.findUnique({ where: { slug: s }, select: { image: true } }),
    ["catalog:created-product-image", slug],
    { tags: [`img:${slug}`], revalidate: 300 }
  )(slug);
}

// Additional gallery images (position 2/3, requested via ?n=2 / ?n=3) — see
// prisma/schema.prisma's ProductGalleryImage comment. Position 1 (no ?n, or any other value)
// keeps using the two lookups above, completely unchanged.
function cachedGalleryImage(slug: string, position: number) {
  return unstable_cache(
    (s: string, p: number) => prisma.productGalleryImage.findUnique({ where: { slug_position: { slug: s, position: p } } }),
    ["catalog:product-gallery-image", slug],
    { tags: [`img:${slug}`], revalidate: 300 }
  )(slug, position);
}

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
