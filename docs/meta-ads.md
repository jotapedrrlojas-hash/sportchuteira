# Meta Ads em Marketing → Tráfego pago

![Prévia local com dados fictícios](meta-ads.png)

## Configuração na infraestrutura existente

1. Após autorização para produção, confira a sequência até a 068 e aplique `db/migrations/069_meta_ads.sql` no Supabase original da loja antes de publicar o código. A migração mantém a RPC `sc_trafego` e suas permissões. Não há migração automática na inicialização.
2. Use o projeto `sportchuteira` da Vercel. Preserve `DATABASE_URL`, `DATABASE_CA_PEM` (quando configurada), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_ORIGIN`, `ADMIN_PANEL_ORIGIN` e as demais integrações. O painel usa a conexão existente de `admin-web/conexao.js`. Nenhuma credencial da Meta é necessária no projeto do painel.
3. Autorize uma conta no aplicativo da Meta com `ads_read`. Configure apenas no serviço da loja, pelo gerenciador de segredos, `META_ADS_ACCESS_TOKEN`, `META_ADS_ACCOUNT_ID` (numérico, com ou sem prefixo act_) e `META_ADS_GRAPH_VERSION` (padrão v27.0). Não use credenciais de Pixel nem inclua o token em URLs, prints ou arquivos.
4. Entre com perfil ativo superadmin, store_admin, gerente ou marketing. Use **Atualizar Meta** e escolha **Meta** em Resultados. O POST interno só faz consultas GET à [API de Insights](https://developers.facebook.com/docs/marketing-api/insights/). Importa os últimos 30 dias incluindo hoje no fuso da conta. O filtro do painel seleciona o período exibido. Não há cron da Meta.
5. Em caso de erro, confira a última tentativa, renove a autorização ou aguarde o limite da API e repita. Uma resposta vazia preserva o histórico. A importação atualiza as linhas retornadas sem excluir as ausentes.

## Conferência por sete dias

- Selecione sete dias completos pelo calendário, terminando ontem. No Gerenciador de Anúncios use a mesma conta, moeda, fuso, datas inclusivas, nível campanha, detalhamento diário e **Cliques (todos)**. Compare cada dia e ID usando o filtro de data, depois os totais do intervalo. Registre diferenças antes de considerar qualquer agendamento.
- Confira CTR = cliques ÷ impressões, CPC = gasto ÷ cliques e CPM = 1.000 × gasto ÷ impressões. Repita a importação e confira se o gasto permanece estável. O dia de mídia segue a conta. Os pedidos seguem o calendário da loja em America/Sao_Paulo. Para validar também a loja, prefira uma conta nesse fuso.
- Compras da Meta usam apenas a ação `purchase`, sem somar subtipos. Na loja, valide uma atribuição já salva com `utm_source=meta` e `utm_campaign` igual ao ID numérico exato da campanha, além do pagamento confirmado dentro da janela de atribuição do pedido. O nome e o ID do anúncio não vinculam a compra. No filtro Meta, a receita aprovada exige pedido aprovado e pagamento com status `paid`, mesmo quando não há vínculo de campanha. Os pedidos aprovados sem confirmação financeira ficam pendentes. CPA e ROAS ficam em branco (—) quando falta vínculo ou o total mistura plataformas com a Meta.
- Os totais da loja usam BRL. Outras moedas ficam separadas. Em Gastos manuais, registre os IDs numéricos da conta e da campanha Meta. A importação em BRL substitui na soma apenas lançamentos com a mesma conta, campanha e data. Uma diferença comprovada em qualquer campo mantém o gasto manual no subtotal. Se faltar identificação e ainda houver possível correspondência, ou se a moeda do mesmo registro divergir, o painel mostra o valor em revisão, marca o total como incompleto e apresenta investimento e lucro parciais. O histórico manual permanece intacto.
- A sincronização permanece exclusivamente manual. Nenhuma conta real foi validada neste PR.

## Testes locais

Execute `npm ci` e depois `node --test tests/meta-ads.test.mjs tests/trafego-pago.test.mjs tests/migracoes-controle.test.mjs tests/admin-http.test.mjs tests/marketing.test.mjs tests/vercel.test.mjs`. Os testes usam respostas fictícias e PostgreSQL local via PGlite.
