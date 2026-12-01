import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * DELETE /api/v1/juridico/cache — limpa o cache do DataJud da organização. Não
 * toca em cadastro, vínculo nem histórico. Gerente ou acima, auditado.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { atorDoAudit, falhaDoServico, poolDaRota } from "@/lib/juridico/rota";
import { limparCache } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "juridico_processos", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  try {
    const apagados = await limparCache(poolDaRota(), authz.organizationId);
    await audit({
      action: "juridico.cache_limpo",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "processos_cache",
      requestId,
      metadata: { apagados },
    });
    return ok({ apagados }, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
