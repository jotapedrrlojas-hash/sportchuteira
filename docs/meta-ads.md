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
## Prévia isolada do PR 94

Use [o painel no projeto sportchuteira](https://sportchuteira-git-feat-meta-ads-insights-jota-814f.vercel.app/admin#/trafego). O projeto separado admin-web tem endereços fixos da loja e não serve para esta homologação.

Em [Vercel → sportchuteira → Settings → Environment Variables](https://vercel.com/jota-814f/sportchuteira/settings/environment-variables), selecione **Preview** e restrinja cada valor à branch **feat/meta-ads-insights**. Mantenha habilitadas as variáveis de sistema da Vercel. Não marque Production, Development nem todas as branches.

| Nome | Valor |
| --- | --- |
| `PR94_DATABASE_URL` | No [Supabase da homologação](https://supabase.com/dashboard/project/fcgjtxaxvtvriwzgilkb), abra Connect → Transaction pooler. Copie a URI PostgreSQL com usuário postgres.fcgjtxaxvtvriwzgilkb, porta 6543, banco postgres e senha dessa branch codificada para URL, sem parâmetros após o nome do banco. Marque como Sensitive. |
| `PR94_SUPABASE_PUBLISHABLE_KEY` | Chave publicável padrão da mesma branch em Settings → API Keys, com prefixo sb_publishable_. Nunca use service_role ou sb_secret_. |
| `META_ADS_ACCESS_TOKEN` | Token da conta autorizada com ads_read. Marque como Sensitive. |
| `META_ADS_ACCOUNT_ID` | ID numérico da conta, com ou sem act_. |
| `META_ADS_GRAPH_VERSION` | v27.0 (padrão se omitida). |
| `PR94_DATABASE_CA_PEM` | Apenas se a conexão TLS exigir a CA do Supabase, informe o certificado PEM dessa branch. |

A prévia usa a referência fixa fcgjtxaxvtvriwzgilkb. Não substitua DATABASE_URL ou SUPABASE_URL do projeto. A Vercel aplica as variáveis no próximo build da prévia. Selecione apenas o build de feat/meta-ads-insights em Deployments e use Redeploy em Preview. Não promova a produção.

O banco da branch pr94-meta-homologacao recebeu as migrações até 069. Não reaplique a sequência. Crie um usuário de teste confirmado em Authentication → Users nessa branch. Para conceder o perfil mínimo, use o UID dele no SQL Editor da mesma branch, conferindo antes a referência do projeto.

```sql
insert into sports.admins(subject_id, role)
select id, 'marketing' from auth.users where id = '<UID_DO_TESTE>'::uuid and email_confirmed_at is not null
on conflict (subject_id) do nothing;
```

Abra a prévia, confira a faixa de homologação antes do login e entre com esse usuário. A API da prévia só atende o painel e a sincronização manual da Meta. Confira os sete dias conforme o roteiro acima. Não publique exportações reais no PR. A branch de banco pode gerar cobrança enquanto ativa. Não mescle a branch de homologação no banco principal.
