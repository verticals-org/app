// Company logos in public/logos: which ship as SVG (the rest are PNG), and how much of its white
// tile each one fills. Shared by the app's LogoTile and the link preview images.
const SVG_LOGOS = new Set([
  "amd",
  "apple",
  "aws",
  "coinbase",
  "googlecloud",
  "instagram",
  "meta",
  "microsoft",
  "nvidia",
  "robinhood",
  "spacex",
  "youtube",
]);

// Artwork with its own edge fills the tile; logos with no ring of their own fill half; wide
// wordmarks fill more. The rest keep the design system's 60%. Matches the landing page's tiles.
const LOGO_FILLS: Record<string, number> = {
  appstore: 1,
  vmware: 1,
  amd: 0.84,
  coinbase: 0.84,
  apple: 0.5,
  google: 0.5,
  microsoft: 0.5,
};

export const logoFile = (company: string) => `${company}.${SVG_LOGOS.has(company) ? "svg" : "png"}`;

export const logoFill = (company: string) => LOGO_FILLS[company] ?? 0.6;
