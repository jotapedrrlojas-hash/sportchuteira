import { createServerApp } from './app.mjs';

const { APP_ORIGIN, PORT = '3000' } = process.env;
const app = await createServerApp(process.env);
const origin = new URL(APP_ORIGIN);
const bindHost = origin.protocol === 'http:' ? (origin.hostname === '[::1]' ? '::1' : '127.0.0.1') : process.env.HOST ?? '0.0.0.0';
app.listen(Number(PORT), bindHost, () => console.log('Servidor administrativo iniciado.'));
