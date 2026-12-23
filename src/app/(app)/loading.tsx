import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading state UNIVERSAL area aplikasi.
 *
 * Next.js menampilkan file ini SEGERA saat menu diklik (di-prefetch bersama
 * link sidebar) sementara data halaman tujuan masih dimuat di server —
 * jadi perpindahan terasa instan, tidak ada layar "diam" menunggu.
 * Halaman yang punya loading.tsx sendiri (produk, kasir, transaksi,
 * dashboard) memakai skeleton yang lebih spesifik.
 *
 * min-h-screen menahan footer di luar layar, supaya tidak melompat saat isi
 * halaman yang lebih panjang menggantikan skeleton.
 */
export default function AppLoading() {
  return (
    <div className="min-h-screen space-y-6" aria-busy="true" aria-label="Memuat halaman">
      <section>
        <Skeleton className="h-7 w-48" />
        <Skeleton className="mt-2 h-4 w-80 max-w-full" />
      </section>
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[96px] rounded-2xl" />
        ))}
      </section>
      <Skeleton className="h-72 rounded-2xl" />
    </div>
  );
}
