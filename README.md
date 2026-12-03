# Sports Chuteiras

Base inicial do e-commerce. Não publicada e não habilitada para vendas. Não há catálogo de demonstração, contas padrão ou credenciais no código.

## Verificação local

Com Node.js 22 ou superior:

```sh
npm ci
npm test
```

Os testes aplicam a primeira migration a um PostgreSQL em memória (PGlite). Os dados de teste existem apenas durante a execução. Para aplicar a migration em um PostgreSQL de desenvolvimento, use uma conexão separada do banco de produção:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/001_base.sql
```

## O que já existe

Migration para catálogo, estoque, clientes, pedidos, papéis administrativos, eventos de pagamento e rastreamento. A migration não cria contas, não libera acesso público a tabelas e não conecta provedores. O módulo de permissões do servidor já distingue superadmin e administrador da loja; ainda precisa ser ligado a sessões autenticadas.

## Próximas etapas

1. Conectar o serviço de autenticação e aplicar os papéis no servidor. Iniciar os dois acessos por convite, sem senha padrão.
2. Ligar catálogo, carrinho e checkout com cálculo de preço, frete e estoque pelo servidor.
3. Implementar reserva atômica por pedido, expiração e finalização em transações. Testar concorrência em PostgreSQL com múltiplas conexões.
4. Integrar PIX em ambiente de testes, verificando autenticidade, charge ID e valor. Confirmar pagamento e dar baixa no estoque em uma única transação. Tratar pagamentos tardios sem reabrir pedidos automaticamente após a liberação da reserva.
5. Integrar entrega, notificações e painéis; validar jornadas e permissões antes de produção.

Não colocar dados pessoais, chaves PIX, credenciais de gateway ou dados de clientes reais nos testes ou no repositório.

## Login administrativo em homologação

O aplicativo de login inicial usa Supabase Auth (e-mail e senha), consulta o papel ativo via PostgreSQL e registra logins bem-sucedidos. Nenhuma conta é criada automaticamente.

1. Crie um projeto dedicado. Aplique a migration em um PostgreSQL de homologação.
2. Copie `.env.example` para `.env`. Informe no ambiente privado do servidor a URL HTTPS do projeto, a chave publicável e a conexão PostgreSQL. Para o processo da aplicação, use uma conta de banco com acesso somente de leitura a `sports.admins`, inserção em `sports.admin_audit`, uso da sequência de auditoria e acesso ao esquema. Não use a conta de migração como conta da aplicação.
3. Configure o domínio HTTPS do ambiente em `APP_ORIGIN`; para rodar localmente use `http://localhost:3000`. Execute `npm ci` e `npm start`, e acesse `/admin/login`.
4. Com o ambiente e os fluxos de convite configurados, associe os dois UUIDs das contas criadas no Supabase a `sports.admins`: o da plataforma recebe `superadmin` e o da operação recebe `store_admin`. Não libere cadastro público para administradores. Valide as duas contas antes de disponibilizar o painel.

O login exige nova autenticação quando a sessão vence (até uma hora). A limitação local de tentativas protege uma instância; use limitação compartilhada e configure o proxy de confiança antes de escalar. Recuperação de senha, aceite de convite, MFA e homologação com o provedor real ainda estão pendentes. Não use em produção antes dessas verificações.
