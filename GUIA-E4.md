# Prosperity — Etapa 4 (Cartões, Contas fixas, Dívidas) — modo local

Inclui tudo das etapas E0–E3. Segue 100% local (IndexedDB): sem login nem sincronização entre aparelhos (depende da decisão do projeto Supabase).

## Publicar no GitHub Pages
1. Envie TODOS os arquivos do zip para a raiz do repositório (não há pastas). Substitua os existentes.
2. Settings > Pages > branch main, pasta /root.
3. No celular, abra o app e toque em "Atualizar" quando o aviso aparecer (service worker `prosperity-e4-1`).

## Teste rápido antes: abra `Prosperity-teste.html` (arquivo único) no navegador. Dados ficam só naquele navegador.

## Regras implementadas
- **Cartão**: só a fatura fechada, como UM lançamento de despesa na data de fechamento, categoria de sistema "Cartão", conta = conta de pagamento do cartão. Uma fatura por cartão/mês (reedição atualiza, não duplica). Fechamento futuro é bloqueado. Vencimento: mesmo mês se dia de vencimento > dia de fechamento, senão mês seguinte (dia limitado ao tamanho do mês).
- **Contas fixas**: somente despesas. Status por mês: Paga (existe lançamento vinculado no mês), Vencida, A vencer. Pagar cria o lançamento; excluí-lo volta a conta para pendente/vencida.
- **Dívidas**: saldo atual = base − pagamentos vinculados (nunca < 0). Editar "saldo devedor atual" recalcula a base (ajuste por juros preserva histórico). Pagamento > saldo é bloqueado; cria despesa na categoria de sistema "Dívidas".
- **Início**: card "Próximos vencimentos" (15 dias + vencidas) com faturas e contas fixas.

## Limitações conhecidas
- Pagamento de conta fixa e de dívida são criados sem categoria de usuário (aparecem "Sem categoria"/"Dívidas").
- Sem login, convite, sync em tempo real e papéis (aguardam decisão do Supabase).
