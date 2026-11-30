import { NotaScanner } from "./nota-scanner";

export const metadata = { title: "Upload Foto Nota" };

export default function AssistantNotaPage() {
  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-bold tracking-tight sm:text-2xl">AI Receipt Scanner</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload foto nota belanja atau kuitansi, lalu periksa hasil bacaannya sebelum
          disimpan sebagai transaksi. Data yang tidak terbaca dibiarkan kosong — sistem
          tidak menebak.
        </p>
      </section>
      <NotaScanner />
    </div>
  );
}
