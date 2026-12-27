import type { Metadata } from "next";
import { Syne, DM_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { getCurrentUser } from "@/lib/queries";
import { PHProvider } from "./providers";
import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Viewport } from "next";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F9F9FB" },
    { media: "(prefers-color-scheme: dark)", color: "#0B0C10" },
  ],
};

const syne = Syne({
  subsets: ["latin"],
  variable: "--font-syne",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  ...(process.env.NEXT_PUBLIC_SITE_URL ? { metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL) } : {}),
  title: {
    default: "Essential Space",
    template: "%s · Essential Space",
  },
  description: "Premium digital canvas for capturing, archiving, and categorizing drag-and-drop assets",
  applicationName: "Essential Space",
  icons: {
    icon: [
      { url: "/essential_space_logo.svg", type: "image/svg+xml" },
      { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/icon-256.png", sizes: "256x256", type: "image/png" },
    ],
    apple: [{ url: "/icon-256.png", sizes: "256x256" }],
  },
  openGraph: {
    title: "Essential Space",
    description: "Premium digital canvas for capturing, archiving, and categorizing drag-and-drop assets",
    images: [{ url: "/icon-1024.png", width: 1024, height: 1024 }],
  },
  // Private workspace app: keep it out of search results.
  robots: { index: false, follow: false },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Only used for the theme, so a database error must not take down the shell;
  // the page itself reports it.
  const user = await getCurrentUser().catch(() => null);
  const theme = user?.theme || user?.selectedTheme || "light-gold";

  return (
    <html lang="en" className={`${syne.variable} ${dmSans.variable} ${jetbrainsMono.variable}${theme.startsWith("dark-") ? " dark" : ""}`} data-theme={theme}>
      <body className="antialiased bg-background text-foreground font-sans">
        <PHProvider>
          {children}
          <SpeedInsights />
        </PHProvider>
      </body>
    </html>
  );
}

