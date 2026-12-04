# Prévia integrada

Na raiz do repositório, com Node 24, execute `npm ci` e `npm run previa`. Acesse http://127.0.0.1:3002/catalogo/publicado. Configure DATABASE_URL, DATABASE_CA_PEM, SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY no ambiente ou no arquivo local .env.

A prévia lê o catálogo e estoque publicados no Supabase. A confirmação, o Pix desligado e o acompanhamento funcionam localmente. A página oferece também um SKU fictício de tamanho 36 para testar o fluxo.

Após as migrações 004 a 007, o proprietário do schema pode executar scripts/homologacao-3002.sql para cadastrar o SKU de teste remoto e liberar a visão administrativa para a conta de leitura.
