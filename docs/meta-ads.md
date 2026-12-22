# Meta Ads em Marketing → Tráfego pago

![Prévia local com dados fictícios](meta-ads.png)

## Configuração em homologação

1. Em um banco isolado com a sequência até 068, aplique `db/migrations/069_meta_ads.sql`. Se a versão anterior do PR já estiver nesse banco isolado, reaplique a 069 revisada para adicionar os identificadores manuais. A função interna alimenta a RPC existente `sc_trafego`. A 069 preserva a autorização da RPC e mantém as tabelas novas privadas.
2. Autorize uma conta no aplicativo da Meta com `ads_read`. Configure apenas no serviço da loja, pelo gerenciador de segredos, `META_ADS_ACCESS_TOKEN`, `META_ADS_ACCOUNT_ID` (numérico, com ou sem prefixo act_) e `META_ADS_GRAPH_VERSION` (padrão v27.0). Não use credenciais de Pixel nem inclua o token em URLs, prints ou arquivos.
3. Entre com perfil ativo superadmin, store_admin, gerente ou marketing. Use **Atualizar Meta** e escolha **Meta** em Resultados. O POST interno só faz consultas GET à [API de Insights](https://developers.facebook.com/docs/marketing-api/insights/). Importa os últimos 30 dias incluindo hoje no fuso da conta. O filtro do painel seleciona o período exibido. Não há cron da Meta.
4. Em caso de erro, confira a última tentativa, renove a autorização ou aguarde o limite da API e repita. Uma resposta vazia preserva o histórico. A importação atualiza as linhas retornadas sem excluir as ausentes.

## Conferência por sete dias

- Selecione sete dias completos pelo calendário, terminando ontem. No Gerenciador de Anúncios use a mesma conta, moeda, fuso, datas inclusivas, nível campanha, detalhamento diário e **Cliques (todos)**. Compare cada dia e ID usando o filtro de data, depois os totais do intervalo. Registre diferenças antes de considerar qualquer agendamento.
- Confira CTR = cliques ÷ impressões, CPC = gasto ÷ cliques e CPM = 1.000 × gasto ÷ impressões. Repita a importação e confira se o gasto permanece estável. O dia de mídia segue a conta. Os pedidos seguem o calendário da loja em America/Sao_Paulo. Para validar também a loja, prefira uma conta nesse fuso.
- Compras da Meta usam apenas a ação `purchase`, sem somar subtipos. Na loja, valide uma atribuição já salva com `utm_source=meta` e `utm_campaign` igual ao ID numérico exato da campanha, além do pagamento confirmado dentro da janela de atribuição do pedido. O nome e o ID do anúncio não vinculam a compra. No filtro Meta, a receita aprovada exige pedido aprovado e pagamento com status `paid`, mesmo quando não há vínculo de campanha. Os pedidos aprovados sem confirmação financeira ficam pendentes. CPA e ROAS ficam em branco (—) quando falta vínculo ou o total mistura plataformas com a Meta.
- Os totais da loja usam BRL. Outras moedas ficam separadas. Em Gastos manuais, registre os IDs numéricos da conta e da campanha Meta. A importação em BRL substitui na soma apenas lançamentos com a mesma conta, campanha e data. Uma diferença comprovada em qualquer campo mantém o gasto manual no subtotal. Se faltar identificação e ainda houver possível correspondência, ou se a moeda do mesmo registro divergir, o painel mostra o valor em revisão, marca o total como incompleto e apresenta investimento e lucro parciais. O histórico manual permanece intacto.
- Mantenha a automação desligada até reconciliar os sete dias. Nenhuma conta real foi validada neste PR.

## Testes locais

Execute `npm ci` e depois `node --test tests/meta-ads.test.mjs tests/trafego-pago.test.mjs tests/migracoes-controle.test.mjs tests/admin-http.test.mjs tests/marketing.test.mjs`. Os testes usam respostas fictícias e PostgreSQL local via PGlite.
