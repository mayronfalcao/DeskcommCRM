"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatarCnj } from "@/lib/juridico/tribunais";

interface Dados {
  vinculados: Array<{ id: string; contact_id: string; contato: string | null; numero_processo: string; tribunal: string | null; situacao: string; acesso_autorizado: boolean; segredo_justica: string }>;
  planilha: Array<{ id: string; nome_original: string; numero_processo: string; tribunal: string | null; vinculado: boolean; contact_id: string | null }>;
  pendencias: {
    vinculos_provisorios: Array<{ id: string; contact_id: string; contato: string | null; numero_processo: string; tribunal: string | null; created_at: string }>;
    planilha_sem_vinculo: number;
    falhas_de_integracao: Array<{ id: string; contact_id: string | null; numero_processo: string | null; tribunal: string | null; status: string; detalhe: string | null; created_at: string }>;
    processos_em_cache: number;
  };
}

interface Relatorio {
  total_linhas: number;
  incluidos: number;
  duplicidades: number;
  inconsistencias: Array<{ linha: number; motivo: string }>;
  vinculos_provisorios: number;
  pendentes_sem_contato: number;
  homonimos: number;
  por_tribunal: Record<string, number>;
}

export function PainelDeProcessos({ podeGerir }: { podeGerir: boolean }) {
  const [q, setQ] = useState("");
  const [dados, setDados] = useState<Dados | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [rel, setRel] = useState<Relatorio | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async (termo: string) => {
    const res = await fetch(`/api/v1/juridico/processos?q=${encodeURIComponent(termo)}`, { cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { data?: Dados; error?: { message: string } } | null;
    if (!res.ok || !json?.data) {
      toast.error(json?.error?.message ?? "Não foi possível carregar.");
      return;
    }
    setDados(json.data);
  }, []);

  useEffect(() => {
    void carregar("");
  }, [carregar]);

  async function importar() {
    if (!arquivo) return;
    setOcupado(true);
    try {
      const form = new FormData();
      form.append("file", arquivo);
      const res = await fetch("/api/v1/juridico/processos/importar", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as { data?: Relatorio; error?: { message: string } } | null;
      if (!res.ok || !json?.data) {
        toast.error(json?.error?.message ?? "Não foi possível importar.");
        return;
      }
      setRel(json.data);
      toast.success("Planilha importada.");
      await carregar(q);
    } finally {
      setOcupado(false);
    }
  }

  async function limparCache() {
    const res = await fetch("/api/v1/juridico/cache", { method: "DELETE" });
    if (!res.ok) {
      toast.error("Não foi possível limpar o cache.");
      return;
    }
    toast.success("Cache limpo (cadastros preservados).");
    await carregar(q);
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="space-y-3 p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="busca-processos">Buscar por nome ou número</Label>
            <Input
              id="busca-processos"
              value={q}
              placeholder="Ex.: MARIA, 0024513 ou 0024513-27.2026.5.24.0002"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void carregar(q);
              }}
            />
          </div>
          <Button onClick={() => void carregar(q)}>Buscar</Button>
        </div>
        {dados && (
          <div className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
            <div>
              <h3 className="mb-1 font-semibold">Vinculados a contatos ({dados.vinculados.length})</h3>
              <ul className="max-h-80 space-y-1 overflow-auto text-xs">
                {dados.vinculados.map((v) => (
                  <li key={v.id}>
                    <Link className="underline" href={`/app/contacts/${v.contact_id}`}>
                      {v.contato ?? "Sem nome"}
                    </Link>{" "}
                    · <span className="font-mono">{formatarCnj(v.numero_processo)}</span> · {v.tribunal ?? "?"} · {v.situacao}
                    {v.acesso_autorizado ? " · acesso ok" : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1 font-semibold">Planilha ({dados.planilha.length})</h3>
              <ul className="max-h-80 space-y-1 overflow-auto text-xs">
                {dados.planilha.map((p) => (
                  <li key={p.id}>
                    {p.nome_original} · <span className="font-mono">{formatarCnj(p.numero_processo)}</span> · {p.tribunal ?? "?"} ·{" "}
                    {p.vinculado && p.contact_id ? (
                      <Link className="underline" href={`/app/contacts/${p.contact_id}`}>
                        vinculado
                      </Link>
                    ) : (
                      "aguardando vínculo"
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Card>

      {dados && (
        <Card className="space-y-3 p-4 text-sm">
          <h2 className="font-semibold">Pendências</h2>
          <p>Linhas da planilha sem vínculo: {dados.pendencias.planilha_sem_vinculo}</p>
          <div>
            <p className="font-medium">Vínculos provisórios a confirmar ({dados.pendencias.vinculos_provisorios.length})</p>
            <ul className="mt-1 space-y-1 text-xs">
              {dados.pendencias.vinculos_provisorios.map((v) => (
                <li key={v.id}>
                  <Link className="underline" href={`/app/contacts/${v.contact_id}`}>
                    {v.contato ?? "Sem nome"}
                  </Link>{" "}
                  · <span className="font-mono">{formatarCnj(v.numero_processo)}</span> · {v.tribunal ?? "?"}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium">Falhas de integração com o DataJud ({dados.pendencias.falhas_de_integracao.length})</p>
            <ul className="mt-1 space-y-1 text-xs">
              {dados.pendencias.falhas_de_integracao.map((f) => (
                <li key={f.id}>
                  {new Date(f.created_at).toLocaleString("pt-BR")} · {f.numero_processo ? formatarCnj(f.numero_processo) : "—"} ·{" "}
                  {f.tribunal ?? "?"} · {f.status === "DATAJUD_INDISPONIVEL" ? "indisponível" : "não encontrado"}
                  {f.detalhe ? ` · ${f.detalhe}` : ""}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>Processos em cache: {dados.pendencias.processos_em_cache}</span>
            {podeGerir && (
              <Button size="sm" variant="secondary" onClick={() => void limparCache()}>
                Limpar cache
              </Button>
            )}
          </div>
        </Card>
      )}

      {podeGerir && (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">Importar e exportar</h2>
          <p className="text-xs text-muted-foreground">
            CSV com &quot;Nome Completo&quot; e &quot;Número do Processo&quot;. Acrescenta sem sobrescrever. Nome igual a UM
            contato vira vínculo provisório; homônimos e nomes sem contato aguardam vínculo. Excel: &quot;Salvar como&quot; →
            &quot;CSV UTF-8&quot;.
          </p>
          <div className="flex flex-col gap-2 md:flex-row md:items-end">
            <Input type="file" accept=".csv,text/csv" disabled={ocupado} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
            <Button disabled={ocupado || !arquivo} onClick={() => void importar()}>
              {ocupado ? "Importando…" : "Importar"}
            </Button>
            <Button variant="secondary" asChild>
              <a href="/api/v1/juridico/processos/exportar">Exportar CSV</a>
            </Button>
          </div>
          {rel && (
            <div className="rounded-md border p-3 text-sm">
              <p>Linhas lidas: {rel.total_linhas}</p>
              <p>Incluídos: {rel.incluidos}</p>
              <p>Duplicidades (já existiam): {rel.duplicidades}</p>
              <p>Vínculos provisórios criados: {rel.vinculos_provisorios}</p>
              <p>Sem contato no CRM (aguardando): {rel.pendentes_sem_contato}</p>
              <p>Homônimos (vincular à mão): {rel.homonimos}</p>
              <p>
                Por tribunal:{" "}
                {Object.entries(rel.por_tribunal)
                  .sort((a, b) => b[1] - a[1])
                  .map(([t, n]) => `${t}: ${n}`)
                  .join(" · ")}
              </p>
              {rel.inconsistencias.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-xs text-destructive">
                  {rel.inconsistencias.slice(0, 100).map((e) => (
                    <li key={`${e.linha}-${e.motivo}`}>
                      Linha {e.linha}: {e.motivo}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
