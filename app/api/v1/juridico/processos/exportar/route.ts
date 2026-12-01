/**
 * GET /api/v1/juridico/processos/exportar — a base de processos em CSV (`;`,
 * UTF-8 com BOM para o Excel). Gerente ou acima, auditado.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { audit } from "@/lib/audit";
import { atorDoAudit, falhaDoServico, poolDaRota } from "@/lib/juridico/rota";
import { exportarCsv } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "juridico_processos", role: "manager", scope: "mcp:read" });
  if (!authz.ok) return authz.response;
  try {
    const csv = await exportarCsv(poolDaRota(), authz.organizationId);
    await audit({
      action: "juridico.processos_exportados",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "processos_importados",
      requestId,
    });
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="processos.csv"',
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
