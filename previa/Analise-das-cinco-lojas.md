# Sports Chuteiras: revisão e redesign

## O que eu mudaria primeiro
A prévia anterior mostrava uma ilustração genérica e todos os filtros antes de mostrar as chuteiras. Na página de produto, a escolha de tamanho concorria com uma lista repetitiva. A nova versão começa pelas fotos e pelo piso, mostra preço e cor nos cartões e coloca tamanho e botão de compra juntos. Mantive as regras já definidas: 371 registros na prévia, 32 a 46, preços de R$ 149,00 ou R$ 189,90 conforme cadastro; nada de estoque fictício ou promoções inventadas.

## Cinco referências
- [Sports Chuteiras BR](https://www.sportschuteirasbr.com.br/): busca por modelo, cor ou tipo; navegação por piso; área para atendimento, entrega e trocas. O HTML público declara demonstração e exige JavaScript para produtos/carrinho; não tratei a promoção nem o checkout como condições válidas da nossa loja.
- [Marca Esportiva](https://marcaesportivabr.com/produtos/chuteira-campo-nike-phantom-6-elite-fg-brinde-pronta-entrega-1ccjm/): tamanho, guia de medidas e compra aparecem no mesmo contexto da foto e do preço. O carrinho também distingue subtotal e frete. Aproveitei essa hierarquia, sem copiar benefícios comerciais.
- [Farda de Boleiro](https://www.fardadeboleiro.com.br/chuteiras-de-campo-nike-adidas-puma-mizuno-retro): o piso é a entrada, e marca, numeração e preço refinam a busca. Mantive filtros recolhidos na tela pequena para as fotos aparecerem primeiro.
- [Raposa Outlet](https://raposaoutlet.com/products/nike-phantom-6-elite-fg-15?variant=68105147220062): fotos de vários ângulos, numeração em botões e ação clara de adicionar ao carrinho. Usei botões de tamanho com seleção visível. Ângulos extras só devem entrar quando associados ao mesmo par sem ambiguidade.
- [Nike Brasil](https://www.nike.com.br/nav/categorias/chuteiras): fotos e nomes de linhas permitem identificar o produto rapidamente, com filtros detalhados em segundo plano. Para o nosso catálogo, deixei em destaque piso, busca, marca e tamanho em vez de replicar o volume de filtros.

A revisão se limitou às áreas públicas e ao que o site expunha sobre carrinho e compra. Não finalizei pedidos, não entrei em contas e não confirmei meios de pagamento de terceiros.

## O que verificar antes de colocar no ar
1. Expor produtos e fotos por um fluxo de publicação controlado, preservando rascunhos e acesso administrativo.
2. Validar foto, descrição, medidas e preço em cada SKU; acrescentar fotos extras só após revisão.
3. Configurar frete por CEP, tolerâncias de expedição, métodos reais de pagamento e rastreamento da transportadora. Exibir prazo, custo e total antes da confirmação.
4. Publicar informações reais de atendimento, entrega e trocas. Nada de descontos, estoque baixo ou avaliações inventadas.
5. Testar conexão lenta, teclado/leitor de tela, telefone real e compra/erro/estorno no ambiente do provedor antes de divulgar.

## Como abrir no Windows
A nova versão usa a porta 3002, e mantém a 3001 intacta. Se a nova estiver desligada, execute Abrir-nova-loja.cmd nesta pasta. A pasta usa as fotos da prévia anterior; não copie credenciais nem publique esta simulação como produção.
