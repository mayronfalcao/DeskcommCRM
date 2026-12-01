/**
 * Processos — painel do atendimento jurídico.
 *
 * Busca por nome ou número, vínculos provisórios a confirmar, linhas da planilha
 * sem vínculo, falhas de integração com o DataJud, importação/exportação CSV e
 * limpeza do cache. Leitura: agente ou acima; importar, exportar e limpar cache:
 * gerente ou acima (conferido de novo em cada rota).
 */
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { PainelDeProcessos } from "./_painel";

export const dynamic = "force-dynamic";

export default async function ProcessosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const gerente = (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  if (!gerente && ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/403");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Processos</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Base de processos do escritório: busca, vínculos a confirmar, planilha, falhas do DataJud e cache. A
          autorização de cada cliente fica na aba &quot;Processo Nº&quot; do contato.
        </p>
      </header>
      <PainelDeProcessos podeGerir={gerente} />
    </div>
  );
}
