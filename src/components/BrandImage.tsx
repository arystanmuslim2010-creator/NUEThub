import { useId } from "react";

const localBrand = import.meta.glob<string>("../assets/nuethub-owner-logo.webp", {
  eager: true, import: "default", query: "?inline",
});
const ownerPreview = import.meta.env.DEV || import.meta.env.VITE_NUETHUB_OWNER_BRAND === "1";

export function BrandImage({ compact = false }: { compact?: boolean }) {
  const filter = useId();
  const logo = ownerPreview ? localBrand["../assets/nuethub-owner-logo.webp"] : undefined;
  return logo ? <span className={compact ? "brand-image brand-monogram" : "brand-image"}>
    <svg width="0" height="0" aria-hidden="true" className="brand-filter">
      <filter id={filter} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix"
        values="0 0 0 0 .867 0 0 0 0 .686 0 0 0 0 .325 0 0 -1.5 0 1.5" /></filter>
    </svg>
    <img src={logo} alt="NUEThub" width={1280} height={670} style={{ filter: `url(#${filter})` }} />
  </span> :
    <span className="brand-wordmark">NUET<span>hub</span></span>;
}
