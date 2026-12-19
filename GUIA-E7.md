# Prosperity — Etapa 7: segurança e dados (modo local)

Inclui tudo das etapas 1–6. Suba **todos os arquivos deste zip na raiz do repositório** (sem pastas) e aguarde o GitHub Pages publicar. No celular, abra o app e toque em **Atualizar** quando o aviso aparecer (versão `prosperity-e7-1`).

## O que há de novo
**Mais → Segurança**
- Bloqueio por PIN de 4 a 6 dígitos. PINs fracos (todos iguais, sequências) são recusados.
- Carência configurável (Já / 1 / 5 / 15 min): ao voltar ao app dentro da carência, abre sem PIN; fora dela, pede PIN. Ao ir para segundo plano a tela é coberta.
- 5 erros seguidos → espera de 30 s, dobrando a cada novo erro (máx. 15 min). A espera sobrevive a fechar o app.
- Biometria (impressão digital/rosto) via WebAuthn do aparelho, como atalho do PIN.
- "Esqueci o PIN": exige digitar APAGAR e **apaga todos os dados deste aparelho**. No modo local não há como recuperar.

**Mais → Histórico de alterações** — quem/quando/o que mudou (valor antigo → novo), filtros Lançamentos/Cadastros, e **Desfazer** para importações. Guarda as últimas 2.000 ações.

**Mais → Dados**
- Exportar lançamentos em CSV (UTF-8 com BOM, separador ";", decimal com vírgula; proteção contra injeção de fórmulas em planilhas).
- Relatório mensal em PDF (gerado no próprio aparelho, sem bibliotecas externas).
- Backup completo em JSON e restauração (mescla por ID; restaurar duas vezes não duplica).
- Importar extrato CSV ou OFX, com prévia, escolha de conta, detecção de colunas, windows-1252 e desfazer.

## Limites que você precisa conhecer (confiança alta)
1. **O PIN é uma trava de interface, não criptografia.** Os dados continuam legíveis no armazenamento do navegador por quem tiver acesso físico e técnico ao aparelho. Mantenha o bloqueio de tela do Android ativo.
2. O PIN fica como hash PBKDF2-SHA256 (150 000 iterações, sal aleatório). Nunca em texto puro.
3. Duplicatas: a importação deduplica por ID do banco (OFX: conta+FITID) ou por hash+linha (CSV). **Não** detecta o mesmo gasto vindo de um CSV e depois de um OFX. Itens removidos ou desfeitos contam como "já tratados" e não voltam na reimportação.
4. OFX: usa só a parte data da data/hora. Limite de 10 MB e 5 000 linhas por CSV.
5. Nada é enviado a servidor algum. Cada aparelho tem seus próprios dados.

## SQL (só quando a nuvem for ativada)
`002_import.sql` — roda **depois** do `001_schema.sql`; é idempotente. Adiciona `entries.external_id` com índice único parcial `(family_id, external_id)`. Não precisa ser aplicado agora.

## Metodologia de teste
64 testes de navegador (migração IndexedDB v1→v2, histórico, exportações, importação OFX/CSV, restauração, PIN, atraso progressivo, biometria com autenticador virtual, esqueci o PIN) + testes puros de CSV/OFX/PDF/PIN fraco + regressão das etapas 3–6 (138 testes) + HTML único (16). Não testado: aparelho Android real, instalação do PWA, biometria real.
