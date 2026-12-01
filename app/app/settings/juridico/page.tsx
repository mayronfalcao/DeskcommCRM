/**
 * Configurações › Jurídico & IA — o atendimento jurídico pelo WhatsApp.
 *
 * Tudo que o escritório ajusta sem mexer no código: ligar o módulo, chave e
 * modelo do Gemini, palavras de campanha, lista bloqueada de movimentações,
 * instruções do agente, chave pública do DataJud, a etapa "Processo em
 * andamento" e a importação da planilha de processos (SEDEP).
 *
 * Gate de leitura = manager+ (mesma régua de Distribuição de atendimento); a
 * escrita é de administrador, conferida de novo na server action.
 */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { configJuridica, ROTULO_DA_CHAVE_GEMINI } from "@/lib/juridico/config";
import { createAdminClient } from "@/lib/supabase/admin";

import Link from "next/link";

import { JuridicoForm } from "./_form";

export const dynamic = "force-dynamic";

export default async function JuridicoSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const admin = createAdminClient();
  const [{ data: org }, { data: etapas }, { data: chave }] = await Promise.all([
    admin.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle(),
    admin
      .from("crm_stages")
      .select("id, name, pipeline_id, crm_pipelines!inner(name, is_archived)")
      .eq("organization_id", activeOrg.orgId)
      .eq("is_archived", false)
      .eq("crm_pipelines.is_archived", false)
      .order("position"),
    admin
      .from("ai_provider_credentials")
      .select("api_key_last4, validated_at")
      .eq("organization_id", activeOrg.orgId)
      .eq("provider", "google")
      .eq("label", ROTULO_DA_CHAVE_GEMINI)
      .maybeSingle(),
  ]);

  const cfg = configJuridica((org as { settings?: unknown } | null)?.settings);
  const opcoesDeEtapa = ((etapas ?? []) as unknown as Array<{
    id: string;
    name: string;
    crm_pipelines: { name: string } | { name: string }[];
  }>).map((e) => {
    const funil = Array.isArray(e.crm_pipelines) ? e.crm_pipelines[0]?.name : e.crm_pipelines?.name;
    return { id: e.id, rotulo: `${funil ?? "Funil"} › ${e.name}` };
  });
  const podeMudar = podeAdministrarEmpresa(user, activeOrg);
  const chaveGemini = chave as { api_key_last4: string | null; validated_at: string | null } | null;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo="Jurídico & IA" idioma={user.idioma ?? IDIOMA_PADRAO}>
        <p className="mt-1 text-sm text-muted-foreground">
          Atendimento do escritório pelo WhatsApp: consulta de processos no DataJud, triagem de novos clientes e
          regras de comunicação do agente.
        </p>
      </CabecalhoDaSubTela>
      <JuridicoForm
        cfg={cfg}
        etapas={opcoesDeEtapa}
        podeMudar={podeMudar}
        chaveGemini={chaveGemini ? { last4: chaveGemini.api_key_last4, validada: chaveGemini.validated_at !== null } : null}
      />
      <p className="text-sm">
        Importação da planilha, busca, pendências e cache ficam em{" "}
        <Link className="underline" href="/app/juridico">
          Processos
        </Link>
        . A autorização de cada cliente fica na aba &quot;Processo Nº&quot; do contato.
      </p>
    </div>
  );
}
