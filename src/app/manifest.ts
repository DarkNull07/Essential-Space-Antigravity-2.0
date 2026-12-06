import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Essential Space",
    short_name: "Essential",
    description: "Premium digital canvas for capturing, archiving, and categorizing drag-and-drop assets",
    start_url: "/",
    display: "standalone",
    background_color: "#F9F9FB",
    theme_color: "#0B0C10",
    icons: [
      { src: "/icon-48.png", sizes: "48x48", type: "image/png" },
      { src: "/icon-256.png", sizes: "256x256", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-1024.png", sizes: "1024x1024", type: "image/png" },
      { src: "/essential_space_logo.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
