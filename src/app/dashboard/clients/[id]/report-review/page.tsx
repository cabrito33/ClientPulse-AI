import Link from "next/link";
import { readScope } from "@/lib/report-review-contract";
import { ReviewWorkspace } from "./review-workspace";

export default async function ReportReviewPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ start?: string | string[]; end?: string | string[]; revision?: string | string[] }>;
}) {
  const { id } = await params;
  const { start, end, revision } = await searchParams;
  const scope = readScope({ clientId: id, windowStart: start, windowEnd: end, revisionId: revision });
  return <main className="mx-auto max-w-[1160px] px-4 py-6 sm:px-8 sm:py-8">
    <Link href={scope ? `/dashboard/clients/${scope.clientId}/report-settings#report-preview` : "/dashboard"}
      className="inline-flex min-h-11 items-center text-sm text-muted hover:text-ink">
      {scope ? "← Voltar à configuração de relatórios" : "← Voltar ao dashboard"}
    </Link>
    <h1 className="mb-5 font-display text-3xl text-ink sm:text-4xl">Revisão do relatório</h1>
    {scope
      ? <ReviewWorkspace key={JSON.stringify(scope)} scope={scope} />
      : <p role="alert" className="rounded-lg bg-gold-soft p-4 text-ink">Abre a revisão a partir de um período na pré-visualização do cliente.</p>}
  </main>;
}
