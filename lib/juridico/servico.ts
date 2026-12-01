/**
 * O que as telas do escritório fazem com processos — sem HTTP (as rotas cuidam
 * de sessão, papel, auditoria e formato de resposta).
 *
 * Tudo filtra `organization_id` recebido da SESSÃO pelo chamador. Quem confirma
 * vínculo, autoriza acesso, valida identidade e autoriza telefone é sempre uma
 * pessoa do escritório por aqui — o agente não tem caminho para estas funções.
 */
import { aplicarTags, lerProcesso, numeroDeProcessoValido, registrarConsulta, type Executor } from "./acesso";
import { classificarMovimentacoes, type Polo } from "./classificar";
import type { ConfigJuridica } from "./config";
import { normalizarNome } from "./nome";
import { tribunalDoProcesso, tribunalPelaSigla } from "./tribunais";

export interface ProcessoDoContato {
  id: string;
  numero_processo: string;
  tribunal: string | null;
  parte_autora: string | null;
  parte_re: string | null;
  polo_representado: Polo;
  situacao: "provisorio" | "confirmado" | "desvinculado";
  acesso_autorizado: boolean;
  segredo_justica: "nao" | "sim" | "nao_esclarecido";
  origem: "manual" | "planilha";
  confirmado_em: string | null;
  created_at: string;
}

export interface CadastroJuridico {
  identidade_validada: boolean;
  telefones_autorizados: string[];
  validado_em: string | null;
  observacao: string | null;
}

export class ErroDeServico extends Error {
  constructor(
    readonly codigo: "nao_encontrado" | "invalido" | "conflito",
    mensagem: string,
  ) {
    super(mensagem);
  }
}

async function contatoDaOrg(db: Executor, org: string, contactId: string) {
  const { rows } = await db.query<{ id: string; name: string | null; phone_number: string | null }>(
    `select id, name, phone_number from contacts where organization_id = $1 and id = $2`,
    [org, contactId],
  );
  if (!rows[0]) throw new ErroDeServico("nao_encontrado", "Contato não encontrado.");
  return rows[0];
}

export async function fichaJuridica(db: Executor, org: string, contactId: string) {
  const contato = await contatoDaOrg(db, org, contactId);
  const [cad, proc, hist] = await Promise.all([
    db.query<CadastroJuridico>(
      `select identidade_validada, telefones_autorizados, validado_em, observacao
         from juridico_clientes where organization_id = $1 and contact_id = $2`,
      [org, contactId],
    ),
    db.query<ProcessoDoContato>(
      `select id, numero_processo, tribunal, parte_autora, parte_re, polo_representado, situacao,
              acesso_autorizado, segredo_justica, origem, confirmado_em, created_at
         from contato_processos where organization_id = $1 and contact_id = $2
        order by created_at, id`,
      [org, contactId],
    ),
    db.query<{ id: string; numero_processo: string | null; tribunal: string | null; status: string; detalhe: string | null; origem: string; created_at: string }>(
      `select id, numero_processo, tribunal, status, detalhe, origem, created_at
         from consultas_processuais where organization_id = $1 and contact_id = $2
        order by created_at desc limit 20`,
      [org, contactId],
    ),
  ]);
  const chave = normalizarNome(contato.name ?? "");
  const sugestoes =
    chave === ""
      ? []
      : (
          await db.query<{ id: string; nome_original: string; numero_processo: string; tribunal: string | null }>(
            `select i.id, i.nome_original, i.numero_processo, i.tribunal
               from processos_importados i
              where i.organization_id = $1 and i.nome_completo = $2
                and not exists (select 1 from contato_processos p
                                 where p.organization_id = i.organization_id and p.contact_id = $3
                                   and p.numero_processo = i.numero_processo)
              order by i.created_at`,
            [org, chave, contactId],
          )
        ).rows;
  return {
    telefone_da_ficha: contato.phone_number,
    cadastro: cad.rows[0] ?? { identidade_validada: false, telefones_autorizados: [], validado_em: null, observacao: null },
    processos: proc.rows,
    sugestoes_da_planilha: sugestoes,
    historico: hist.rows,
  };
}

/** Identidade e telefones: só gerente+ (conferido na rota). Telefones em E.164. */
export async function salvarCadastro(
  db: Executor,
  org: string,
  contactId: string,
  dados: { identidade_validada: boolean; telefones_autorizados: string[]; observacao?: string | null },
  usuarioId: string | null,
): Promise<void> {
  await contatoDaOrg(db, org, contactId);
  const telefones = Array.from(new Set(dados.telefones_autorizados.map((t) => t.trim()).filter((t) => t !== "")));
  for (const t of telefones) {
    if (!/^\+\d{10,15}$/.test(t)) throw new ErroDeServico("invalido", `Telefone fora do formato +5567999999999: ${t}`);
  }
  if (telefones.length > 10) throw new ErroDeServico("invalido", "No máximo 10 telefones autorizados.");
  await db.query(
    `insert into juridico_clientes (organization_id, contact_id, identidade_validada, telefones_autorizados, validado_por, validado_em, observacao)
     values ($1, $2, $3, $4, $5, case when $3 then now() else null end, $6)
     on conflict (organization_id, contact_id) do update
        set identidade_validada = excluded.identidade_validada,
            telefones_autorizados = excluded.telefones_autorizados,
            validado_por = case when excluded.identidade_validada then $5 else juridico_clientes.validado_por end,
            validado_em = case when excluded.identidade_validada
                               then coalesce(juridico_clientes.validado_em, now()) else null end,
            observacao = excluded.observacao,
            updated_at = now()`,
    [org, contactId, dados.identidade_validada, telefones, usuarioId, dados.observacao ?? null],
  );
}

export interface DadosDoProcesso {
  numero_processo?: string;
  tribunal?: string | null;
  parte_autora?: string | null;
  parte_re?: string | null;
  polo_representado?: Polo;
  situacao?: "provisorio" | "confirmado" | "desvinculado";
  acesso_autorizado?: boolean;
  segredo_justica?: "nao" | "sim" | "nao_esclarecido";
}

function siglaDoTribunal(numero: string, escolhido: string | null | undefined): string | null {
  const pelosDigitos = tribunalDoProcesso(numero)?.sigla ?? null;
  if (pelosDigitos) return pelosDigitos;
  if (escolhido) {
    const t = tribunalPelaSigla(escolhido);
    if (!t) throw new ErroDeServico("invalido", "Tribunal desconhecido.");
    return t.sigla;
  }
  return null;
}

export async function criarProcesso(
  db: Executor,
  org: string,
  contactId: string,
  dados: DadosDoProcesso,
  usuarioId: string | null,
  origem: "manual" | "planilha" = "manual",
): Promise<string> {
  await contatoDaOrg(db, org, contactId);
  const numero = numeroDeProcessoValido(dados.numero_processo ?? "");
  if (!numero) throw new ErroDeServico("invalido", "Número inválido: 20 dígitos no padrão CNJ e dígito verificador correto.");
  const sigla = siglaDoTribunal(numero, dados.tribunal);
  const situacao = dados.situacao ?? "provisorio";
  try {
    const { rows } = await db.query<{ id: string }>(
      `insert into contato_processos
         (organization_id, contact_id, numero_processo, tribunal, parte_autora, parte_re, polo_representado,
          situacao, acesso_autorizado, segredo_justica, origem, confirmado_por, confirmado_em)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
               case when $8 = 'confirmado' then $12::uuid else null end,
               case when $8 = 'confirmado' then now() else null end)
       returning id`,
      [
        org,
        contactId,
        numero,
        sigla,
        dados.parte_autora?.trim() || null,
        dados.parte_re?.trim() || null,
        dados.polo_representado ?? null,
        situacao,
        dados.acesso_autorizado ?? false,
        dados.segredo_justica ?? "nao_esclarecido",
        origem,
        usuarioId,
      ],
    );
    if (situacao === "confirmado" && sigla) await aplicarTags(db, org, { contactId }, ["Cliente", sigla]);
    return rows[0]!.id;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new ErroDeServico("conflito", "Este processo já está cadastrado neste contato.");
    throw err;
  }
}

export async function atualizarProcesso(
  db: Executor,
  org: string,
  contactId: string,
  processoId: string,
  dados: DadosDoProcesso,
  usuarioId: string | null,
): Promise<void> {
  const { rows } = await db.query<ProcessoDoContato>(
    `select * from contato_processos where organization_id = $1 and contact_id = $2 and id = $3`,
    [org, contactId, processoId],
  );
  const atual = rows[0];
  if (!atual) throw new ErroDeServico("nao_encontrado", "Processo não encontrado neste contato.");
  let numero = atual.numero_processo;
  if (dados.numero_processo !== undefined) {
    const v = numeroDeProcessoValido(dados.numero_processo);
    if (!v) throw new ErroDeServico("invalido", "Número inválido: 20 dígitos no padrão CNJ e dígito verificador correto.");
    numero = v;
  }
  const sigla = dados.tribunal !== undefined || numero !== atual.numero_processo ? siglaDoTribunal(numero, dados.tribunal) : atual.tribunal;
  const situacao = dados.situacao ?? atual.situacao;
  // Desvincular tira o acesso junto: um processo fora do cliente nunca fica liberado.
  const acesso = situacao === "desvinculado" ? false : (dados.acesso_autorizado ?? atual.acesso_autorizado);
  try {
    await db.query(
      `update contato_processos set
          numero_processo = $4, tribunal = $5, parte_autora = $6, parte_re = $7, polo_representado = $8,
          situacao = $9, acesso_autorizado = $10, segredo_justica = $11,
          confirmado_por = case when $9 = 'confirmado' and situacao <> 'confirmado' then $12::uuid
                                when $9 = 'confirmado' then confirmado_por else null end,
          confirmado_em = case when $9 = 'confirmado' and situacao <> 'confirmado' then now()
                               when $9 = 'confirmado' then confirmado_em else null end,
          updated_at = now()
        where organization_id = $1 and contact_id = $2 and id = $3`,
      [
        org,
        contactId,
        processoId,
        numero,
        sigla,
        dados.parte_autora !== undefined ? dados.parte_autora?.trim() || null : atual.parte_autora,
        dados.parte_re !== undefined ? dados.parte_re?.trim() || null : atual.parte_re,
        dados.polo_representado !== undefined ? dados.polo_representado : atual.polo_representado,
        situacao,
        acesso,
        dados.segredo_justica ?? atual.segredo_justica,
        usuarioId,
      ],
    );
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new ErroDeServico("conflito", "Este número já está em outro vínculo deste contato.");
    throw err;
  }
  if (situacao === "confirmado" && sigla) await aplicarTags(db, org, { contactId }, ["Cliente", sigla]);
}

/** Uma linha da planilha vira vínculo PROVISÓRIO deste contato (a tela confirma depois). */
export async function vincularDaPlanilha(
  db: Executor,
  org: string,
  contactId: string,
  importadoId: string,
  usuarioId: string | null,
): Promise<string> {
  const { rows } = await db.query<{ numero_processo: string; tribunal: string | null }>(
    `select numero_processo, tribunal from processos_importados where organization_id = $1 and id = $2`,
    [org, importadoId],
  );
  const linha = rows[0];
  if (!linha) throw new ErroDeServico("nao_encontrado", "Linha da planilha não encontrada.");
  const id = await criarProcesso(
    db,
    org,
    contactId,
    { numero_processo: linha.numero_processo, tribunal: linha.tribunal, situacao: "provisorio" },
    usuarioId,
    "planilha",
  );
  await db.query(
    `update processos_importados set vinculado = true, contact_id = $3, vinculado_em = coalesce(vinculado_em, now())
      where organization_id = $1 and id = $2`,
    [org, importadoId, contactId],
  );
  return id;
}

/**
 * Consulta manual do escritório: vê TODAS as movimentações do cache (até 10) e a
 * classificação — quem lê é advogado, não cliente. Não passa pela trava de
 * cliente (identidade/telefone), mas a rota exige usuário autenticado da org.
 */
export async function consultarPelaTela(
  db: Executor,
  ctx: { tenantId: string; usuarioId: string | null; cfg: ConfigJuridica; fetchImpl?: typeof fetch },
  contactId: string,
  processoId: string,
) {
  const { rows } = await db.query<ProcessoDoContato>(
    `select * from contato_processos where organization_id = $1 and contact_id = $2 and id = $3`,
    [ctx.tenantId, contactId, processoId],
  );
  const p = rows[0];
  if (!p) throw new ErroDeServico("nao_encontrado", "Processo não encontrado neste contato.");
  const sigla = p.tribunal ?? tribunalDoProcesso(p.numero_processo)?.sigla ?? null;
  const reg = {
    tenantId: ctx.tenantId,
    leadId: null,
    agentId: null,
    usuarioId: ctx.usuarioId,
    origem: "tela" as const,
    cfg: ctx.cfg,
  };
  const base = { contactId, processoId, numero: p.numero_processo, tribunal: sigla };
  if (!sigla) {
    await registrarConsulta(db, reg, { ...base, status: "DATAJUD_INDISPONIVEL", detalhe: "tribunal não identificado" });
    return { ok: false as const, motivo: "Tribunal não identificado: escolha o tribunal no cadastro do processo." };
  }
  const leitura = await lerProcesso(db, ctx.tenantId, p.numero_processo, sigla, ctx.cfg, { fetchImpl: ctx.fetchImpl });
  if (!leitura.ok) {
    await registrarConsulta(db, reg, { ...base, status: "DATAJUD_INDISPONIVEL", detalhe: leitura.motivo });
    return { ok: false as const, motivo: `DataJud indisponível (${leitura.motivo}).` };
  }
  if (!leitura.encontrado) {
    await registrarConsulta(db, reg, { ...base, status: "PROCESSO_NAO_ENCONTRADO_NO_DATAJUD" });
    return { ok: false as const, motivo: "Processo não encontrado no DataJud (pode estar em segredo de justiça ou não indexado)." };
  }
  const classe = classificarMovimentacoes(leitura.movimentos, ctx.cfg.lista_bloqueada, p.polo_representado);
  await registrarConsulta(db, reg, {
    ...base,
    status: classe.tipo === "sensivel" ? "MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO" : classe.tipo === "favoravel" ? "RESULTADO_FAVORAVEL" : "ANDAMENTO",
    detalhe: classe.tipo === "sensivel" ? classe.motivos.join(", ") : null,
  });
  return {
    ok: true as const,
    tribunal: sigla,
    classe_processual: leitura.classe,
    consultado_em: leitura.consultadoEm.toISOString(),
    do_cache: leitura.doCache,
    classificacao: classe.tipo,
    motivos: classe.tipo === "sensivel" ? classe.motivos : [],
    movimentos: leitura.movimentos.map((m) => ({ data: m.dataHora, descricao: m.nome })),
  };
}

// ─── Painel administrativo ─────────────────────────────────────────────────

export async function buscarProcessos(db: Executor, org: string, termo: string) {
  const q = termo.trim();
  const digitos = q.replace(/\D/g, "");
  const nome = normalizarNome(q);
  const vinculados = await db.query<{
    id: string;
    contact_id: string;
    contato: string | null;
    numero_processo: string;
    tribunal: string | null;
    situacao: string;
    acesso_autorizado: boolean;
    segredo_justica: string;
  }>(
    `select p.id, p.contact_id, c.name as contato, p.numero_processo, p.tribunal, p.situacao,
            p.acesso_autorizado, p.segredo_justica
       from contato_processos p
       join contacts c on c.id = p.contact_id and c.organization_id = p.organization_id
      where p.organization_id = $1
        and ($2 = '' or p.numero_processo like '%' || $2 || '%' or upper(c.name) like '%' || $3 || '%'
             or translate(upper(c.name), 'ÁÀÂÃÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') like '%' || $3 || '%')
      order by p.created_at desc limit 200`,
    [org, q === "" ? "" : digitos.length >= 4 ? digitos : "\u0000", nome === "" ? "\u0000" : nome],
  );
  const planilha = await db.query<{
    id: string;
    nome_original: string;
    numero_processo: string;
    tribunal: string | null;
    vinculado: boolean;
    contact_id: string | null;
  }>(
    `select id, nome_original, numero_processo, tribunal, vinculado, contact_id
       from processos_importados
      where organization_id = $1
        and ($2 = '' or numero_processo like '%' || $2 || '%' or nome_completo like '%' || $3 || '%')
      order by vinculado, nome_completo limit 300`,
    [org, q === "" ? "" : digitos.length >= 4 ? digitos : "\u0000", nome === "" ? "\u0000" : nome],
  );
  return { vinculados: vinculados.rows, planilha: planilha.rows };
}

export async function pendencias(db: Executor, org: string) {
  const [provisorios, semVinculo, falhas, cache] = await Promise.all([
    db.query<{ id: string; contact_id: string; contato: string | null; numero_processo: string; tribunal: string | null; created_at: string }>(
      `select p.id, p.contact_id, c.name as contato, p.numero_processo, p.tribunal, p.created_at
         from contato_processos p join contacts c on c.id = p.contact_id and c.organization_id = p.organization_id
        where p.organization_id = $1 and p.situacao = 'provisorio' order by p.created_at desc limit 200`,
      [org],
    ),
    db.query<{ total: string }>(
      `select count(*)::text as total from processos_importados where organization_id = $1 and vinculado = false`,
      [org],
    ),
    db.query<{ id: string; contact_id: string | null; numero_processo: string | null; tribunal: string | null; status: string; detalhe: string | null; created_at: string }>(
      `select id, contact_id, numero_processo, tribunal, status, detalhe, created_at
         from consultas_processuais
        where organization_id = $1 and status in ('DATAJUD_INDISPONIVEL', 'PROCESSO_NAO_ENCONTRADO_NO_DATAJUD')
        order by created_at desc limit 50`,
      [org],
    ),
    db.query<{ total: string }>(`select count(*)::text as total from processos_cache where organization_id = $1`, [org]),
  ]);
  return {
    vinculos_provisorios: provisorios.rows,
    planilha_sem_vinculo: Number(semVinculo.rows[0]?.total ?? 0),
    falhas_de_integracao: falhas.rows,
    processos_em_cache: Number(cache.rows[0]?.total ?? 0),
  };
}

export async function limparCache(db: Executor, org: string): Promise<number> {
  const { rowCount } = await db.query(`delete from processos_cache where organization_id = $1`, [org]);
  return rowCount ?? 0;
}

export async function exportarCsv(db: Executor, org: string): Promise<string> {
  const { rows } = await db.query<{ nome: string; numero_processo: string; tribunal: string | null; situacao: string }>(
    `select c.name as nome, p.numero_processo, p.tribunal, p.situacao
       from contato_processos p join contacts c on c.id = p.contact_id and c.organization_id = p.organization_id
      where p.organization_id = $1 and p.situacao <> 'desvinculado'
     union all
     select i.nome_original as nome, i.numero_processo, i.tribunal, 'aguardando_vinculo' as situacao
       from processos_importados i where i.organization_id = $1 and i.vinculado = false
     order by 1, 2`,
    [org],
  );
  const esc = (v: string | null) => {
    const s = v ?? "";
    // Fórmula no Excel ("=", "+", "-", "@") vira texto: CSV injection.
    const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[;"\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
  };
  const linhas = ["nome_completo;numero_processo;tribunal;situacao"];
  for (const r of rows) linhas.push([r.nome, r.numero_processo, r.tribunal, r.situacao].map(esc).join(";"));
  return `﻿${linhas.join("\n")}\n`;
}

// ─── Importação ───────────────────────────────────────────────────────────

export interface RelatorioDeImportacao {
  total_linhas: number;
  incluidos: number;
  duplicidades: number;
  inconsistencias: Array<{ linha: number; motivo: string }>;
  vinculos_provisorios: number;
  pendentes_sem_contato: number;
  homonimos: number;
  por_tribunal: Record<string, number>;
}

/**
 * Acrescenta linhas sem sobrescrever nada: (nome, número) repetido — no arquivo
 * ou no banco — conta como duplicidade. Nome que casa com UM contato vira vínculo
 * PROVISÓRIO; com vários (homônimos) ou nenhum, a linha aguarda vínculo.
 */
export async function importarLinhas(
  db: Executor,
  org: string,
  linhas: ReadonlyArray<{ linha: number; nome: string; numero: string }>,
  usuarioId: string | null,
): Promise<RelatorioDeImportacao> {
  const rel: RelatorioDeImportacao = {
    total_linhas: linhas.length,
    incluidos: 0,
    duplicidades: 0,
    inconsistencias: [],
    vinculos_provisorios: 0,
    pendentes_sem_contato: 0,
    homonimos: 0,
    por_tribunal: {},
  };
  const { rows: contatos } = await db.query<{ id: string; name: string }>(
    `select id, name from contacts
      where organization_id = $1 and is_anonymized = false and is_merged_into is null and name is not null`,
    [org],
  );
  const porNome = new Map<string, string[]>();
  for (const c of contatos) {
    const k = normalizarNome(c.name);
    if (k !== "") porNome.set(k, [...(porNome.get(k) ?? []), c.id]);
  }
  const vistos = new Set<string>();
  for (const l of linhas) {
    const chave = normalizarNome(l.nome);
    if (chave === "") {
      rel.inconsistencias.push({ linha: l.linha, motivo: "nome vazio" });
      continue;
    }
    const numero = numeroDeProcessoValido(l.numero);
    if (!numero) {
      rel.inconsistencias.push({
        linha: l.linha,
        motivo:
          l.numero.replace(/\D/g, "").length === 20
            ? `dígito verificador não confere (${l.numero})`
            : `número fora do padrão CNJ de 20 dígitos (${l.numero})`,
      });
      continue;
    }
    const sigla = tribunalDoProcesso(numero)?.sigla ?? null;
    if (!sigla) rel.inconsistencias.push({ linha: l.linha, motivo: `tribunal não identificado pelo número (${l.numero}) — escolha na ficha` });
    if (vistos.has(`${chave}|${numero}`)) {
      rel.duplicidades += 1;
      continue;
    }
    vistos.add(`${chave}|${numero}`);
    const { rows: ins } = await db.query<{ id: string }>(
      `insert into processos_importados (organization_id, nome_completo, nome_original, numero_processo, tribunal)
       values ($1, $2, $3, $4, $5)
       on conflict (organization_id, nome_completo, numero_processo) do nothing
       returning id`,
      [org, chave, l.nome.trim().slice(0, 300), numero, sigla],
    );
    if (!ins[0]) {
      rel.duplicidades += 1;
      continue;
    }
    rel.incluidos += 1;
    if (sigla) rel.por_tribunal[sigla] = (rel.por_tribunal[sigla] ?? 0) + 1;
    const donos = porNome.get(chave) ?? [];
    if (donos.length === 1) {
      try {
        await vincularDaPlanilha(db, org, donos[0]!, ins[0].id, usuarioId);
        rel.vinculos_provisorios += 1;
      } catch (err) {
        if (err instanceof ErroDeServico && err.codigo === "conflito") rel.duplicidades += 1;
        else throw err;
      }
    } else if (donos.length > 1) {
      rel.homonimos += 1;
    } else {
      rel.pendentes_sem_contato += 1;
    }
  }
  return rel;
}
