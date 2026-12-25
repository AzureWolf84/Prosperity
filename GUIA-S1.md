# Prosperity 2.0 — Etapa S1: contas a pagar

Substitui as etapas E1 a E8. O app cuida só de contas a pagar, a vencer, vencidas e do fluxo de pagamentos.

## Telas
- **Contas:** vencidas, vencem hoje e a vencer (7, 30, 90 dias ou todas). O círculo paga na data de hoje; tocar no nome abre detalhe, pagamento com outro valor/data, edição e exclusão.
- **Fluxo:** por mês, previsto = pago + em aberto (pelo vencimento); "Pagamentos feitos no mês" soma pela data do pagamento.
- **Ajustes:** conta e família, PIN, tema, fundo, backup, instalação.

## Regras
- Repetição: única, mensal (mantém 12 meses à frente) ou parcelada (2 a 480, começando em qualquer parcela). Dia 31 vira o último dia nos meses curtos.
- "O valor varia": o app pede o valor ao pagar.
- Editar/excluir "esta e as próximas" nunca altera contas já pagas.
- Dois aparelhos: campos diferentes da mesma conta são somados (um paga, outro edita). Mesmo campo nos dois: vale a edição mais recente, pelo relógio do aparelho.
- "Esqueci o PIN" apaga os dados do aparelho e sai da conta.

## Grupos
- Seletor no topo de Contas e Fluxo. Cada grupo tem contas, totais e fluxo próprios; nada é somado entre grupos.
- Número no seletor: contas vencidas no outro grupo. Criar pelo "+", editar em Ajustes. Grupo com contas não pode ser excluído.
- Todos os membros da família veem todos os grupos.

## Comprovantes
- Até 5 por conta paga, imagem ou PDF (até 5 MB). Fotos são reduzidas (1800 px) e perdem a localização GPS.
- Com a conta da família, vão para um bucket privado (`prosperity-receipts`), uma pasta por família. No outro celular, o arquivo é baixado ao abrir.
- Excluído: some na hora; o arquivo é apagado do servidor na primeira sincronização após 24 h (margem para desfazer).

## Publicação
1. Aplicar `003_bills.sql` no Supabase (cria `bill_groups`, `bills`, `bill_receipts` e o bucket privado; não altera as tabelas antigas).
2. Só depois, publicar os arquivos. Remover do repositório: calc.js, confetti.js, health.js, io.js, forms2.js, forms3.js, forms4.js.

Ao abrir a versão nova, os dados locais da versão anterior são apagados do aparelho.
