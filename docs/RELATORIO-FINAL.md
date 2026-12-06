# Relatório final — evolução da SportsChuteiras

Data: 06/12/2026. Base: auditoria em `docs/AUDITORIA.md`. Todas as mudanças foram feitas sobre o código existente (Express + Supabase), sem recriar a loja, sem trocar o framework, sem apagar dados e sem migração destrutiva. Cada entrega passou pelos testes automatizados (`npm test`, 100 testes) e foi conferida no navegador antes de publicar.

## 1. O que foi entregue

| Área | Entrega | Commit |
|---|---|---|
| Pagamento | Pix com OmegaPay para pedidos até R$ 200 e Paradise acima; webhook com token + reconsulta ao gateway; confirmação idempotente | `68e9685` |
| Design | Carrinho com foto e contador, total que acompanha o frete, CEP automático (ViaCEP pelo servidor), filtros recolhidos no celular | `cfd6017` |
| Rastreio | Widget da Rastrocode removido (gerava movimentações fictícias). Rastreio próprio por número do pedido + e-mail, só com etapas registradas; envio (transportadora e código) registrado pelo painel | `b4c7bf7`, `63e49b0` |
| Página do produto | Numeração em botões (esgotadas desativadas), "Comprar agora", "Veja também" (mesma categoria, com estoque), guia de tamanhos; servidor recusa numeração esgotada | `27b811e` |
| Cupons | Percentual ou valor fixo, pedido mínimo, validade e limite de usos; desconto calculado e conferido pelo banco antes do Pix; tela no painel | `2868117` |
| Desempenho | Fotos reduzidas pela própria loja (`/img/<largura>/…`) com cache de CDN: catálogo de ~1 MB (sem cache) para ~134 KB | `ae2af7f` |
| Painel | "Precisa de atenção agora": pagos para preparar, em preparação, em transporte, Pix aguardando, pagamentos para conferir, chamados, esgotados, conversão de Pix, últimos pagamentos | `9e78016` |

## 2. Como foi verificado
- Testes automatizados com Postgres em memória (PGlite) aplicando as migrações reais: checkout, gateways simulados, cupons (regras, limite de usos, valor enviado pelo navegador ignorado), rastreio (sem etapas inventadas, sem dados pessoais), imagens (larguras fixas, sem SVG), permissões do painel por perfil.
- Navegador: cada tela conferida numa cópia local (computador e celular) e, quando possível, em produção (página do produto, fotos reduzidas com cache da CDN, rastreio com pedido inexistente).
- Não verificado em produção: confirmação automática de um Pix pago de verdade, criação de cupom pelo painel e as telas que dependem das migrações 014–016 (exigem você rodar o SQL).

## 3. Regras respeitadas
- Nada inventado: sem avaliações, vendas, descontos, prazos ou movimentações fictícias. Onde falta dado (CNPJ, WhatsApp, descrições), a loja oculta o elemento ou mostra aviso neutro.
- Pagamento só é aprovado com confirmação do gateway consultada pelo servidor.
- Segredos só nas variáveis de ambiente da Vercel; nada no HTML, JavaScript, logs ou repositório. CPF não é gravado.
- Migrações novas (014, 015, 016) só criam funções e tabelas novas; não alteram nem apagam dados.

## 4. O que ficou fora (e por quê)
- **Configurações de frete e atendimento no painel**: não implementado; hoje vêm das variáveis de ambiente (`WHATSAPP_NUMBER`, `SUPPORT_HOURS`, `COMPANY_*`) e de `server/store-config.mjs` (frete).
- **E-mails e WhatsApp automáticos**: modelos prontos em `server/notifications.mjs`, mas sem provedor contratado.
- **Envio automático à Rastrocode**: falta documentação do formato do pedido e chave nova.
- **Área do cliente com login**: não criada (sem autenticação de clientes; o rastreio usa número + e-mail).
- **Home com ofertas/FAQ**: não alterada.

## 5. Próximos passos
Ver `docs/PENDENCIAS.md` — checklist de lançamento com o que depende de você.
