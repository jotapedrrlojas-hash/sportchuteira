# Operação Redesign — SportsChuteiras

Branch: `redesign-premium` (a partir de `origin/main`). Nada foi publicado nem enviado ao Supabase.

## Evidências

| Tela | Antes (site publicado) | Depois (código novo, catálogo real local) |
|---|---|---|
| Home desktop | [antes](antes/home-desktop.png) | [depois](depois/home-desktop.png) |
| Home mobile | [antes](antes/home-mobile.png) | [depois](depois/home-mobile.png) |
| Catálogo desktop | [antes](antes/catalogo-desktop.png) | [depois](depois/catalogo-desktop.png) |
| Catálogo mobile | [antes](antes/catalogo-mobile.png) | [depois](depois/catalogo-mobile.png) |
| Produto desktop | [antes](antes/produto-desktop.png) | [depois](depois/produto-desktop.png) · [com avaliações](depois/produto-com-avaliacoes-desktop.png) |
| Produto mobile | [antes](antes/produto-mobile.png) | [depois](depois/produto-mobile.png) |
| Carrinho | [antes](antes/carrinho-desktop.png) | [desktop](depois/carrinho-desktop.png) · [mobile](depois/carrinho-mobile.png) |
| Finalização | — | [depois](depois/finalizacao-desktop.png) |
| Painel: avaliações | — | [depois](depois/painel-avaliacoes.png) |
| Painel: editor da home | — | [depois](depois/painel-home.png) |
| Painel: promoções | — | [depois](depois/painel-promocoes.png) |

As capturas "depois" vêm de `node scripts/dev-local.mjs` (banco PGlite em memória com todas as migrações e os
371 modelos de `catalogo-supabase/`). Avaliações e a campanha visíveis nelas são **exemplos do ambiente local**,
identificados como tal no texto; não existem em produção.

## Para colocar no ar

1. **Rodar `db/migrations/017_vitrine_premium.sql` no SQL Editor do Supabase.** Sem ela a loja continua
   funcionando com a home padrão, sem avaliações e sem promoções agendadas (degradação segura testada).
2. Publicar a branch (deploy da loja e do painel `admin-web`).
3. No painel: *Loja e vitrine → Editor da página inicial* para banners (imagens 1920×900 e 900×1200);
   *Marketing → Promoções e preços* para campanhas; *Avaliações de produtos* para moderação.

## Pendências e limitações

- Fontes: a CSP bloqueia fontes externas; o design usa Inter/Space Grotesk quando instaladas e cai para fontes do
  sistema. Para padronizar, é preciso autorização para baixar e hospedar os arquivos `.woff2` na própria loja.
- Envio de imagens do painel usa o Storage do Supabase (bucket `produtos`, pastas `banners/` e `avaliacoes/`,
  política criada na migração 017). Só pôde ser testado com o Supabase real.
- Testes de `previa/` dependem de um servidor manual na porta 3017 e de `server/assets/rastro-widget.js`, que
  não existe no `main` — já falhavam antes desta branch.
- Não há avaliações reais: a loja mostra convite para avaliar em vez de prova social inventada.
