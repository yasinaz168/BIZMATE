import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata = { title: "Halaman tidak ditemukan" };

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <p className="text-sm font-semibold text-primary-ink">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Halaman tidak ditemukan</h1>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">
        Alamatnya mungkin salah ketik, atau halamannya sudah dipindahkan.
      </p>
      <Link href="/" className={buttonVariants({ className: "mt-6" })}>
        Kembali ke beranda
      </Link>
    </main>
  );
}
