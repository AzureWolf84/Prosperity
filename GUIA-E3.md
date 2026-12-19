# Prosperity — E3 (modo LOCAL) — consolidada (E0+E1+E2+E3)

Publicação: igual ao GUIA-E2.md (repositório público, Pages main/root).

## O que a E3 (local) faz
- Contas: nome, tipo, saldo inicial, "Reserva de emergência", arquivar; excluir só sem lançamentos.
- Categorias (começam vazias; podem ser criadas na hora do lançamento), de despesa e de receita, com cor.
- Lançamentos: despesa, receita, transferência; data (padrão = hoje em Brasília); editar; excluir com Desfazer.
- Saldo por conta = saldo inicial + receitas − despesas ± transferências. Transferência não conta como receita/despesa.
- Resumo mensal com navegação de mês; Início com saldo total, mês e últimos lançamentos.
- Funciona offline; grava na fila de envio (usada quando a nuvem existir).

## NÃO incluído (depende do projeto Supabase)
Login, convite de familiares, sincronização em tempo real e papéis admin/membro. O app segue 100% local;
cada aparelho tem dados próprios até a etapa de nuvem. Backend pronto em 001_schema.sql (E1).

## Verificação
- calc.js: 11 testes unitários (saldos, resumo, categorias, datas).
- Navegador (Chromium): 36 testes de fluxo, incluindo validações, edição, desfazer, arquivar, offline; 0 erros de console.
- Não testado em Android real.
