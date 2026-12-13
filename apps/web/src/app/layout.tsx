import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { QueryProvider } from "@/lib/query-client";
import "./globals.css";

// CursorGothic is a licensed typeface; DESIGN.md's substitute is Inter at weight 400
// with tight negative tracking on display.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap"
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap"
});

export const metadata: Metadata = {
  title: "PhantomX",
  description:
    "Local-first ethical OSINT networking, lead-discovery, dossier, and outreach engine."
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-canvas font-sans text-body antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
