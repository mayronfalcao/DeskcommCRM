"use client";
/**
 * Aba "Processo Nº" da ficha do contato (atendimento jurídico).
 *
 * Três blocos: (1) autorização — identidade validada e telefones autorizados,
 * que só gerente+ marca e que liberam informação processual pelo WhatsApp;
 * (2) processos do cliente — vários, de tribunais diferentes, cada um com partes,
 * polo, situação (provisório/confirmado/desvinculado), acesso e sigilo, e a
 * consulta manual ao DataJud; (3) sugestões da planilha pelo nome e histórico.
 * Fonte: /api/v1/contacts/:id/juridico e sub-rotas.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { buscarTribunais, formatarCnj } from "@/lib/juridico/tribunais";

type Situacao = "provisorio" | "confirmado" | "desvinculado";
type Segredo = "nao" | "sim" | "nao_esclarecido";
type PoloT = "ativo" | "passivo" | "terceiro" | null;

interface Processo {
  id: string;
  numero_processo: string;
  tribunal: string | null;
  parte_autora: string | null;
  parte_re: string | null;
  polo_representado: PoloT;
  situacao: Situacao;
  acesso_autorizado: boolean;
  segredo_justica: Segredo;
  origem: "manual" | "planilha";
}

interface Ficha {
  telefone_da_ficha: string | null;
  cadastro: { identidade_validada: boolean; telefones_autorizados: string[]; validado_em: string | null; observacao: string | null };
  processos: Processo[];
  sugestoes_da_planilha: Array<{ id: string; nome_original: string; numero_processo: string; tribunal: string | null }>;
  historico: Array<{ id: string; numero_processo: string | null; tribunal: string | null; status: string; detalhe: string | null; origem: string; created_at: string }>;
}

interface ResultadoDaConsulta {
  ok: boolean;
  motivo?: string;
  tribunal?: string;
  consultado_em?: string;
  do_cache?: boolean;
  classificacao?: "rotina" | "favoravel" | "sensivel";
  motivos?: string[];
  movimentos?: Array<{ data: string; descricao: string }>;
}

const ROTULO_SITUACAO: Record<Situacao, string> = {
  provisorio: "Provisório (aguarda confirmação)",
  confirmado: "Confirmado",
  desvinculado: "Desvinculado",
};
const ROTULO_STATUS: Record<string, string> = {
  ANDAMENTO: "Andamento informado",
  RESULTADO_FAVORAVEL: "Resultado favorável informado",
  MOVIMENTACAO_SENSIVEL_REQUER_ADVOGADO: "Sensível — passado ao advogado",
  ESCOLHER_PROCESSO: "Menu de processos enviado",
  NAO_AUTORIZADO: "Encaminhado — não autorizado",
  SEM_PROCESSO_AUTORIZADO: "Encaminhado — sem processo autorizado",
  SEGREDO_DE_JUSTICA: "Encaminhado — sigilo",
  PROCESSO_NAO_ENCONTRADO_NO_DATAJUD: "Não encontrado no DataJud",
  DATAJUD_INDISPONIVEL: "DataJud indisponível",
};

const selectCls = "h-9 w-full rounded-md border bg-background px-2 text-sm";

async function chamar(url: string, init?: RequestInit): Promise<{ ok: boolean; data?: unknown; erro?: string }> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { message: string } } | null;
  return res.ok ? { ok: true, data: json?.data } : { ok: false, erro: json?.error?.message ?? "Não foi possível concluir." };
}

function FormularioDoProcesso({
  inicial,
  aoSalvar,
  aoCancelar,
}: {
  inicial: Partial<Processo>;
  aoSalvar: (dados: Record<string, unknown>) => Promise<void>;
  aoCancelar?: () => void;
}) {
  const [numero, setNumero] = useState(inicial.numero_processo ? formatarCnj(inicial.numero_processo) : "");
  const [tribunal, setTribunal] = useState(inicial.tribunal ?? "");
  const [autora, setAutora] = useState(inicial.parte_autora ?? "");
  const [re, setRe] = useState(inicial.parte_re ?? "");
  const [polo, setPolo] = useState<string>(inicial.polo_representado ?? "");
  const [segredo, setSegredo] = useState<Segredo>(inicial.segredo_justica ?? "nao_esclarecido");
  const [salvando, setSalvando] = useState(false);
  const sugestoes = useMemo(() => buscarTribunais(tribunal).slice(0, 80), [tribunal]);
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label>Número do processo (CNJ)</Label>
          <Input placeholder="0000000-00.0000.0.00.0000" value={numero} onChange={(e) => setNumero(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label>Tribunal (só se o número não identificar)</Label>
          <Input list="lista-de-tribunais" placeholder="Digite: TRT24, TJMS, TRF3, MS…" value={tribunal} onChange={(e) => setTribunal(e.target.value.toUpperCase())} />
          <datalist id="lista-de-tribunais">
            {sugestoes.map((t) => (
              <option key={t.sigla} value={t.sigla}>
                {t.nome}
                {t.ufs.length > 0 ? ` (${t.ufs.join(", ")})` : ""}
              </option>
            ))}
          </datalist>
        </div>
        <div className="space-y-1">
          <Label>Parte autora</Label>
          <Input value={autora} onChange={(e) => setAutora(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label>Parte ré</Label>
          <Input value={re} onChange={(e) => setRe(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label>Polo que o escritório representa</Label>
          <select className={selectCls} value={polo} onChange={(e) => setPolo(e.target.value)}>
            <option value="">Não informado</option>
            <option value="ativo">Ativo (autor)</option>
            <option value="passivo">Passivo (réu)</option>
            <option value="terceiro">Terceiro</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label>Segredo de justiça</Label>
          <select className={selectCls} value={segredo} onChange={(e) => setSegredo(e.target.value as Segredo)}>
            <option value="nao_esclarecido">Não esclarecido</option>
            <option value="nao">Não</option>
            <option value="sim">Sim</option>
          </select>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={salvando}
          onClick={async () => {
            setSalvando(true);
            try {
              await aoSalvar({
                numero_processo: numero.trim(),
                tribunal: tribunal.trim() === "" ? null : tribunal.trim(),
                parte_autora: autora.trim() === "" ? null : autora.trim(),
                parte_re: re.trim() === "" ? null : re.trim(),
                polo_representado: polo === "" ? null : polo,
                segredo_justica: segredo,
              });
            } finally {
              setSalvando(false);
            }
          }}
        >
          Salvar
        </Button>
        {aoCancelar && (
          <Button size="sm" variant="ghost" onClick={aoCancelar}>
            Cancelar
          </Button>
        )}
      </div>
    </div>
  );
}

export function ProcessoDoContato({
  contactId,
  podeGerir,
  podeConsultar,
}: {
  contactId: string;
  /** Gerente ou acima: autorizar, confirmar, cadastrar, desvincular. */
  podeGerir: boolean;
  /** Agente ou acima: consulta manual ao DataJud. */
  podeConsultar: boolean;
}) {
  const base = `/api/v1/contacts/${contactId}/juridico`;
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [identidade, setIdentidade] = useState(false);
  const [telefones, setTelefones] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);
  const [consultas, setConsultas] = useState<Record<string, ResultadoDaConsulta>>({});

  const carregar = useCallback(async () => {
    const r = await chamar(base);
    if (!r.ok) {
      setErro(r.erro ?? "Não foi possível carregar.");
      return;
    }
    const f = r.data as Ficha;
    setErro(null);
    setFicha(f);
    setIdentidade(f.cadastro.identidade_validada);
    setTelefones(f.cadastro.telefones_autorizados.join("\n"));
  }, [base]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function executar(url: string, init: RequestInit, sucesso: string) {
    const r = await chamar(url, init);
    if (!r.ok) {
      toast.error(r.erro);
      return false;
    }
    toast.success(sucesso);
    await carregar();
    return true;
  }

  async function consultar(pid: string) {
    const r = await chamar(`${base}/processos/${pid}/consultar`, { method: "POST" });
    if (!r.ok) {
      toast.error(r.erro);
      return;
    }
    setConsultas((c) => ({ ...c, [pid]: r.data as ResultadoDaConsulta }));
    await carregar();
  }

  if (erro) return <Card className="p-4 text-sm text-destructive">{erro}</Card>;
  if (!ficha) return <Card className="p-4 text-sm text-muted-foreground">Carregando…</Card>;

  const ativos = ficha.processos.filter((p) => p.situacao !== "desvinculado");
  const desvinculados = ficha.processos.filter((p) => p.situacao === "desvinculado");

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">Autorização para consulta pelo WhatsApp</h3>
        <p className="text-xs text-muted-foreground">
          O agente só informa andamento quando a identidade está validada, o telefone da conversa está autorizado e o
          processo está confirmado com acesso autorizado. Só o escritório marca isso — a IA não autoriza ninguém.
        </p>
        <div className="flex items-center gap-3">
          <Switch id="juridico-identidade" checked={identidade} disabled={!podeGerir} onCheckedChange={setIdentidade} />
          <Label htmlFor="juridico-identidade">Identidade validada pelo escritório</Label>
        </div>
        <div className="space-y-1">
          <Label htmlFor="juridico-telefones">Telefones autorizados (um por linha, formato +5567999999999)</Label>
          <textarea
            id="juridico-telefones"
            className="min-h-20 w-full rounded-md border bg-background p-2 font-mono text-sm"
            value={telefones}
            disabled={!podeGerir}
            onChange={(e) => setTelefones(e.target.value)}
          />
          {podeGerir && ficha.telefone_da_ficha && !telefones.includes(ficha.telefone_da_ficha) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setTelefones((t) => (t.trim() === "" ? ficha.telefone_da_ficha! : `${t.trim()}\n${ficha.telefone_da_ficha}`))}
            >
              Usar o telefone da ficha ({ficha.telefone_da_ficha})
            </Button>
          )}
        </div>
        {podeGerir && (
          <Button
            size="sm"
            onClick={() =>
              void executar(
                base,
                {
                  method: "PUT",
                  body: JSON.stringify({
                    identidade_validada: identidade,
                    telefones_autorizados: telefones.split(/\n/).map((t) => t.trim()).filter((t) => t !== ""),
                  }),
                },
                "Autorização salva.",
              )
            }
          >
            Salvar autorização
          </Button>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Processos do cliente ({ativos.length})</h3>
          {podeGerir && !novo && (
            <Button size="sm" variant="secondary" onClick={() => setNovo(true)}>
              Cadastrar processo
            </Button>
          )}
        </div>
        {novo && (
          <FormularioDoProcesso
            inicial={{}}
            aoCancelar={() => setNovo(false)}
            aoSalvar={async (dados) => {
              if (await executar(`${base}/processos`, { method: "POST", body: JSON.stringify(dados) }, "Processo cadastrado (provisório).")) setNovo(false);
            }}
          />
        )}
        {ativos.length === 0 && !novo && <p className="text-sm text-muted-foreground">Nenhum processo vinculado.</p>}
        <ul className="space-y-3">
          {ativos.map((p) => {
            const c = consultas[p.id];
            return (
              <li key={p.id} className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{formatarCnj(p.numero_processo)}</span>
                  <span className="rounded bg-muted px-2 py-0.5 text-xs">{p.tribunal ?? "tribunal ?"}</span>
                  <span className={`rounded px-2 py-0.5 text-xs ${p.situacao === "confirmado" ? "bg-green-100 text-green-900" : "bg-amber-100 text-amber-900"}`}>
                    {ROTULO_SITUACAO[p.situacao]}
                  </span>
                  <span className="text-xs">{p.acesso_autorizado ? "Acesso autorizado" : "Acesso NÃO autorizado"}</span>
                  <span className="text-xs">
                    Sigilo: {p.segredo_justica === "nao" ? "não" : p.segredo_justica === "sim" ? "sim" : "não esclarecido"}
                  </span>
                  {p.origem === "planilha" && <span className="text-xs text-muted-foreground">(da planilha)</span>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {p.parte_autora && p.parte_re ? `${p.parte_autora} x ${p.parte_re}` : "Partes não cadastradas"}
                  {" · "}Polo: {p.polo_representado ?? "não informado"}
                </p>
                {editando === p.id ? (
                  <FormularioDoProcesso
                    inicial={p}
                    aoCancelar={() => setEditando(null)}
                    aoSalvar={async (dados) => {
                      if (await executar(`${base}/processos/${p.id}`, { method: "PATCH", body: JSON.stringify(dados) }, "Processo atualizado.")) setEditando(null);
                    }}
                  />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {podeGerir && p.situacao === "provisorio" && (
                      <Button size="sm" onClick={() => void executar(`${base}/processos/${p.id}`, { method: "PATCH", body: JSON.stringify({ situacao: "confirmado" }) }, "Vínculo confirmado.")}>
                        Confirmar vínculo
                      </Button>
                    )}
                    {podeGerir && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void executar(
                            `${base}/processos/${p.id}`,
                            { method: "PATCH", body: JSON.stringify({ acesso_autorizado: !p.acesso_autorizado }) },
                            p.acesso_autorizado ? "Acesso retirado." : "Acesso autorizado.",
                          )
                        }
                      >
                        {p.acesso_autorizado ? "Retirar acesso" : "Autorizar acesso"}
                      </Button>
                    )}
                    {podeGerir && (
                      <Button size="sm" variant="ghost" onClick={() => setEditando(p.id)}>
                        Editar
                      </Button>
                    )}
                    {podeConsultar && (
                      <Button size="sm" variant="ghost" onClick={() => void consultar(p.id)}>
                        Consultar DataJud
                      </Button>
                    )}
                    {podeGerir && (
                      <Button size="sm" variant="ghost" onClick={() => void executar(`${base}/processos/${p.id}`, { method: "DELETE" }, "Processo desvinculado.")}>
                        Desvincular
                      </Button>
                    )}
                  </div>
                )}
                {c && (
                  <div className="rounded bg-muted p-2 text-xs">
                    {!c.ok ? (
                      <p>{c.motivo}</p>
                    ) : (
                      <>
                        <p>
                          {c.classificacao === "sensivel"
                            ? `Sensível (o agente não comunica): ${c.motivos?.join(", ")}`
                            : c.classificacao === "favoravel"
                              ? "Resultado favorável identificado"
                              : "Movimentações de rotina"}
                          {" · "}DataJud em {c.consultado_em ? new Date(c.consultado_em).toLocaleString("pt-BR") : "—"}
                          {c.do_cache ? " (cache)" : ""}
                        </p>
                        <ul className="mt-1 list-disc pl-4">
                          {(c.movimentos ?? []).map((m, i) => (
                            <li key={i}>
                              {m.data ? new Date(m.data).toLocaleDateString("pt-BR") : "—"} — {m.descricao}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {desvinculados.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Desvinculados (sem acesso): {desvinculados.map((p) => formatarCnj(p.numero_processo)).join(", ")}
          </p>
        )}
      </Card>

      {ficha.sugestoes_da_planilha.length > 0 && (
        <Card className="space-y-2 p-4">
          <h3 className="text-sm font-semibold">Sugestões da planilha (mesmo nome)</h3>
          <p className="text-xs text-muted-foreground">Vincular cria um vínculo provisório: confirme depois de conferir que é a mesma pessoa.</p>
          <ul className="space-y-2 text-sm">
            {ficha.sugestoes_da_planilha.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{formatarCnj(s.numero_processo)}</span>
                <span className="text-xs">{s.tribunal ?? "tribunal ?"}</span>
                <span className="text-xs text-muted-foreground">{s.nome_original}</span>
                {podeGerir && (
                  <Button size="sm" variant="secondary" onClick={() => void executar(`${base}/planilha/${s.id}`, { method: "POST" }, "Vínculo provisório criado.")}>
                    Vincular
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-4">
        <h3 className="mb-2 text-sm font-semibold">Histórico de consultas</h3>
        {ficha.historico.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma consulta ainda.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {ficha.historico.map((h) => (
              <li key={h.id}>
                {new Date(h.created_at).toLocaleString("pt-BR")} · {h.origem === "tela" ? "Tela" : "Agente"} ·{" "}
                {ROTULO_STATUS[h.status] ?? h.status}
                {h.numero_processo ? ` · ${formatarCnj(h.numero_processo)}` : ""}
                {h.tribunal ? ` (${h.tribunal})` : ""}
                {h.detalhe ? ` · ${h.detalhe}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
