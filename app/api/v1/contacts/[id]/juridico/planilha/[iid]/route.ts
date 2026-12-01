import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/contacts/:id/juridico/planilha/:iid — usa uma linha da planilha
 * importada (sugerida pelo nome) como vínculo PROVISÓRIO deste contato. A
 * confirmação é um segundo passo, na mesma aba. Gerente ou acima.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { atorDoAudit, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { vincularDaPlanilha } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; iid: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const { id, iid } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(iid).success) {
    return fail("validation_failed", "id inválido", 422, { requestId });
  }
  try {
    const processoId = await vincularDaPlanilha(poolDaRota(), authz.organizationId, id, iid, usuarioDaRota(authz));
    await audit({
      action: "juridico.processo_vinculado_da_planilha",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contato_processo",
      resourceId: processoId,
      requestId,
      metadata: { contact_id: id, importado_id: iid },
    });
    return ok({ id: processoId }, { requestId, status: 201 });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
