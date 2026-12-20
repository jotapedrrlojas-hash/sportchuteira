// Service worker do painel: recebe as notificações push (vendas, pagamentos, leads, resumos) e abre a tela certa ao tocar.
// Não guarda páginas nem dados em cache: o painel continua sempre buscando tudo ao vivo.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
// Sem internet: em vez da tela de erro do navegador, um aviso simples. Nada é guardado em cache; com conexão, tudo segue ao vivo.
const OFFLINE = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Sem conexão | SC Painel</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#05070D;color:#E6EAF2;font:16px system-ui,sans-serif;text-align:center;padding:24px">' +
  '<div><h1 style="font-size:20px">Sem conexão com a internet</h1><p style="color:#9AA6BD">O painel mostra só dados ao vivo. Confira a conexão e toque para tentar de novo.</p>' +
  '<p><a href="/admin" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#086BFF;color:#fff;text-decoration:none;font-weight:600">Tentar de novo</a></p></div></body></html>';
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});

// Venda paga com o painel aberto: uma aba toca o som de caixa registradora (sons-avisos.mjs) e a notificação sai muda.
// Nos outros casos vale o som padrão do aparelho: a web não permite escolher o som da notificação.
const RECENTE = 5 * 60_000; // aviso que ficou preso (aparelho desligado, sem internet) não toca no painel
const ESPERA = 2000; // acordar o áudio do aparelho pode levar perto de 1 s
/** Pergunta a uma aba se ela tocou. Aba congelada ou versão antiga do painel não responde: conta como não. */
function tocarNaAba(aba, id) {
  return new Promise((ok) => {
    const canal = new MessageChannel();
    const limite = setTimeout(() => ok(false), ESPERA);
    canal.port1.onmessage = (e) => { clearTimeout(limite); ok(e.data?.tocou === true); };
    aba.postMessage({ venda: { id, ate: Date.now() + ESPERA - 150 } }, [canal.port2]);
  });
}
async function tocarNoPainel(d) {
  const em = Number(d.em);
  if (d.tipo !== 'venda' || !em || Math.abs(Date.now() - em) > RECENTE) return false;
  const abas = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter((c) => new URL(c.url).pathname.replace(/\/$/, '') === '/admin')
    .sort((a, b) => (b.focused - a.focused) || ((b.visibilityState === 'visible') - (a.visibilityState === 'visible')));
  for (const aba of abas.slice(0, 3)) if (await tocarNaAba(aba, `${d.tag || ''}:${em}`)) return true;
  return false;
}

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { corpo: event.data ? event.data.text() : '' }; }
  const url = typeof d.url === 'string' && d.url.startsWith('#/') ? d.url : '#/';
  event.waitUntil(tocarNoPainel(d).catch(() => false).then((tocou) => self.registration.showNotification(String(d.titulo || 'SportsChuteiras'), {
    body: String(d.corpo || ''),
    icon: '/admin/icone-192.png',
    badge: '/admin/icone-badge-96.png',
    tag: typeof d.tag === 'string' ? d.tag : undefined,
    renotify: Boolean(d.tag),
    timestamp: Number(d.em) || Date.now(),
    silent: tocou,
    data: { url },
  })));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = new URL('/admin' + (event.notification.data?.url || '#/'), self.location.origin).href;
  event.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const painel = abertas.find((c) => new URL(c.url).pathname.replace(/\/$/, '') === '/admin');
    if (painel) {
      await painel.focus();
      return painel.navigate ? painel.navigate(destino).catch(() => painel.postMessage({ abrir: event.notification.data?.url })) : undefined;
    }
    return self.clients.openWindow(destino);
  })());
});
