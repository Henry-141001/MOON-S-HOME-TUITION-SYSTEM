import type { MetadataRoute } from "next";

/** Makes the portal installable ("Add to Home Screen"), which iPhones need for phone notifications. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Moons HomeTuition",
    short_name: "Moons",
    description: "Portal ibu bapa dan guru Moons HomeTuition.",
    start_url: "/ibu-bapa",
    scope: "/",
    display: "standalone",
    background_color: "#faf6ec",
    theme_color: "#10335f",
    lang: "ms",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
