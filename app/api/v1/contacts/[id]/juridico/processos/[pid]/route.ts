import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH /api/v1/contacts/:id/juridico/processos/:pid — editar, validar
 * (confirmar), autorizar acesso, marcar sigilo. DELETE — desvincular: o vínculo
 * fica registrado como `desvinculado` (sem acesso), nunca apagado. Gerente+.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { dadosDoProcessoSchema } from "@/lib/juridico/esquemas";
import { atorDoAudit, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { atualizarProcesso } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; pid: string }> };

async function alvo(params: Params["params"]) {
  const { id, pid } = await params;
  return z.string().uuid().safeParse(id).success && z.string().uuid().safeParse(pid).success
    ? { id, processoId: pid }
    : null;
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const ids = await alvo(params);
  if (!ids) return fail("validation_failed", "id inválido", 422, { requestId });
  const lido = dadosDoProcessoSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Dados inválidos.", 422, { requestId, details: lido.error.flatten() });
  try {
    await atualizarProcesso(poolDaRota(), authz.organizationId, ids.id, ids.processoId, lido.data, usuarioDaRota(authz));
    await audit({
      action: lido.data.situacao === "desvinculado" ? "juridico.processo_desvinculado" : "juridico.processo_alterado",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contato_processo",
      resourceId: ids.processoId,
      requestId,
      metadata: { contact_id: ids.id, campos: Object.keys(lido.data) },
    });
    return ok({ id: ids.processoId }, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}

export async function DELETE(req: NextRequest, { params }: Params): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;
  const ids = await alvo(params);
  if (!ids) return fail("validation_failed", "id inválido", 422, { requestId });
  try {
    await atualizarProcesso(poolDaRota(), authz.organizationId, ids.id, ids.processoId, { situacao: "desvinculado" }, usuarioDaRota(authz));
    await audit({
      action: "juridico.processo_desvinculado",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "contato_processo",
      resourceId: ids.processoId,
      requestId,
      metadata: { contact_id: ids.id },
    });
    return ok({ id: ids.processoId, situacao: "desvinculado" }, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
