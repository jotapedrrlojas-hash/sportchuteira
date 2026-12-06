# SportsChuteiras — pendências antes de aceitar pedidos reais

Atualizado em 05/12/2026. Nada abaixo foi preenchido com dados inventados: enquanto um campo estiver vazio, a loja oculta o elemento correspondente ou mostra um aviso neutro.

## 1. Configuração (variáveis de ambiente do servidor — ver `.env.example`)

| Item | Variável | Efeito enquanto vazio |
|---|---|---|
| WhatsApp oficial (DDI+DDD+número) | `WHATSAPP_NUMBER` | Botão flutuante não aparece; páginas dizem "canal em configuração" |
| Razão social / nome empresarial | `COMPANY_LEGAL_NAME` | Bloco "Dados empresariais em preenchimento" nas políticas |
| CNPJ (ou CPF aplicável) | `COMPANY_CNPJ` | Idem |
| Endereço comercial/contato | `COMPANY_ADDRESS` | Idem |
| E-mail oficial | `COMPANY_EMAIL` | Contato mostra só o WhatsApp/horário |
| Encarregado de dados (LGPD) | `DPO_EMAIL` | Privacidade orienta usar o canal de atendimento |
| Horário de atendimento | `SUPPORT_HOURS` | Usa "Segunda a sexta, das 9h às 18h" — **confirme ou altere** |
| Prazo de entrega | `DELIVERY_ESTIMATE` | Usa "até 10 dias (frete grátis) ou até 3 dias (frete expresso)" (informado pela operação em 06/12/2026) |
| Redes sociais | `SOCIAL_INSTAGRAM_URL`, `SOCIAL_TIKTOK_URL` | Bloco não aparece no rodapé |
| Meta Pixel / TikTok Pixel / GA4 | `META_PIXEL_ID`, `TIKTOK_PIXEL_ID`, `GA4_MEASUREMENT_ID` | Nenhuma medição e nenhum aviso de cookies |
| Rastrocode (nova chave) | `RASTROCODE_API_KEY` | Envio de pedidos desativado (`not_configured`) |

## 2. Rastrocode

- A chave privada compartilhada anteriormente deve ser **revogada** no painel e substituída por uma nova, guardada só no ambiente do servidor.
- O painel de API (conferido por print em 05/12/2026) lista apenas `POST /api/v1/orders` ("cria um pedido na sua operação"), `GET /api/v1/balance` ("saldo atual de créditos") e um exemplo de `curl` **sem corpo JSON**. Não há documentação de campos no painel — pedir ao suporte da Rastrocode. Falta confirmar: JSON de criação de pedido (campos obrigatórios/opcionais, comprador, endereço, itens, valores em centavos ou reais, identificador), respostas de sucesso/erro, consulta e atualização de pedidos, webhooks e assinatura, limites e idempotência.
- O que já existe (`server/rastrocode.mjs`, migration `012`): cliente HTTPS para `POST /api/v1/orders` com `Authorization: Bearer`, fila com um registro por pedido, só pedidos pagos e confirmados entram, reserva atômica contra envio duplo, nova tentativa apenas em 429/503, `needs_review` em timeout/5xx (o pedido pode ter sido criado — conferir no painel antes de reenviar), nenhum dado pessoal ou chave em logs, e o status do pedido **não** muda para "enviado" pela requisição.
- Verificar a nova chave sem criar pedidos: `node --env-file=.env scripts/rastrocode-verificar-chave.mjs` (consulta o saldo).
- Para ativar: implementar `mapOrder(order)` com os campos exatos da documentação, testar em conta de homologação e chamar `enqueue` + `dispatch` após a confirmação do pagamento.
- O widget de rastreio (`/rastrear-pedido`) já está integrado com o identificador fornecido; a consulta real depende de pedidos cadastrados na Rastrocode.

## 3. Pagamento e checkout

### Paradise (Pix) — `server/paradise.mjs`
- Documentação lida: https://multi.paradisepags.com/documentation (05/12/2026).
- **Bloqueio de segurança:** todos os exemplos da documentação chamam `oferta-processamento.org.ua`, não um domínio da Paradise. Confirme por escrito com o suporte qual é o host oficial da API antes de configurar `PARADISE_API_BASE_URL`. Nunca envie a chave a um host não confirmado.
- A Secret Key foi exposta em conversa em 05/12/2026: **gerar uma nova e revogar a anterior**.
- Pronto e testado com respostas simuladas: criação de cobrança (centavos, CPF/telefone só dígitos, valor conferido na resposta), consulta por ID e por referência, reembolso integral, conversão de horário de Brasília, webhook com token secreto na URL + reconsulta autenticada (o corpo do aviso nunca é usado como prova), integração com `decideVerifiedPixEvent`.
- Não documentado pela Paradise: sandbox, assinatura do webhook, idempotência, limites, se o `id` da consulta é o mesmo `transaction_id` da criação e o fuso de `updated_at`. Confirmar com o suporte e no primeiro teste.
- Falta: ligar ao checkout real (criar pedido no banco, gerar cobrança, página com QR Code, aplicar a decisão, baixa de estoque, disparo de `purchase` e da mensagem de pagamento confirmado) e testar com transação real de baixo valor, já que não há sandbox documentado.


- O checkout real **não está ativo**. A prévia local (porta 3017) simula frete e pedido sem cobrança e está identificada como "Ambiente local · checkout simulado".
- Existem módulos preparados e testados com cenários controlados (Pix Mercado Pago, estados de pagamento, montagem de pedido, Melhor Envio), sem credenciais nem homologação.
- Antes de vender: escolher o provedor, configurar conta recebedora, webhook autenticado, conciliação e testar em sandbox. O evento de medição `purchase` só deve ser disparado na página de pedido **pago**.

## 4. Comunicações (e-mail / WhatsApp)

- Templates e regras de elegibilidade prontos em `server/notifications.mjs` (pagamento confirmado, preparação, envio, rastreio, trânsito, entrega, troca/devolução, suporte, pedido de avaliação 7 dias após a entrega).
- Falta contratar o provedor de e-mail transacional e, se desejado, um provedor oficial de WhatsApp Business API. Sem eles, as mensagens ficam registradas como `skipped / channel_not_configured`.
- Mensagens promocionais exigem consentimento (`marketing_opt_in`) e opção de descadastramento.

## 5. Jurídico e fiscal

- Políticas (privacidade, cookies, termos, trocas, reembolso) estão publicadas como **versão 1, sujeitas a revisão jurídica**, com esse aviso em cada página.
- Validar a política de trocas, os custos de frete de retorno e o prazo operacional.
- Dados para emissão fiscal (se aplicável).

## 6. Área do cliente

- Não há autenticação de clientes. Não foi criada área de conta insegura. O backend já tem consulta de rastreio por titular (`POST /rastreio/consultar`, migration 005) com token Supabase. Recomendado: login por link mágico (Supabase Auth), pedidos consultados por `subject_id` do token, nunca por número sequencial em URL.

## 7. Antes da publicação

- Confirmar procedência/licença das fotos, preços e estoque por SKU.
- Executar as migrations 004–012 no banco de homologação; configurar HTTPS e `TRUST_PROXY_CIDRS`.
- Revisar backups e o ensaio de restauração.
