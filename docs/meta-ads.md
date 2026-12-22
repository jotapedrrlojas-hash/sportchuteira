# Meta Ads em Marketing → Tráfego pago

[Visão consolidada](meta-ads.png) · [Uma conta selecionada](meta-ads-conta.png). As duas capturas usam dados fictícios.

## Configuração após aprovação

No banco original, a verificação de leitura não encontrou a 069. A alteração está em `db/migrations/069_meta_ads.sql`. Antes da implantação, confirme que o banco continua na versão esperada. Se alguém tiver instalado uma versão anterior da 069, prepare uma migração incremental antes de seguir. A versão anterior de conta única usava outra chave em `sports.meta_sync`.

Após autorização, aplique a 069 sobre a sequência até 068 antes de disponibilizar a versão nova. Não há criação de banco nem migração automática. A RPC pública continua sendo `sc_trafego`.

Na Vercel, use **sportchuteira → Settings → Environment Variables**. Preserve a conexão existente da loja e o projeto do painel. Configure os valores somente no servidor, no ambiente autorizado.

| Variável | Uso |
| --- | --- |
| `META_ADS_ACCOUNT_IDS` | Lista de IDs, por exemplo `100,act_200,300,400`. Aceita vírgulas, ponto e vírgula ou espaços. Repetições são ignoradas. |
| `META_ADS_ACCOUNT_ID` | Compatibilidade com uma conta. Só é usado se a lista estiver vazia ou ausente. |
| `META_ADS_ACCESS_TOKEN` | Credencial compartilhada com `ads_read`. Cada conta deve conceder acesso à identidade autorizada, inclusive em outro portfólio empresarial. Marque como Sensitive. |
| `META_ADS_ACCESS_TOKEN_200` | Exemplo de credencial opcional e prioritária só para o ID 200. Use o sufixo numérico sem `act_` e marque como Sensitive. A conta deve estar na lista. |
| `META_ADS_GRAPH_VERSION` | Versão da Graph API, com padrão `v27.0`. |

Não use credenciais do Pixel. A integração não requer permissão de gestão. Somente o backend envia as credenciais à Meta, no cabeçalho de requisições GET à [API de Insights](https://developers.facebook.com/docs/marketing-api/insights/).

## Operação manual

1. Com perfil ativo superadmin, store_admin, gerente ou marketing, abra **Marketing → Tráfego pago → Resultados → Meta**.
2. **Atualizar todas** percorre as contas configuradas, mesmo quando uma está filtrada. **Atualizar conta** consulta só o ID daquele cartão. O painel envia uma requisição administrativa por conta. Não há agendamento.
3. A primeira consulta carrega nome, moeda, fuso e status informado pela Meta. Antes disso, a conta aparece pelo ID. O cartão separa última sincronização bem-sucedida e erro da tentativa mais recente. Uma conta pode estar ativa na Meta e ter falhado na importação.
4. Cada importação cobre os últimos 30 dias, incluindo hoje no fuso da conta. O período da tela só filtra a consulta. Todas as páginas devem terminar antes da gravação. A chave é plataforma, conta, ID da campanha e dia. Falhas e páginas vazias preservam o histórico. Em caso de limite, aguarde e repita apenas a conta afetada.

## Leitura dos resultados

- O resumo principal combina BRL e America/Sao_Paulo. Cada outro par de moeda e fuso tem tabela e total próprios. O dia do pedido vinculado usa o fuso do grupo. A receita da loja permanece em BRL. Sem câmbio, CPA, ROAS, lucro e margem ficam indisponíveis para gastos em outras moedas. O filtro individual não desconta todo o custo fixo da loja de uma única conta.
- A loja exige pagamento `paid` e situação aprovada. Compras da Meta vêm somente da ação `purchase`. A atribuição exige `utm_source=meta` e `utm_campaign` com o ID exato. Nomes iguais não vinculam vendas. Uma campanha associada a mais de uma conta, moeda ou fuso no histórico é ambígua mesmo ao filtrar uma conta. Sem vínculo confiável, CPA e ROAS ficam em branco (—). O resumo geral pode incluir receita aprovada sem campanha identificada.
- A importação em BRL substitui na soma apenas gastos manuais com a mesma conta, campanha e data. Um campo comprovadamente diferente afasta a duplicidade. Sobreposições incertas aparecem em revisão, com total incompleto. Lançamentos sem conta não são atribuídos a uma conta específica.
- Ao retirar um ID da lista, a importação não exclui o histórico. Se a lista estiver indisponível, a tela sinaliza o uso dos dados salvos.

## Conferência

Execute `npm ci` e `node --test --test-concurrency=2 tests/trafego-pago.test.mjs tests/meta-ads.test.mjs tests/vercel.test.mjs tests/migracoes-controle.test.mjs tests/marketing.test.mjs tests/admin-http.test.mjs`. Os testes usam PostgreSQL local via PGlite e respostas fictícias.

Após autorização, selecione sete dias completos terminando ontem. No Gerenciador de Anúncios use a mesma conta, moeda, fuso, datas inclusivas, nível campanha, detalhamento diário e **Cliques (todos)**. Compare por dia e ID, depois por grupo compatível. Confira CTR = cliques ÷ impressões, CPC = gasto ÷ cliques e CPM = 1.000 × gasto ÷ impressões. Reimporte e confirme que as linhas não duplicam. Nenhuma conta real foi validada nesta etapa.
