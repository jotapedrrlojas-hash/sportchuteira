# Painel da Sports Chuteiras

Atualização de 5 de dezembro de 2026. O painel usa Supabase Auth e dados operacionais do schema privado `sports`. A vitrine pública continua sendo a demonstração de checkout com Pix desligado.

## Operação disponível

| Área | O que pode ser validado |
| --- | --- |
| Visão geral | Períodos predefinidos ou personalizados, recebimentos por dia, semana ou mês, comparação com o período anterior, pedidos por situação, ticket médio, unidades, clientes novos e SKUs com estoque baixo. |
| Relatórios | Recebimentos, produtos e categorias vendidos com exportação CSV. Recebimentos consideram pagamentos com situação atual paga e data de pagamento no período. O relatório de produtos considera o valor dos itens. As datas usam o fuso de São Paulo. O estoque baixo representa o saldo atual. |
| Produtos | Cadastro em rascunho, edição de nome e descrição, cadastro de variante por SKU, cor e tamanho, preço em centavos, saldo inicial e publicação ou retirada do catálogo do banco. |
| Estoque | Consulta de saldo total, reservado e disponível, histórico de movimentações e ajuste por SKU. O importador de CSV apresenta os preços e saldos anteriores, verifica as reservas e aplica o lote em uma única transação. |
| Pedidos | Busca por número, cliente ou código de rastreio, filtro de situação, consulta de itens e totais, início da preparação de pedido confirmado e histórico. |
| Clientes e pós-venda | Listagem de contatos cadastrados e contagem de pedidos. Abertura de chamados com pedido opcional, atualização de situação e consulta de expedições registradas. |
| Marketing | Cadastro de campanha e link UTM. Ferramentas para gerar links da loja e estimar margem por unidade. |
| Administração | Edição do texto da vitrine, consulta das imagens cadastradas, pagamentos registrados, auditoria, contagens do banco e gerenciamento de perfis operacionais de contas já confirmadas no Supabase Auth. |

## Acesso e banco

As migrações 009, 010 e 011 acrescentam tabelas privadas de campanhas e chamados, permissões por ação, operações de gestão e relatórios. As funções verificam o usuário autenticado e o perfil ativo antes do acesso. A função anterior está em schema privado. A alteração de perfil pela interface exige superadministrador e preserva as contas de superadministrador.

Para habilitar uma pessoa, confirme primeiro a conta no Supabase Auth. No painel, abra **Usuários e acessos**, informe o e-mail confirmado, escolha perfil e situação e confirme. Os perfis disponíveis são administrador, gerente, atendimento, estoque, marketing e financeiro. O superadministrador continua com o controle dos acessos. A publicação desta versão não atribuiu novos perfis a contas reais.

## O que precisa de continuidade

- **Catálogo da vitrine e checkout.** O painel altera o catálogo do Postgres. A vitrine de demonstração ainda lê seu catálogo estático. Vincular cada variante ao SKU correspondente e validar as reservas é necessário para que os saldos da loja reflitam o painel. Os pedidos de teste do navegador ficam na sessão do visitante.
- **Indicadores.** Para receita líquida, conversão, atribuição e abandono, faltam custos, taxas e eventos confiáveis. Os relatórios de recebimentos refletem o estado atual do pagamento. Uma conciliação histórica precisa considerar a data e o valor efetivo de cada estorno.
- **Operação interna.** Ainda faltam importação para criar produtos novos via CSV, duplicação, fotos por variante, gestão de upload, CRM individual com tags e consentimentos, cupons aplicados ao checkout, regras de descontos, gestão detalhada de devoluções e permissões personalizadas por usuário.
- **Rastreamento.** A página pública encaminha para o acompanhamento da simulação. Para ativar o rastreamento da transportadora, é necessário obter a documentação acessível da Rastrocode, o script oficial do widget, credencial de servidor e um envio de homologação. A consulta à documentação retornou HTTP 403.
- **Outras integrações.** E-mail, WhatsApp, pixels, webhooks externos, DNS e monitoramento de infraestrutura ainda precisam de configuração e homologação. A configuração de campanhas só gera links. Nenhuma mensagem ou cobrança é disparada pelo painel.

## Verificação

O comando `node --test tests/*.test.mjs` passou em 58 testes. O teste de gestão aplica as migrações em PostgreSQL isolado com PGlite. Verifica sete perfis, acesso anônimo negado, catálogo, permissões de relatórios, totais de uma venda controlada, chamados, campanhas, proteção do perfil superadministrador e atomicidade da importação de preço e estoque.

A validação visual usa o frontend publicado no Edge, autenticação de teste e operações contra um banco isolado. As capturas de desktop e celular representam esses dados de validação. A homologação com as senhas pessoais das contas da loja permanece pendente.

Na publicação 6, os dois perfis originais percorreram todas as opções do menu em 1440 e 390 px. Foram 20 opções para superadministrador e 16 para administrador. A verificação também aplicou o filtro de sete dias, calculou uma margem de 30%, filtrou pedidos e rejeitou um CSV com SKU inexistente. O checkout público de demonstração foi testado nas duas larguras, com dois pares BR 36, total de R$ 317,90, confirmação do Pix desligado e consulta do acompanhamento.
