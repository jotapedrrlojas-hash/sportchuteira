# Sports Chuteiras

Base inicial do e-commerce. Não publicada e não habilitada para vendas. Não há catálogo de demonstração, contas padrão ou credenciais no código.

## Verificação local

Com Node.js 22 ou superior:

```sh
npm ci
npm test
```

Os testes aplicam a primeira migration a um PostgreSQL em memória (PGlite). Os dados de teste existem apenas durante a execução. Para aplicar a migration em um PostgreSQL de desenvolvimento, use uma conexão separada do banco de produção:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/001_base.sql
```

## O que já existe

Migration para catálogo, estoque, clientes, pedidos, papéis administrativos, eventos de pagamento e rastreamento. A migration não cria contas, não libera acesso público a tabelas e não conecta provedores. O módulo de permissões do servidor já distingue superadmin e administrador da loja; ainda precisa ser ligado a sessões autenticadas.

## Próximas etapas

1. Conectar o serviço de autenticação e aplicar os papéis no servidor. Iniciar os dois acessos por convite, sem senha padrão.
2. Ligar catálogo, carrinho e checkout com cálculo de preço, frete e estoque pelo servidor.
3. Implementar reserva atômica por pedido, expiração e finalização em transações. Testar concorrência em PostgreSQL com múltiplas conexões.
4. Integrar PIX em ambiente de testes, verificando autenticidade, charge ID e valor. Confirmar pagamento e dar baixa no estoque em uma única transação. Tratar pagamentos tardios sem reabrir pedidos automaticamente após a liberação da reserva.
5. Integrar entrega, notificações e painéis; validar jornadas e permissões antes de produção.

Não colocar dados pessoais, chaves PIX, credenciais de gateway ou dados de clientes reais nos testes ou no repositório.

## Login administrativo em homologação

O aplicativo de login inicial usa Supabase Auth (e-mail e senha), consulta o papel ativo via PostgreSQL e registra logins bem-sucedidos. Nenhuma conta é criada automaticamente.

1. Crie um projeto dedicado. Aplique a migration em um PostgreSQL de homologação.
2. Copie `.env.example` para `.env`. Informe no ambiente privado do servidor a URL HTTPS do projeto, a chave publicável e a conexão PostgreSQL. Para o processo da aplicação, use uma conta de banco com acesso somente de leitura a `sports.admins`, inserção em `sports.admin_audit`, uso da sequência de auditoria e acesso ao esquema. Não use a conta de migração como conta da aplicação.
3. Configure o domínio HTTPS do ambiente em `APP_ORIGIN`; para rodar localmente use `http://localhost:3000`. Execute `npm ci` e `npm start`, e acesse `/admin/login`.
4. Com o ambiente e os fluxos de convite configurados, associe os dois UUIDs das contas criadas no Supabase a `sports.admins`: o da plataforma recebe `superadmin` e o da operação recebe `store_admin`. Não libere cadastro público para administradores. Valide as duas contas antes de disponibilizar o painel.

O login exige nova autenticação quando a sessão vence (até uma hora). A limitação local de tentativas protege uma instância; use limitação compartilhada e configure o proxy de confiança antes de escalar. Recuperação de senha, aceite de convite, MFA e homologação com o provedor real ainda estão pendentes. Não use em produção antes dessas verificações.

## Vitrine e catálogo

Depois da base, aplique `db/migrations/002_catalogo.sql` no mesmo banco. Ela cria duas visões de leitura para o servidor, só com modelos publicados e variações ativas. Para a role de teste `sports_panel_local`, ela concede leitura apenas dessas duas visões; não dá acesso às tabelas de pedidos, clientes ou estoque. Em outro ambiente, conceda acesso a essas visões somente à role do servidor; não exponha o esquema `sports` pela Data API.

A vitrine está em `/`, o catálogo em `/catalogo` e os produtos em `/produto/<slug>`. A capa de cada item e a galeria usam as chaves de imagens aprovadas em `sports.product_images`, com uma base HTTPS opcional via `PRODUCT_MEDIA_BASE_URL`. Não use links privados do Drive nem inclua tokens nessa variável. Sem imagem configurada, a página informa que ela não está disponível.

Cadastre os dados aprovados antes de publicar produtos: categoria, modelo, variação, preço em centavos, estoque e imagens. Rascunhos, produtos agendados e variações desativadas não entram na vitrine. Os exemplos existentes nos testes são descartados quando os testes terminam. A vitrine ainda não possui checkout ativo.

### Estoque sem limite e importação revisada

Com a atualização do catálogo aplicada, execute `db/migrations/003_estoque_ilimitado.sql` no SQL Editor. Ela não muda o estoque dos produtos existentes: somente variações marcadas explicitamente com `unlimited_stock` são consideradas disponíveis sem uma contagem. Antes de implementar o checkout, preserve essa distinção: variações ilimitadas não devem criar reserva nem baixa de unidades fictícias.

A revisão de catálogo entra como JSON, um item por versão visual de produto, com `slug`, `categoria`, `modelo`, `cor`, `revisado: true` e `faixaPreco` (`padrao` ou `especial-confirmado`). A faixa especial exige conferência da versão e da cor; o nome da família não a define. Informe `marca` e `marcaSlug` juntos, se conhecidos. `imagens`, quando preenchido, contém objetos com `chave` e `descricao` para imagens já aprovadas e hospedadas. Não inclua URLs privadas nem fotos ainda não conferidas.

Execute `node scripts/catalogo-rascunhos.mjs arquivo.json` para validar sem gravar. Depois da revisão, use `--importar-rascunhos` com `CATALOG_OPERATOR_DATABASE_URL` fornecida no ambiente privado. O script cria apenas rascunhos, com a grade do 32 ao 46, não sobrescreve cadastros existentes e não se conecta com a credencial restrita do painel.

## Identidade visual da loja

A vitrine, a prévia com carrinho e o painel local compartilham um único sistema visual:

- `server/assets/store.css` reúne os tokens (carvão `#171717`, off-white `#F7F7F5`, laranja `#F26A21`, cinza `#737373`, verde de confirmação `#16834A`), a tipografia, os componentes (botões, campos, cards, selos, modais, alertas, estados vazios, etapas, tabelas) e as faixas responsivas em 640, 860, 900, 1100 e 1200 px.
- `server/store-markup.mjs` concentra o cabeçalho, o rodapé, o card de produto, o guia de modalidades e a moldura de página usados pela vitrine publicada (`server/storefront.mjs`) e pela prévia (`previa/storefront-redesign.mjs`). Mudar um componente nesse arquivo atualiza as duas superfícies.
- O laranja é reservado a ações e ao produto em destaque; o verde aparece só em confirmações e estados positivos. Títulos usam uma família display pesada do próprio sistema (`Arial Black`/`Segoe UI Black`) com fallback para `system-ui`, sem fontes externas — a CSP não permite requisições a terceiros.
- Fotos de produto ficam sobre área branca com `object-fit: contain`, sem *blend modes*, para manter o mesmo enquadramento em qualquer navegador e com qualquer origem de imagem.

Acessibilidade e desempenho: link "pular para o conteúdo", foco visível em todos os controles, rótulos em campos de busca e CEP, `aria-current` nas etapas do checkout e na navegação ativa, imagens com `loading="lazy"` (exceto a principal) e `alt` vindo do cadastro, apenas CSS e um único JS de 3 KB na prévia (a vitrine publicada não usa JavaScript).

## Prévia local com carrinho e checkout

`node previa/previa-ceps.mjs` sobe a prévia em `http://127.0.0.1:3017` com as fotos aprovadas em `catalogo-previa/` e um catálogo em memória. Ela reproduz a vitrine com carrinho, drawer lateral, cálculo de frete por cenário e checkout em três etapas. Os testes de `previa/*.test.mjs` exigem esse processo no ar.

Tudo o que é simulação continua declarado na tela: frete por dois CEPs de exemplo, pagamento sem cobrança, pedido de teste com código fictício e acompanhamento ilustrativo. Nenhum dado é enviado a transportadora ou gateway.

## Limitações conhecidas

- A vitrine publicada ainda não tem carrinho, frete ou pagamento: `CHECKOUT_QUOTE_ENABLED` cota valores pelo servidor, mas não cria pedido nem cobra. O aviso "Compras online ainda não estão abertas" permanece na página de produto.
- Produtos relacionados e cálculo de frete na página de produto existem apenas na prévia; o repositório do catálogo não expõe consulta de relacionados.
- Não há avaliações, contagem de compradores, estoque escasso nem selos de segurança cadastrados. A interface não inventa esses dados.
- O rodapé e o guia usam apenas páginas que existem. Políticas de troca e devolução precisam de texto comercial aprovado antes de virarem páginas.
