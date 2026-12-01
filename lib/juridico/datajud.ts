/**
 * API pública do DataJud (CNJ) — custo zero, uma chamada por consulta.
 *
 * POST https://api-publica.datajud.cnj.jus.br/<endpoint>/_search
 * Authorization: APIKey <chave pública do CNJ>   (header, nunca query string)
 *
 * O que sai daqui para o modelo é PEQUENO de propósito: as 3 movimentações mais
 * recentes, só `dataHora`, `nome` e `complementosTabelados`. E a trava da lista
 * bloqueada roda AQUI, no backend: quando uma delas casa com um termo negativo,
 * o texto da movimentação não volta para quem vai falar com o cliente.
 */
import { z } from "zod";

import { normalizarTexto } from "./nome";
import type { Tribunal } from "./tribunais";

export const DATAJUD_BASE = "https://api-publica.datajud.cnj.jus.br";
const PRAZO_MS = 15_000;

export interface Movimentacao {
  dataHora: string;
  nome: string;
  complementosTabelados: Array<{ nome?: string; descricao?: string; valor?: string | number }>;
}

const complementoSchema = z
  .object({
    nome: z.string().optional(),
    descricao: z.string().optional(),
    valor: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

const movimentoSchema = z
  .object({
    dataHora: z.string().optional(),
    nome: z.string().optional(),
    complementosTabelados: z.array(complementoSchema).optional(),
  })
  .passthrough();

const respostaSchema = z.object({
  hits: z.object({
    hits: z.array(
      z.object({
        _source: z
          .object({
            classe: z.object({ nome: z.string().optional() }).passthrough().optional(),
            orgaoJulgador: z.object({ nome: z.string().optional() }).passthrough().optional(),
            movimentos: z.array(movimentoSchema).optional(),
          })
          .passthrough(),
      }),
    ),
  }),
});

export type ResultadoDatajud =
  | { ok: true; encontrado: false }
  | {
      ok: true;
      encontrado: true;
      classe: string | null;
      orgaoJulgador: string | null;
      movimentos: Movimentacao[];
    }
  | { ok: false; motivo: "sem_endpoint" | "sem_chave" | "http" | "rede" | "formato"; detalhe?: string };

/** As N mais recentes, mais nova primeiro. Sem data vai para o fim. */
export function ultimasMovimentacoes(
  movimentos: ReadonlyArray<z.infer<typeof movimentoSchema>>,
  n = 3,
): Movimentacao[] {
  return [...movimentos]
    .map((m) => ({
      dataHora: m.dataHora ?? "",
      nome: m.nome ?? "",
      complementosTabelados: (m.complementosTabelados ?? []).map((c) => ({
        nome: c.nome,
        descricao: c.descricao,
        valor: c.valor,
      })),
    }))
    .sort((a, b) => (a.dataHora < b.dataHora ? 1 : a.dataHora > b.dataHora ? -1 : 0))
    .slice(0, n);
}

function textoDaMovimentacao(m: Movimentacao): string {
  const comp = m.complementosTabelados
    .map((c) => [c.nome, c.descricao, c.valor === undefined ? "" : String(c.valor)].join(" "))
    .join(" ");
  return normalizarTexto(`${m.nome} ${comp}`);
}

/**
 * Os termos da lista bloqueada que aparecem nas movimentações. Comparação sem
 * acento e sem caixa, por palavra inteira — "improcedente" casa, mas o termo
 * "extinto" não casa dentro de "extintor".
 */
export function termosSensiveis(movimentos: readonly Movimentacao[], listaBloqueada: readonly string[]): string[] {
  const encontrados = new Set<string>();
  const textos = movimentos.map(textoDaMovimentacao);
  for (const termo of listaBloqueada) {
    const t = normalizarTexto(termo);
    if (t === "") continue;
    const re = new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`);
    if (textos.some((x) => re.test(x))) encontrados.add(termo);
  }
  return [...encontrados];
}

export async function consultarDatajud(
  tribunal: Tribunal,
  numeroProcesso: string,
  chave: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoDatajud> {
  if (tribunal.endpointDatajud === null) return { ok: false, motivo: "sem_endpoint" };
  if (chave === null) return { ok: false, motivo: "sem_chave" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PRAZO_MS);
  try {
    const res = await fetchImpl(`${DATAJUD_BASE}/${tribunal.endpointDatajud}/_search`, {
      method: "POST",
      headers: { Authorization: `APIKey ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: { match: { numeroProcesso } }, size: 1 }),
      signal: ctrl.signal,
    });
    if (!res.ok) return { ok: false, motivo: "http", detalhe: `HTTP ${res.status}` };
    const lido = respostaSchema.safeParse(await res.json());
    if (!lido.success) return { ok: false, motivo: "formato" };
    const hit = lido.data.hits.hits[0];
    if (!hit) return { ok: true, encontrado: false };
    const src = hit._source;
    return {
      ok: true,
      encontrado: true,
      classe: src.classe?.nome ?? null,
      orgaoJulgador: src.orgaoJulgador?.nome ?? null,
      movimentos: ultimasMovimentacoes(src.movimentos ?? [], 10),
    };
  } catch (err) {
    return { ok: false, motivo: "rede", detalhe: err instanceof Error ? err.message.slice(0, 120) : "erro" };
  } finally {
    clearTimeout(timer);
  }
}
