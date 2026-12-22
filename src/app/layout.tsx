import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

/**
 * Font di-host sendiri dari paket npm (bukan Google Fonts):
 * - tanpa request pihak ketiga yang memblokir render,
 * - build tidak butuh koneksi ke Google (alasan next/font/google dihindari).
 * Satu file variable font (subset latin) mencakup semua ketebalan.
 */
const jakarta = localFont({
  src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  style: "normal",
  display: "swap",
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  title: {
    default: "BIZMATE — AI Business Assistant",
    template: "%s · BIZMATE",
  },
  description:
    "Catat transaksi, pantau penjualan, dan pahami perkembangan bisnismu dalam satu platform. Dibuat khusus untuk UMKM Indonesia.",
  keywords: ["UMKM", "AI", "pencatatan transaksi", "bisnis", "Indonesia"],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#087F73",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id" className={jakarta.variable}>
      <body className="min-h-screen bg-background font-sans">
        {children}
      </body>
    </html>
  );
}
