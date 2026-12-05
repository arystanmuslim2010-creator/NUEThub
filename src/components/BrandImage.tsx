const localBrand = import.meta.glob<string>("../assets/nuethub-owner-logo.webp", {
  eager: true, import: "default", query: "?url",
});

export function BrandImage() {
  const logo = localBrand["../assets/nuethub-owner-logo.webp"];
  return logo ? <span className="brand-image"><img src={logo} alt="NUEThub" width={1280} height={670} /></span> :
    <span className="brand-wordmark">NUET<span>hub</span></span>;
}
