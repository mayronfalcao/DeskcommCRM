"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { guardarChaveGemini, salvarConfigJuridica } from "@/app/actions/settings/juridico";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  instrucoesPadrao,
  LISTA_BLOQUEADA_PADRAO,
  MODELOS_GEMINI,
  type ConfigJuridica,
} from "@/lib/juridico/config";

function linhas(texto: string): string[] {
  return texto
    .split(/[\n,]/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

export function JuridicoForm({
  cfg,
  etapas,
  podeMudar,
  chaveGemini,
}: {
  cfg: ConfigJuridica;
  etapas: Array<{ id: string; rotulo: string }>;
  podeMudar: boolean;
  chaveGemini: { last4: string | null; validada: boolean } | null;
}) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [ativo, setAtivo] = useState(cfg.ativo);
  const [escritorio, setEscritorio] = useState(cfg.escritorio);
  const [modelo, setModelo] = useState(cfg.modelo_gemini);
  const [gatilhos, setGatilhos] = useState(cfg.gatilhos_campanha.join("\n"));
  const [bloqueada, setBloqueada] = useState(cfg.lista_bloqueada.join("\n"));
  const [instrucoes, setInstrucoes] = useState(cfg.instrucoes);
  const [datajud, setDatajud] = useState(cfg.datajud_api_key);
  const [etapa, setEtapa] = useState(cfg.etapa_processo_stage_id ?? "");
  const [etapaNovos, setEtapaNovos] = useState(cfg.etapa_novos_clientes_stage_id ?? "");
  const [chave, setChave] = useState("");

  function salvar() {
    startTransition(async () => {
      const r = await salvarConfigJuridica({
        ativo,
        escritorio,
        modelo_gemini: modelo,
        gatilhos_campanha: linhas(gatilhos),
        lista_bloqueada: linhas(bloqueada),
        instrucoes,
        datajud_api_key: datajud,
        etapa_processo_stage_id: etapa === "" ? null : etapa,
        etapa_novos_clientes_stage_id: etapaNovos === "" ? null : etapaNovos,
      });
      if (!r.ok) {
        toast.error(r.error ?? "Não foi possível salvar.");
        return;
      }
      toast.success("Configuração jurídica salva.");
      router.refresh();
    });
  }

  function salvarChave() {
    startTransition(async () => {
      const r = await guardarChaveGemini(chave);
      if (!r.ok) {
        toast.error(r.error ?? "Não foi possível guardar a chave.");
        return;
      }
      setChave("");
      toast.success("Chave do Gemini guardada (cifrada).");
      router.refresh();
    });
  }

  const desabilitado = pendente || !podeMudar;

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="juridico-ativo">Ligar o atendimento jurídico</Label>
            <p className="max-w-2xl text-xs text-muted-foreground">
              Liga as ferramentas &quot;consultar andamento processual&quot; e &quot;triagem jurídica&quot; nos agentes
              e acrescenta as instruções abaixo ao prompt. Desligado, nada muda no atendimento.
            </p>
          </div>
          <Switch id="juridico-ativo" checked={ativo} disabled={desabilitado} onCheckedChange={setAtivo} />
        </div>
        <div className="mt-4 space-y-1">
          <Label htmlFor="juridico-escritorio">Nome do escritório</Label>
          <Input
            id="juridico-escritorio"
            value={escritorio}
            disabled={desabilitado}
            onChange={(e) => setEscritorio(e.target.value)}
          />
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">Google AI Studio (Gemini)</h2>
        <div className="space-y-1">
          <Label htmlFor="juridico-gemini">Chave API (GEMINI_API_KEY)</Label>
          <p className="text-xs text-muted-foreground">
            {chaveGemini
              ? `Chave guardada, final ${chaveGemini.last4 ?? "????"} — ${chaveGemini.validada ? "validada" : "aguardando validação"}. Cole outra para trocar.`
              : "Nenhuma chave guardada. Pegue a sua em aistudio.google.com/apikey."}{" "}
            A chave fica cifrada em IA › Credenciais.
          </p>
          <div className="flex gap-2">
            <Input
              id="juridico-gemini"
              type="password"
              autoComplete="off"
              placeholder="Cole a chave aqui"
              value={chave}
              disabled={desabilitado}
              onChange={(e) => setChave(e.target.value)}
            />
            <Button type="button" variant="secondary" disabled={desabilitado || chave.trim() === ""} onClick={salvarChave}>
              Guardar chave
            </Button>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="juridico-modelo">Modelo</Label>
          <Input
            id="juridico-modelo"
            list="juridico-modelos"
            value={modelo}
            disabled={desabilitado}
            onChange={(e) => setModelo(e.target.value)}
          />
          <datalist id="juridico-modelos">
            {MODELOS_GEMINI.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          <p className="text-xs text-muted-foreground">
            Escolha este mesmo modelo (provedor Google) na tela do agente, em IA › Agentes, para o agente usá-lo.
          </p>
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">Gatilhos e filtros</h2>
        <div className="space-y-1">
          <Label htmlFor="juridico-gatilhos">Palavras-chave de campanha (uma por linha)</Label>
          <p className="text-xs text-muted-foreground">
            Mensagem que contém uma destas frases vai direto para a triagem de novo lead (tag &quot;Lead Campanha&quot;).
          </p>
          <Textarea
            id="juridico-gatilhos"
            rows={5}
            value={gatilhos}
            disabled={desabilitado}
            onChange={(e) => setGatilhos(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="juridico-bloqueada">Lista bloqueada de movimentações (uma por linha)</Label>
          <p className="text-xs text-muted-foreground">
            Se uma das movimentações em cache (até 10) contiver um destes termos, o agente NÃO conta o resultado ao
            cliente: avisa que houve uma atualização importante e passa para um advogado. Decisões ambíguas, resultado
            parcial, audiências, perícias e prazos também são barrados no sistema, mesmo fora desta lista.
          </p>
          <Textarea
            id="juridico-bloqueada"
            rows={8}
            value={bloqueada}
            disabled={desabilitado}
            onChange={(e) => setBloqueada(e.target.value)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={desabilitado}
            onClick={() => setBloqueada(LISTA_BLOQUEADA_PADRAO.join("\n"))}
          >
            Restaurar lista padrão
          </Button>
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">Instruções de resposta do agente</h2>
        <Textarea
          id="juridico-instrucoes"
          rows={18}
          className="font-mono text-xs"
          value={instrucoes}
          disabled={desabilitado}
          onChange={(e) => setInstrucoes(e.target.value)}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={desabilitado}
          onClick={() => setInstrucoes(instrucoesPadrao(escritorio))}
        >
          Restaurar texto padrão
        </Button>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">DataJud e funil</h2>
        <div className="space-y-1">
          <Label htmlFor="juridico-datajud">Chave pública do DataJud (CNJ)</Label>
          <p className="text-xs text-muted-foreground">
            A chave é pública e a mesma para todos; o CNJ a divulga em datajud-wiki.cnj.jus.br/api-publica/acesso e
            pode trocá-la. Vazia, vale DATAJUD_API_KEY do arquivo .env.
          </p>
          <Input
            id="juridico-datajud"
            value={datajud}
            disabled={desabilitado}
            onChange={(e) => setDatajud(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="juridico-etapa">Etapa &quot;Processo em andamento&quot;</Label>
          <p className="text-xs text-muted-foreground">
            Quem diz &quot;Já sou cliente&quot; vai para esta etapa. Sem escolha, vale a primeira etapa cujo nome começa com
            &quot;Processo em andamento&quot;.
          </p>
          <select
            id="juridico-etapa"
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            value={etapa}
            disabled={desabilitado}
            onChange={(e) => setEtapa(e.target.value)}
          >
            <option value="">(automático pelo nome)</option>
            {etapas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.rotulo}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="juridico-etapa-novos">Fila &quot;Novos clientes&quot;</Label>
          <p className="text-xs text-muted-foreground">
            Quem ainda não é cliente vai para esta etapa depois da triagem. Sem escolha, vale a primeira etapa cujo nome
            começa com &quot;Novos clientes&quot;.
          </p>
          <select
            id="juridico-etapa-novos"
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            value={etapaNovos}
            disabled={desabilitado}
            onChange={(e) => setEtapaNovos(e.target.value)}
          >
            <option value="">(automático pelo nome)</option>
            {etapas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.rotulo}
              </option>
            ))}
          </select>
        </div>
      </Card>

      <div>
        <Button type="button" disabled={desabilitado} onClick={salvar}>
          {pendente ? "Salvando…" : "Salvar configuração"}
        </Button>
        {!podeMudar && (
          <p className="mt-2 text-xs text-muted-foreground">Só um administrador pode alterar esta tela.</p>
        )}
      </div>
    </div>
  );
}
