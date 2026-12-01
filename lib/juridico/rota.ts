/**
 * O que toda rota do atendimento jurídico repete: o pool, a configuração da
 * organização da SESSÃO, o ator do audit e a tradução de ErroDeServico.
 */
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import type { AuthDual } from "@/lib/api/auth-dual";
import { fail } from "@/lib/api/wrappers";

import { carregarConfigJuridica } from "./config-pg";
import { ErroDeServico } from "./servico";

export function poolDaRota() {
  return getRequestPool();
}

export async function configDaRota(orgId: string) {
  return carregarConfigJuridica(getRequestPool(), orgId);
}

export function atorDoAudit(authz: Extract<AuthDual, { ok: true }>) {
  return {
    actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
    actorApiTokenId: authz.apiTokenId ?? null,
  };
}

export function usuarioDaRota(authz: Extract<AuthDual, { ok: true }>): string | null {
  return authz.actor.type === "user" ? authz.actor.id : null;
}

export function falhaDoServico(err: unknown, requestId: string): Response {
  if (err instanceof ErroDeServico) {
    const status = err.codigo === "nao_encontrado" ? 404 : err.codigo === "conflito" ? 409 : 422;
    const code = err.codigo === "nao_encontrado" ? "not_found" : err.codigo === "conflito" ? "conflict" : "validation_failed";
    return fail(code, err.message, status, { requestId });
  }
  return fail("internal_error", "Erro interno no atendimento jurídico.", 500, { requestId });
}
