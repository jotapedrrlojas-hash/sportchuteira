/**
 * Entrada da Vercel: todas as rotas são reescritas para esta função (ver vercel.json).
 * A aplicação é montada uma vez por instância e reaproveitada entre requisições.
 * Sem as variáveis obrigatórias, responde 503 em vez de derrubar a função.
 */
import { createServerApp } from '../server/app.mjs';

let app;
try {
  app = await createServerApp(process.env);
} catch (error) {
  console.error('Configuração da loja incompleta:', error.message);
  app = (_req, res) => {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Loja em configuração. Tente novamente em instantes.');
  };
}

export default app;
