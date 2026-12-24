# Mercado Pago: revisão da integração (24/12/2026)

Checkout Transparente, Orders API. Tudo foi testado com credenciais de teste: nenhuma cobrança real,
nenhuma mudança em credenciais, na conta ou no banco de produção.

## Resultado por requisito

| Requisito | Situação | Evidência |
|---|---|---|
| Identificador do dispositivo (+11) | Aprovado em teste | Avaliação oficial: completo |
| Notificações (+8) | Não comprovado na avaliação | O endpoint funciona; pedidos de teste não geram avisos |
| Data de registro do pagador (+2) | Aprovado em teste | Avaliação oficial: completo |
| SDK do backend (+5) | Pendente por decisão | Sem ganho funcional hoje |
| 3DS com `on_fraud_risk` | Aprovado em teste | Fluxo completo em navegador real |
| Motivo da análise dos R$ 17 | Não comprovado | A API não informa o motivo |

Avaliação oficial (24/12, order ORDTST01MAKCDJXHVQK12W75E28394QN): **87 pontos, mínimo 73**.

## 1. Device ID

**Causa:** o `security.js` cria um identificador de 231 caracteres (`armor.<hex>.<hex>`), e a loja só aceitava até 128. O valor era
descartado em todas as compras desde o PR 101. O teste automático usava um valor de 64 caracteres e escondia o erro.

**Correção:** limite de 512; o envio espera até 3 s pelo script; o log registra só `checkout.cartao.device_id presente|ausente`.

**Prova:** Edge real, no endereço da loja atendido por um servidor local, com a CSP e o nonce de produção. Computador (1278 px) e
tela de celular emulada (390 px): identificador criado em menos de 0,5 s e `X-meli-session-id` com 231 caracteres aceito em
`POST /v1/orders`. Não testado em um celular físico nem no navegador interno do TikTok/Instagram.

## 2. Webhooks

- Histórico de produção no Mercado Pago: 71 avisos, 70 com 200 e um 401 (20/12, 10:16). O tópico `order` chega (67 avisos).
- Produção responde 401 a aviso sem assinatura: a chave secreta está ativa.
- Não há como ler por aqui a URL cadastrada; confira no painel do Mercado Pago.
- 429: limite de 300 por minuto por IP. Não há 429 nem 500 no histórico.
- Pedidos de teste desta aplicação não geraram nenhum aviso no histórico. Hipótese para o item continuar pendente: falta a URL no
  modo Teste.

Mudanças: o log separa `processado`, `sem_mudanca`, `ignorado`, `rejeitado` e `erro`; um id que não existe na API é conferido duas
vezes e responde 200 (antes, 500 e reenvios sem fim); a assinatura vale por 24 h em vez de 10 min, para não recusar reenvios.
A assinatura HMAC continua obrigatória, e o valor e o vínculo com o pedido continuam sendo conferidos na order relida.

**Prova:** desafio aprovado com a página da loja fechada; o aviso assinado confirmou o pedido, e o segundo aviso não mudou nada.
O aviso foi assinado localmente: o simulador oficial recusou a mudança de status desses pedidos.

## 3. Compra de R$ 17 e 3DS

`in_review` / `pending_review_manual` é, na documentação, "aguardando revisão manual": nem aprovada, nem recusada. A resposta não traz
o motivo da análise. `validation=never` é o valor padrão quando o 3DS não é enviado; não é erro. O Device ID estava faltando nessa
compra e pode ter pesado, mas isso não está provado. Foi uma compra real feita pelo próprio lojista, não um teste.

**3DS:** só no cartão, sempre `on_fraud_risk` + `liability_shift=required`. O Pix não muda.

| Situação | Resultado testado |
|---|---|
| Sem desafio (APRO-AUTH) | Aprovado direto, checkout igual ao de hoje |
| Desafio confirmado (APRO-CHOK) | Tela do banco na página do pedido; pago após releitura no servidor |
| Banco nega (OTHE-CHNO) | Volta ao formulário com o motivo; pode tentar outro cartão |
| Cliente cancela | Order cancelada no Mercado Pago; volta ao formulário |
| Página recarregada | O desafio reaparece |
| Vencido (40 min) | Testado só com simulação |

Para desligar: `MERCADOPAGO_3DS=desligado` na Vercel e novo deploy. A tela de um banco real ainda não foi testada.

## 4. Recomendações

- **Data de cadastro:** é a do primeiro pedido anterior com o mesmo e-mail. Na primeira compra de um visitante, não é enviada.
  Quando existir a Minha Conta, trocar pela data da conta.
- **SDK do backend:** não migrar agora. O cliente atual já tem idempotência, nova tentativa segura, assinatura e testes. Os 5 pontos
  não compensam o risco de trocar um pagamento que funciona.
