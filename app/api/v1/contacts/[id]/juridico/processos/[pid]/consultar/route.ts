import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/contacts/:id/juridico/processos/:pid/consultar — consulta manual
 * do escritório (agente humano ou acima). Usa o cache de 12h; mostra todas as
 * movimentações em cache e a classificação. Registra no histórico e no audit.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { atorDoAudit, configDaRota, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { consultarPelaTela } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; pid: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "agent", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const { id, pid } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(pid).success) {
    return fail("validation_failed", "id inválido", 422, { requestId });
  }
  try {
    const cfg = await configDaRota(authz.organizationId);
    const r = await consultarPelaTela(
      poolDaRota(),
      { tenantId: authz.organizationId, usuarioId: usuarioDaRota(authz), cfg },
      id,
      pid,
    );
    await audit({
      action: "juridico.consulta_manual",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contato_processo",
      resourceId: pid,
      requestId,
      metadata: { ok: r.ok },
    });
    return ok(r, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
