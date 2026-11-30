"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Tombol cetak struk (dialog cetak browser — mendukung printer thermal/PDF). */
export function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer />
      Cetak struk
    </Button>
  );
}
