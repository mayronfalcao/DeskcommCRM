---
impacto: capacidade_nova
secao: adicionado
titulo: Atendimento jurídico — processos por cliente, consulta ao DataJud com trava de acesso e painel Processos
---

Nova tela Configurações › Jurídico & IA (desligada de fábrica) e novo painel Processos. A ficha do contato ganha a aba "Processo Nº": vários processos por cliente, de tribunais diferentes (TJ+UF, TRT1–24, TRF1–6, TRE, superiores, identificados pelo número CNJ ou escolhidos numa lista pesquisável), com partes, polo representado, vínculo provisório ou confirmado, autorização de acesso e segredo de justiça, além da identidade validada e dos telefones autorizados pelo escritório. Ligado o módulo, o agente recebe três ferramentas: `verificar_cliente_juridico`, `consultar_andamento_processual` e `marcar_triagem_juridica`. A trava fica no servidor: sem identidade validada, telefone autorizado, vínculo confirmado e acesso autorizado, o atendimento vai para a equipe sem revelar se há processo. A consulta usa a API pública do DataJud com cache de 12 horas (até 10 movimentações) e não comunica resultado negativo, parcial ou ambíguo, audiência, perícia ou prazo — passa ao advogado com anotação interna. O painel importa e exporta a planilha CSV (sem sobrescrever; nome igual a um contato vira vínculo provisório), mostra pendências, falhas do DataJud e limpa o cache. Migration 9594.
