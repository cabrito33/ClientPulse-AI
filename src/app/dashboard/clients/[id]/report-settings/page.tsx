import Link from "next/link";
import { readReportSettings } from "./actions";
import { SettingsForm } from "./settings-form";

export default async function ReportSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const state = await readReportSettings(id);
  return (
    <main className="mx-auto max-w-[1060px] px-5 py-7 sm:px-8">
      <Link href={state.status === "ok" ? `/dashboard/clients/${id}` : "/dashboard"}
        className="inline-flex min-h-11 items-center text-sm text-muted hover:text-ink">
        {state.status === "ok" ? "← Voltar ao cliente" : "← Voltar ao dashboard"}
      </Link>
      <h1 className="font-display text-3xl text-ink">Configuração de relatórios</h1>
      {state.status === "ok" ? <>
        <p className="mb-6 mt-2 text-muted">{state.name}</p>
        <SettingsForm key={id} id={id} name={state.name} templates={state.templates} initial={state.saved} />
      </> : <p role="alert" className="mt-4 text-ink">{state.status === "denied"
        ? "Sem acesso a esta configuração. Confirma a sessão e a agência."
        : "Não foi possível carregar a configuração. Atualiza a página para tentar novamente."}</p>}
    </main>
  );
}
