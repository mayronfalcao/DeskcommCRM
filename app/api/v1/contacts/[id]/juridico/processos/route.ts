import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/contacts/:id/juridico/processos — cadastro manual de um processo
 * do contato. Gerente ou acima. Nasce provisório, salvo se a tela mandar
 * `situacao: "confirmado"` (é a pessoa do escritório confirmando).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { dadosDoProcessoSchema } from "@/lib/juridico/esquemas";
import { atorDoAudit, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { criarProcesso } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return fail("validation_failed", "id inválido", 422, { requestId });
  const lido = dadosDoProcessoSchema.required({ numero_processo: true }).safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Dados inválidos.", 422, { requestId, details: lido.error.flatten() });
  try {
    const processoId = await criarProcesso(poolDaRota(), authz.organizationId, id, lido.data, usuarioDaRota(authz));
    await audit({
      action: "juridico.processo_criado",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contato_processo",
      resourceId: processoId,
      requestId,
      metadata: { contact_id: id, situacao: lido.data.situacao ?? "provisorio" },
    });
    return ok({ id: processoId }, { requestId, status: 201 });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
