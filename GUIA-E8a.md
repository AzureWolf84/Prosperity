# Prosperity — Etapa 8a: conta, família e nuvem (login e convite)

**Status: código pronto e regressão verde. Teste ao vivo com conta real PENDENTE** (depende do e-mail de teste e da confirmação de que "Confirm email" está desligado no projeto `garagem-familia-rocha`).

## Instalação
Suba todos os arquivos deste zip na raiz do repositório, sem pastas (a pasta `vendor/` faz parte da entrega: ela contém o SDK do Supabase, versão 2.47.10, vendorizado para não depender de CDN). Depois, no app, toque em **Atualizar** (versão `prosperity-e8a-1`).

## O que muda
- **Mais → Conta e família**:
  - entrar, criar conta e recuperar senha (e-mail padrão do Supabase);
  - criar família (o criador vira administrador);
  - entrar com código de convite;
  - o administrador gera o código (8 caracteres, 48 h, substitui o anterior).
- O app continua funcionando sem conta. A nuvem só é carregada quando você abre a tela Conta.
- A chave no navegador é a **publicável** do Supabase, feita para ficar no cliente. A proteção vem do RLS e das RPCs do banco.

## Banco (já aplicado no projeto `garagem-familia-rocha`)
- `001_schema.sql` e `002_import.sql` aplicados como `prosperity_001_schema` e `prosperity_002_import`.
- O `revoke` do 001 foi **restrito aos objetos do Prosperity**. A versão original revogaria permissões de todo o schema `public`, inclusive as da Garagem.
- Os objetos da Garagem (`garages`, `garage_members`, `garage_records`, `create_family_garage`) não foram alterados.

## Correção nesta etapa
- **Placar oscilando entre 72 e 73 com os mesmos dados.** Causa: erro de ponto flutuante (72,4999…) no arredondamento da nota. Agora a nota é arredondada a 6 casas antes do arredondamento final. Verificado em 4 execuções seguidas do teste de saúde.

## Pendências desta etapa
1. Desligar **Confirm email** em Authentication → Providers → Email (link: https://supabase.com/dashboard/project/dhtnoavslucsexzhnsud/auth/providers). Sem isso, o cadastro não entra direto.
2. Teste ao vivo com conta real: cadastro, criar família, gerar convite, entrar com o convite em outro usuário.
3. A **sincronização** (enviar a fila local e receber alterações) ainda não existe: é a E8b. Hoje, entrar na conta **não** move dados para a nuvem.
4. O HTML único **não** tem a tela Conta funcionando: o SDK é carregado de arquivo externo. O teste da nuvem é feito no GitHub Pages.

## Limites de segurança conhecidos
- Proteção contra senha vazada (HaveIBeenPwned): **desligada** no projeto. Configuração do painel, não do código.
- Os dois apps (Garagem e Prosperity) dividem o mesmo banco e os mesmos usuários do Supabase.

## Testes desta entrega
- Regressão: e3 (36), e4 (41), e5 (35), e7 (64), e6 (26, 4 execuções) e testes puros de cálculo.
- Tela Conta: renderiza sem erros de console (login).
- Não testado: autenticação real, RPCs com usuário logado (a sandbox não consegue criar usuário no projeto compartilhado sem sua autorização).

## Opção de instalar o app (adicionada)
- **Android/Chrome/Edge:** cartão "Instalar o Prosperity" em Mais e faixa dispensável no Início; um toque abre o diálogo nativo de instalação.
- **iPhone/iPad:** instrução Compartilhar → Adicionar à Tela de Início (o iOS não permite botão).
- **Já instalado:** mostra "App instalado". Arquivo local (file://) não instala: precisa do endereço https do Pages.
- Service worker `prosperity-e8a-2`: toque em "Atualizar" quando aparecer. Testado com evento sintético (10/10); instalação real em Android não testada aqui.
