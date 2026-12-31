# Cartão pela Asaas

Cartão de crédito na página segura da Asaas (Asaas Checkout), à vista ou em até 6x. O Pix não muda. Código: `server/asaas-card.mjs` e `applyAsaasNotice` em `server/loja-checkout.mjs`.

**Situação: pronto para homologar, desligado.** Nada muda na loja enquanto `CARTAO_PROVEDOR` não for `asaas`. Nenhuma chamada real à Asaas foi feita até aqui: os testes usam respostas no formato da documentação oficial.

## 1. Homologação no Sandbox

Use um ambiente com **banco próprio** (loja local ou Preview da Vercel ligado a outro Supabase). Nunca aponte o Sandbox para o banco de produção: pedidos de teste apareceriam no painel como vendas.

**Na Asaas (https://sandbox.asaas.com):**
1. Integrações → Chaves de API → criar a chave. Ela começa com `$aact_hmlg_` e aparece uma vez só.
2. Integrações → Webhooks → Criar Webhook:
   - URL: `https://<endereço do Preview>/webhooks/asaas`. O endereço precisa ser público: com a proteção de Preview da Vercel ligada, a Asaas recebe 401.
   - Versão da API: **v3**. Webhook ativado: **sim**. Fila interrompida: **não**. Tipo de envio: **Sequencial**.
   - Token de autenticação: clique em "Gerar token" ou use um texto aleatório de 32 a 255 caracteres, sem espaços. Guarde: é o `ASAAS_WEBHOOK_TOKEN`.
   - Eventos de checkout: `CHECKOUT_PAID`, `CHECKOUT_CANCELED`, `CHECKOUT_EXPIRED`.
   - Eventos de cobrança: `PAYMENT_AWAITING_RISK_ANALYSIS`, `PAYMENT_APPROVED_BY_RISK_ANALYSIS`, `PAYMENT_REPROVED_BY_RISK_ANALYSIS`, `PAYMENT_CREDIT_CARD_CAPTURE_REFUSED`, `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_REFUNDED`, `PAYMENT_PARTIALLY_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE`, `PAYMENT_AWAITING_CHARGEBACK_REVERSAL`.

**Na Vercel (Settings → Environment Variables, só no ambiente Preview):**

| Variável | Valor |
|---|---|
| `CARTAO_PROVEDOR` | `asaas` |
| `ASAAS_AMBIENTE` | `sandbox` |
| `ASAAS_API_KEY` | a chave `$aact_hmlg_…` |
| `ASAAS_WEBHOOK_TOKEN` | o token do webhook |
| `APP_ORIGIN` | o endereço https do Preview |

Rode `db/migrations/081_cartao_asaas.sql` no banco de teste e faça o Redeploy.

**Na loja local:** as mesmas variáveis no `.env` (chave entre aspas simples, por causa do `$`) e `node --env-file-if-exists=.env scripts/dev-local.mjs`. Sem endereço público não chegam avisos: a aprovação aparece ao voltar à página do pedido, mas recusa, estorno e chargeback só dá para testar com o webhook.

**Roteiro** (cartões de teste: https://docs.asaas.com/docs/testando-pagamento-com-cartão-de-crédito):
- [ ] À vista aprovado: pedido confirmado, **uma** venda no painel, identificada como Asaas / Cartão.
- [ ] 6x aprovado: **uma** venda; a soma das seis parcelas na Asaas é igual ao total do pedido.
- [ ] 6x: o valor mostrado ao cliente na página da Asaas, com todas as parcelas somadas, é igual ao preço à vista.
- [ ] Recusado: a página do pedido mostra o aviso e aceita outro cartão.
- [ ] Cancelar na página da Asaas: volta à loja e o botão abre um novo pagamento.
- [ ] Fechar a página sem pagar: o pedido segue aguardando e depois vence.
- [ ] Reenviar um aviso pelos Logs de Webhooks: nada é contado de novo.
- [ ] Estorno e chargeback simulados: aviso no painel.
- [ ] Os dados do cliente chegam preenchidos na página da Asaas.
- [ ] Pedido com cupom: a Asaas mostra uma linha com o total já com desconto.
- [ ] Pix: igual a antes.

Confira também três pontos que a documentação deixa em aberto: `imageBase64` consta como obrigatório na referência, mas não nos exemplos (a loja não envia); a cobrança criada pelo checkout precisa trazer `checkoutSession`; e o botão da página do pedido abre pelo endereço documentado (`/checkoutSession/show?id=`).

## 2. Ligar em produção (só depois da homologação)

1. Supabase de produção → SQL Editor: rodar `db/migrations/081_cartao_asaas.sql` (reversão: `db/reverter/081_cartao_asaas_down.sql`). As migrações 078, 079 e 081 trocam a mesma função: a 081 já inclui as outras duas e precisa ser a última a rodar.
2. Asaas de produção (https://www.asaas.com): criar a chave (`$aact_prod_`) e o webhook com os mesmos eventos e a URL `https://www.sportschuteiras.com/webhooks/asaas`.
3. Vercel, ambiente Production: `ASAAS_API_KEY`, `ASAAS_AMBIENTE=producao`, `ASAAS_WEBHOOK_TOKEN`. Redeploy. Em Integrações, o painel mostra "Asaas (cartão)" cadastrada, com o cartão ainda no provedor atual.
4. Mudar `CARTAO_PROVEDOR` para `asaas` e fazer outro Redeploy.
5. Fazer uma compra real de valor baixo, conferir no painel e estornar pela Asaas.

**Voltar atrás:** `CARTAO_PROVEDOR=mercadopago` e Redeploy. Mantenha as três `ASAAS_*`: os pedidos abertos, os estornos e as contestações continuam chegando.

## Como funciona

- O checkout leva o total gravado no pedido. Sem desconto, vai um item por produto e o frete; com cupom ou campanha, uma linha só, porque a Asaas não tem campo de desconto.
- A Asaas não tem consulta de checkout. A loja lê as cobranças do checkout (`GET /payments?checkoutSession=`) e o parcelamento (`GET /installments/{id}`) antes de confirmar. No parcelado, só confirma com todas as parcelas aprovadas e a soma igual ao total.
- Cobrança com valor, forma ou pedido diferente nunca confirma: vira "Pagamento em revisão".
- Conta: a leitura usa a chave da loja, então cobranças de outra conta não aparecem.
- Recusa e cancelamento não existem na API: valem pelo aviso com o token certo, e só enquanto ela mostrar que ninguém pagou.
- Sandbox é recusado na loja publicada; a chave de produção é recusada em Preview.
- A loja não anuncia "6x sem juros" com a Asaas. Mostra só "em até 6x" até o item do roteiro ser conferido.
