# Conta do cliente ("Entrar / Minha conta")

Login opcional, sem senha: o cliente digita o e-mail da compra e recebe um código de 6 números. Comprar sem entrar continua igual.

## Para ligar
1. **Supabase**: rodar `db/migrations/074_conta_cliente.sql` depois da 059 (não depende da 072 nem da 073).
2. **Gmail**: precisa haver uma conta conectada em Marketing → Recuperação por e-mail: a do login (veja "Separar o e-mail do login")
   ou, até lá, a do marketing (`docs/RECUPERACAO-EMAIL.md`).
   `EMAIL_RECUPERACAO_ENVIO` não interfere: ela só libera ofertas.
3. Em até 1 minuto "Entrar" aparece no cabeçalho e no menu do celular.

Para esconder: `LOGIN_CLIENTE=desligado` na Vercel e Redeploy. Para desfazer: `db/reverter/074_conta_cliente_down.sql`.

## Separar o e-mail do login do marketing
Com uma conta só, um bloqueio do Google para o login e as campanhas. Para separar:
1. **Supabase**: rodar `db/migrations/077_remetente_login.sql` (depois da 059 e da 074).
2. **Conta Google**: usar outra conta, diferente de sportschuteirasofc@gmail.com, com a verificação em duas etapas ligada.
3. **Google Cloud, entrando com essa outra conta**: criar um projeto, ativar a **Gmail API**, criar o app no modo **Pessoal (Personal)**,
   adicionar os escopos `openid`, `userinfo.email` e `gmail.send` em Acesso a dados e criar um cliente **Aplicativo da Web** com o
   retorno `https://www.sportschuteiras.com/api/gmail/callback`. No modo Pessoal só a conta que criou o app consegue autorizar: por
   isso o app do marketing não serve para a conta do login.
4. **Vercel** (projeto da loja, Production): `GMAIL_LOGIN_OAUTH_CLIENT_ID` e `GMAIL_LOGIN_OAUTH_CLIENT_SECRET`, e Redeploy.
5. **Painel** → Marketing → Recuperação por e-mail → **E-mail dos códigos de login** → **Conectar conta do login** → **Enviar teste para mim**.

Sem as duas variáveis, o login usa o app do marketing. Funciona se ele for do tipo Externo e publicado, mas um bloqueio do app ou do
projeto no Google Cloud ainda pararia os dois.

Como se comporta:
- **Antes de conectar**: os códigos seguem pelo Gmail do marketing e o painel mostra "Ainda não separado".
- **Separado**: os códigos saem só pela conta do login. O marketing nunca usa essa conta, nem se a dele falhar.
- **Conta do login com falha certa** (autorização vencida, limite ou bloqueio): o código sai pelo Gmail do marketing como **reserva**, até
  50 em 24 horas, e o painel mostra "Com falha". Sem resposta do Gmail, a loja não reenvia: o código pode ter saído.
- **Mesma conta nos dois**: recusada, comparando o identificador da conta informado pelo Google. A conexão do marketing feita antes da 077
  não tem esse dado: até ser refeita, a loja considera que ela é sportschuteirasofc@gmail.com.

## Limites
- 200 códigos a cada 24 horas, contados **à parte** dos 100 da recuperação por e-mail (o Gmail gratuito aceita cerca de 500 por dia,
  somando o que for enviado à mão). Um não consome a cota do outro na loja. Com uma conta só, um bloqueio do Google para os dois.
- 5 códigos por e-mail por hora, 15 pedidos por IP a cada 15 minutos, 5 tentativas por código, 30 conferências por IP a cada 15 minutos.
- Sem nenhuma conta para enviar, "Entrar" some; quem já entrou continua logado (30 dias).

## Regras
- O código só é enviado a quem já tem pedido com aquele e-mail. A tela responde igual em todos os casos.
- Os dados da próxima compra vêm do que o cliente salvou na conta ou, sem isso, do último pedido **pago**.
- O CPF nunca é salvo na conta: aparece mascarado (com `CPF_ENCRYPTION_KEY`) e é pedido em cada compra.
- Anonimizar ou apagar um cliente no painel apaga sessões, códigos e dados salvos da conta.
- "Exportar dados do cliente" (painel → Clientes) traz em `conta_na_loja` os dados salvos e as datas de acesso guardadas (até 30 dias),
  depois da migração `075_exportar_conta_cliente.sql`. Associa só pelo e-mail do cadastro. Códigos, tokens e hashes nunca saem.
