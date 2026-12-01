/**
 * A TRAVA do atendimento jurídico — tudo o que decide se uma informação
 * processual pode sair, implementado aqui e não no prompt.
 *
 * REGRA ABSOLUTA: sem identidade validada, telefone autorizado, vínculo
 * confirmado e acesso autorizado — todos marcados pelo ESCRITÓRIO na tela —, a
 * resposta é encaminhar para atendimento humano, sem dizer se existe processo,
 * quantos são ou quem são as partes. Nome, CPF ou número digitados no chat não
 * abrem nada: o contato é o DA CONVERSA (linha do job), e nenhuma função daqui
 * recebe identificação vinda do modelo.
 *
 * Executor `pg` (`query`): o turno passa o pool do job; as rotas da tela passam
 * `getRequestPool()`. A mesma regra serve aos dois.
 */
import type pg from "pg";

import { buildLeadActivityRow } from "@/lib/leads/activity-emitter";
import { posicaoDeEntradaNaEtapa } from "@/lib/kanban/entrada-na-etapa";

import { classificarMovimentacoes, type Polo } from "./classificar";
import {
  chaveDoDatajud,
  MENSAGEM_ATUALIZACAO_IMPORTANTE,
  MENSAGEM_ENCAMINHAR,
  type ConfigJuridica,
} from "./config";
import { consultarDatajud, type Movimentacao } from "./datajud";
import { normalizarTexto } from "./nome";
import { cnjValido, digitosDoProcesso, formatarCnj, tribunalDoProcesso, tribunalPelaSigla } from "./tribunais";

export type Executor = Pick<pg.Pool, "query">;

export const TAG_CLIENTE = "Cliente";
export const TAG_LEAD_CAMPANHA = "Lead Campanha";
export const TAG_NOVO_CLIENTE = "Novo Cliente";

export const VALIDADE_DO_CACHE_MS = 12 * 60 * 60 * 1000;
export const TETO_DO_CACHE = 10;
/** Histórico de consultas guardado (sem movimentações); o resto é apagado na escrita. */
const RETENCAO_DO_HISTORICO_DIAS = 365;

/** Vocabulário aberto de `consultas_processuais.status` (sem CHECK de propósito). */
export type StatusDaConsulta =
  | "ANDAMENTO"
  | "RESULTADO_FAVORAVEL"
  | "MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO"
  | "ESCOLHER_PROCESSO"
  | "NAO_AUTORIZADO"
  | "SEM_PROCESSO_AUTORIZADO"
  | "SEGREDO_DE_JUSTICA"
  | "PROCESSO_NAO_ENCONTRADO_NO_DATAJUD"
  | "DATAJUD_INDISPONIVEL";

export interface ProcessoAutorizado {
  id: string;
  numero_processo: string;
  tribunal: string | null;
  parte_autora: string | null;
  parte_re: string | null;
  polo_representado: Polo;
  segredo_justica: "nao" | "sim" | "nao_esclarecido";
}

export type MotivoDeRecusa =
  | "contato_nao_encontrado"
  | "cliente_nao_cadastrado"
  | "identidade_nao_validada"
  | "telefone_nao_autorizado";

export type ResultadoDoAcesso =
  | { autorizado: false; motivo: MotivoDeRecusa; contactId: string | null }
  | { autorizado: true; contactId: string; processos: ProcessoAutorizado[] };

/** Só dígitos — `+55 (67) 9...` e `5567...` comparam igual. */
export function digitosDoTelefone(t: string | null | undefined): string {
  return (t ?? "").replace(/\D/g, "");
}

/**
 * A pergunta que decide tudo: o contato DESTE negócio pode receber informação
 * processual, e de quais processos? Ordem estável (criação, id) — é ela que dá
 * número às opções do menu.
 */
export async function verificarAcesso(
  db: Executor,
  ids: { tenantId: string; leadId: string },
): Promise<ResultadoDoAcesso> {
  const { rows } = await db.query<{ contact_id: string; phone_number: string | null }>(
    `select c.id as contact_id, c.phone_number
       from crm_leads l
       join contacts c on c.id = l.contact_id and c.organization_id = l.organization_id
      where l.organization_id = $1 and l.id = $2
        and c.is_anonymized = false and c.is_merged_into is null`,
    [ids.tenantId, ids.leadId],
  );
  const contato = rows[0];
  if (!contato) return { autorizado: false, motivo: "contato_nao_encontrado", contactId: null };

  const { rows: cad } = await db.query<{ identidade_validada: boolean; telefones_autorizados: string[] }>(
    `select identidade_validada, telefones_autorizados from juridico_clientes
      where organization_id = $1 and contact_id = $2`,
    [ids.tenantId, contato.contact_id],
  );
  const cliente = cad[0];
  if (!cliente) return { autorizado: false, motivo: "cliente_nao_cadastrado", contactId: contato.contact_id };
  if (!cliente.identidade_validada) {
    return { autorizado: false, motivo: "identidade_nao_validada", contactId: contato.contact_id };
  }
  const tel = digitosDoTelefone(contato.phone_number);
  const autorizados = (cliente.telefones_autorizados ?? []).map(digitosDoTelefone);
  if (tel === "" || !autorizados.includes(tel)) {
    return { autorizado: false, motivo: "telefone_nao_autorizado", contactId: contato.contact_id };
  }

  const { rows: processos } = await db.query<ProcessoAutorizado>(
    `select id, numero_processo, tribunal, parte_autora, parte_re, polo_representado, segredo_justica
       from contato_processos
      where organization_id = $1 and contact_id = $2
        and situacao = 'confirmado' and acesso_autorizado = true
      order by created_at, numero_processo`,
    [ids.tenantId, contato.contact_id],
  );
  return { autorizado: true, contactId: contato.contact_id, processos };
}

/** "Autor x Réu" só quando as duas partes estão cadastradas — nunca inventa. */
export function partesDoProcesso(p: Pick<ProcessoAutorizado, "parte_autora" | "parte_re">): string | null {
  const a = (p.parte_autora ?? "").trim();
  const r = (p.parte_re ?? "").trim();
  return a !== "" && r !== "" ? `${a} x ${r}` : null;
}

export function menuDeProcessos(processos: readonly ProcessoAutorizado[]): string {
  const linhas = ["Qual processo deseja consultar?"];
  processos.forEach((p, i) => {
    linhas.push(`${i + 1} – Processo nº ${formatarCnj(p.numero_processo)}`);
    const partes = partesDoProcesso(p);
    if (partes) linhas.push(partes);
  });
  linhas.push("Digite o número da opção desejada.");
  return linhas.join("\n");
}

// ─── Cache + DataJud ──────────────────────────────────────────────────────

export type LeituraDoProcesso =
  | {
      ok: true;
      encontrado: true;
      classe: string | null;
      movimentos: Movimentacao[];
      consultadoEm: Date;
      doCache: boolean;
    }
  | { ok: true; encontrado: false }
  | { ok: false; motivo: string };

/**
 * Cache compartilhado por processo (na organização): vale 12h e guarda no máximo
 * 10 movimentações. Vencido, consulta o DataJud de novo; a escrita apaga os
 * vencidos da organização (limpeza automática do dado temporário).
 */
export async function lerProcesso(
  db: Executor,
  tenantId: string,
  numero: string,
  siglaDoTribunal: string,
  cfg: ConfigJuridica,
  opts: { fetchImpl?: typeof fetch; agora?: Date } = {},
): Promise<LeituraDoProcesso> {
  const agora = opts.agora ?? new Date();
  const { rows } = await db.query<{ classe: string | null; movimentos: Movimentacao[]; consultado_em: Date }>(
    `select classe, movimentos, consultado_em from processos_cache
      where organization_id = $1 and numero_processo = $2 and expira_em > $3`,
    [tenantId, numero, agora.toISOString()],
  );
  const cache = rows[0];
  if (cache) {
    return {
      ok: true,
      encontrado: true,
      classe: cache.classe,
      movimentos: cache.movimentos ?? [],
      consultadoEm: new Date(cache.consultado_em),
      doCache: true,
    };
  }
  const tribunal = tribunalPelaSigla(siglaDoTribunal);
  if (!tribunal) return { ok: false, motivo: "tribunal_desconhecido" };
  const r = await consultarDatajud(tribunal, numero, chaveDoDatajud(cfg), opts.fetchImpl);
  if (!r.ok) return { ok: false, motivo: r.detalhe ? `${r.motivo}: ${r.detalhe}` : r.motivo };
  if (!r.encontrado) return { ok: true, encontrado: false };
  const movimentos = r.movimentos.slice(0, TETO_DO_CACHE);
  await db.query(`delete from processos_cache where organization_id = $1 and expira_em <= $2`, [
    tenantId,
    agora.toISOString(),
  ]);
  await db.query(
    `insert into processos_cache (organization_id, numero_processo, tribunal, classe, movimentos, consultado_em, expira_em)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (organization_id, numero_processo) do update
       set tribunal = excluded.tribunal, classe = excluded.classe, movimentos = excluded.movimentos,
           consultado_em = excluded.consultado_em, expira_em = excluded.expira_em`,
    [
      tenantId,
      numero,
      tribunal.sigla,
      r.classe,
      JSON.stringify(movimentos),
      agora.toISOString(),
      new Date(agora.getTime() + VALIDADE_DO_CACHE_MS).toISOString(),
    ],
  );
  return { ok: true, encontrado: true, classe: r.classe, movimentos, consultadoEm: agora, doCache: false };
}

// ─── Registro (histórico + nota interna) ──────────────────────────────────

export interface Contexto {
  tenantId: string;
  leadId: string | null;
  agentId: string | null;
  usuarioId?: string | null;
  origem: "agente" | "tela";
  cfg: ConfigJuridica;
  fetchImpl?: typeof fetch;
  agora?: Date;
}

export async function registrarConsulta(
  db: Executor,
  ctx: Contexto,
  r: {
    status: StatusDaConsulta;
    contactId: string | null;
    processoId?: string | null;
    numero?: string | null;
    tribunal?: string | null;
    detalhe?: string | null;
  },
): Promise<void> {
  await db.query(
    `insert into consultas_processuais
       (organization_id, contact_id, contato_processo_id, numero_processo, tribunal, status, detalhe, origem, usuario_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx.tenantId,
      r.contactId,
      r.processoId ?? null,
      r.numero ?? null,
      r.tribunal ?? null,
      r.status,
      (r.detalhe ?? "").slice(0, 500) || null,
      ctx.origem,
      ctx.usuarioId ?? null,
    ],
  );
  await db.query(
    `delete from consultas_processuais where organization_id = $1 and created_at < now() - ($2 || ' days')::interval`,
    [ctx.tenantId, String(RETENCAO_DO_HISTORICO_DIAS)],
  );
}

/** Anotação na linha do tempo do negócio — a nota interna que o advogado lê. */
export async function anotar(db: Executor, ctx: Contexto, contactId: string | null, nota: string): Promise<void> {
  if (!ctx.leadId) return;
  const row = buildLeadActivityRow({
    organizationId: ctx.tenantId,
    leadId: ctx.leadId,
    contactId,
    type: "note",
    sourceModule: "juridico",
    actor: ctx.agentId
      ? { type: "ai_agent", id: ctx.agentId, agent_id: ctx.agentId, role: "agent" }
      : { type: "webhook_source", id: "juridico" },
    reason: nota.slice(0, 900),
    payload: { juridico: true },
  });
  try {
    await db.query(
      `insert into crm_lead_activities
         (organization_id, lead_id, contact_id, type, source_module, source_id,
          actor_kind, actor_agent_id, performed_by_user_id, reason, evidence, payload)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        row.organization_id,
        row.lead_id,
        row.contact_id,
        row.type,
        row.source_module,
        row.source_id,
        row.actor_kind,
        row.actor_agent_id,
        row.performed_by_user_id,
        row.reason,
        null,
        JSON.stringify(row.payload),
      ],
    );
  } catch {
    // A timeline não derruba o atendimento; o histórico já registrou o status.
  }
}

// ─── Tags e filas (etapas) ────────────────────────────────────────────────

export async function aplicarTags(
  db: Executor,
  tenantId: string,
  alvo: { leadId?: string | null; contactId?: string | null },
  tags: readonly string[],
): Promise<void> {
  if (tags.length === 0) return;
  if (alvo.leadId) {
    await db.query(
      `update crm_leads set tags = (select array(select distinct unnest(tags || $3::text[]))), updated_at = now()
        where organization_id = $1 and id = $2`,
      [tenantId, alvo.leadId, [...tags]],
    );
  }
  if (alvo.contactId) {
    await db.query(
      `update contacts set tags = (select array(select distinct unnest(tags || $3::text[]))), updated_at = now()
        where organization_id = $1 and id = $2`,
      [tenantId, alvo.contactId, [...tags]],
    );
  } else if (alvo.leadId) {
    await db.query(
      `update contacts c set tags = (select array(select distinct unnest(c.tags || $3::text[]))), updated_at = now()
         from crm_leads l
        where l.organization_id = $1 and l.id = $2 and c.id = l.contact_id and c.organization_id = l.organization_id`,
      [tenantId, alvo.leadId, [...tags]],
    );
  }
}

/**
 * Leva o negócio para a fila (etapa) escolhida no painel; sem escolha, para a
 * primeira etapa aberta cujo nome começa com `prefixo`. Melhor esforço: etapa que
 * recusa a entrada deixa o card onde está.
 */
export async function moverParaFila(
  db: Executor,
  ctx: Pick<Contexto, "tenantId" | "leadId" | "agentId" | "origem" | "cfg">,
  etapaConfigurada: string | null,
  prefixo: string,
): Promise<string | null> {
  if (!ctx.leadId) return null;
  const { rows } = await db.query<{ id: string; pipeline_id: string; name: string }>(
    `select s.id, s.pipeline_id, s.name
       from crm_stages s
       join crm_pipelines p on p.id = s.pipeline_id and p.organization_id = s.organization_id
      where s.organization_id = $1 and s.is_archived = false and s.is_won = false and s.is_lost = false
        and coalesce(p.is_archived, false) = false
      order by s.position`,
    [ctx.tenantId],
  );
  const alvo = etapaConfigurada
    ? rows.find((r) => r.id === etapaConfigurada)
    : rows.find((r) => normalizarTexto(r.name).startsWith(normalizarTexto(prefixo)));
  if (!alvo) return null;
  try {
    const { rows: lead } = await db.query<{ stage_id: string; status: string }>(
      `select stage_id, status from crm_leads where organization_id = $1 and id = $2`,
      [ctx.tenantId, ctx.leadId],
    );
    if (!lead[0] || lead[0].status !== "open" || lead[0].stage_id === alvo.id) return alvo.name;
    const { rows: min } = await db.query<{ min: string | null }>(
      `select min(position_in_stage)::text as min from crm_leads where organization_id = $1 and stage_id = $2`,
      [ctx.tenantId, alvo.id],
    );
    const primeira = min[0]?.min == null ? null : Number(min[0].min);
    await db.query(
      `update crm_leads set pipeline_id = $3, stage_id = $4, position_in_stage = $5, updated_at = now()
        where organization_id = $1 and id = $2 and status = 'open'`,
      [ctx.tenantId, ctx.leadId, alvo.pipeline_id, alvo.id, posicaoDeEntradaNaEtapa(primeira)],
    );
    return alvo.name;
  } catch {
    return null;
  }
}

// ─── O que o modelo recebe ────────────────────────────────────────────────

export type RespostaAoModelo =
  | { ok: false; error: { code: string; message: string } }
  | {
      ok: true;
      status: StatusDaConsulta;
      mensagem_ao_cliente?: string;
      processo?: string;
      tribunal?: string;
      ultima_atualizacao?: string;
      movimentacoes?: Array<{ data: string; descricao: string }>;
      resultado?: { data: string; descricao: string };
      proxima_acao: string;
    };

const ACAO_ENCAMINHAR =
  "Envie EXATAMENTE mensagem_ao_cliente com send_message e chame request_human_handoff com " +
  'por_que "Atendimento jurídico: ver anotação interna". Não diga se existe processo, quantos são, ' +
  "partes, números ou qualquer andamento.";

function encaminhar(status: StatusDaConsulta, mensagem = MENSAGEM_ENCAMINHAR): RespostaAoModelo {
  return { ok: true, status, mensagem_ao_cliente: mensagem, proxima_acao: ACAO_ENCAMINHAR };
}

const NOTA_DO_MOTIVO: Record<MotivoDeRecusa, string> = {
  contato_nao_encontrado: "contato da conversa não encontrado",
  cliente_nao_cadastrado: "cliente sem cadastro jurídico (identidade/telefone não autorizados)",
  identidade_nao_validada: "identidade ainda não validada pelo escritório",
  telefone_nao_autorizado: "telefone da conversa não está entre os autorizados",
};

/**
 * `verificar_cliente_juridico` — a pessoa disse "Já sou cliente".
 * Leva à fila "Processo em andamento", confere a trava e: recusa → encaminhar;
 * um processo → já consulta; vários → menu numerado.
 */
export async function verificarClienteJuridico(db: Executor, ctx: Contexto): Promise<RespostaAoModelo> {
  if (!ctx.leadId) return { ok: false, error: { code: "sem_negocio", message: "conversa sem negócio — passe para a equipe." } };
  await moverParaFila(db, ctx, ctx.cfg.etapa_processo_stage_id, "Processo em andamento");
  const acesso = await verificarAcesso(db, { tenantId: ctx.tenantId, leadId: ctx.leadId });
  if (!acesso.autorizado) {
    await registrarConsulta(db, ctx, { status: "NAO_AUTORIZADO", contactId: acesso.contactId, detalhe: acesso.motivo });
    await anotar(db, ctx, acesso.contactId, `[Jurídico — encaminhado] ${NOTA_DO_MOTIVO[acesso.motivo]}. Confira o cadastro na aba Processo Nº.`);
    return encaminhar("NAO_AUTORIZADO");
  }
  await aplicarTags(db, ctx.tenantId, { leadId: ctx.leadId, contactId: acesso.contactId }, [
    TAG_CLIENTE,
    ...acesso.processos.map((p) => p.tribunal ?? tribunalDoProcesso(p.numero_processo)?.sigla ?? "").filter((s) => s !== ""),
  ]);
  if (acesso.processos.length === 0) {
    await registrarConsulta(db, ctx, { status: "SEM_PROCESSO_AUTORIZADO", contactId: acesso.contactId });
    await anotar(db, ctx, acesso.contactId, "[Jurídico — encaminhado] cliente validado sem processo confirmado e autorizado.");
    return encaminhar("SEM_PROCESSO_AUTORIZADO");
  }
  if (acesso.processos.length === 1) return consultarProcessoAutorizado(db, ctx, acesso.contactId, acesso.processos[0]!);
  await registrarConsulta(db, ctx, { status: "ESCOLHER_PROCESSO", contactId: acesso.contactId });
  return {
    ok: true,
    status: "ESCOLHER_PROCESSO",
    mensagem_ao_cliente: menuDeProcessos(acesso.processos),
    proxima_acao:
      "Envie EXATAMENTE mensagem_ao_cliente. Quando o cliente responder com o número da opção, chame " +
      "consultar_andamento_processual com esse número.",
  };
}

/** `consultar_andamento_processual(opcao)` — refaz a trava inteira a cada chamada. */
export async function consultarAndamentoProcessual(
  db: Executor,
  ctx: Contexto,
  opcao: number,
): Promise<RespostaAoModelo> {
  if (!ctx.leadId) return { ok: false, error: { code: "sem_negocio", message: "conversa sem negócio — passe para a equipe." } };
  const acesso = await verificarAcesso(db, { tenantId: ctx.tenantId, leadId: ctx.leadId });
  if (!acesso.autorizado) {
    await registrarConsulta(db, ctx, { status: "NAO_AUTORIZADO", contactId: acesso.contactId, detalhe: acesso.motivo });
    await anotar(db, ctx, acesso.contactId, `[Jurídico — encaminhado] ${NOTA_DO_MOTIVO[acesso.motivo]}.`);
    return encaminhar("NAO_AUTORIZADO");
  }
  const escolhido = Number.isInteger(opcao) ? acesso.processos[opcao - 1] : undefined;
  if (!escolhido) {
    if (acesso.processos.length === 0) return encaminhar("SEM_PROCESSO_AUTORIZADO");
    return {
      ok: false,
      error: {
        code: "opcao_invalida",
        message: `opção inexistente: peça ao cliente um número de 1 a ${acesso.processos.length}, mostrando o menu de novo.`,
      },
    };
  }
  return consultarProcessoAutorizado(db, ctx, acesso.contactId, escolhido);
}

/** Miolo comum à consulta do agente (já autorizada) e à consulta manual da tela. */
export async function consultarProcessoAutorizado(
  db: Executor,
  ctx: Contexto,
  contactId: string,
  p: ProcessoAutorizado,
): Promise<RespostaAoModelo> {
  const numero = p.numero_processo;
  const formatado = formatarCnj(numero);
  const sigla = p.tribunal ?? tribunalDoProcesso(numero)?.sigla ?? null;
  const base = { contactId, processoId: p.id, numero, tribunal: sigla };

  if (p.segredo_justica !== "nao") {
    await registrarConsulta(db, ctx, { ...base, status: "SEGREDO_DE_JUSTICA", detalhe: p.segredo_justica });
    await anotar(db, ctx, contactId, `[Jurídico — encaminhado] processo ${formatado} em segredo de justiça ou com sigilo não esclarecido.`);
    return encaminhar("SEGREDO_DE_JUSTICA");
  }
  if (!sigla || !cnjValido(numero)) {
    await registrarConsulta(db, ctx, { ...base, status: "DATAJUD_INDISPONIVEL", detalhe: "tribunal não identificado" });
    await anotar(db, ctx, contactId, `[Jurídico — encaminhado] processo ${formatado}: tribunal não identificado.`);
    return encaminhar("DATAJUD_INDISPONIVEL");
  }
  const leitura = await lerProcesso(db, ctx.tenantId, numero, sigla, ctx.cfg, { fetchImpl: ctx.fetchImpl, agora: ctx.agora });
  if (!leitura.ok) {
    await registrarConsulta(db, ctx, { ...base, status: "DATAJUD_INDISPONIVEL", detalhe: leitura.motivo });
    await anotar(db, ctx, contactId, `[Jurídico — encaminhado] DataJud indisponível para ${formatado} (${sigla}): ${leitura.motivo}.`);
    return encaminhar("DATAJUD_INDISPONIVEL");
  }
  if (!leitura.encontrado) {
    await registrarConsulta(db, ctx, { ...base, status: "PROCESSO_NAO_ENCONTRADO_NO_DATAJUD" });
    await anotar(db, ctx, contactId, `[Jurídico — encaminhado] ${formatado} (${sigla}) não encontrado no DataJud.`);
    return encaminhar("PROCESSO_NAO_ENCONTRADO_NO_DATAJUD");
  }

  const classe = classificarMovimentacoes(leitura.movimentos, ctx.cfg.lista_bloqueada, p.polo_representado);
  const atualizado = leitura.consultadoEm.toISOString();
  if (classe.tipo === "sensivel") {
    const ultima = leitura.movimentos[0];
    await registrarConsulta(db, ctx, { ...base, status: "MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO", detalhe: classe.motivos.join(", ") });
    await anotar(
      db,
      ctx,
      contactId,
      `[Jurídico — movimentação sensível, advogado deve falar com o cliente] ${formatado} (${sigla}). ` +
        `Motivos: ${classe.motivos.join(", ")}.` +
        (ultima ? ` Última: ${ultima.dataHora.slice(0, 10)} — ${ultima.nome}.` : ""),
    );
    return encaminhar("MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO", MENSAGEM_ATUALIZACAO_IMPORTANTE);
  }
  const resumo = (m: Movimentacao) => ({ data: m.dataHora.slice(0, 10), descricao: m.nome });
  if (classe.tipo === "favoravel") {
    await registrarConsulta(db, ctx, { ...base, status: "RESULTADO_FAVORAVEL" });
    return {
      ok: true,
      status: "RESULTADO_FAVORAVEL",
      processo: formatado,
      tribunal: sigla,
      ultima_atualizacao: atualizado,
      resultado: resumo(classe.movimento),
      proxima_acao:
        "Informe com clareza e entusiasmo que saiu a sentença e o pedido foi julgado procedente, diga a data " +
        "da última atualização do DataJud e explique que um advogado orientará os próximos passos. " +
        "Não prometa valores, datas de pagamento nem prazos.",
    };
  }
  await registrarConsulta(db, ctx, { ...base, status: "ANDAMENTO" });
  return {
    ok: true,
    status: "ANDAMENTO",
    processo: formatado,
    tribunal: sigla,
    ultima_atualizacao: atualizado,
    movimentacoes: leitura.movimentos.slice(0, 3).map(resumo),
    proxima_acao:
      "Explique as movimentações em até 3 linhas simples, sem juridiquês, e diga que os dados são do DataJud " +
      "atualizados em ultima_atualizacao. Não informe audiências, perícias, prazos, valores ou duração. " +
      "Pergunte se deseja consultar outro processo ou falar com um advogado.",
  };
}

/** Um número vindo de planilha ou da tela: 20 dígitos e dígito verificador ok. */
export function numeroDeProcessoValido(raw: string): string | null {
  const d = digitosDoProcesso(raw);
  return d.length === 20 && cnjValido(d) ? d : null;
}
