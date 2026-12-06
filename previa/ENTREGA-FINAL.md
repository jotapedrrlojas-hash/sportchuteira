# Entrega para validação local

## Atualização de design (revisão visual)

O sistema visual foi refeito: a folha de estilo da prévia (`previa/store-redesign.css`) foi substituída por `server/assets/store.css`, compartilhada com a vitrine publicada, e o cabeçalho, rodapé, cards e guia passaram a vir de `server/store-markup.mjs`. Paleta, componentes e limites estão descritos no README, seção "Identidade visual da loja". Os textos deste documento sobre telas específicas continuam válidos para o comportamento; a apresentação descrita nos itens abaixo é anterior a essa revisão.

## Versão

A aplicação ativa é a prévia Windows em http://127.0.0.1:3002/. O painel usa /admin. Para iniciar com a porta livre, execute `node previa-ceps.mjs` nesta pasta. A prévia utiliza os ativos locais e as dependências do projeto Sports Chuteiras deste computador. As credenciais de produção não são necessárias. A pasta ativa não é um checkout Git. Snapshot dos fontes anteriores em C:\Users\Asus\AppData\Local\Temp\sports-pre-design-7ae4d136-c7a7-4f66-908d-5a0ae1932fa3.

## Implementado e testado

- Home com tokens do pacote, banner editorial com a foto recortada da F50 e configuração persistente do painel. A edição preserva o vínculo entre imagem e produto. Grade responsiva, filtros por URL e remoção individual dos filtros de texto, marca, tamanho, categoria e piso.
- Ficha com foto original ampliável, relacionados e estimativa local por CEP antes da sacola. Cenários de São Paulo e Rio de Janeiro. Valores e prazos são de teste.
- Sacola com incremento, redução, atualização, troca de numeração, remoção e página independente do drawer. Checkout com resumo de produtos e total recalculado pelo servidor. Página Pix privada informa a indisponibilidade de cobrança. Acompanhamento de teste conserva os itens do pedido.
- Implementação nos arquivos storefront-redesign.mjs, store-redesign.css, carrinho-ceps.mjs, finalizacao-ceps.mjs, admin-local.mjs, hero-cutout.webp e redesign.test.mjs. Ajuste da configuração local do banner quando correspondente ao padrão anterior.
- 8 testes passaram com `node --test redesign.test.mjs checkout-ceps.test.mjs catalogo-auditoria.test.mjs`. Conferência de 371 fichas e fotos locais, filtros, tamanho 36, carrinho, confirmação idempotente e acompanhamento. Os dois perfis administrativos passaram no script testar-perfis-local.mjs da pasta de trabalho.
- Verificação adicional por HTTP com sessão descartável: incremento/redução, troca de 36 para 39, CEP RJ, relacionados, link da foto e redirecionamento da página Pix sem sessão.
- O navegador percorreu a compra de teste em 390 e 1440 px, até confirmação, Pix indisponível e acompanhamento. A checagem de largura da home, catálogo, produto e login incluiu 360, 390, 768, 1024 e 1440 px. Capturas em C:\Users\Asus\Downloads\atualizacao-previa-sports-chuteiras\capturas-pacote-final.
- Primeira revisão visual identificou corte lateral na foto do banner mobile. O ajuste removeu a proporção herdada e a recaptura confirmou a foto inteira. Uma execução concorrente das suítes do painel e da home disputou o título temporário do banner. A repetição após a restauração passou. Execute essas suítes em sequência.

## Validação da prévia 3002 — 4 de dezembro de 2026

- Na [home](http://127.0.0.1:3002/), digitar “predator” na busca do cabeçalho oferece sugestões do catálogo a partir do segundo caractere. A [busca por Predator](http://127.0.0.1:3002/catalogo?q=predator) retornou 11 produtos. O [filtro azul](http://127.0.0.1:3002/catalogo?cor=azul) retornou 111 produtos na conferência final. No navegador também foi testada a combinação Campo, tamanho 36 e azul.
- Nos [pedidos do painel](http://127.0.0.1:3002/admin/pedidos), ambos os perfis consultaram um pedido de teste pela referência e abriram os itens, a numeração, o frete, o total e o histórico. O administrador da loja registrou a separação e recebeu acesso restrito ao tentar abrir Integrações. O superadmin registrou o envio e abriu Integrações. O acompanhamento do comprador refletiu o envio. O fluxo foi executado em ambos os tamanhos de tela. Sem sessão, o painel redirecionou ao login.
- Os dois perfis passaram também nos testes de edição da vitrine, conflito entre edições e logout. As oito verificações automatizadas de catálogo e checkout passaram. O ensaio de restauração comparou integralmente as tabelas de pedidos e eventos da cópia SQLite e verificou sua integridade.
- No Edge, foram verificados ativação e revogação da medição local, contagem de visualização da ficha, idioma, título principal e presença de atributos alt em quatro rotas. Em uma amostra da home em loopback, LCP/CLS foram 72 ms/0 a 390 px e 68 ms/0,000072 a 1440 px. INP e métricas de usuários reais continuam sem medição.

| Captura da sessão de teste | Desktop · 1440 px | Mobile · 390 px |
|---|---|---|
| Catálogo filtrado | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/desktop-catalogo.png) | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/mobile-catalogo.png) |
| Pedido — administrador da loja | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/desktop-store_admin-pedido.png) | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/mobile-store_admin-pedido.png) |
| Pedido — superadmin | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/desktop-superadmin-pedido.png) | [Abrir captura](../Downloads/atualizacao-previa-sports-chuteiras/capturas-pedidos-locais/mobile-superadmin-pedido.png) |

## Implementado sem validação externa

O candidato separado em C:\Users\Asus\sports-chuteiras-candidato-tecnico\projeto contém módulos de cotação Melhor Envio, Pix Mercado Pago, montagem do pedido, estados de pagamento, rastreamento e importação de rascunhos. Seus 57 testes locais passaram com `node --test` nessa pasta. A suíte usa cenários controlados. Ela não comprova que esses módulos estão conectados ao fluxo da porta 3002.

## Endereço, revisão e estoque na porta 3002 — 4 de dezembro de 2026

O checkout convidado aceita endereço fictício para os dois CEPs de teste. Após escolher a modalidade, informe rua, número ou S/N, complemento opcional, bairro, cidade e UF. O servidor valida os campos e vincula a revisão à cotação. A revisão mostra endereço, itens, tamanho, modalidade, prazo, frete e total. A confirmação exige a revisão vigente. O endereço fica no pedido de teste local e no detalhe administrativo autenticado. A etapa Pix continua sem emissão de cobrança.

Em [Catálogo e estoque](http://127.0.0.1:3002/admin/catalogo), os dois perfis podem buscar entre os 371 produtos e editar nome e cor de um produto existente. Cada combinação de produto e tamanho BR tem saldo local próprio. Vazio representa o modo anterior sem limite numérico, zero esgota a numeração. A ficha e o carrinho consultam esse saldo. A baixa e a gravação do pedido usam a mesma transação SQLite. Alterações concorrentes no painel exigem releitura. Os identificadores locais são derivados do slug e do tamanho. Não houve importação de SKU comercial nem alteração de preço.

### Testes executados

- Oito testes locais aprovados nas suítes checkout-ceps, redesign e catalogo-auditoria. Incluem rejeição de endereço incompleto, confirmação sem revisão, fluxo com endereço válido e repetição de confirmação.
- Em sessões Edge a 1440 e 390 px, percorremos a compra com tamanho 36, endereço fictício, revisão, confirmação, Pix indisponível e acompanhamento. Nos dois tamanhos, store_admin e superadmin zeraram o saldo BR 32, verificaram o tamanho desabilitado na ficha e restauraram o saldo anterior.
- Ambos os perfis editaram o nome de um produto. A ficha refletiu a mudança, uma edição desatualizada recebeu 409 e o nome original foi restaurado.
- Dois carrinhos distintos disputaram a última unidade BR 46. Uma confirmação passou e a outra recebeu 409. O saldo chegou a zero e outra inclusão foi recusada. O saldo anterior foi restaurado. Os pedidos de teste confirmados permanecem no histórico.

- Endereço — [desktop](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/desktop-endereco.png) · [mobile](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/mobile-endereco.png)
- Revisão — [desktop](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/desktop-checkout.png) · [mobile](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/mobile-checkout.png)
- Administrador da loja — [desktop](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/desktop-store_admin-catalogo.png) · [mobile](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/mobile-store_admin-catalogo.png)
- Superadmin — [desktop](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/desktop-superadmin-catalogo.png) · [mobile](../Downloads/atualizacao-previa-sports-chuteiras/capturas-endereco-estoque/mobile-superadmin-catalogo.png)

## Dependências e trabalho restante

- O lojista deve confirmar procedência e licença das imagens, valores, disponibilidade por SKU, origem da expedição, peso e dimensões, contato e políticas comerciais. A contagem de 371 refere-se à prévia. A contagem atual do Supabase e o inventário consolidado dos lotes continuam sem verificação.
- A importação do candidato aceita `node scripts/catalogo-rascunhos.mjs arquivo.json` para dry-run. A amostra do pacote visual não é um manifesto comercial. Não houve importação ou migração nesta execução. A conferência de um manifesto consolidado está pendente.
- O backend candidato requer APP_ORIGIN, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY e DATABASE_URL. Conforme o ambiente, também usa DATABASE_CA_PEM e PRODUCT_MEDIA_BASE_URL. Definir as credenciais dos provedores somente após escolher conta, recebedor e contrato.
- Falta homologar o endereço com a logística real e integrar Pix, webhook, conciliação, estoque/reserva por SKU, postagem, rastreamento e notificações ponta a ponta. O painel registra pedidos simulados e seus avanços de etapa em SQLite. A operação de pedidos pagos, catálogo e estoque por SKU, convites e MFA de produção permanece pendente.
- Restam localmente o funil completo de analytics, a auditoria integral de acessibilidade e o ensaio de recuperação da aplicação inteira. A revisão das políticas comerciais e a homologação dos serviços reais dependem dos responsáveis externos.
- Antes da liberação, homologar as integrações em sandbox, verificar permissões em ambiente autorizado, validar a recuperação de backup, revisar os dados com o lojista e obter autorização separada para publicação.

## Validação das migrações 004 a 007 na porta 3002 — 04/12/2026

A prévia usa os serviços do candidato técnico instalado ao lado do projeto. A conexão PostgreSQL usa TLS com verificação de certificado e transações remotas somente de leitura. O catálogo comercial está acessível pelo rodapé da vitrine em `/catalogo/publicado`. Os 371 produtos demonstrativos e seus pedidos de teste continuam no fluxo local.

| Contrato | Verificação |
| --- | --- |
| 004 — catálogo e checkout | A visão remota retornou zero variantes. A página retornou HTTP 200 com o estado vazio. A cotação em `POST /checkout/quote` e a simulação recusaram um SKU ausente com HTTP 409. |
| 005 — rastreamento | `POST /rastreio/consultar` exige token de cliente validado pelo Supabase Auth e retornou HTTP 401 sem token. O isolamento por titular e a filtragem de eventos foram testados em banco local. A função remota está sem EXECUTE para a conexão atual. |
| 006 — pedidos | A simulação usa o preço e o saldo de uma variante publicada para montar o pedido em uma transação local e desfazê-la. Em teste com dois pares de R$ 149,00 e frete fictício de R$ 19,90, o total foi R$ 317,90. Repetição e saldo insuficiente também validados. A conexão remota não possui EXECUTE para montagem. |
| 007 — administração | A rota `/admin/catalogo-publicado` exige a permissão local de gestão de catálogo e redirecionou para login sem sessão. A visão administrativa remota exige SELECT para listar os dados. O contrato foi exercitado em banco local. |

Passaram 23 testes do candidato, 8 da prévia e 1 teste novo de integração. O fluxo demonstrativo de revisão, confirmação e acompanhamento passou na 3002. Para validar o caminho positivo remoto, faltam SKU publicado, acesso de leitura administrativa e consulta autorizada com cliente e remessa de homologação. A simulação de pedidos dispensa escrita no Supabase e gateway de pagamento.
