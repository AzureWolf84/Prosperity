# Prosperity — E2 (núcleo offline + casca visual) — consolidada (inclui E0 e E1)

## Publicar no GitHub Pages
1. Repositório PÚBLICO. Enviar o CONTEÚDO desta pasta na raiz do repositório (index.html na raiz).
2. Settings > Pages > Deploy from a branch > main / (root).
3. Abrir https://SEU-USUARIO.github.io/REPO/ no Android (Chrome) > menu > "Instalar app".
   Todos os caminhos são relativos: funciona em subpasta de Pages.

## O que a E2 faz
- Abre sem internet depois da 1ª visita (service worker com pré-cache; atualização só com aceite).
- Dados locais em IndexedDB + fila de envio coalescida (pronta para o Supabase na E3).
- Nav inferior com "+" central, temas claro/escuro, Modo leve (auto/ligado/desligado), ocultar valores,
  fundo por tema trocável neste aparelho, splash Lottie só enquanto carrega.
- Ainda NÃO há: login, contas, lançamentos (E3), nuvem/sincronização (E3+), cartões/dívidas (E4).
- Modo atual: local. Nada sai do aparelho.

## Verificação feita (Chromium headless)
34 testes: rotas, nav, folha, banco (gravar/fila/exclusão lógica/última escrita vence/ack), persistência,
temas, Modo leve, ocultar valores, fundo, service worker, ABRIR/NAVEGAR/GRAVAR OFFLINE, reduce-motion, 0 erros de console.
Não testado: aparelho Android real, instalação do PWA, vibração.
