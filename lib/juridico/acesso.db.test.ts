/**
 * Cenários de SEGURANÇA do atendimento jurídico contra um Postgres de verdade
 * (o schema do baseline). Cada cenário roda numa transação desfeita no fim: nada
 * fica no banco.
 *
 * Roda só com JURIDICO_DB_URL apontando para um banco com o baseline aplicado
 * (ex.: o Supabase local) e pelo menos uma organização com funil:
 *   JURIDICO_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm exec vitest run lib/juridico/acesso.db.test.ts
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  consultarAndamentoProcessual,
  verificarClienteJuridico,
  type Contexto,
} from "./acesso";
import { configJuridica, MENSAGEM_ATUALIZACAO_IMPORTANTE, MENSAGEM_ENCAMINHAR } from "./config";
import { criarProcesso, importarLinhas, salvarCadastro } from "./servico";

const URL = process.env.JURIDICO_DB_URL;

const P1 = "00245132720265240002"; // TRT24
const P2 = "08073988320228120001"; // TJMS
const P3 = "50104630420264036201"; // TRF3

function respostaDatajud(movimentos: Array<{ nome: string; dataHora: string }>) {
  return (async () =>
    new Response(
      JSON.stringify({ hits: { hits: [{ _source: { classe: { nome: "Ação Trabalhista" }, movimentos } }] } }),
      { status: 200 },
    )) as unknown as typeof fetch;
}
const ROTINA = respostaDatajud([
  { nome: "Juntada de Petição", dataHora: "2026-11-20T10:00:00" },
  { nome: "Conclusão", dataHora: "2026-11-25T10:00:00" },
]);
const NEGATIVA = respostaDatajud([{ nome: "Arquivamento definitivo", dataHora: "2026-11-28T10:00:00" }]);
const FORA_DO_AR = (async () => {
  throw new Error("ECONNREFUSED");
}) as unknown as typeof fetch;

describe.skipIf(!URL)("atendimento jurídico — cenários de segurança (banco real)", () => {
  let client: pg.Client;
  /** O mesmo cliente com a forma do executor (`query`) que o código de produção recebe. */
  let db: pg.Pool;
  let org: string;
  let pipeline: string;
  let stage: string;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: URL });
    await client.connect();
    db = client as unknown as pg.Pool;
    const { rows } = await client.query<{ organization_id: string; pipeline_id: string; id: string }>(
      `select s.organization_id, s.pipeline_id, s.id from crm_stages s
        where s.is_archived = false and s.is_won = false and s.is_lost = false order by s.position limit 1`,
    );
    org = rows[0]!.organization_id;
    pipeline = rows[0]!.pipeline_id;
    stage = rows[0]!.id;
  });
  afterAll(async () => {
    await client?.end();
  });

  /** Roda o cenário dentro de uma transação desfeita. */
  async function cenario(fn: () => Promise<void>) {
    await client.query("begin");
    try {
      await fn();
    } finally {
      await client.query("rollback");
    }
  }

  async function pessoa(nome: string, telefone: string) {
    const { rows: c } = await client.query<{ id: string }>(
      `insert into contacts (organization_id, name, phone_number) values ($1, $2, $3) returning id`,
      [org, nome, telefone],
    );
    const { rows: l } = await client.query<{ id: string }>(
      `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title) values ($1,$2,$3,$4,$5) returning id`,
      [org, pipeline, stage, c[0]!.id, `Teste ${nome}`],
    );
    return { contactId: c[0]!.id, leadId: l[0]!.id };
  }

  function ctx(leadId: string, fetchImpl: typeof fetch = ROTINA): Contexto {
    return {
      tenantId: org,
      leadId,
      agentId: null,
      origem: "agente",
      cfg: configJuridica({ juridico: { ativo: true, datajud_api_key: "chave-de-teste" } }),
      fetchImpl,
    };
  }

  async function clienteAutorizado(nome: string, tel: string, processos: Array<{ numero: string; segredo?: "nao" | "sim" | "nao_esclarecido"; situacao?: "provisorio" | "confirmado"; acesso?: boolean }>) {
    const p = await pessoa(nome, tel);
    await salvarCadastro(db, org, p.contactId, { identidade_validada: true, telefones_autorizados: [tel] }, null);
    for (const pr of processos) {
      await criarProcesso(
        client,
        org,
        p.contactId,
        {
          numero_processo: pr.numero,
          parte_autora: nome,
          parte_re: "Empresa Ré Ltda",
          polo_representado: "ativo",
          situacao: pr.situacao ?? "confirmado",
          acesso_autorizado: pr.acesso ?? true,
          segredo_justica: pr.segredo ?? "nao",
        },
        null,
      );
    }
    return p;
  }

  const semVazamento = (r: unknown) => {
    const s = JSON.stringify(r);
    for (const n of [P1, P2, P3, "0024513", "Empresa Ré", "Arquivamento"]) expect(s).not.toContain(n);
  };

  it("cliente não cadastrado → encaminha, sem revelar nada", () =>
    cenario(async () => {
      const p = await pessoa("Sem Cadastro", "+5567990000001");
      await criarProcesso(db, org, p.contactId, { numero_processo: P1, situacao: "confirmado", acesso_autorizado: true, segredo_justica: "nao" }, null);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ ok: true, status: "NAO_AUTORIZADO", mensagem_ao_cliente: MENSAGEM_ENCAMINHAR });
      semVazamento(r);
    }));

  it("telefone desconhecido → encaminha", () =>
    cenario(async () => {
      const p = await pessoa("Telefone Novo", "+5567990000002");
      await salvarCadastro(db, org, p.contactId, { identidade_validada: true, telefones_autorizados: ["+5567990009999"] }, null);
      await criarProcesso(db, org, p.contactId, { numero_processo: P1, situacao: "confirmado", acesso_autorizado: true, segredo_justica: "nao" }, null);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "NAO_AUTORIZADO" });
      semVazamento(r);
    }));

  it("identidade não validada → encaminha", () =>
    cenario(async () => {
      const p = await pessoa("Nao Validado", "+5567990000003");
      await salvarCadastro(db, org, p.contactId, { identidade_validada: false, telefones_autorizados: ["+5567990000003"] }, null);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "NAO_AUTORIZADO" });
    }));

  it("vínculo provisório (ex.: casamento pelo nome) não libera nada", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Provisorio Cliente", "+5567990000004", [{ numero: P1, situacao: "provisorio" }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "SEM_PROCESSO_AUTORIZADO", mensagem_ao_cliente: MENSAGEM_ENCAMINHAR });
      semVazamento(r);
    }));

  it("acesso não autorizado no processo confirmado → não aparece", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Sem Acesso", "+5567990000005", [{ numero: P1, acesso: false }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "SEM_PROCESSO_AUTORIZADO" });
    }));

  it("um processo autorizado → consulta direto; segunda vez usa o cache (sem rede)", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Um Processo", "+5567990000006", [{ numero: P1 }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "ANDAMENTO", tribunal: "TRT24" });
      expect((r as { movimentacoes: unknown[] }).movimentacoes.length).toBeLessThanOrEqual(3);
      const { rows } = await client.query(`select jsonb_array_length(movimentos) n from processos_cache where organization_id = $1 and numero_processo = $2`, [org, P1]);
      expect(rows[0].n).toBeLessThanOrEqual(10);
      const r2 = await verificarClienteJuridico(db, ctx(p.leadId, FORA_DO_AR));
      expect(r2).toMatchObject({ status: "ANDAMENTO" });
    }));

  it("vários processos → menu; consulta só a opção escolhida; opção inexistente é recusada", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Varios Processos", "+5567990000007", [{ numero: P1 }, { numero: P2 }, { numero: P3 }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "ESCOLHER_PROCESSO" });
      const menu = (r as { mensagem_ao_cliente: string }).mensagem_ao_cliente;
      expect(menu).toContain("1 – Processo nº 0024513-27.2026.5.24.0002");
      expect(menu).toContain("3 – Processo nº 5010463-04.2026.4.03.6201");
      expect(menu).toContain("Varios Processos x Empresa Ré Ltda");
      const r2 = await consultarAndamentoProcessual(db, ctx(p.leadId), 2);
      expect(r2).toMatchObject({ status: "ANDAMENTO", tribunal: "TJMS", processo: "0807398-83.2022.8.12.0001" });
      const r9 = await consultarAndamentoProcessual(db, ctx(p.leadId), 9);
      expect(r9).toMatchObject({ ok: false, error: { code: "opcao_invalida" } });
    }));

  it("terceiro: outra pessoa não alcança o processo de um cliente autorizado", () =>
    cenario(async () => {
      await clienteAutorizado("Cliente Dono", "+5567990000008", [{ numero: P1 }]);
      const intruso = await pessoa("Cliente Dono", "+5567990000099"); // mesmo nome, outro telefone
      const r = await consultarAndamentoProcessual(db, ctx(intruso.leadId), 1);
      expect(r).toMatchObject({ status: "NAO_AUTORIZADO" });
      semVazamento(r);
    }));

  it("segredo de justiça → encaminha", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Sigiloso", "+5567990000010", [{ numero: P1, segredo: "sim" }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "SEGREDO_DE_JUSTICA", mensagem_ao_cliente: MENSAGEM_ENCAMINHAR });
    }));

  it("sigilo não esclarecido → encaminha", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Sigilo Duvida", "+5567990000011", [{ numero: P1, segredo: "nao_esclarecido" }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId));
      expect(r).toMatchObject({ status: "SEGREDO_DE_JUSTICA" });
    }));

  it("movimentação negativa → frase fixa, sem o teor, e nota interna com o motivo", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Negativo", "+5567990000012", [{ numero: P1 }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId, NEGATIVA));
      expect(r).toMatchObject({ status: "MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO", mensagem_ao_cliente: MENSAGEM_ATUALIZACAO_IMPORTANTE });
      expect(JSON.stringify(r)).not.toMatch(/arquiv/i);
      const { rows } = await client.query<{ reason: string }>(
        `select reason from crm_lead_activities where organization_id = $1 and lead_id = $2 and source_module = 'juridico'`,
        [org, p.leadId],
      );
      expect(rows.some((x) => /arquivamento/i.test(x.reason))).toBe(true);
    }));

  it("DataJud fora do ar → encaminha, sem dizer que não há movimentação", () =>
    cenario(async () => {
      const p = await clienteAutorizado("Api Fora", "+5567990000013", [{ numero: P1 }]);
      const r = await verificarClienteJuridico(db, ctx(p.leadId, FORA_DO_AR));
      expect(r).toMatchObject({ status: "DATAJUD_INDISPONIVEL", mensagem_ao_cliente: MENSAGEM_ENCAMINHAR });
      expect(JSON.stringify(r)).not.toMatch(/sem movimenta/i);
    }));

  it("importação: duplicada não duplica, homônimo fica pendente, nome único vira provisório", () =>
    cenario(async () => {
      const unico = await pessoa("Fulano Unico Teste", "+5567990000014");
      await pessoa("Homonimo Teste", "+5567990000015");
      await pessoa("Homonimo Teste", "+5567990000016");
      const linhas = [
        { linha: 2, nome: "FULANO ÚNICO TESTE", numero: "0024513-27.2026.5.24.0002" },
        { linha: 3, nome: "Fulano Unico Teste", numero: "0024513-27.2026.5.24.0002" },
        { linha: 4, nome: "HOMONIMO TESTE", numero: "0807398-83.2022.8.12.0001" },
        { linha: 5, nome: "Ninguem Cadastrado Teste", numero: "5010463-04.2026.4.03.6201" },
        { linha: 6, nome: "Numero Errado", numero: "0024513-00.2026.5.24.0002" },
      ];
      const rel = await importarLinhas(db, org, linhas, null);
      expect(rel).toMatchObject({ incluidos: 3, duplicidades: 1, vinculos_provisorios: 1, homonimos: 1, pendentes_sem_contato: 1 });
      expect(rel.inconsistencias).toHaveLength(1);
      const de_novo = await importarLinhas(db, org, linhas.slice(0, 1), null);
      expect(de_novo).toMatchObject({ incluidos: 0, duplicidades: 1 });
      const { rows } = await client.query(`select situacao, acesso_autorizado from contato_processos where organization_id = $1 and contact_id = $2`, [org, unico.contactId]);
      expect(rows).toEqual([{ situacao: "provisorio", acesso_autorizado: false }]);
    }));
});
