import type { Metadata } from "next";
import Link from "next/link";
import { isAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { formatMoney } from "@/lib/format";
import { products } from "@/lib/products";
import { baseCatalog } from "@/lib/pricing";
import { DEFAULT_USD_TO_GBP } from "@/lib/currency";
import { HOME_SECTIONS, HOME_SECTION_LABEL } from "@/lib/home";
import LoginForm from "./LoginForm";
import ImageUploadForm from "./ImageUploadForm";
import GalleryImageUploadForm from "./GalleryImageUploadForm";
import PriceEditForm from "./PriceEditForm";
import AvailabilityEditForm from "./AvailabilityEditForm";
import ExchangeRateForm from "./ExchangeRateForm";
import SizeAddForm from "./SizeAddForm";
import DescriptionEditForm from "./DescriptionEditForm";
import TitleEditForm from "./TitleEditForm";
import CreateProductForm from "./CreateProductForm";
import ProductSearchFilter from "./ProductSearchFilter";
import VideoEditor from "./VideoEditor";
import {
  confirmProductVideoUpload,
  confirmSiteVideoUpload,
  createProductVideoUploadUrl,
  createSiteVideoUploadUrl,
  hideProduct,
  logout,
  removeAllProductPrices,
  removeProductDescription,
  removeGalleryImage,
  removeProductImage,
  removeProductPrice,
  removeProductSize,
  removeProductTitle,
  removeProductVideo,
  removeSiteVideo,
  restoreProduct,
  setProductVideoYoutube,
  setSiteVideoYoutube,
  toggleEnquiry,
  updateHomeSections,
  updateOrderStatus,
  updateProductKind,
} from "./actions";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  PENDING_PAYMENT: "Awaiting payment",
  PAID: "Paid",
  COD_PENDING: "COD – new",
  PROCESSING: "Processing",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const STATUS_TONE: Record<string, string> = {
  PENDING_PAYMENT: "bg-ink/10 text-ink-soft",
  PAID: "bg-leaf/15 text-leaf",
  COD_PENDING: "bg-haldi/25 text-maroon",
  PROCESSING: "bg-haldi/25 text-maroon",
  SHIPPED: "bg-sky-100 text-sky-800",
  DELIVERED: "bg-leaf/15 text-leaf",
  CANCELLED: "bg-sindoor/10 text-sindoor-dark",
};

type SP = Promise<{ tab?: string; status?: string }>;

export default async function AdminPage({ searchParams }: { searchParams: SP }) {
  if (!(await isAdmin())) {
    return (
      <section className="container-kk py-16">
        <h1 className="text-center text-4xl font-semibold">Store admin</h1>
        <LoginForm />
      </section>
    );
  }

  const { tab = "orders", status } = await searchParams;
  const validStatus = status && STATUS_LABEL[status] ? status : undefined;

  // Each query is isolated with .catch() so one broken table (e.g. a schema
  // change that hasn't been pushed to the database yet) degrades that one
  // section instead of taking down the whole admin page with a 500.
  const errors: string[] = [];
  const logErr = (label: string, e: unknown) => {
    console.error(`[admin:${label}]`, e);
    errors.push(label);
  };

  const [orders, enquiries, counts, unhandledCount, images, galleryImages, prices, exchangeRate, kinds, sizes, descriptions, homeItems, availabilityRows, titleRows, visibilityRows, videoRows, siteVideo, catalog] = await Promise.all([
    tab === "orders"
      ? prisma.order
          .findMany({
            where: validStatus ? { status: validStatus as never } : { NOT: { status: "PENDING_PAYMENT" } },
            include: { items: true },
            orderBy: { createdAt: "desc" },
            take: 100,
          })
          .catch((e) => {
            logErr("orders", e);
            return [];
          })
      : Promise.resolve([]),
    tab === "messages"
      ? prisma.enquiry
          .findMany({ orderBy: { createdAt: "desc" }, take: 100 })
          .catch((e) => {
            logErr("messages", e);
            return [];
          })
      : Promise.resolve([]),
    prisma.order
      .groupBy({ by: ["status"], _count: true })
      .catch((e) => {
        logErr("order-counts", e);
        return [];
      }),
    prisma.enquiry.count({ where: { handled: false } }).catch((e) => {
      logErr("unhandled-count", e);
      return 0;
    }),
    tab === "products"
      ? prisma.productImage.findMany().catch((e) => {
          logErr("images", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productGalleryImage.findMany().catch((e) => {
          logErr("gallery-images", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productPrice.findMany().catch((e) => {
          logErr("prices", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.exchangeRate.findUnique({ where: { id: 1 } }).catch((e) => {
          logErr("exchange-rate", e);
          return null;
        })
      : Promise.resolve(null),
    tab === "products"
      ? prisma.productKindOverride.findMany().catch((e) => {
          logErr("kinds", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productSize.findMany({ orderBy: { updatedAt: "asc" } }).catch((e) => {
          logErr("sizes", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productDescriptionOverride.findMany().catch((e) => {
          logErr("descriptions", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.homeSectionItem.findMany().catch((e) => {
          logErr("home-sections", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productAvailabilityOverride.findMany().catch((e) => {
          logErr("availability", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productTitleOverride.findMany().catch((e) => {
          logErr("titles", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productVisibilityOverride.findMany().catch((e) => {
          logErr("visibility", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.productVideo.findMany().catch((e) => {
          logErr("videos", e);
          return [];
        })
      : Promise.resolve([]),
    tab === "products"
      ? prisma.siteVideo.findUnique({ where: { id: 1 } }).catch((e) => {
          logErr("site-video", e);
          return null;
        })
      : Promise.resolve(null),
    tab === "products"
      ? baseCatalog().catch((e) => {
          logErr("catalog", e);
          return products;
        })
      : Promise.resolve(products),
  ]);
  const countOf = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const imageOverrideOf = (slug: string) => images.find((i) => i.slug === slug);
  const galleryImagesOf = (slug: string) => galleryImages.filter((g) => g.slug === slug);
  const priceOverrideOf = (slug: string) => prices.find((i) => i.slug === slug);
  const kindOf = (slug: string) => kinds.find((k) => k.slug === slug)?.kind ?? "ART_FRAME";
  const sizesOf = (slug: string) => sizes.filter((s) => s.slug === slug);
  const descriptionOverrideOf = (slug: string) => descriptions.find((d) => d.slug === slug);
  const homeSectionsOf = (slug: string) => homeItems.filter((h) => h.slug === slug);
  const availabilityOf = (slug: string, fallback: boolean) => availabilityRows.find((a) => a.slug === slug)?.available ?? fallback;
  const titleOverrideOf = (slug: string) => titleRows.find((t) => t.slug === slug);
  const hiddenOf = (slug: string) => visibilityRows.find((v) => v.slug === slug)?.hidden ?? false;
  const videoOverrideOf = (slug: string) => videoRows.find((v) => v.slug === slug);

  return (
    <section className="container-kk py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl font-semibold">Store admin</h1>
        <form action={logout}>
          <button className="btn-outline h-10 px-4">Sign out</button>
        </form>
      </div>

      {errors.length > 0 && (
        <p className="mt-4 rounded-xl bg-sindoor/10 px-4 py-3 text-sm font-semibold text-sindoor-dark">
          Some data couldn't load ({errors.join(", ")}) — the database may be out of sync with the app. Try reloading; if it
          keeps happening, run <code>npm run db:push</code> against the production database.
        </p>
      )}

      <nav className="mt-6 flex gap-2 border-b border-ink/10">
        {[
          ["orders", "Orders"],
          ["messages", `Chat messages${unhandledCount > 0 ? ` (${unhandledCount})` : ""}`],
          ["products", "Products"],
        ].map(([k, label]) => (
          <Link key={k} href={`/admin?tab=${k}`} className={`-mb-px border-b-2 px-4 py-3 text-sm font-bold ${tab === k ? "border-sindoor text-sindoor" : "border-transparent text-ink-soft"}`}>
            {label}
          </Link>
        ))}
      </nav>

      {tab === "orders" && (
        <>
          <div className="mt-5 flex gap-2 overflow-x-auto pb-2">
            <Link href="/admin?tab=orders" className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${!validStatus ? "bg-maroon text-white" : "bg-white"}`}>
              All placed
            </Link>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <Link key={k} href={`/admin?tab=orders&status=${k}`} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${validStatus === k ? "bg-maroon text-white" : "bg-white"}`}>
                {v} ({countOf(k)})
              </Link>
            ))}
          </div>

          {orders.length === 0 ? (
            <p className="card mt-6 p-8 text-center text-ink-soft">No orders here yet.</p>
          ) : (
            <ul className="mt-6 space-y-4">
              {orders.map((o) => (
                <li key={o.id} className="card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-display text-xl font-semibold text-maroon">{o.orderNumber}</p>
                      <p className="text-xs text-ink-soft">{o.createdAt.toLocaleString("en-US", { timeZone: "America/Chicago" })} CT</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS_TONE[o.status]}`}>{STATUS_LABEL[o.status]}</span>
                      <span className="rounded-full bg-shankh px-3 py-1 text-xs font-bold">{o.paymentMethod === "COD" ? "Cash on delivery" : "Stripe"}</span>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-4 text-sm md:grid-cols-3">
                    <div>
                      <p className="font-bold">{o.customerName}</p>
                      <p><a className="text-sindoor" href={`mailto:${o.email}`}>{o.email}</a></p>
                      <p><a className="text-sindoor" href={`tel:${o.phone}`}>{o.phone}</a></p>
                    </div>
                    <div className="text-ink-soft">
                      {o.addressLine1}
                      {o.addressLine2 && <>, {o.addressLine2}</>}
                      <br />
                      {o.city}, {o.region} {o.postalCode}, {o.country}
                      {o.notes && <p className="mt-2 italic">“{o.notes}”</p>}
                    </div>
                    <div>
                      <ul className="space-y-1">
                        {o.items.map((it) => (
                          <li key={it.id}>
                            {it.quantity} × {it.title}
                            {it.sizeLabel && <> — {it.sizeLabel}</>} <span className="text-ink-soft">({it.purchaseCode})</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 font-extrabold">Total {formatMoney(o.totalCents, o.currency)}</p>
                    </div>
                  </div>
                  <form action={updateOrderStatus} className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink/10 pt-4">
                    <input type="hidden" name="id" value={o.id} />
                    <label htmlFor={`st-${o.id}`} className="text-sm font-semibold">Status</label>
                    <select id={`st-${o.id}`} name="status" defaultValue={o.status} className="field w-auto py-2">
                      {Object.entries(STATUS_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                    <button className="btn-primary h-10 px-4">Update</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {tab === "messages" && (
        <ul className="mt-6 space-y-4">
          {enquiries.length === 0 && <p className="card p-8 text-center text-ink-soft">No chat messages yet.</p>}
          {enquiries.map((e) => (
            <li key={e.id} className={`card p-5 ${e.handled ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{e.name}</p>
                  <a className="text-sm text-sindoor" href={`mailto:${e.email}?subject=${encodeURIComponent("Re: your message to Katha & Kaala")}`}>{e.email}</a>
                </div>
                <p className="text-xs text-ink-soft">{e.createdAt.toLocaleString("en-US", { timeZone: "America/Chicago" })} CT{e.page ? ` · ${e.page}` : ""}</p>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-sm">{e.message}</p>
              <form action={toggleEnquiry} className="mt-3">
                <input type="hidden" name="id" value={e.id} />
                <input type="hidden" name="handled" value={String(!e.handled)} />
                <button className="text-sm font-bold text-maroon hover:underline">{e.handled ? "Mark as new" : "Mark as handled"}</button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {tab === "products" && (
        <>
          <div className="card mt-6 p-4">
            <p className="text-sm font-bold text-maroon">Create a new product</p>
            <p className="mt-1 text-xs text-ink-soft">
              Adds a brand-new catalogue item — pick a section to put it on Shop, Puja Essentials, or Books.
            </p>
            <div className="mt-3">
              <CreateProductForm categories={Array.from(new Set(catalog.map((p) => p.category)))} />
            </div>
          </div>

          <div className="card mt-6 p-4">
            <p className="text-sm font-bold text-maroon">UK checkout exchange rate</p>
            <p className="mt-1 text-xs text-ink-soft">Used to convert USD catalogue prices to GBP for United Kingdom orders at checkout.</p>
            <div className="mt-2">
              <ExchangeRateForm usdToGbp={exchangeRate?.usdToGbp ?? DEFAULT_USD_TO_GBP} />
            </div>
          </div>

          <div className="card mt-6 p-4">
            <p className="text-sm font-bold text-maroon">Site-wide video (More About Us page)</p>
            <p className="mt-1 text-xs text-ink-soft">Shown once, on the More About Us page — e.g. an "our story" or artisan-process clip.</p>
            <div className="mt-2">
              <VideoEditor
                source={siteVideo?.source}
                setYoutube={setSiteVideoYoutube}
                mintUploadUrl={createSiteVideoUploadUrl}
                confirmUpload={confirmSiteVideoUpload}
                remove={removeSiteVideo}
              />
            </div>
          </div>

          {prices.length > 0 && (
            <div className="card mt-4 flex flex-wrap items-center justify-between gap-3 p-4">
              <p className="text-sm text-ink-soft">
                {prices.length} product{prices.length === 1 ? "" : "s"} currently {prices.length === 1 ? "has" : "have"} a custom price override.
              </p>
              <form action={removeAllProductPrices}>
                <button className="text-xs font-bold text-sindoor hover:underline">Revert ALL to catalogue prices</button>
              </form>
            </div>
          )}
        <ProductSearchFilter />
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.map((p) => {
            const imageOverride = imageOverrideOf(p.slug);
            const priceOverride = priceOverrideOf(p.slug);
            const src = imageOverride ? `/img/${p.slug}?v=${imageOverride.updatedAt.getTime()}` : `/img/${p.slug}`;
            const currentPriceCents = priceOverride?.priceCents ?? p.priceCents;
            const kind = kindOf(p.slug);
            const productSizes = sizesOf(p.slug);
            const descriptionOverride = descriptionOverrideOf(p.slug);
            const currentDescription = descriptionOverride ? descriptionOverride.description : p.description;
            const productHomeItems = homeSectionsOf(p.slug);
            const available = availabilityOf(p.slug, p.available);
            const titleOverride = titleOverrideOf(p.slug);
            const currentTitle = titleOverride ? titleOverride.title : p.title;
            const hidden = hiddenOf(p.slug);
            const videoOverride = videoOverrideOf(p.slug);

            async function mintProductVideoUpload(args: { contentType: string; size: number }) {
              "use server";
              return createProductVideoUploadUrl({ slug: p.slug, ...args });
            }
            async function confirmProductVideoUploadForSlug(args: { path: string }) {
              "use server";
              return confirmProductVideoUpload({ slug: p.slug, path: args.path });
            }

            return (
              <li
                key={p.slug}
                data-product-card
                data-search={`${p.title} ${p.category}`.toLowerCase()}
                className={`card space-y-3 p-4 ${hidden ? "opacity-60" : ""}`}
              >
                <div className="relative aspect-square overflow-hidden rounded-xl bg-shankh-dark">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={p.title} className="h-full w-full object-cover" />
                </div>
                <div>
                  <p className="text-sm font-bold">{p.title}</p>
                  <p className="text-xs text-ink-soft">
                    {p.purchaseCode} · {imageOverride ? "Custom image" : "Original image"}
                    {hidden && " · Removed from site"}
                  </p>
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <form action={hidden ? restoreProduct : hideProduct}>
                    <input type="hidden" name="slug" value={p.slug} />
                    <button className={`text-xs font-bold hover:underline ${hidden ? "text-leaf" : "text-sindoor"}`}>
                      {hidden ? "Restore to site" : "Remove from site"}
                    </button>
                  </form>
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">
                    Title{titleOverride ? (currentTitle ? " (custom)" : " (hidden)") : ""}
                  </p>
                  <div className="mt-2">
                    <TitleEditForm slug={p.slug} title={currentTitle} />
                  </div>
                  {titleOverride && (
                    <form action={removeProductTitle} className="mt-2">
                      <input type="hidden" name="slug" value={p.slug} />
                      <button className="text-xs font-bold text-sindoor hover:underline">Revert to original title</button>
                    </form>
                  )}
                </div>

                <ImageUploadForm slug={p.slug} />
                {imageOverride && (
                  <form action={removeProductImage}>
                    <input type="hidden" name="slug" value={p.slug} />
                    <button className="text-xs font-bold text-sindoor hover:underline">Revert to original image</button>
                  </form>
                )}

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">Additional images (optional, up to 2 more)</p>
                  {([2, 3] as const).map((position) => {
                    const g = galleryImagesOf(p.slug).find((x) => x.position === position);
                    return (
                      <div key={position} className="mt-2 flex items-center gap-2">
                        {g && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/img/${p.slug}?n=${position}&v=${g.updatedAt.getTime()}`}
                            alt=""
                            className="h-12 w-12 rounded-lg object-cover"
                          />
                        )}
                        <GalleryImageUploadForm slug={p.slug} position={position} />
                        {g && (
                          <form action={removeGalleryImage}>
                            <input type="hidden" name="slug" value={p.slug} />
                            <input type="hidden" name="position" value={position} />
                            <button className="text-xs font-bold text-sindoor hover:underline">Remove</button>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">
                    Video{videoOverride ? ` (${videoOverride.source === "YOUTUBE" ? "YouTube" : "uploaded"})` : ""}
                  </p>
                  <div className="mt-2">
                    <VideoEditor
                      slug={p.slug}
                      source={videoOverride?.source}
                      setYoutube={setProductVideoYoutube}
                      mintUploadUrl={mintProductVideoUpload}
                      confirmUpload={confirmProductVideoUploadForSlug}
                      remove={removeProductVideo}
                    />
                  </div>
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">
                    Price · {formatMoney(currentPriceCents)}{priceOverride ? " (custom)" : ""}
                  </p>
                  <div className="mt-2">
                    <PriceEditForm slug={p.slug} priceCents={currentPriceCents} />
                  </div>
                  {priceOverride && (
                    <form action={removeProductPrice} className="mt-2">
                      <input type="hidden" name="slug" value={p.slug} />
                      <button className="text-xs font-bold text-sindoor hover:underline">Revert to original price</button>
                    </form>
                  )}
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <AvailabilityEditForm slug={p.slug} available={available} />
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">Kind</p>
                  <form action={updateProductKind} className="mt-2 flex items-center gap-2">
                    <input type="hidden" name="slug" value={p.slug} />
                    <select name="kind" defaultValue={kind} className="field h-9 w-auto py-1 text-xs">
                      <option value="ART_FRAME">Art Frame</option>
                      <option value="HOME_DECOR">Home Decor</option>
                    </select>
                    <button type="submit" className="btn-outline h-9 px-3 text-xs">Save</button>
                  </form>
                </div>

                {kind === "ART_FRAME" && (
                  <div className="border-t border-ink/10 pt-3">
                    <p className="text-xs font-bold text-ink-soft">Sizes</p>
                    {productSizes.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {productSizes.map((s) => (
                          <li key={s.label} className="flex items-center justify-between gap-2 text-xs">
                            <span>{s.label} — {formatMoney(s.priceCents)}</span>
                            <form action={removeProductSize}>
                              <input type="hidden" name="slug" value={p.slug} />
                              <input type="hidden" name="label" value={s.label} />
                              <button className="font-bold text-sindoor hover:underline">Remove</button>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2">
                      <SizeAddForm slug={p.slug} />
                    </div>
                  </div>
                )}

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">
                    Description{descriptionOverride ? " (custom)" : ""}
                  </p>
                  <div className="mt-2">
                    <DescriptionEditForm slug={p.slug} description={currentDescription} />
                  </div>
                  {descriptionOverride && (
                    <form action={removeProductDescription} className="mt-2">
                      <input type="hidden" name="slug" value={p.slug} />
                      <button className="text-xs font-bold text-sindoor hover:underline">Reset to default description</button>
                    </form>
                  )}
                </div>

                <div className="border-t border-ink/10 pt-3">
                  <p className="text-xs font-bold text-ink-soft">Home page sections</p>
                  <p className="mt-1 text-[11px] text-ink-soft">
                    Unchecked for every product in a section = that section falls back to the site's built-in defaults.
                  </p>
                  <form action={updateHomeSections} className="mt-2 space-y-1.5">
                    <input type="hidden" name="slug" value={p.slug} />
                    {HOME_SECTIONS.map((section) => {
                      const item = productHomeItems.find((h) => h.section === section);
                      return (
                        <div key={section} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            id={`${p.slug}-${section}`}
                            name={`section_${section}`}
                            defaultChecked={Boolean(item)}
                            className="h-4 w-4"
                          />
                          <label htmlFor={`${p.slug}-${section}`} className="flex-1">{HOME_SECTION_LABEL[section]}</label>
                          <span className="text-ink-soft">Order</span>
                          <input
                            type="number"
                            name={`order_${section}`}
                            defaultValue={item?.position ?? 0}
                            className="field h-7 w-14 py-0.5 text-xs"
                          />
                        </div>
                      );
                    })}
                    <button type="submit" className="btn-outline h-9 px-3 text-xs">Save</button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </section>
  );
}
