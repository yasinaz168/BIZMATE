"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { Product } from "@/types";
import { ProductForm } from "./product-form";

/**
 * ============================================================
 * DIALOG EDIT PRODUK
 * ============================================================
 * Form edit muncul sebagai dialog di tengah layar — pengguna tidak
 * perlu menggulir ke atas mencari form setelah menekan "Edit" pada
 * baris di bawah tabel.
 *
 * Dirender lewat portal ke <body> (pola sama dengan SignOutConfirmDialog)
 * agar `fixed` tidak terpotong elemen induk. Escape / klik latar menutup
 * dialog; scroll halaman dikunci selama dialog terbuka. Validasi &
 * penyimpanan tetap lewat ProductForm + updateProductAction (server).
 */
export function ProductEditDialog({
  product,
  onSuccess,
  onClose,
}: {
  product: Product;
  onSuccess: (message: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Fokus awal ke field pertama form
    document.querySelector<HTMLInputElement>("[data-product-edit-dialog] input:not([type=hidden])")?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-primary-deep/50 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit produk ${product.name}`}
        data-product-edit-dialog
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto rounded-2xl shadow-lift animate-fade-up"
      >
        {/* key = id produk: form di-reset saat berpindah produk */}
        <ProductForm
          key={product.id}
          mode={{ edit: product }}
          onSuccess={onSuccess}
          onCancel={onClose}
        />
      </div>
    </div>,
    document.body
  );
}
