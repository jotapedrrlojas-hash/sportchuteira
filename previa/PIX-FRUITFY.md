# Pix Fruitfy: preparação local, sem cobranças

Contrato público consultado: https://dash.fruitfy.io/api/docs/info
Referência detalhada: https://dash.fruitfy.io/api/docs/reference

A referência detalhada redirecionou ao login; não foi confirmado um sandbox, o formato completo da criação e consulta de cobrança, nem a autenticação de webhook. A API pública requer Bearer token e Store-Id. Valores monetários são em centavos.

O código valida total e oferece reconciliação desacoplada, sem HTTP. O mock não prova integração com a Fruitfy. Não foi montado no checkout e nenhum segredo foi armazenado.

Antes de ativar: usar ambiente de teste, guardar um token novo apenas no servidor, confirmar a conta recebedora, contrato do Pix e consulta autenticada, e persistir vínculo pedido/cobrança e deduplicação. A notificação sozinha nunca dá o pedido como pago. Em timeout na criação, consultar antes de reenviar; não ativar retries automáticos sem garantia documentada de idempotência. Não enviar dados reais de clientes em testes.

