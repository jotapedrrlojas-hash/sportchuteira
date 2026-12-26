# Conta do cliente ("Entrar / Minha conta")

Login opcional, sem senha: o cliente digita o e-mail da compra e recebe um código de 6 números. Comprar sem entrar continua igual.

## Para ligar
1. **Supabase**: rodar `db/migrations/074_conta_cliente.sql` depois da 059 (não depende da 072 nem da 073).
2. **Gmail**: precisa estar conectado em Marketing → Recuperação por e-mail (`docs/RECUPERACAO-EMAIL.md`). Não há variável nova.
   `EMAIL_RECUPERACAO_ENVIO` não interfere: ela só libera ofertas.
3. Em até 1 minuto "Entrar" aparece no cabeçalho e no menu do celular.

Para esconder: `LOGIN_CLIENTE=desligado` na Vercel e Redeploy. Para desfazer: `db/reverter/074_conta_cliente_down.sql`.

## Limites
- 200 códigos a cada 24 horas, contados **à parte** dos 100 da recuperação por e-mail (o Gmail gratuito aceita cerca de 500 por dia,
  somando o que for enviado à mão). Um não consome a cota do outro na loja, mas a conta do Gmail é a mesma: se o Google bloquear, os dois param.
- 5 códigos por e-mail por hora, 15 pedidos por IP a cada 15 minutos, 5 tentativas por código, 30 conferências por IP a cada 15 minutos.
- Se o Gmail desconectar, "Entrar" some; quem já entrou continua logado (30 dias).

## Regras
- O código só é enviado a quem já tem pedido com aquele e-mail. A tela responde igual em todos os casos.
- Os dados da próxima compra vêm do que o cliente salvou na conta ou, sem isso, do último pedido **pago**.
- O CPF nunca é salvo na conta: aparece mascarado (com `CPF_ENCRYPTION_KEY`) e é pedido em cada compra.
- Anonimizar ou apagar um cliente no painel apaga sessões, códigos e dados salvos da conta.
- "Exportar dados do cliente" (painel → Clientes) traz em `conta_na_loja` os dados salvos e as datas de acesso guardadas (até 30 dias),
  depois da migração `075_exportar_conta_cliente.sql`. Associa só pelo e-mail do cadastro. Códigos, tokens e hashes nunca saem.
