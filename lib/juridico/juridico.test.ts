import { describe, expect, it } from "vitest";

import { menuDeProcessos, numeroDeProcessoValido, partesDoProcesso, type ProcessoAutorizado } from "./acesso";
import { classificarMovimentacoes } from "./classificar";
import { configJuridica, LISTA_BLOQUEADA_PADRAO, MENSAGEM_ATUALIZACAO_IMPORTANTE } from "./config";
import { consultarDatajud, ultimasMovimentacoes, type Movimentacao } from "./datajud";
import { bateComGatilho } from "./ferramentas";
import { normalizarNome } from "./nome";
import { buscarTribunais, cnjValido, formatarCnj, TRIBUNAIS, tribunalDoProcesso, tribunalPelaSigla } from "./tribunais";

/** Monta um número CNJ com o dígito verificador certo (mód. 97). */
function cnj(seq: string, ano: string, j: string, tr: string, origem: string): string {
  const resto = `${ano}${j}${tr}${origem}`;
  const dv = (98n - ((BigInt(`${seq}${resto}`) * 100n) % 97n)).toString().padStart(2, "0");
  return `${seq}${dv}${resto}`;
}

const mov = (nome: string, dataHora = "2026-10-01T10:00:00", complementos: Movimentacao["complementosTabelados"] = []): Movimentacao => ({
  dataHora,
  nome,
  complementosTabelados: complementos,
});

describe("tribunais pelo número CNJ", () => {
  it("valida o dígito verificador de números reais", () => {
    expect(cnjValido("1021117-77.2024.8.26.0361")).toBe(true);
    expect(cnjValido("0024513-27.2026.5.24.0002")).toBe(true);
    expect(cnjValido("1021117-78.2024.8.26.0361")).toBe(false);
  });

  it("identifica TJ + UF, TRT, TRF, TST e TRE", () => {
    expect(tribunalDoProcesso("1021117-77.2024.8.26.0361")?.sigla).toBe("TJSP");
    expect(tribunalDoProcesso("0024513-27.2026.5.24.0002")?.sigla).toBe("TRT24");
    expect(tribunalDoProcesso("5010463-04.2026.4.03.6201")?.sigla).toBe("TRF3");
    expect(tribunalDoProcesso("1054398-74.2026.4.01.3500")?.sigla).toBe("TRF1");
    expect(tribunalDoProcesso("0807398-83.2022.8.12.0001")?.sigla).toBe("TJMS");
    expect(tribunalDoProcesso(cnj("0000123", "2023", "5", "00", "0000"))?.sigla).toBe("TST");
    expect(tribunalDoProcesso(cnj("0000123", "2023", "8", "07", "0001"))?.sigla).toBe("TJDFT");
    expect(tribunalDoProcesso(cnj("0000123", "2023", "6", "26", "0001"))?.sigla).toBe("TRE-SP");
  });

  it("devolve null para combinação inexistente", () => {
    expect(tribunalDoProcesso(cnj("0000123", "2023", "5", "25", "0001"))).toBeNull();
    expect(tribunalDoProcesso("123")).toBeNull();
  });

  it("tem todos os TRTs, TRFs e TJs com endpoint do DataJud", () => {
    for (let n = 1; n <= 24; n += 1) expect(tribunalPelaSigla(`TRT${n}`)?.endpointDatajud).toBe(`api_publica_trt${n}`);
    for (let n = 1; n <= 6; n += 1) expect(tribunalPelaSigla(`TRF${n}`)).not.toBeNull();
    expect(TRIBUNAIS.filter((t) => t.segmento === "ESTADUAL")).toHaveLength(27);
  });

  it("busca na lista por sigla, nome ou UF, sem acento", () => {
    expect(buscarTribunais("trt24").map((t) => t.sigla)).toContain("TRT24");
    expect(buscarTribunais("mato grosso do sul").map((t) => t.sigla)).toEqual(expect.arrayContaining(["TJMS", "TRE-MS"]));
  });

  it("formata e aceita só número com DV certo", () => {
    expect(formatarCnj("10211177720248260361")).toBe("1021117-77.2024.8.26.0361");
    expect(numeroDeProcessoValido("1021117-77.2024.8.26.0361")).toBe("10211177720248260361");
    expect(numeroDeProcessoValido("1021117-00.2024.8.26.0361")).toBeNull();
  });
});

describe("classificação das movimentações (trava no backend)", () => {
  const lista = LISTA_BLOQUEADA_PADRAO;

  it("rotina passa", () => {
    expect(classificarMovimentacoes([mov("Juntada de Petição"), mov("Conclusão"), mov("Remessa")], lista, "ativo").tipo).toBe("rotina");
  });

  it("'Conclusos para decisão' é rotina, não decisão", () => {
    expect(classificarMovimentacoes([mov("Conclusão", undefined, [{ descricao: "para decisão" }])], lista, "ativo").tipo).toBe("rotina");
  });

  it("negativos são sensíveis, sem acento e sem caixa", () => {
    for (const nome of ["Julgado IMPROCEDENTE o pedido", "Arquivamento definitivo", "Baixa Definitiva", "Extinção do processo", "Indeferimento da inicial"]) {
      expect(classificarMovimentacoes([mov(nome)], lista, "ativo").tipo).toBe("sensivel");
    }
  });

  it("procedência integral é favorável SÓ com o escritório no polo ativo", () => {
    const m = [mov("Julgamento - Com Resolução do Mérito - Procedência")];
    expect(classificarMovimentacoes(m, lista, "ativo").tipo).toBe("favoravel");
    expect(classificarMovimentacoes(m, lista, "passivo").tipo).toBe("sensivel");
    expect(classificarMovimentacoes(m, lista, null).tipo).toBe("sensivel");
  });

  it("parcialmente procedente e decisão ambígua são sensíveis", () => {
    expect(classificarMovimentacoes([mov("Julgamento - Procedência em Parte")], lista, "ativo").tipo).toBe("sensivel");
    expect(classificarMovimentacoes([mov("Decisão - Outras Decisões")], lista, "ativo").tipo).toBe("sensivel");
    expect(classificarMovimentacoes([mov("Acórdão - Não Provimento")], lista, "ativo").tipo).toBe("sensivel");
  });

  it("audiência, perícia e prazo nunca são comunicados pelo agente", () => {
    expect(classificarMovimentacoes([mov("Designada audiência de conciliação")], lista, "ativo").tipo).toBe("sensivel");
    expect(classificarMovimentacoes([mov("Perícia agendada")], lista, "ativo").tipo).toBe("sensivel");
  });

  it("sensível vence favorável no mesmo lote", () => {
    const m = [mov("Arquivamento", "2026-11-01"), mov("Julgamento - Procedência", "2026-10-01")];
    expect(classificarMovimentacoes(m, lista, "ativo").tipo).toBe("sensivel");
  });

  it("fica com as N mais recentes, mais nova primeiro", () => {
    const ult = ultimasMovimentacoes(
      [
        { dataHora: "2026-01-01", nome: "a" },
        { dataHora: "2026-03-01", nome: "c" },
        { dataHora: "2026-02-01", nome: "b" },
        { dataHora: "2026-04-01", nome: "d" },
      ],
      3,
    );
    expect(ult.map((m) => m.nome)).toEqual(["d", "c", "b"]);
  });
});

describe("menu de processos", () => {
  const p = (n: string, a: string | null, r: string | null): ProcessoAutorizado => ({
    id: n,
    numero_processo: n,
    tribunal: null,
    parte_autora: a,
    parte_re: r,
    polo_representado: "ativo",
    segredo_justica: "nao",
  });

  it("não inventa partes que não estão cadastradas", () => {
    expect(partesDoProcesso({ parte_autora: "Maria", parte_re: null })).toBeNull();
    const menu = menuDeProcessos([p("00245132720265240002", "Maria", "Empresa X"), p("08073988320228120001", null, null)]);
    expect(menu).toContain("1 – Processo nº 0024513-27.2026.5.24.0002\nMaria x Empresa X");
    expect(menu).toContain("2 – Processo nº 0807398-83.2022.8.12.0001\nDigite");
    expect(menu.startsWith("Qual processo deseja consultar?")).toBe(true);
  });
});

describe("DataJud", () => {
  const trt24 = tribunalPelaSigla("TRT24")!;

  it("manda a chave no header e o número no corpo, nunca na URL", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const fake = (async (u: string, i?: RequestInit) => {
      url = u;
      init = i;
      return new Response(JSON.stringify({ hits: { hits: [] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await consultarDatajud(trt24, "00245132720265240002", "CHAVE-PUBLICA", fake);
    expect(r).toEqual({ ok: true, encontrado: false });
    expect(url).toBe("https://api-publica.datajud.cnj.jus.br/api_publica_trt24/_search");
    expect(url).not.toContain("CHAVE");
    expect((init?.headers as Record<string, string>).Authorization).toBe("APIKey CHAVE-PUBLICA");
  });

  it("sem chave não chama a rede", async () => {
    const r = await consultarDatajud(trt24, "x", null, (() => {
      throw new Error("não devia chamar");
    }) as unknown as typeof fetch);
    expect(r).toEqual({ ok: false, motivo: "sem_chave" });
  });

  it("rede fora do ar vira falha, não 'sem movimentação'", async () => {
    const r = await consultarDatajud(trt24, "x", "k", (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch);
    expect(r.ok).toBe(false);
  });
});

describe("config e utilitários", () => {
  it("padrão desligado, com a lista bloqueada e o texto do escritório", () => {
    const cfg = configJuridica(undefined);
    expect(cfg.ativo).toBe(false);
    expect(cfg.lista_bloqueada).toContain("arquivado");
    expect(cfg.instrucoes).toContain("Gieze Chamani Advogados");
    expect(MENSAGEM_ATUALIZACAO_IMPORTANTE).toContain("atualização importante");
  });

  it("settings malformado não lança", () => {
    expect(configJuridica({ juridico: { ativo: "sim" } }).ativo).toBe(false);
  });

  it("normaliza nome e casa gatilho sem acento", () => {
    expect(normalizarNome("  Claudinei Sales Rumão ")).toBe(normalizarNome("CLAUDINEI SALES RUMAO"));
    expect(normalizarNome("José  da Silva-Júnior")).toBe("JOSE DA SILVA JUNIOR");
    expect(bateComGatilho("Oi, vim pelo ANÚNCIO do Instagram", ["vim pelo anúncio"])).toBe(true);
    expect(bateComGatilho("bom dia", ["tenho interesse"])).toBe(false);
  });
});
