const localBrand = import.meta.glob<string>("../assets/nuethub-owner-logo.webp", {
  eager: true, import: "default", query: "?inline",
});

export function BrandImage() {
  const logo = import.meta.env.VITE_NUETHUB_OWNER_BRAND === "1" ? localBrand["../assets/nuethub-owner-logo.webp"] : undefined;
  return logo ? <span className="brand-image"><img src={logo} alt="NUEThub" width={1280} height={670} /></span> :
    <span className="brand-wordmark">NUET<span>hub</span></span>;
}
