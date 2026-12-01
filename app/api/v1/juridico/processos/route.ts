/**
 * GET /api/v1/juridico/processos?q= — painel do escritório: busca por nome ou
 * número (vínculos e planilha) e as pendências (vínculos provisórios, linhas sem
 * vínculo, falhas de integração, tamanho do cache). Leitura: agente ou acima.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { ok } from "@/lib/api/wrappers";
import { falhaDoServico, poolDaRota } from "@/lib/juridico/rota";
import { buscarProcessos, pendencias } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "juridico_processos", role: "agent", scope: "mcp:read" });
  if (!authz.ok) return authz.response;
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 120);
  try {
    const db = poolDaRota();
    const [busca, pend] = await Promise.all([buscarProcessos(db, authz.organizationId, q), pendencias(db, authz.organizationId)]);
    return ok({ ...busca, pendencias: pend }, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
