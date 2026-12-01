import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/contacts/:id/juridico — a aba "Processo Nº": cadastro jurídico
 * (identidade validada, telefones autorizados), processos do contato,
 * sugestões da planilha pelo nome e histórico de consultas. Agente ou acima.
 *
 * PUT — identidade e telefones autorizados. GERENTE ou acima: é a autorização
 * que libera informação processual pelo WhatsApp, e a IA nunca chega aqui.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { atorDoAudit, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { fichaJuridica, salvarCadastro } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "agent", scope: "mcp:read" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!uuid.safeParse(id).success) return fail("validation_failed", "id inválido", 422, { requestId });
  try {
    return ok(await fichaJuridica(poolDaRota(), authz.organizationId, id), { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}

const cadastroSchema = z
  .object({
    identidade_validada: z.boolean(),
    telefones_autorizados: z.array(z.string().trim().max(20)).max(10),
    observacao: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!uuid.safeParse(id).success) return fail("validation_failed", "id inválido", 422, { requestId });
  const lido = cadastroSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Dados inválidos.", 422, { requestId, details: lido.error.flatten() });
  try {
    await salvarCadastro(poolDaRota(), authz.organizationId, id, lido.data, usuarioDaRota(authz));
    await audit({
      action: "juridico.cadastro_alterado",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contact",
      resourceId: id,
      requestId,
      metadata: { identidade_validada: lido.data.identidade_validada, telefones: lido.data.telefones_autorizados.length },
    });
    return ok(await fichaJuridica(poolDaRota(), authz.organizationId, id), { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
