"use server";

import { randomBytes } from "crypto";
import { optimizeImage } from "wasm-image-optimization";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath, updateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { ADMIN_COOKIE, adminCookieOptions, isAdmin, makeToken, passwordMatches } from "@/lib/admin";
import { baseCatalog, productExists } from "@/lib/pricing";
import { HOME_SECTIONS } from "@/lib/home";
import { PRODUCT_IMAGES_BUCKET, VIDEOS_BUCKET, supabaseAdmin } from "@/lib/supabaseAdmin";
import { parseYoutubeId } from "@/lib/video";

const PRODUCT_SECTIONS = ["SHOP", "PUJA_ESSENTIALS", "BOOKS"] as const;

const STATUSES = ["PENDING_PAYMENT", "PAID", "COD_PENDING", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"] as const;
type Status = (typeof STATUSES)[number];

// Every admin action below is a Server Action reached from a live request — never let a
// Prisma/Supabase/WASM exception crash the whole action uncaught, since Next.js's fallback for
// that is a generic "This page couldn't load" digest page instead of anything actionable. Each
// function below does its own `isAdmin()`/redirect() and field validation OUTSIDE any try block
// (redirect() works by throwing a special control-flow error that a surrounding catch would
// otherwise swallow, breaking navigation) and wraps only the external-call logic that can
// genuinely throw. Fire-and-forget actions (no useActionState, so no way to show an inline
// error) log and no-op on failure instead of crashing; see also src/app/error.tsx /
// global-error.tsx for a last-resort fallback if anything is still missed.

export async function login(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const pw = String(fd.get("password") ?? "");
  if (!passwordMatches(pw)) return { error: "Incorrect password." };
  (await cookies()).set(ADMIN_COOKIE, makeToken(), adminCookieOptions);
  redirect("/admin");
}

export async function logout() {
  (await cookies()).delete(ADMIN_COOKIE);
  redirect("/admin");
}

export async function updateOrderStatus(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const id = String(fd.get("id") ?? "");
  const status = String(fd.get("status") ?? "") as Status;
  if (!id || !STATUSES.includes(status)) return;
  try {
    await prisma.order.update({ where: { id }, data: { status } });
  } catch (err) {
    console.error("updateOrderStatus failed:", err);
    return;
  }
  revalidatePath("/admin");
}

export async function toggleEnquiry(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const id = String(fd.get("id") ?? "");
  const handled = fd.get("handled") === "true";
  if (!id) return;
  try {
    await prisma.enquiry.update({ where: { id }, data: { handled } });
  } catch (err) {
    console.error("toggleEnquiry failed:", err);
    return;
  }
  revalidatePath("/admin");
}

// Called after the real mutation (DB write / storage upload) has already succeeded, so a
// cache-invalidation hiccup here must never surface as a failure — the data is correct, only
// some pages might serve a stale copy until their own timed revalidation catches up. Without
// this try/catch, every call site above (including fire-and-forget actions with no inline-error
// UI) would let a thrown error escape uncaught and crash the whole action, replacing a
// successful upload with the generic "Something went wrong" page.
// revalidatePath (unlike updateTag) doesn't just mark a cache entry dirty — on Cloudflare,
// OpenNext services it by having the Worker issue itself a background self-fetch to eagerly
// regenerate that page via waitUntil(), outside the triggering request's own lifetime. Calling
// it for every public listing page on every single edit was queuing up far more background
// regeneration work than this Worker/Postgres combo could drain, and a backlog of those
// self-fetches (visible in wrangler tail as repeated "Canceled" requests to the same URL plus
// "waitUntil() tasks did not complete") was itself degrading ordinary request latency, including
// /admin's own. updateTag("catalog") alone is sufficient for correctness — it's what the public
// pages' own cached queries check against, so the next real visitor gets fresh data on demand;
// it just skips the eager pre-warm. Only /admin and this slug's /img lookup are revalidated
// eagerly, since those are the ones the admin needs to see change immediately after their edit.
function revalidateCatalog(slug: string) {
  try {
    updateTag("catalog");
    // Scoped tag for this slug's /img/[slug] lookups — see src/app/img/[slug]/route.ts's
    // comment for why these aren't invalidated via the broad "catalog" tag above.
    updateTag(`img:${slug}`);
    revalidatePath("/admin");
    revalidatePath(`/img/${slug}`);
  } catch (err) {
    console.error(`revalidateCatalog(${slug}) failed:`, err);
  }
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/jfif", "image/pjpeg"];
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".jfif", ".png", ".webp", ".avif"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Browsers report `file.type` inconsistently for less-common extensions — Windows in
// particular often sends an empty string or "image/jfif" (not a registered IANA type) for
// .jfif files, which is just a JPEG with a different extension. Fall back to the file name's
// extension whenever the MIME type isn't one we recognize, rather than rejecting a valid image.
function isAcceptedImageFile(file: File): boolean {
  if (IMAGE_TYPES.includes(file.type)) return true;
  const name = file.name.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
}

// Wix's own CDN resizes/compresses every original catalogue image (see wixImage() in
// lib/products.ts) — admin uploads get no such treatment unless we do it ourselves here, so
// large phone-camera photos were being served at full original size. Match Wix's 2000px cap
// and re-encode to WebP so every upload stays small automatically.
const MAX_IMAGE_DIMENSION = 2000;

async function compressImage(file: File): Promise<{ buffer: Buffer; contentType: string; ext: string }> {
  const input = new Uint8Array(await file.arrayBuffer());
  // wasm-image-optimization (Skia-based) runs as pure WASM, so it works both under plain
  // Node (`next dev`) and inside the Cloudflare Worker — unlike sharp, which needs a native
  // binary unavailable on Workers. `fit: "contain"` preserves aspect ratio like sharp's
  // `fit: "inside"` did, but — unlike sharp's `withoutEnlargement: true` — it will upscale an
  // image smaller than 2000px. Admin uploads are in practice always full-size phone/camera
  // photos (see MAX_IMAGE_DIMENSION comment above), so this edge case is accepted as a minor,
  // unlikely-to-matter behavior change rather than added complexity to special-case it.
  const result = await optimizeImage({
    image: input,
    width: MAX_IMAGE_DIMENSION,
    height: MAX_IMAGE_DIMENSION,
    fit: "contain",
    format: "webp",
    quality: 80,
  });
  if (!result) throw new Error("Image compression failed — unsupported or corrupt file.");
  return { buffer: Buffer.from(result.data), contentType: "image/webp", ext: "webp" };
}

export async function uploadProductImage(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");

  const slug = String(fd.get("slug") ?? "");
  const file = fd.get("file");
  if (!(await productExists(slug))) return { error: "Unknown product." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an image file first." };
  if (!isAcceptedImageFile(file)) return { error: "Use a JPEG, PNG, WebP or AVIF image." };
  if (file.size > MAX_IMAGE_BYTES) return { error: "Image must be under 5MB." };

  try {
    const { buffer, contentType, ext } = await compressImage(file);
    const path = `${slug}/${Date.now()}.${ext}`;
    const supabase = supabaseAdmin();
    const { error: uploadError } = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).upload(path, buffer, { contentType });
    if (uploadError) return { error: `Upload failed: ${uploadError.message}` };

    const { data } = supabase.storage.from(PRODUCT_IMAGES_BUCKET).getPublicUrl(path);
    await prisma.productImage.upsert({
      where: { slug },
      create: { slug, url: data.publicUrl },
      update: { url: data.publicUrl },
    });
  } catch (err) {
    return { error: `Couldn't process that image: ${err instanceof Error ? err.message : "unknown error"}. Try a smaller photo or a different format.` };
  }

  revalidateCatalog(slug);
  return {};
}

export async function removeProductImage(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    await prisma.productImage.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("removeProductImage failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

// Up to 2 additional images per product (position 2 and 3) — position 1 (the cover) stays on
// the uploadProductImage/removeProductImage pair above, untouched. See
// prisma/schema.prisma's ProductGalleryImage comment.
const GALLERY_POSITIONS = [2, 3] as const;

export async function uploadGalleryImage(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");

  const slug = String(fd.get("slug") ?? "");
  const position = Number(fd.get("position"));
  const file = fd.get("file");
  if (!(await productExists(slug))) return { error: "Unknown product." };
  if (!GALLERY_POSITIONS.includes(position as 2 | 3)) return { error: "Invalid image slot." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an image file first." };
  if (!isAcceptedImageFile(file)) return { error: "Use a JPEG, PNG, WebP or AVIF image." };
  if (file.size > MAX_IMAGE_BYTES) return { error: "Image must be under 5MB." };

  try {
    const { buffer, contentType, ext } = await compressImage(file);
    const path = `${slug}/gallery-${position}-${Date.now()}.${ext}`;
    const supabase = supabaseAdmin();
    const { error: uploadError } = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).upload(path, buffer, { contentType });
    if (uploadError) return { error: `Upload failed: ${uploadError.message}` };

    const { data } = supabase.storage.from(PRODUCT_IMAGES_BUCKET).getPublicUrl(path);
    await prisma.productGalleryImage.upsert({
      where: { slug_position: { slug, position } },
      create: { slug, position, url: data.publicUrl },
      update: { url: data.publicUrl },
    });
  } catch (err) {
    return { error: `Couldn't process that image: ${err instanceof Error ? err.message : "unknown error"}. Try a smaller photo or a different format.` };
  }

  revalidateCatalog(slug);
  return {};
}

export async function removeGalleryImage(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  const position = Number(fd.get("position"));
  if (!slug || !GALLERY_POSITIONS.includes(position as 2 | 3)) return;
  try {
    await prisma.productGalleryImage.deleteMany({ where: { slug, position } });
  } catch (err) {
    console.error("removeGalleryImage failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

const VIDEO_TYPES = ["video/mp4", "video/webm"];
// Matches the Supabase project's bucket-level file-size limit (its plan's global max upload
// size) — raising this app-side without also raising the bucket's own limit would just move
// the rejection from here to a less helpful Supabase storage error.
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

// Video files are too large to route through a Server Action (a Vercel serverless function) —
// unlike uploadProductImage, the browser uploads the bytes straight to Supabase Storage using
// a short-lived signed URL minted here, and only the resulting path/URL ever touches Prisma.
export async function createProductVideoUploadUrl(args: {
  slug: string;
  contentType: string;
  size: number;
}): Promise<{ path: string; token: string; bucket: string } | { error: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const { slug, contentType, size } = args;
  if (!(await productExists(slug))) return { error: "Unknown product." };
  if (!VIDEO_TYPES.includes(contentType)) return { error: "Use an MP4 or WebM video." };
  if (size > MAX_VIDEO_BYTES) return { error: "Video must be under 50MB." };

  try {
    const ext = contentType.split("/")[1];
    const path = `product/${slug}/${Date.now()}.${ext}`;
    const { data, error } = await supabaseAdmin().storage.from(VIDEOS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { error: `Could not start upload: ${error?.message ?? "unknown error"}` };
    return { path, token: data.token, bucket: VIDEOS_BUCKET };
  } catch (err) {
    return { error: `Could not start upload: ${err instanceof Error ? err.message : "unknown error"}` };
  }
}

export async function confirmProductVideoUpload(args: { slug: string; path: string }): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const { slug, path } = args;
  if (!(await productExists(slug))) return { error: "Unknown product." };

  try {
    const supabase = supabaseAdmin();
    const { error: verifyError } = await supabase.storage.from(VIDEOS_BUCKET).createSignedUrl(path, 60);
    if (verifyError) return { error: "Upload didn't complete — try again." };

    const { data } = supabase.storage.from(VIDEOS_BUCKET).getPublicUrl(path);
    const previous = await prisma.productVideo.findUnique({ where: { slug } });

    await prisma.productVideo.upsert({
      where: { slug },
      create: { slug, source: "UPLOAD", url: data.publicUrl, storagePath: path },
      update: { source: "UPLOAD", url: data.publicUrl, storagePath: path, youtubeId: null },
    });

    if (previous?.source === "UPLOAD" && previous.storagePath) {
      await supabase.storage.from(VIDEOS_BUCKET).remove([previous.storagePath]);
    }
  } catch (err) {
    return { error: `Couldn't save that video: ${err instanceof Error ? err.message : "unknown error"}` };
  }

  revalidateCatalog(slug);
  return {};
}

export async function setProductVideoYoutube(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return { error: "Unknown product." };

  const youtubeId = parseYoutubeId(String(fd.get("youtubeUrl") ?? ""));
  if (!youtubeId) return { error: "Paste a valid YouTube link." };

  try {
    const previous = await prisma.productVideo.findUnique({ where: { slug } });
    if (previous?.source === "UPLOAD" && previous.storagePath) {
      await supabaseAdmin().storage.from(VIDEOS_BUCKET).remove([previous.storagePath]);
    }

    await prisma.productVideo.upsert({
      where: { slug },
      create: { slug, source: "YOUTUBE", youtubeId },
      update: { source: "YOUTUBE", youtubeId, url: null, storagePath: null },
    });
  } catch (err) {
    return { error: `Couldn't save that video: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidateCatalog(slug);
  return {};
}

export async function removeProductVideo(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    const existing = await prisma.productVideo.findUnique({ where: { slug } });
    if (existing?.source === "UPLOAD" && existing.storagePath) {
      await supabaseAdmin().storage.from(VIDEOS_BUCKET).remove([existing.storagePath]);
    }
    await prisma.productVideo.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("removeProductVideo failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function updateProductPrice(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return { error: "Unknown product." };

  const dollars = Number(String(fd.get("price") ?? "").trim());
  if (!Number.isFinite(dollars) || dollars <= 0) return { error: "Enter a valid price." };
  const priceCents = Math.round(dollars * 100);

  try {
    await prisma.productPrice.upsert({
      where: { slug },
      create: { slug, priceCents },
      update: { priceCents },
    });
  } catch (err) {
    return { error: `Couldn't save that price: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidateCatalog(slug);
  return {};
}

export async function removeProductPrice(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    await prisma.productPrice.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("removeProductPrice failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

/** Clears every admin price override in one go — for undoing bulk test data (e.g. a batch of $0.01 prices). */
export async function removeAllProductPrices() {
  if (!(await isAdmin())) redirect("/admin");
  try {
    await prisma.productPrice.deleteMany({});
  } catch (err) {
    console.error("removeAllProductPrices failed:", err);
    return;
  }
  updateTag("catalog");
  revalidatePath("/", "layout");
}

const PRODUCT_KINDS = ["ART_FRAME", "HOME_DECOR"] as const;

export async function updateProductKind(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  const kind = String(fd.get("kind") ?? "");
  if (!PRODUCT_KINDS.includes(kind as (typeof PRODUCT_KINDS)[number]) || !(await productExists(slug))) return;
  try {
    await prisma.productKindOverride.upsert({
      where: { slug },
      create: { slug, kind: kind as (typeof PRODUCT_KINDS)[number] },
      update: { kind: kind as (typeof PRODUCT_KINDS)[number] },
    });
  } catch (err) {
    console.error("updateProductKind failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function updateProductAvailability(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  const available = fd.get("available") === "true";
  if (!(await productExists(slug))) return;
  try {
    await prisma.productAvailabilityOverride.upsert({
      where: { slug },
      create: { slug, available },
      update: { available },
    });
  } catch (err) {
    console.error("updateProductAvailability failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function addProductSize(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return { error: "Unknown product." };

  const label = String(fd.get("label") ?? "").trim();
  if (!label) return { error: "Enter a size label." };

  const dollars = Number(String(fd.get("price") ?? "").trim());
  if (!Number.isFinite(dollars) || dollars <= 0) return { error: "Enter a valid price." };
  const priceCents = Math.round(dollars * 100);

  try {
    await prisma.productSize.create({ data: { slug, label, priceCents } });
  } catch (err) {
    console.error("addProductSize failed:", err);
    return { error: `A size called "${label}" already exists for this product, or the save failed.` };
  }
  revalidateCatalog(slug);
  return {};
}

export async function removeProductSize(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  const label = String(fd.get("label") ?? "");
  if (!slug || !label) return;
  try {
    await prisma.productSize.deleteMany({ where: { slug, label } });
  } catch (err) {
    console.error("removeProductSize failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function updateProductDescription(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return { error: "Unknown product." };

  const description = String(fd.get("description") ?? "").trim();
  try {
    await prisma.productDescriptionOverride.upsert({
      where: { slug },
      create: { slug, description },
      update: { description },
    });
  } catch (err) {
    return { error: `Couldn't save that description: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidateCatalog(slug);
  return {};
}

export async function removeProductDescription(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    await prisma.productDescriptionOverride.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("removeProductDescription failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function updateProductTitle(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return { error: "Unknown product." };

  const title = String(fd.get("title") ?? "").trim();
  try {
    await prisma.productTitleOverride.upsert({
      where: { slug },
      create: { slug, title },
      update: { title },
    });
  } catch (err) {
    return { error: `Couldn't save that title: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidateCatalog(slug);
  return {};
}

export async function removeProductTitle(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    await prisma.productTitleOverride.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("removeProductTitle failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function hideProduct(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return;
  try {
    await prisma.productVisibilityOverride.upsert({
      where: { slug },
      create: { slug, hidden: true },
      update: { hidden: true },
    });
  } catch (err) {
    console.error("hideProduct failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function restoreProduct(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!slug) return;
  try {
    await prisma.productVisibilityOverride.deleteMany({ where: { slug } });
  } catch (err) {
    console.error("restoreProduct failed:", err);
    return;
  }
  revalidateCatalog(slug);
}

export async function updateHomeSections(fd: FormData) {
  if (!(await isAdmin())) redirect("/admin");
  const slug = String(fd.get("slug") ?? "");
  if (!(await productExists(slug))) return;

  try {
    await Promise.all(
      HOME_SECTIONS.map(async (section) => {
        const checked = fd.get(`section_${section}`) === "on";
        if (!checked) {
          await prisma.homeSectionItem.deleteMany({ where: { slug, section } });
          return;
        }
        const position = Math.round(Number(String(fd.get(`order_${section}`) ?? "0").trim())) || 0;
        await prisma.homeSectionItem.upsert({
          where: { slug_section: { slug, section } },
          create: { slug, section, position },
          update: { position },
        });
      })
    );
  } catch (err) {
    console.error("updateHomeSections failed:", err);
    return;
  }
  updateTag("catalog");
  revalidatePath("/admin");
  revalidatePath("/");
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "product";
}

export async function createProduct(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");

  const title = String(fd.get("title") ?? "").trim();
  const category = String(fd.get("category") ?? "").trim();
  const section = String(fd.get("section") ?? "");
  const dollars = Number(String(fd.get("price") ?? "").trim());
  const file = fd.get("file");

  if (!title) return { error: "Enter a title." };
  if (!category) return { error: "Enter a category." };
  if (!PRODUCT_SECTIONS.includes(section as (typeof PRODUCT_SECTIONS)[number])) return { error: "Choose a section." };
  if (!Number.isFinite(dollars) || dollars <= 0) return { error: "Enter a valid price." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an image file first." };
  if (!isAcceptedImageFile(file)) return { error: "Use a JPEG, PNG, WebP or AVIF image." };
  if (file.size > MAX_IMAGE_BYTES) return { error: "Image must be under 5MB." };

  let slug = "";
  try {
    const existing = new Set((await baseCatalog()).map((p) => p.slug));
    const base = slugify(title);
    slug = base;
    let n = 2;
    while (existing.has(slug)) {
      slug = `${base}-${n}`;
      n++;
    }
    const purchaseCode = `KK-${randomBytes(3).toString("hex").toUpperCase()}`;

    const { buffer, contentType, ext } = await compressImage(file);
    const path = `${slug}/${Date.now()}.${ext}`;
    const supabase = supabaseAdmin();
    const { error: uploadError } = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).upload(path, buffer, { contentType });
    if (uploadError) return { error: `Upload failed: ${uploadError.message}` };
    const { data } = supabase.storage.from(PRODUCT_IMAGES_BUCKET).getPublicUrl(path);

    await prisma.product.create({
      data: {
        slug,
        purchaseCode,
        title,
        category,
        section: section as (typeof PRODUCT_SECTIONS)[number],
        image: data.publicUrl,
        priceCents: Math.round(dollars * 100),
      },
    });
  } catch (err) {
    return { error: `Couldn't create the product: ${err instanceof Error ? err.message : "unknown error"}. Try a smaller photo or a different format.` };
  }

  revalidateCatalog(slug);
  return {};
}

function revalidateSiteVideo() {
  updateTag("catalog");
  revalidatePath("/admin");
  revalidatePath("/more-about-us");
}

export async function createSiteVideoUploadUrl(args: {
  contentType: string;
  size: number;
}): Promise<{ path: string; token: string; bucket: string } | { error: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const { contentType, size } = args;
  if (!VIDEO_TYPES.includes(contentType)) return { error: "Use an MP4 or WebM video." };
  if (size > MAX_VIDEO_BYTES) return { error: "Video must be under 50MB." };

  try {
    const ext = contentType.split("/")[1];
    const path = `site/${Date.now()}.${ext}`;
    const { data, error } = await supabaseAdmin().storage.from(VIDEOS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { error: `Could not start upload: ${error?.message ?? "unknown error"}` };
    return { path, token: data.token, bucket: VIDEOS_BUCKET };
  } catch (err) {
    return { error: `Could not start upload: ${err instanceof Error ? err.message : "unknown error"}` };
  }
}

export async function confirmSiteVideoUpload(args: { path: string }): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const { path } = args;

  try {
    const supabase = supabaseAdmin();
    const { error: verifyError } = await supabase.storage.from(VIDEOS_BUCKET).createSignedUrl(path, 60);
    if (verifyError) return { error: "Upload didn't complete — try again." };

    const { data } = supabase.storage.from(VIDEOS_BUCKET).getPublicUrl(path);
    const previous = await prisma.siteVideo.findUnique({ where: { id: 1 } });

    await prisma.siteVideo.upsert({
      where: { id: 1 },
      create: { id: 1, source: "UPLOAD", url: data.publicUrl, storagePath: path },
      update: { source: "UPLOAD", url: data.publicUrl, storagePath: path, youtubeId: null },
    });

    if (previous?.source === "UPLOAD" && previous.storagePath) {
      await supabase.storage.from(VIDEOS_BUCKET).remove([previous.storagePath]);
    }
  } catch (err) {
    return { error: `Couldn't save that video: ${err instanceof Error ? err.message : "unknown error"}` };
  }

  revalidateSiteVideo();
  return {};
}

export async function setSiteVideoYoutube(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const youtubeId = parseYoutubeId(String(fd.get("youtubeUrl") ?? ""));
  if (!youtubeId) return { error: "Paste a valid YouTube link." };

  try {
    const previous = await prisma.siteVideo.findUnique({ where: { id: 1 } });
    if (previous?.source === "UPLOAD" && previous.storagePath) {
      await supabaseAdmin().storage.from(VIDEOS_BUCKET).remove([previous.storagePath]);
    }

    await prisma.siteVideo.upsert({
      where: { id: 1 },
      create: { id: 1, source: "YOUTUBE", youtubeId },
      update: { source: "YOUTUBE", youtubeId, url: null, storagePath: null },
    });
  } catch (err) {
    return { error: `Couldn't save that video: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidateSiteVideo();
  return {};
}

export async function removeSiteVideo() {
  if (!(await isAdmin())) redirect("/admin");
  try {
    const existing = await prisma.siteVideo.findUnique({ where: { id: 1 } });
    if (existing?.source === "UPLOAD" && existing.storagePath) {
      await supabaseAdmin().storage.from(VIDEOS_BUCKET).remove([existing.storagePath]);
    }
    await prisma.siteVideo.deleteMany({ where: { id: 1 } });
  } catch (err) {
    console.error("removeSiteVideo failed:", err);
    return;
  }
  revalidateSiteVideo();
}

export async function updateExchangeRate(_prev: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  if (!(await isAdmin())) redirect("/admin");
  const rate = Number(String(fd.get("rate") ?? "").trim());
  if (!Number.isFinite(rate) || rate <= 0) return { error: "Enter a valid rate." };
  try {
    await prisma.exchangeRate.upsert({
      where: { id: 1 },
      create: { id: 1, usdToGbp: rate },
      update: { usdToGbp: rate },
    });
  } catch (err) {
    return { error: `Couldn't save that rate: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  revalidatePath("/admin");
  return {};
}
