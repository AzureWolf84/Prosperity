# Prosperity — Etapa 8b: sincronização entre aparelhos

**Saída do modo local:** ao entrar numa família, o app passa a gravar os dados no servidor (Supabase) e a recebê-los de volta. Sem conta, nada muda: o app segue 100% local e o SDK nem é carregado.

## O que foi feito
- `sync.js`: envio da fila local, leitura incremental por cursor `seq`, tempo real, quarentena de erros, indicador de status.
- **Primeira entrada com dados locais:** o app pergunta. "Enviar meus dados para a família" ou "Descartar os daqui e baixar os da família" (exige um segundo toque). Sem dados locais, liga sozinho.
- **Envio:** ordem das dependências (contas e categorias antes de lançamentos), inserções em lote (100), reenvio idempotente, uma linha recusada não trava as demais.
- **Leitura:** primeiro lê, depois envia. Cursor por tabela com sobreposição de 300 (o `seq` é atribuído antes do commit do servidor; a releitura é idempotente).
- **Conflito:** vence a edição mais recente (`updated_at`). Edição offline mais antiga que a do servidor é descartada; mais nova, é enviada.
- **Tempo real:** eventos do Postgres disparam uma leitura (400 ms). Sem tempo real, sondagem a cada 60 s com a tela visível, mais leitura ao voltar a rede e ao reabrir o app.
- **Indicador** no cabeçalho (ponto) e painel em Mais → Conta e família: status, pendentes, recusadas, "Sincronizar agora", "Reenviar recusadas", "Baixar tudo de novo".
- **Exclusão** continua lógica (`deleted_at`) e propaga entre aparelhos.
- **Outra família:** se o aparelho guarda dados de outra família, a sincronização é bloqueada com aviso.

## Limites conhecidos (confiança alta)
- **Relógio:** a comparação "mais recente vence" usa o relógio do aparelho contra o do servidor. Aparelho com hora errada em minutos pode perder ou ganhar conflitos indevidamente.
- **Linhas recusadas** (ex.: dois limites para a mesma categoria) ficam em quarentena e aparecem no painel; o mesmo conteúdo não é reenviado em loop.
- **Parâmetros da nota de saúde** ainda são locais (E9 os leva para `family_settings`).
- **Histórico:** o histórico da tela continua local; o `audit_log` do servidor já grava tudo, mas ainda não é exibido (E9).
- **Push (E8c)** não incluído.
- Sair da conta mantém os dados no aparelho, mas para de sincronizar.

## Testes
Servidor simulado (PostgREST, RLS, gatilhos, chaves estrangeiras) com o SDK real: 35/35. Cobre envio inicial, aparelho novo, edição cruzada, exclusão, offline com dependências, conflitos nos dois sentidos, quarentena, sessão expirada, descarte, outra família e tempo real.
**Não testado:** servidor real (a rede do ambiente de desenvolvimento não alcança o Supabase) e aparelho Android real.
