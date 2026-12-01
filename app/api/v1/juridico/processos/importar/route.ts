import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/juridico/processos/importar — planilha de processos (ex.: SEDEP):
 * colunas "Nome Completo" e "Número do Processo". CSV com vírgula, ponto-e-vírgula
 * ou tabulação (mesmo leitor da importação de contatos). Acrescenta sem
 * sobrescrever; o relatório traz incluídos, duplicidades, inconsistências e
 * pendências. Processamento convencional — nenhuma linha passa por IA.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { CSV_MAX_BYTES, CSV_MAX_DATA_ROWS, decodificarCsv, parseCsv } from "@/lib/contacts/csv";
import { normalizarTexto } from "@/lib/juridico/nome";
import { atorDoAudit, falhaDoServico, poolDaRota, usuarioDaRota } from "@/lib/juridico/rota";
import { importarLinhas } from "@/lib/juridico/servico";

export const dynamic = "force-dynamic";

const APELIDOS_NOME = ["nome completo", "nome_completo", "nome", "cliente", "nome do cliente", "parte", "autor"];
const APELIDOS_PROCESSO = [
  "numero do processo",
  "numero_processo",
  "n do processo",
  "no do processo",
  "processo",
  "numero processo",
  "cnj",
  "processo cnj",
  "numero cnj",
];

function coluna(header: readonly string[], apelidos: readonly string[]): number {
  const h = header.map((c) => normalizarTexto(c).replace(/[º°.]/g, "").replace(/\s+/g, " ").trim());
  return h.findIndex((c) => apelidos.includes(c));
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "juridico_processos", role: "manager", scope: "mcp:write" });
  if (!authz.ok) return authz.response;

  const corpo = await lerCorpoComTeto(req, CSV_MAX_BYTES + 64 * 1024, {
    requestId,
    idioma: authz.idioma,
    acimaDoTeto: `Arquivo maior que ${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
  });
  if (!corpo.ok) return corpo.response;
  let file: File;
  try {
    const f = (await corpo.corpo.formData()).get("file");
    if (!(f instanceof File)) throw new Error("sem arquivo");
    file = f;
  } catch {
    return fail("validation_failed", "Envie o arquivo no campo 'file' (multipart/form-data).", 422, { requestId });
  }
  const nome = (file.name ?? "").toLowerCase();
  if (nome.endsWith(".xlsx") || nome.endsWith(".xls")) {
    return fail(
      "validation_failed",
      "Planilha do Excel: use 'Salvar como' → 'CSV UTF-8 (delimitado por vírgulas)' e envie o .csv.",
      422,
      { requestId },
    );
  }
  if (file.size > CSV_MAX_BYTES) return fail("validation_failed", "Arquivo grande demais.", 413, { requestId });

  const decodificado = decodificarCsv(await file.arrayBuffer());
  if ("erro" in decodificado) return fail("validation_failed", decodificado.erro, 422, { requestId });
  const linhas = parseCsv(decodificado.texto);
  if (linhas.length < 2) return fail("validation_failed", "CSV vazio ou sem linhas de dados.", 422, { requestId });
  if (linhas.length - 1 > CSV_MAX_DATA_ROWS) {
    return fail("validation_failed", `No máximo ${CSV_MAX_DATA_ROWS} linhas por arquivo.`, 422, { requestId });
  }
  const header = linhas[0]!;
  const iNome = coluna(header, APELIDOS_NOME);
  const iProc = coluna(header, APELIDOS_PROCESSO);
  if (iNome < 0 || iProc < 0) {
    return fail("validation_failed", "O cabeçalho precisa ter 'Nome Completo' e 'Número do Processo'.", 422, {
      requestId,
      details: { header: header.join(", ") },
    });
  }
  const dados = linhas
    .slice(1)
    .map((l, i) => ({ linha: i + 2, nome: (l[iNome] ?? "").trim(), numero: (l[iProc] ?? "").trim() }))
    .filter((l) => l.nome !== "" || l.numero !== "");

  try {
    const rel = await importarLinhas(poolDaRota(), authz.organizationId, dados, usuarioDaRota(authz));
    await audit({
      action: "juridico.processos_importados",
      ...atorDoAudit(authz),
      organizationId: authz.organizationId,
      resourceType: "processos_importados",
      requestId,
      metadata: {
        total_linhas: rel.total_linhas,
        incluidos: rel.incluidos,
        duplicidades: rel.duplicidades,
        inconsistencias: rel.inconsistencias.length,
        vinculos_provisorios: rel.vinculos_provisorios,
        pendentes_sem_contato: rel.pendentes_sem_contato,
        homonimos: rel.homonimos,
      },
    });
    return ok(rel, { requestId });
  } catch (err) {
    return falhaDoServico(err, requestId);
  }
}
