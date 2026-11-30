import { Skeleton } from "@/components/ui/skeleton";

/** Loading state Dashboard — meniru tata letak asli agar tidak "loncat". */
export default function DashboardLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat dashboard">
      <section>
        <Skeleton className="h-7 w-64" />
        <Skeleton className="mt-2 h-4 w-56" />
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[96px] rounded-2xl" />
        ))}
      </section>

      <Skeleton className="h-[92px] rounded-2xl" />

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-80 rounded-2xl" />
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl lg:col-span-2" />
      </section>
    </div>
  );
}
