import type { NextConfig } from "next";

/**
 * Konfigurasi Next.js.
 * Sengaja dibuat minimal untuk MVP — akan dikembangkan sesuai kebutuhan.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  experimental: {
    // Router Cache: halaman dinamis yang baru dikunjungi dipakai ulang dari
    // memori browser selama 30 dtk (default Next 15 = 0), sehingga pindah
    // menu terasa instan. Server action yang memanggil revalidatePath tetap
    // meng-invalidasi cache ini, jadi data tidak basi setelah ada perubahan.
    staleTimes: { dynamic: 30, static: 180 },
    // CSS (~8 KiB) disisipkan ke HTML agar tidak ada request stylesheet yang
    // memblokir render pertama.
    inlineCss: true,
    // Impor ikon per-modul → bundle lebih kecil & kompilasi dev lebih cepat.
    optimizePackageImports: ["lucide-react", "recharts"],
  },
};

export default nextConfig;
