/**
 * As três ferramentas nativas do atendimento jurídico, no formato que o turno
 * (`inbound-turn.ts`) espalha em `tool({...})`. Ficam FORA de `AGENT_TOOL_DEFS`:
 * só entram no turno com o módulo ligado em Configurações › Jurídico & IA.
 *
 * Nenhuma recebe identificação (nome, CPF, telefone, número de processo): a
 * pessoa é a da conversa, e a trava (`acesso.ts`) decide o resto. O modelo não
 * tem como pedir o processo de outra pessoa nem como se autorizar.
 */
import { z } from "zod";

import {
  aplicarTags,
  anotar,
  moverParaFila,
  TAG_LEAD_CAMPANHA,
  TAG_NOVO_CLIENTE,
  type Contexto,
  type Executor,
} from "./acesso";
import { normalizarTexto } from "./nome";

export const FERRAMENTAS_JURIDICAS = {
  verificar_cliente_juridico: {
    description:
      'Use quando a pessoa disser que JÁ É CLIENTE (opção 1). Confere no sistema o cadastro, a identidade, o ' +
      'telefone autorizado e os processos liberados pelo escritório. Não recebe parâmetros. Siga a `proxima_acao`.',
    inputSchema: z.object({}),
  },
  consultar_andamento_processual: {
    description:
      'Consulta o andamento do processo escolhido no menu enviado por verificar_cliente_juridico. ' +
      '`opcao` é o número que o cliente digitou. Siga a `proxima_acao` à risca.',
    inputSchema: z.object({
      opcao: z.number().int().min(1).max(50).describe("o número da opção escolhida no menu"),
    }),
  },
  marcar_triagem_juridica: {
    description:
      'Registra quem AINDA NÃO É CLIENTE: tag, anotação com nome e assunto e fila "Novos clientes". ' +
      'tipo "lead_campanha" quando veio de campanha/anúncio; "novo_cliente" nos demais. Depois, request_human_handoff.',
    inputSchema: z.object({
      tipo: z.enum(["lead_campanha", "novo_cliente"]),
      nome_completo: z.string().min(1).max(200).describe("nome completo informado"),
      assunto: z.string().min(1).max(500).describe("o assunto jurídico, resumido nas palavras da pessoa"),
    }),
  },
} as const;

/** A mensagem bate com uma frase de campanha? (sem acento, sem caixa, por trecho) */
export function bateComGatilho(texto: string | null, gatilhos: readonly string[]): boolean {
  if (!texto) return false;
  const t = normalizarTexto(texto);
  return gatilhos.some((g) => {
    const n = normalizarTexto(g);
    return n !== "" && t.includes(n);
  });
}

export async function marcarTriagemJuridica(
  db: Executor,
  ctx: Contexto,
  entrada: { tipo: "lead_campanha" | "novo_cliente"; nome_completo: string; assunto: string },
): Promise<{ ok: true; status: "triagem_registrada"; proxima_acao: string }> {
  const tags = entrada.tipo === "lead_campanha" ? [TAG_LEAD_CAMPANHA, TAG_NOVO_CLIENTE] : [TAG_NOVO_CLIENTE];
  await aplicarTags(db, ctx.tenantId, { leadId: ctx.leadId }, tags);
  await moverParaFila(db, ctx, ctx.cfg.etapa_novos_clientes_stage_id, "Novos clientes");
  await anotar(
    db,
    ctx,
    null,
    `[Triagem ${tags.join(" + ")}] ${entrada.nome_completo.trim()} — assunto: ${entrada.assunto.trim()}`,
  );
  return {
    ok: true,
    status: "triagem_registrada",
    proxima_acao: "Avise que a equipe do escritório dará continuidade e chame request_human_handoff.",
  };
}
