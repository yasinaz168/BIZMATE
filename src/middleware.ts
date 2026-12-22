import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "@/lib/supabase/config";

/**
 * Middleware berguna untuk:
 * 1. Menyegarkan session Supabase (cookies) di setiap request ke rute yang cocok dengan matcher.
 *    Ini WAJIB — client di browser tidak bisa dipercaya sepenuhnya.
 * 2. Protected routes: halaman aplikasi hanya untuk pengguna yang login.
 * 3. Pengguna yang sudah login tidak perlu buka login/register lagi.
 *
 * NOTE: pengecekan "punya bisnis atau belum" untuk halaman terlindungi
 * dilakukan di layout (perlu query database); untuk /login & /register,
 * middleware ikut mengeceknya agar user diantar ke tempat yang tepat.
 */

export const PROTECTED_PREFIXES = [
  "/dashboard",
  "/transaksi",
  "/kasir",
  "/struk",
  "/assistant",
  "/produk",
  "/laporan",
  "/pesanan",
  "/pengaturan",
  "/onboarding",
];

export const AUTH_PAGES = ["/login", "/register"];

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  // Aplikasi tetap hidup (menampilkan SetupNotice) bila env belum diisi
  const config = getSupabaseConfig();
  if (!config) {
    return supabaseResponse;
  }

  const supabase = createServerClient(
    config.url,
    config.key,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
  const isAuthPage = AUTH_PAGES.includes(pathname);

  // Pengaman kedua setelah matcher: rute di luar daftar tidak butuh cek
  // sesi — lewati round-trip ke Supabase.
  if (!isProtected && !isAuthPage) {
    return supabaseResponse;
  }

  // getUser() selalu validasi token ke server Supabase
  // (bukan sekadar cek cookie ada)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Belum login + halaman terlindungi → ke /login (simpan tujuan asal)
  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }

  // Sudah login tapi membuka login/register → antar ke tempat yang tepat:
  // belum punya profil bisnis → /onboarding, sudah → /dashboard.
  if (isAuthPage && user) {
    const { data: business } = await supabase
      .from("businesses")
      .select("id")
      .eq("owner_id", user.id)
      .maybeSingle();

    const url = request.nextUrl.clone();
    url.pathname = business ? "/dashboard" : "/onboarding";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Hanya rute yang butuh cek sesi: PROTECTED_PREFIXES + AUTH_PAGES.
     * Halaman publik (landing, legal) dilayani langsung dari CDN tanpa
     * menjalankan middleware. Next mewajibkan nilai literal di sini, jadi
     * daftar ini HARUS diperbarui bersama konstanta di atas (dijaga oleh
     * middleware.test.ts).
     */
    "/dashboard/:path*",
    "/transaksi/:path*",
    "/kasir/:path*",
    "/struk/:path*",
    "/assistant/:path*",
    "/produk/:path*",
    "/laporan/:path*",
    "/pesanan/:path*",
    "/pengaturan/:path*",
    "/onboarding/:path*",
    "/login",
    "/register",
  ],
};
