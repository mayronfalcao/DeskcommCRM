/**
 * Classificação das movimentações ANTES de qualquer coisa chegar ao modelo.
 *
 * Três saídas, e a dúvida sempre cai para o advogado:
 *   - "sensivel": termo da lista bloqueada, decisão/julgamento cujo resultado não
 *     é inequivocamente favorável ao polo que o escritório representa, ou
 *     audiência/perícia/prazo (o escritório confirma antes);
 *   - "favoravel": procedência integral com o escritório no polo ATIVO;
 *   - "rotina": juntada, conclusão, remessa, publicação, despacho de expediente...
 *
 * Processamento convencional, sem IA: o modelo só recebe o que sobrou daqui.
 */
import type { Movimentacao } from "./datajud";
import { normalizarTexto } from "./nome";

export type Polo = "ativo" | "passivo" | "terceiro" | null;

export type Classificacao =
  | { tipo: "rotina" }
  | { tipo: "favoravel"; movimento: Movimentacao }
  | { tipo: "sensivel"; motivos: string[] };

/** Termos que nunca são comunicados pelo agente, além da lista do painel. */
const SEMPRE_SENSIVEIS = [
  "audiencia",
  "pericia",
  "prazo",
  "intimacao para",
  "nao conhecido",
  "nao provido",
  "desprovido",
  "nao provimento",
  "procedencia em parte",
  "parcialmente procedente",
  "parcial procedencia",
  "procedente em parte",
];

/** Começo de nome de movimentação que carrega RESULTADO e exige leitura do advogado. */
const PREFIXOS_DE_DECISAO = ["julgamento", "sentenca", "acordao", "decisao", "provimento", "homologacao", "extincao", "transito em julgado"];

function texto(m: Movimentacao): string {
  const comp = m.complementosTabelados
    .map((c) => [c.nome, c.descricao, c.valor === undefined ? "" : String(c.valor)].join(" "))
    .join(" ");
  return normalizarTexto(`${m.nome} ${comp}`);
}

function contem(t: string, termo: string): boolean {
  const n = normalizarTexto(termo);
  if (n === "") return false;
  const re = new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`);
  return re.test(t);
}

/** Procedência INTEGRAL, sem "im", "em parte" ou "parcial". */
function procedenciaIntegral(t: string): boolean {
  if (/improced/.test(t) || /em parte|parcial/.test(t)) return false;
  return /(^|[^a-z])(procedencia|procedente)([^a-z]|$)/.test(t);
}

export function classificarMovimentacoes(
  movimentos: readonly Movimentacao[],
  listaBloqueada: readonly string[],
  polo: Polo,
): Classificacao {
  const motivos = new Set<string>();
  let favoravel: Movimentacao | null = null;
  for (const m of movimentos) {
    const t = texto(m);
    for (const termo of listaBloqueada) if (contem(t, termo)) motivos.add(termo);
    for (const termo of SEMPRE_SENSIVEIS) if (contem(t, termo)) motivos.add(termo);
    const ehDecisao = PREFIXOS_DE_DECISAO.some((p) => normalizarTexto(m.nome).startsWith(p)) || /procedenc|procedente/.test(t);
    if (!ehDecisao) continue;
    if (procedenciaIntegral(t) && polo === "ativo") {
      favoravel ??= m;
      continue;
    }
    // Decisão sem resultado inequívoco a favor do polo do escritório.
    motivos.add(polo === null ? "decisão com polo não cadastrado" : "decisão que exige interpretação");
  }
  if (motivos.size > 0) return { tipo: "sensivel", motivos: [...motivos] };
  if (favoravel) return { tipo: "favoravel", movimento: favoravel };
  return { tipo: "rotina" };
}
