"use server";
/**
 * Configurações › Jurídico & IA — as duas escritas da tela.
 *
 * `salvarConfigJuridica` grava `organizations.settings.juridico` (schema central em
 * lib/juridico/config.ts), com a mesma trava otimista das outras opções da
 * organização: se o settings mudou entre a leitura e a escrita, recusa.
 *
 * `guardarChaveGemini` NÃO guarda a chave em settings: ela vai para
 * `ai_provider_credentials` (provider `google`), cifrada AES-GCM pelo mesmo miolo
 * de IA › Credenciais. Colar de novo troca a chave da mesma credencial.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { guardarCredencial, rotacionarCredencial } from "@/lib/ai/credenciais/guardar";
import { audit } from "@/lib/audit";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { configJuridicaSchema, ROTULO_DA_CHAVE_GEMINI } from "@/lib/juridico/config";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: boolean; error?: string };

async function portaAdministrativa() {
  const user = await loadAuthUser();
  if (!user) return { erro: "Sua sessão expirou. Entre de novo." } as const;
  if (supportWriteError(user.support)) return { erro: "Acesso somente leitura." } as const;
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org)) return { erro: "Só um administrador pode mudar esta opção." } as const;
  if (await mfaEmDivida()) return { erro: "Confirme o segundo fator para salvar." } as const;
  return { user, org } as const;
}

export async function salvarConfigJuridica(entrada: unknown): Promise<Resultado> {
  const lido = configJuridicaSchema.safeParse(entrada);
  if (!lido.success) return { ok: false, error: "Dados inválidos. Confira os campos." };
  const porta = await portaAdministrativa();
  if ("erro" in porta) return { ok: false, error: porta.erro };
  const { user, org } = porta;

  const admin = createAdminClient();
  if (lido.data.etapa_processo_stage_id) {
    const { data: etapa } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", org.orgId)
      .eq("id", lido.data.etapa_processo_stage_id)
      .maybeSingle();
    if (!etapa) return { ok: false, error: "A etapa escolhida não é desta empresa." };
  }

  const { data, error: leitura } = await admin.from("organizations").select("settings").eq("id", org.orgId).maybeSingle();
  if (leitura || !data) return { ok: false, error: "Não foi possível ler a configuração." };
  const atual = (data.settings ?? {}) as Record<string, unknown>;
  const { data: salva, error } = await admin
    .from("organizations")
    .update({ settings: { ...atual, juridico: lido.data } })
    .eq("id", org.orgId)
    .eq("settings", JSON.stringify(atual))
    .select("id")
    .maybeSingle();
  if (error || !salva) return { ok: false, error: "A configuração mudou ou não pôde ser salva. Recarregue e tente de novo." };

  await audit({
    action: "juridico.config_alterada",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: {
      ativo: lido.data.ativo,
      modelo_gemini: lido.data.modelo_gemini,
      gatilhos: lido.data.gatilhos_campanha.length,
      lista_bloqueada: lido.data.lista_bloqueada.length,
    },
  });
  revalidatePath("/app/settings/juridico");
  revalidatePath("/app/contacts", "layout");
  return { ok: true };
}

export async function guardarChaveGemini(apiKey: unknown): Promise<Resultado> {
  const lido = z.string().trim().min(20).max(400).safeParse(apiKey);
  if (!lido.success) return { ok: false, error: "Cole a chave inteira do Google AI Studio." };
  const porta = await portaAdministrativa();
  if ("erro" in porta) return { ok: false, error: porta.erro };
  const { user, org } = porta;
  const admin = createAdminClient();

  const { data: existente } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", org.orgId)
    .eq("provider", "google")
    .eq("label", ROTULO_DA_CHAVE_GEMINI)
    .maybeSingle();

  if (existente) {
    const r = await rotacionarCredencial({
      admin,
      orgId: org.orgId,
      userId: user.id,
      credentialId: (existente as { id: string }).id,
      provider: "google",
      apiKey: lido.data,
    });
    if (!r.ok) return { ok: false, error: "Não foi possível trocar a chave." };
  } else {
    const r = await guardarCredencial({
      admin,
      orgId: org.orgId,
      userId: user.id,
      provider: "google",
      label: ROTULO_DA_CHAVE_GEMINI,
      apiKey: lido.data,
    });
    if (!r.ok) return { ok: false, error: "Não foi possível guardar a chave." };
  }
  revalidatePath("/app/settings/juridico");
  return { ok: true };
}
