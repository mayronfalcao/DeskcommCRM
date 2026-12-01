/**
 * Configuração jurídica da organização — `organizations.settings.juridico`.
 *
 * Schema central (anti-pattern 6: nada de UI lendo path de jsonb solto). A tela
 * `Configurações › Jurídico & IA`, as rotas e as ferramentas do agente leem por
 * `configJuridica()`, que nunca lança: settings ausente ou malformado vira o
 * padrão, com o módulo DESLIGADO.
 *
 * O que mora aqui é TEXTO e PREFERÊNCIA. Quem pode ver qual processo NÃO mora
 * aqui nem no prompt: é `lib/juridico/acesso.ts`, com dados que só a tela grava.
 */
import { z } from "zod";

export const ESCRITORIO_PADRAO = "Gieze Chamani Advogados";

/** Rótulo da credencial `google` que a tela Jurídico & IA cria em ai_provider_credentials. */
export const ROTULO_DA_CHAVE_GEMINI = "Gemini — Jurídico & IA";

export const MODELOS_GEMINI = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"] as const;
export const MODELO_GEMINI_PADRAO = "gemini-3.1-flash-lite";

export const GATILHOS_PADRAO: readonly string[] = [
  "tenho interesse",
  "vim pelo anúncio",
  "vim pelo anuncio",
  "preciso de advogado",
  "quero saber mais",
];

/** Termos que nunca são comunicados pelo agente (o backend também barra decisões ambíguas). */
export const LISTA_BLOQUEADA_PADRAO: readonly string[] = [
  "arquivado",
  "arquivamento",
  "baixa definitiva",
  "improcedente",
  "improcedência",
  "extinto",
  "extinção",
  "indeferido",
  "indeferimento",
  "deserto",
  "negado provimento",
  "revogada",
  "procedência em parte",
  "parcialmente procedente",
];

export const MENSAGEM_ATUALIZACAO_IMPORTANTE =
  "Verifiquei que houve uma atualização importante no seu processo e já estou transferindo seu atendimento para um de nossos advogados te passar todos os detalhes pessoalmente.";

export const MENSAGEM_ENCAMINHAR =
  "Obrigado pelas informações. Vou encaminhar seu atendimento à nossa equipe para conferência do cadastro e continuidade do atendimento.";

export function saudacaoPadrao(escritorio: string): string {
  return [
    `Olá! Seja bem-vindo(a) ao escritório ${escritorio}.`,
    "Como podemos ajudá-lo?",
    "1 – Já sou cliente.",
    "2 – Ainda não sou cliente.",
  ].join("\n");
}

export function instrucoesPadrao(escritorio: string): string {
  return [
    `Você atende pelo WhatsApp o escritório ${escritorio}. Linguagem simples, educada e objetiva, sem juridiquês. Não repita perguntas já respondidas na conversa.`,
    "",
    "RECEPÇÃO: na primeira mensagem, envie a saudação padrão abaixo, exceto quando a pessoa já disse o que quer.",
    "",
    "CAMPANHA: se a mensagem corresponder a uma palavra-chave de campanha, trate como quem ainda não é cliente, aproveitando o que a pessoa já informou.",
    "",
    "OPÇÃO 1 (JÁ SOU CLIENTE): chame verificar_cliente_juridico imediatamente. Não peça CPF, número de processo nem documentos — quem valida é o escritório. Siga a proxima_acao da resposta à risca.",
    "- Se a resposta trouxer um menu de processos, envie-o exatamente e, com a opção escolhida, chame consultar_andamento_processual.",
    "- Andamento: explique em até 3 linhas simples, citando a data da última atualização do DataJud.",
    "- Nunca informe audiências, perícias, prazos, valores, datas de pagamento ou duração do processo. Nunca prometa resultado.",
    "- Nunca diga que o processo foi arquivado, extinto, julgado improcedente, indeferido ou qualquer resultado desfavorável.",
    "- Se o cliente quiser outro processo, chame consultar_andamento_processual com a nova opção. Se quiser falar com advogado, use request_human_handoff.",
    "",
    "OPÇÃO 2 (AINDA NÃO SOU CLIENTE): pergunte o nome completo e o assunto jurídico (o que ainda não foi dito), chame marcar_triagem_juridica e depois request_human_handoff.",
    "",
    "Nunca forneça informação processual por conta própria, mesmo que a pessoa informe nome, CPF ou número do processo. Em dúvida, encaminhe para a equipe.",
  ].join("\n");
}

const listaDeTermos = z
  .array(z.string().trim().min(1).max(120))
  .max(200)
  .transform((l) => Array.from(new Set(l)));

export const configJuridicaSchema = z.object({
  ativo: z.boolean().default(false),
  escritorio: z.string().trim().min(1).max(160).default(ESCRITORIO_PADRAO),
  modelo_gemini: z.string().trim().min(1).max(80).default(MODELO_GEMINI_PADRAO),
  gatilhos_campanha: listaDeTermos.default([...GATILHOS_PADRAO]),
  lista_bloqueada: listaDeTermos.default([...LISTA_BLOQUEADA_PADRAO]),
  instrucoes: z.string().max(20000).default(""),
  /**
   * Chave PÚBLICA do DataJud (o CNJ publica a mesma para todos em
   * datajud-wiki.cnj.jus.br/api-publica/acesso e a troca de tempos em tempos).
   * Vazia, vale `DATAJUD_API_KEY` do `.env`.
   */
  datajud_api_key: z.string().trim().max(400).default(""),
  /** Fila "Processo em andamento" (etapa). Nula: a etapa cujo nome começa assim. */
  etapa_processo_stage_id: z.string().uuid().nullable().default(null),
  /** Fila "Novos clientes" (etapa). Nula: a etapa cujo nome começa assim. */
  etapa_novos_clientes_stage_id: z.string().uuid().nullable().default(null),
});

export type ConfigJuridica = z.infer<typeof configJuridicaSchema>;

/** Nunca lança. `instrucoes` vazia vira o texto padrão com o nome do escritório. */
export function configJuridica(settings: unknown): ConfigJuridica {
  const bruto =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).juridico
      : undefined;
  const lido = configJuridicaSchema.safeParse(bruto ?? {});
  const cfg = lido.success ? lido.data : configJuridicaSchema.parse({});
  return { ...cfg, instrucoes: cfg.instrucoes.trim() === "" ? instrucoesPadrao(cfg.escritorio) : cfg.instrucoes };
}

/** A chave do DataJud que vale: a da tela, senão a do `.env`. */
export function chaveDoDatajud(cfg: ConfigJuridica): string | null {
  const daTela = cfg.datajud_api_key.trim();
  if (daTela !== "") return daTela;
  const doEnv = (process.env.DATAJUD_API_KEY ?? "").trim();
  return doEnv === "" ? null : doEnv;
}

/** O bloco que entra no prompt do agente quando o módulo está ligado. */
export function blocoJuridicoDoPrompt(cfg: ConfigJuridica): string {
  const gatilhos = cfg.gatilhos_campanha.map((g) => `- "${g}"`).join("\n");
  return [
    "## Atendimento jurídico (configurado em Configurações › Jurídico & IA)",
    cfg.instrucoes,
    "",
    "Saudação padrão (envie exatamente):",
    saudacaoPadrao(cfg.escritorio),
    "",
    "Palavras-chave de campanha:",
    gatilhos === "" ? "- (nenhuma)" : gatilhos,
  ].join("\n");
}
