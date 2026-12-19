# Prosperity — Etapa 5 (Limites, Metas, Projeção) — modo local

Inclui tudo de E0–E4. Continua 100% local (IndexedDB): sem login/sincronização (depende da decisão do Supabase).

## Publicar
1. Suba TODOS os arquivos do zip para a raiz do repositório (sem pastas), substituindo os existentes. Novo arquivo: `forms3.js`.
2. No celular, toque em "Atualizar" quando aparecer o aviso (service worker `prosperity-e5-1`).
Teste antes: abra `Prosperity-teste.html` (arquivo único; dados só naquele navegador).

## Regras
- **Limite por categoria** (Mais > Limites por categoria): um limite por categoria de despesa; "Avisar em %" (padrão 80) e "Estourou em %" (padrão 100, até 200), ambos editáveis; aviso ≤ estouro. Conta todas as despesas da categoria no mês (inclui fatura de cartão e pagamentos se estiverem nela). Ao salvar uma despesa que leva a categoria ao aviso/estouro, o app avisa na confirmação. Percentual exibido é truncado (99,6% aparece 99%, nunca 100%).
- **Metas** (Mais > Metas): nome, valor, já guardado, prazo opcional. "Guardar X/mês" = restante ÷ meses até o prazo (arredondado para cima, mínimo 1 mês). Aportar/Retirar ajusta o valor guardado, com Desfazer. A meta é acompanhamento: NÃO altera saldo de contas.
- **Projeção do mês** (card no Início e Mais > Projeção do mês), mês corrente:
  despesa prevista = já gasto + (ritmo diário das despesas variáveis × dias restantes) + contas fixas pendentes + parcela de dívida pendente (menor entre parcela e saldo) + faturas ainda não lançadas (estimadas pela última fatura do cartão; cartão sem histórico não é estimado e é sinalizado).
  "Variável" = despesas sem vínculo com cartão, conta fixa ou dívida. Receita: só o já recebido (v1 não prevê receita). Nos 7 primeiros dias, o app sinaliza baixa confiança.
- **Início**: card "Limites em atenção" (até 3 categorias em aviso/estouro) e card de projeção.

## Limitações conhecidas
- Projeção é estimativa linear; gastos concentrados no fim do mês (ou compras grandes pontuais) distorcem o ritmo diário.
- Limites são sempre mensais, sem sobra acumulada entre meses.
- Metas não vinculam conta (campo `account_id` do banco reservado para etapa futura).
