import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { productAltText, products } from "@/lib/products";
import { pricedProduct, pricedProducts, productVideoFor } from "@/lib/pricing";
import { formatMoney } from "@/lib/format";
import { commerce, site } from "@/lib/site";
import { siteUrl } from "@/lib/stripe";
import { breadcrumbJsonLd } from "@/lib/seo";
import AddToCartButton from "@/components/AddToCartButton";
import SizeSelector from "@/components/SizeSelector";
import WallPreviewButton from "@/components/WallPreviewButton";
import ProductCard from "@/components/ProductCard";
import ProductVideoPlayer from "@/components/ProductVideoPlayer";
import ProductImageGallery from "@/components/ProductImageGallery";
import { CardIcon, TruckIcon } from "@/components/Icons";

type Params = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return products.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = await pricedProduct((await params).slug);
  if (!p) return {};
  const imageUrls = [p.image, ...p.galleryPositions.map((n) => `${p.image}?n=${n}`)];
  return {
    title: `${p.title} (${p.purchaseCode})`,
    description: p.description.slice(0, 160),
    alternates: { canonical: `/shop/${p.slug}` },
    openGraph: { url: `/shop/${p.slug}`, images: imageUrls.map((u) => ({ url: siteUrl() + u })) },
  };
}

export default async function ProductPage({ params }: Params) {
  const { slug } = await params;
  const [priced, video] = await Promise.all([pricedProducts(), productVideoFor(slug)]);
  const p = priced.find((x) => x.slug === slug);
  if (!p) notFound();

  const related = priced.filter((x) => x.slug !== p.slug && x.category === p.category).slice(0, 3);
  const more = related.length ? related : priced.filter((x) => x.slug !== p.slug).slice(0, 3);

  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    description: p.description,
    sku: p.purchaseCode,
    category: p.category,
    image: [p.image, ...p.galleryPositions.map((n) => `${p.image}?n=${n}`)].map((u) => siteUrl() + u),
    brand: { "@type": "Brand", name: site.name },
    offers: {
      "@type": "Offer",
      priceCurrency: commerce.currency.toUpperCase(),
      price: (p.priceCents / 100).toFixed(2),
      availability: p.available ? "https://schema.org/InStock" : "https://schema.org/SoldOut",
      areaServed: commerce.shipCountries.map((c) => c.code),
    },
  };

  const breadcrumbs = breadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Shop", path: "/shop" },
    { name: p.category, path: `/shop?category=${encodeURIComponent(p.category)}` },
    { name: p.title, path: `/shop/${p.slug}` },
  ]);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
      <div className="container-kk py-8 sm:py-14">
        <nav aria-label="Breadcrumb" className="mb-6 text-sm text-ink-soft">
          <Link href="/shop" className="hover:text-sindoor">
            Shop
          </Link>
          <span className="mx-2">/</span>
          <Link href={`/shop?category=${encodeURIComponent(p.category)}`} className="hover:text-sindoor">
            {p.category}
          </Link>
        </nav>

        <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <ProductImageGallery slug={p.slug} galleryPositions={p.galleryPositions} alt={productAltText(p)} />
            {video && (
              <div className="relative mt-6 aspect-video overflow-hidden rounded-3xl bg-shankh-dark shadow-card">
                <ProductVideoPlayer video={video} title={p.title} />
              </div>
            )}
          </div>

          <div>
            <p className="eyebrow">Purchase Code: {p.purchaseCode}</p>
            <h1 className="mt-2 text-4xl font-semibold leading-tight sm:text-5xl">{p.title}</h1>

            {p.kind === "ART_FRAME" && p.sizes.length > 0 ? (
              <SizeSelector slug={p.slug} available={p.available} sizes={p.sizes} />
            ) : (
              <p className="mt-5 text-3xl font-extrabold text-ink">{formatMoney(p.priceCents)}</p>
            )}

            {p.description && <p className="mt-6 leading-relaxed text-ink-soft">{p.description}</p>}

            <div className="mt-8">
              {!(p.kind === "ART_FRAME" && p.sizes.length > 0) && <AddToCartButton slug={p.slug} available={p.available} withQty />}
              <WallPreviewButton artSrc={p.image} artAlt={p.title} />
            </div>

            <ul className="mt-8 space-y-3 rounded-2xl bg-white p-5 text-sm shadow-card">
              <li className="flex items-start gap-3">
                <TruckIcon className="mt-0.5 h-5 w-5 shrink-0 text-sindoor" />
                <span>
                  Ships across the USA, Canada &amp; UK
                  {commerce.freeShippingThresholdCents > 0 && <> · free shipping over {formatMoney(commerce.freeShippingThresholdCents)}</>}
                </span>
              </li>
              <li className="flex items-start gap-3">
                <CardIcon className="mt-0.5 h-5 w-5 shrink-0 text-sindoor" />
                <span>Pay securely by card or choose cash on delivery</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-sindoor text-[10px] font-bold text-white">✓</span>
                <span>Authentic, sourced directly from artisans in India</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <section className="container-kk pb-6 pt-10">
        <h2 className="text-3xl font-semibold">You may also like</h2>
        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {more.map((x) => (
            <ProductCard key={x.slug} product={x} />
          ))}
        </div>
      </section>
    </>
  );
}
