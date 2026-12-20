import { commerce } from "./site";

export function formatMoney(cents: number, currency: string = commerce.currency): string {
  return new Intl.NumberFormat(commerce.locale, {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

export function shippingFor(subtotalCents: number, slugs: string[] = []): number {
  if (subtotalCents <= 0) return 0;
  if (slugs.length > 0 && slugs.every((s) => (commerce.freeShippingSoloSlugs as readonly string[]).includes(s))) return 0;
  const t = commerce.freeShippingThresholdCents;
  if (t > 0 && subtotalCents >= t) return 0;
  return commerce.shippingFlatCents;
}
