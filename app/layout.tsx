import type { Metadata, Viewport } from "next";
import "@fontsource-variable/quicksand";
import "@fontsource/baloo-2/700.css";
import "@fontsource/baloo-2/800.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Angelink Media Manager",
  description: "Browse the Angelink Drive and make new content.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#b3175e", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
