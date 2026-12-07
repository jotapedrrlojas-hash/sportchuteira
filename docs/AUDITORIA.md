# Auditoria técnica e funcional — SportsChuteiras

Data: 06/12/2026. Feita sobre o repositório `sportchuteira` (branch `main`) e sobre a loja publicada em https://www.sportschuteiras.com.

> **Situação após as fases (06/12/2026, fim do dia):** itens 1, 4 e 6 das melhorias prioritárias foram entregues (rastreio honesto, página do produto, cupons), além de fotos reduzidas com cache (seção 6) e o bloco de pendências na visão geral do painel. Itens 2, 3, 5 e 7 seguem em aberto. Detalhes em `docs/RELATORIO-FINAL.md`; o que depende do dono em `docs/PENDENCIAS.md`. O texto abaixo é o retrato do início do dia.

## 1. Arquitetura encontrada
- **Loja**: Node.js (≥ 22) + Express 5, módulos ESM (`.mjs`), HTML renderizado no servidor (sem framework de front-end). Entrada em `api/index.mjs` (função serverless da Vercel, região `pdx1`, junto do banco Supabase em us-west-2) e `server/start.mjs` (servidor local).
- **Banco**: Supabase Postgres, esquema `sports` (migrações em `db/migrations/001…013`), acesso via `pg` pelo pooler de transação com certificado verificado (`DATABASE_CA_PEM`).
- **Imagens**: Supabase Storage, bucket público `produtos` (`PRODUCT_MEDIA_BASE_URL`).
- **Painel**: `admin-web/` — site estático (segundo projeto Vercel, `www.sportschuteiras.org/admin`) usando supabase-js e funções RPC com papéis (`sc_painel`, `sc_relatorio`, `sc_operacao`, `sc_vitrine`). Há também `/admin` no servidor da loja (login Supabase Auth, integrações).
- **Testes**: `node:test` com PGlite (Postgres em memória) — 92 testes.
- **Decisão**: o pedido menciona Next.js/TypeScript, mas a regra 5 proíbe trocar o framework por preferência. A loja continua em Express (renderização no servidor, pouco JavaScript no navegador, rápida e já funcionando).

## 2. Tecnologias e dependências
express 5.3, express-rate-limit 8.7, pg 8.23, @supabase/supabase-js 2.120, qrcode 1.5 (QR do Pix), @electric-sql/pglite (só testes). Integrações: OmegaPay (Pix ≤ R$ 200), Paradise (Pix > R$ 200), Rastrocode (widget de rastreio), ViaCEP (consulta pelo servidor). Preparados sem credenciais: GA4, Meta Pixel, TikTok (só carregam com consentimento), Mercado Pago Pix e Melhor Envio (módulos com testes, não ligados).

## 3. Banco de dados (esquema `sports`)
Catálogo: `categories`, `brands`, `products`, `product_images`, `variants`, `inventory` (+ views `catalog_items`, `catalog_images`, `checkout_catalog`, `admin_catalog_products`).
Pedidos: `orders`, `order_items`, `order_private_details` (dados do comprador, sem CPF), `order_history`, `order_assembly_requests` (idempotência), `stock_reservations`, `stock_movements`.
Pagamentos: `payments` (provedor, id da cobrança, Pix copia e cola/QR), `payment_events` (idempotência por evento).
Entrega: `shipments`, `tracking_events`, `shipping_dispatches`, `notification_outbox`.
Administração: `admins`, `admin_audit` (log de auditoria), `customers`.
Nenhuma migração destrutiva foi executada nesta auditoria.

## 4. Funcionalidades — situação
| Área | Situação |
|---|---|
| Home, catálogo (busca, filtros combinados, ordenação, paginação no servidor), produto | Funciona (361 produtos publicados) |
| Carrinho (cookie), finalização, pedido idempotente, frete grátis/expresso | Funciona |
| Pix OmegaPay (pedidos até R$ 200) | Funciona — QR gerado em produção; confirmação automática a validar com pagamento real |
| Pix Paradise (acima de R$ 200) | **Quebrado** — a Paradise responde HTTP 400; aguarda suporte deles |
| Página pública de rastreio | Substituída em 06/12 por rastreio próprio (número + e-mail), só com dados registrados; widget da Rastrocode removido — ver abaixo |
| Envio automático do pedido à Rastrocode | Não ligado — falta contrato da API e chave nova |
| Painel (pedidos, produtos, estoque, financeiro, clientes, campanhas, chamados, auditoria, usuários) | Funciona |
| E-mails e WhatsApp automáticos | Não configurados (sem provedor/credenciais) |
| Páginas institucionais | Publicadas; faltam CNPJ, razão social, endereço e contato oficial |

### Achado crítico: o widget da Rastrocode fabrica o rastreio
Por que falha hoje: o script do widget (`app.rastrocode.site/widget/<id>.js`) chama a API por `http://` (bloqueado numa página https) e, mesmo por https, a API não libera o domínio da loja (CORS).
O mais grave, lido no próprio código do widget: a linha do tempo **não vem da transportadora**. Ela é montada no navegador a partir da data do pedido e de um prazo configurado:
- horários gerados por função pseudoaleatória (`gerarHorario`) a partir do código;
- eventos como "Objeto postado", "Em trânsito", "Saiu para entrega", "Tentativa de entrega" e "Entregue" aparecem conforme o tempo passa (`shouldShowMovement`), não por leitura real;
- parâmetros como `delivery_outcome` e `numero_tentativas` definem o desfecho com antecedência.
Mostrar isso ao cliente como rastreio seria informação enganosa (art. 37 do CDC) e viola a regra do projeto de não inventar movimentações. Os contornos técnicos que fariam o widget voltar a funcionar foram **desfeitos**. O widget também insere dados sem escapar HTML (risco de XSS).
Caminho honesto (já previsto no repositório: `server/order-tracking.mjs` + migração 005): mostrar só o status real do pedido (recebido, pago, em preparação, enviado — do `order_history`), a transportadora e o código cadastrados no painel, o link oficial de rastreio da transportadora e, quando existirem, eventos marcados como vindos da transportadora (`carrier_public_status`).

## 5. Segurança
Pontos fortes: segredos só no servidor; CSP restritiva por página; formulários exigem a mesma origem; preços e totais recalculados no servidor; webhooks com token na URL **e** reconsulta autenticada ao gateway (o corpo nunca é prova); idempotência de pedido e de evento; CPF não é gravado; painel com papéis e log de auditoria.
Pendências: (1) a chave da Paradise colada no chat e a chave antiga da Rastrocode devem ser revogadas; (2) limites de tentativas ficam na memória de cada instância serverless (mais fracos na Vercel); (3) recriar SPF/DMARC do domínio; (4) aplicar `db/checkout-supabase.sql` e futuras migrações sempre com backup.

## 6. Desempenho
HTML no servidor, sem framework no navegador; paginação no servidor; imagens com `loading="lazy"`; assets com cache e versão (`?v=hash`). A melhorar: imagens servidas no tamanho original do Storage (sem redimensionamento); `categoryPicks` faz uma consulta por categoria.

## 7. Experiência do usuário
Feito em 06/12: foto e contador no carrinho, total que acompanha o frete, CEP automático, filtros recolhidos no celular. A melhorar: seletor de numeração em botões (hoje é lista), “Comprar agora”, produtos relacionados, guia de numeração na página do produto, descrições e características dos produtos (dados ausentes no catálogo), filtro de piso (dados ausentes).

## 8. Melhorias prioritárias
1. Rastreio público honesto (substituir o widget da Rastrocode; ver achado crítico).
2. Validar a confirmação automática do Pix com um pagamento real.
3. Paradise ou limite de R$ 200 comunicado (decisão do dono).
4. Página do produto: numeração em botões, “Comprar agora”, relacionados, guia de numeração.
5. Frete e contatos (WhatsApp, e-mail, horário) configuráveis pelo painel.
6. Cupons (tabela, validação no servidor, painel).
7. Envio automático à Rastrocode e e-mails transacionais (dependem de credenciais).

## 9. Plano por fases
Fase 1 Auditoria (este documento) → Fase 3 correções estruturais (rastreio) → Fase 5 página de produto → Fase 6 checkout (cupons, frete configurável) → Fase 7 painel (frete, contatos, cupons) → Fase 8 pagamentos (Paradise) → Fase 9 rastreio no painel → Fases 10–13 automações, SEO, segurança e validação em produção. Cada fase: testes automatizados, verificação no navegador e publicação sem migração destrutiva.

## Depende de você
- Credenciais/contratos: Rastrocode (chave nova + documentação de criação de pedido), provedor de e-mail, WhatsApp oficial, IDs de GA4/Meta/TikTok.
- Dados reais: CNPJ, razão social, endereço, e-mail e WhatsApp de atendimento; descrições/características dos produtos; se há regiões sem frete grátis.
- Decisão: manter a Paradise para pedidos acima de R$ 200 ou limitar a loja a R$ 200 enquanto ela não for liberada.
