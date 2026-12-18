"use client";

import { useState } from "react";
import Image from "next/image";

export default function ProductImageGallery({
  slug,
  galleryPositions,
  alt,
}: {
  slug: string;
  galleryPositions: number[];
  alt: string;
}) {
  const sources = [`/img/${slug}`, ...galleryPositions.map((n) => `/img/${slug}?n=${n}`)];
  const [active, setActive] = useState(0);

  return (
    <div>
      <div className="relative aspect-[4/5] overflow-hidden rounded-3xl bg-shankh-dark shadow-card">
        <Image src={sources[active]} alt={alt} fill priority sizes="(min-width:1024px) 48vw, 100vw" className="object-contain" />
      </div>
      {sources.length > 1 && (
        <div className="mt-3 flex gap-2">
          {sources.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => setActive(i)}
              aria-label={`Show image ${i + 1}`}
              className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-shankh-dark ${i === active ? "ring-2 ring-sindoor" : ""}`}
            >
              <Image src={src} alt="" fill sizes="64px" className="object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
