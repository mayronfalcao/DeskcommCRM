/**
 * Tribunais pela numeração única do CNJ (Resolução CNJ 65/2008).
 *
 * NNNNNNN-DD.AAAA.J.TR.OOOO — 20 dígitos. `J` é o segmento da Justiça e `TR` o
 * tribunal dentro dele. Desses dois sai a sigla (a TAG que o escritório usa no
 * CRM: `TRT24`, `TJMS`, `TRF3`) e o endpoint da API pública do DataJud
 * (`api_publica_<sigla>`).
 *
 * Função pura, sem banco nem rede: é o que a ficha do contato, a importação e a
 * ferramenta do agente compartilham — uma tabela só, para as três não divergirem.
 */

export type Segmento =
  | "STF"
  | "CNJ"
  | "STJ"
  | "FEDERAL"
  | "TRABALHO"
  | "ELEITORAL"
  | "MILITAR_UNIAO"
  | "ESTADUAL"
  | "MILITAR_ESTADUAL";

export interface Tribunal {
  /** A sigla, que também é a tag do CRM: `TRT24`, `TJMS`, `TRF3`, `TRE-SP`. */
  sigla: string;
  /** Nome por extenso, para a lista pesquisável da ficha. */
  nome: string;
  segmento: Segmento;
  /** UFs que o tribunal atende (vazio para os superiores). */
  ufs: readonly string[];
  /** Alias do índice no DataJud, ou `null` quando a API pública não o publica. */
  endpointDatajud: string | null;
}

/** Código `TR` da Justiça Estadual/Eleitoral → UF (ordem da tabela do CNJ). */
const UF_POR_CODIGO: Record<string, string> = {
  "01": "AC", "02": "AL", "03": "AP", "04": "AM", "05": "BA", "06": "CE", "07": "DF",
  "08": "ES", "09": "GO", "10": "MA", "11": "MT", "12": "MS", "13": "MG", "14": "PA",
  "15": "PB", "16": "PR", "17": "PE", "18": "PI", "19": "RJ", "20": "RN", "21": "RS",
  "22": "RO", "23": "RR", "24": "SC", "25": "SE", "26": "SP", "27": "TO",
};

const NOME_DA_UF: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará",
  DF: "Distrito Federal e Territórios", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão",
  MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará",
  PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima",
  SC: "Santa Catarina", SE: "Sergipe", SP: "São Paulo", TO: "Tocantins",
};

/** "do Pará", "da Bahia", "de Goiás": a preposição certa antes do nome da UF. */
const PREPOSICAO_DA_UF: Record<string, string> = {
  AC: "do", AL: "de", AP: "do", AM: "do", BA: "da", CE: "do", DF: "do", ES: "do", GO: "de",
  MA: "do", MT: "de", MS: "de", MG: "de", PA: "do", PB: "da", PR: "do", PE: "de", PI: "do",
  RJ: "do", RN: "do", RS: "do", RO: "de", RR: "de", SC: "de", SE: "de", SP: "de", TO: "do",
};

function daUf(uf: string): string {
  return `${PREPOSICAO_DA_UF[uf] ?? "de"} ${NOME_DA_UF[uf]}`;
}

const UFS_DO_TRT: Record<number, readonly string[]> = {
  1: ["RJ"], 2: ["SP"], 3: ["MG"], 4: ["RS"], 5: ["BA"], 6: ["PE"], 7: ["CE"], 8: ["PA", "AP"],
  9: ["PR"], 10: ["DF", "TO"], 11: ["AM", "RR"], 12: ["SC"], 13: ["PB"], 14: ["RO", "AC"],
  15: ["SP"], 16: ["MA"], 17: ["ES"], 18: ["GO"], 19: ["AL"], 20: ["SE"], 21: ["RN"],
  22: ["PI"], 23: ["MT"], 24: ["MS"],
};

const UFS_DO_TRF: Record<number, readonly string[]> = {
  1: ["DF", "AC", "AM", "AP", "BA", "GO", "MA", "MT", "PA", "PI", "RO", "RR", "TO"],
  2: ["RJ", "ES"],
  3: ["SP", "MS"],
  4: ["RS", "PR", "SC"],
  5: ["PE", "AL", "CE", "PB", "RN", "SE"],
  6: ["MG"],
};

/** Justiça Militar Estadual: só MG, RS e SP têm tribunal próprio. */
const TJM_POR_CODIGO: Record<string, string> = { "13": "MG", "21": "RS", "26": "SP" };

function endpoint(sigla: string): string {
  return `api_publica_${sigla.toLowerCase()}`;
}

function montarLista(): Tribunal[] {
  const lista: Tribunal[] = [
    { sigla: "STF", nome: "Supremo Tribunal Federal", segmento: "STF", ufs: [], endpointDatajud: null },
    { sigla: "STJ", nome: "Superior Tribunal de Justiça", segmento: "STJ", ufs: [], endpointDatajud: endpoint("stj") },
    { sigla: "TST", nome: "Tribunal Superior do Trabalho", segmento: "TRABALHO", ufs: [], endpointDatajud: endpoint("tst") },
    { sigla: "TSE", nome: "Tribunal Superior Eleitoral", segmento: "ELEITORAL", ufs: [], endpointDatajud: endpoint("tse") },
    { sigla: "STM", nome: "Superior Tribunal Militar", segmento: "MILITAR_UNIAO", ufs: [], endpointDatajud: endpoint("stm") },
  ];
  for (let n = 1; n <= 6; n += 1) {
    lista.push({
      sigla: `TRF${n}`,
      nome: `Tribunal Regional Federal da ${n}ª Região`,
      segmento: "FEDERAL",
      ufs: UFS_DO_TRF[n] ?? [],
      endpointDatajud: endpoint(`trf${n}`),
    });
  }
  for (let n = 1; n <= 24; n += 1) {
    lista.push({
      sigla: `TRT${n}`,
      nome: `Tribunal Regional do Trabalho da ${n}ª Região`,
      segmento: "TRABALHO",
      ufs: UFS_DO_TRT[n] ?? [],
      endpointDatajud: endpoint(`trt${n}`),
    });
  }
  for (const uf of Object.values(UF_POR_CODIGO)) {
    const sigla = uf === "DF" ? "TJDFT" : `TJ${uf}`;
    lista.push({
      sigla,
      nome: `Tribunal de Justiça ${daUf(uf)}`,
      segmento: "ESTADUAL",
      ufs: [uf],
      endpointDatajud: endpoint(sigla),
    });
  }
  for (const uf of Object.values(UF_POR_CODIGO)) {
    lista.push({
      sigla: `TRE-${uf}`,
      nome: `Tribunal Regional Eleitoral ${daUf(uf)}`,
      segmento: "ELEITORAL",
      ufs: [uf],
      endpointDatajud: endpoint(`tre-${uf}`),
    });
  }
  for (const uf of Object.values(TJM_POR_CODIGO)) {
    lista.push({
      sigla: `TJM${uf}`,
      nome: `Tribunal de Justiça Militar ${daUf(uf)}`,
      segmento: "MILITAR_ESTADUAL",
      ufs: [uf],
      endpointDatajud: endpoint(`tjm${uf}`),
    });
  }
  return lista;
}

/** Todos os tribunais — a lista pesquisável da ficha e as tags do CRM. */
export const TRIBUNAIS: readonly Tribunal[] = montarLista();

const POR_SIGLA = new Map(TRIBUNAIS.map((t) => [t.sigla, t]));

export function tribunalPelaSigla(sigla: string): Tribunal | null {
  return POR_SIGLA.get(sigla.trim().toUpperCase()) ?? null;
}

/** Só os dígitos. A máscara é de exibição. */
export function digitosDoProcesso(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** `NNNNNNN-DD.AAAA.J.TR.OOOO`, ou o texto como veio quando não tem 20 dígitos. */
export function formatarCnj(raw: string): string {
  const d = digitosDoProcesso(raw);
  if (d.length !== 20) return raw;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16, 20)}`;
}

/**
 * Dígito verificador (módulo 97, ISO 7064 — Anexo VIII da Resolução 65).
 * Número com DV errado quase sempre é erro de digitação na planilha.
 */
export function cnjValido(raw: string): boolean {
  const d = digitosDoProcesso(raw);
  if (d.length !== 20) return false;
  const nnnnnnn = d.slice(0, 7);
  const dv = d.slice(7, 9);
  const resto = d.slice(9); // AAAA J TR OOOO
  const calculado = 98n - ((BigInt(`${nnnnnnn}${resto}`) * 100n) % 97n);
  return calculado.toString().padStart(2, "0") === dv;
}

/**
 * O tribunal pelos dígitos do meio (`J` e `TR`). `null` quando o número não tem
 * 20 dígitos ou a combinação não existe na tabela do CNJ.
 */
export function tribunalDoProcesso(raw: string): Tribunal | null {
  const d = digitosDoProcesso(raw);
  if (d.length !== 20) return null;
  const j = d.slice(13, 14);
  const tr = d.slice(14, 16);
  const n = Number(tr);
  switch (j) {
    case "1":
      return tribunalPelaSigla("STF");
    case "3":
      return tribunalPelaSigla("STJ");
    case "4":
      return n >= 1 && n <= 6 ? tribunalPelaSigla(`TRF${n}`) : null;
    case "5":
      if (n === 0) return tribunalPelaSigla("TST");
      return n >= 1 && n <= 24 ? tribunalPelaSigla(`TRT${n}`) : null;
    case "6": {
      if (n === 0) return tribunalPelaSigla("TSE");
      const uf = UF_POR_CODIGO[tr];
      return uf ? tribunalPelaSigla(`TRE-${uf}`) : null;
    }
    case "7":
      return tribunalPelaSigla("STM");
    case "8": {
      const uf = UF_POR_CODIGO[tr];
      if (!uf) return null;
      return tribunalPelaSigla(uf === "DF" ? "TJDFT" : `TJ${uf}`);
    }
    case "9": {
      const uf = TJM_POR_CODIGO[tr];
      return uf ? tribunalPelaSigla(`TJM${uf}`) : null;
    }
    default:
      return null;
  }
}

/** Busca para a lista pesquisável: sigla, nome ou UF, sem acento. */
export function buscarTribunais(termo: string): Tribunal[] {
  const q = semAcento(termo).toUpperCase().replace(/\s+/g, "");
  if (q === "") return [...TRIBUNAIS];
  return TRIBUNAIS.filter((t) => {
    const alvo = semAcento(`${t.sigla}${t.nome}${t.ufs.join("")}`).toUpperCase().replace(/\s+/g, "");
    return alvo.includes(q);
  });
}

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}
