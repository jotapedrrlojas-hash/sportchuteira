# Recuperação por WhatsApp (Marketing → Leads)

Campanhas de reengajamento pela **API oficial do WhatsApp (WhatsApp Cloud API, da Meta)**, usando **modelos
(templates) de marketing aprovados**. Reaproveita o banco atual, os leads, os perfis de acesso e o visual do painel.
Não cria outro banco nem outra integração: usa o mesmo `server/whatsapp-cloud.mjs` da confirmação de pagamento.

Tela no painel: **Marketing → Recuperação por WhatsApp** (perfis superadmin, dono da loja, gerente e marketing).

## 1. Migração

Rode uma vez, no SQL Editor do Supabase, **depois** das anteriores:

- `db/migrations/070_recuperacao_whatsapp.sql` (aditiva e reversível; reverter: `db/reverter/070_recuperacao_whatsapp_down.sql`).

- `db/migrations/076_whatsapp_video_teste.sql` (aditiva e reversível): vídeos do cabeçalho e aprovação do teste. Antes dela a
  tela e o teste de modelos sem vídeo funcionam, mas **criar campanha fica bloqueado**.

A 070 cria `sports.whatsapp_campanhas`, `sports.whatsapp_envios` (a fila), `sports.whatsapp_descadastros` (opt-out) e
`sports.whatsapp_marketing_config` (preço e limite), além das funções de fila/opt-out/status. Tudo com RLS; o painel
nunca lê essas tabelas direto (passa pelo servidor com o token da sessão). Não altera leads, pedidos, checkout nem a
confirmação de pagamento pelo WhatsApp.

## 2. Variáveis de ambiente (só na Vercel, projeto do domínio da loja)

| Variável | Para quê |
|---|---|
| `WHATSAPP_CLOUD_TOKEN` | Token permanente do **System User** da Meta (mesmo usado na confirmação de pagamento). |
| `WHATSAPP_PHONE_NUMBER_ID` | **ID do número** (não o telefone) no WhatsApp Cloud. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | ID da **conta WhatsApp Business (WABA)** — necessário para **listar os modelos aprovados**. |
| `WHATSAPP_GRAPH_VERSION` | Opcional. Versão da Graph API (padrão `v27.0`). |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Token de verificação do webhook (você escolhe; repita igual na Meta). |
| `WHATSAPP_APP_SECRET` | **App Secret** do app da Meta — valida a assinatura do webhook (`X-Hub-Signature-256`). |
| `WHATSAPP_MARKETING_ENVIO` | `ligado` libera o envio para clientes. Vazio: só o **teste** para o número do admin. |

Sem `WHATSAPP_MARKETING_ENVIO=ligado`, nada é enviado a clientes — nem ao publicar o código. O teste manda para o
número que o admin digitar, usando o mesmo cliente oficial.

### A Meta não devolve os modelos (`meta_100` e outros)

O superadmin vê, na própria tela, a versão, a WABA e o ID do número em uso, o status HTTP, o código, o subcódigo e a mensagem da
Meta. **Testar conexão** faz três consultas só de leitura (número, WABA e modelos). O token nunca aparece; os demais perfis veem só o código.

| O que aparece | Causa provável |
|---|---|
| WABA diferente da que funciona fora da loja | `WHATSAPP_BUSINESS_ACCOUNT_ID` com outro ID (ex.: do número ou do portfólio). |
| WABA igual e falha em "Conta" ou "Modelos" | O `WHATSAPP_CLOUD_TOKEN` da Vercel é outro ou não tem acesso a essa conta (`whatsapp_business_management`). |
| Só o número falha | `WHATSAPP_PHONE_NUMBER_ID` errado ou o token não tem acesso ao número. |
| Código 190 | Token inválido ou expirado. |

Depois de mudar uma variável na Vercel é preciso fazer **Redeploy**.

## 3. Webhook na Meta (status e respostas)

No app da Meta → **WhatsApp → Configuração → Webhooks**:

1. **Callback URL:** `https://SEU_DOMINIO/webhooks/whatsapp`
2. **Verify token:** o mesmo valor de `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
3. Assine os campos **`messages`** (traz status `sent`/`delivered`/`read`/`failed` e as respostas dos clientes).

O servidor valida a assinatura HMAC-SHA256 com `WHATSAPP_APP_SECRET`. Sem o App Secret, o webhook não processa nada
(o envio continua, mas os registros ficam em **"aceito"**, sem avançar para entregue/lido).

- `delivered` → **entregue**; `read` → **lido**; `failed` → **falhou**. Nunca retrocede (lido não volta a entregue).
- **"aceito" NUNCA é tratado como "entregue"**: aceito só quer dizer que a Meta recebeu o pedido de envio.
- Resposta do cliente → marca **"respondido"** (conversão atribuível). Resposta com palavra de saída
  (sair, parar, cancelar, descadastrar, stop…) grava o **opt-out** automaticamente.

## 4. Modelos (templates) na Meta

Crie e aprove no **Gerenciador do WhatsApp** um modelo de categoria **MARKETING**, idioma **pt_BR**, com:

- Variáveis no corpo (`{{1}}`, `{{2}}`…). No painel, use `{nome}` dentro de uma variável para o **primeiro nome** do lead.
- Opcional: cabeçalho de **texto** (com ou sem variável) e **botão de URL** para o catálogo/site (um trecho final da URL
  pode ser dinâmico, `{{1}}`).
- Opcional: cabeçalho de **vídeo**. Na tela, envie um MP4 (H.264 com áudio AAC, até 16 MB) ou informe o **ID oficial da mídia**
  enviada por este mesmo número. O vídeo usado para aprovar o modelo na Meta não serve como esse ID. A Meta guarda o vídeo enviado por
  30 dias; se ele vencer, a campanha é pausada antes de enviar. Cabeçalho de imagem ou documento ainda não é suportado.

Só modelos **APPROVED** aparecem no seletor. A lista é buscada ao vivo na Meta (cache de 1 minuto).

## 5. Como funciona

- **Teste aprovado:** a campanha só é criada se o mesmo conteúdo (modelo, variáveis, vídeo e botão) tiver sido testado e alguém
  tiver clicado em **"Recebi e está certo"** nos últimos 7 dias. Mudou algo, precisa testar de novo. O servidor confere.

- **Público:** leads com WhatsApp (consentimento já é obrigatório no cadastro). Filtros por origem, período, status,
  **sem compra** e **checkout abandonado**. Deduplicado por telefone **55+DDD+número**. Ficam de fora: descadastrados,
  quem já comprou (mesmo número), leads descartados e quem **recebeu campanha há menos de 30 dias**.
- **Fila persistente:** criar a campanha enfileira os elegíveis (`pendente`). O envio processa em lotes, respeitando o
  **limite diário** configurado. Dá para **pausar**, **retomar** e **cancelar os envios ainda não feitos**, e **agendar**
  (um cron processa as campanhas vencidas — chame `POST /api/cron/whatsapp-fila` com `CRON_SECRET`).
- **Idempotência:** índice único por campanha+telefone; ninguém recebe a mesma campanha duas vezes. Envio sem confirmação
  fica em "aceito" e **não é repetido**.
- **Acompanhamento:** cartões de elegíveis, custo estimado, enviados, entregues, lidos, respostas e falhas por campanha.

## 6. Teste local (sem disparos reais)

`npm run dev-local` sobe a loja com uma **Meta falsa** (`scripts/whatsapp-falso.mjs`): modelos de exemplo e envios só em
memória, vistos em `GET /local-whatsapp`. Nada sai do computador. Número terminado em `0000` simula falha e em `9999`,
sem resposta. Testes automatizados: `node --test tests/recuperacao-whatsapp.test.mjs` (cliente Meta simulado).
