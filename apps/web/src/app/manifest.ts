import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Verticals",
    short_name: "Verticals",
    description: "Invest in exactly what you believe in.",
    start_url: "/",
    display: "standalone",
    background_color: "#08110e",
    theme_color: "#08110e",
    icons: [
      {
        src: "/favicon/web-app-manifest-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/favicon/web-app-manifest-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
