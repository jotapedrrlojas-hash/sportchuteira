import {stock,setStock,saveProduct} from './pedidos-local.mjs';
import {orderList,order,history,advance,stages} from './pedidos-local.mjs';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const source = join(import.meta.dirname, '..', 'server');
const { AdminAccessError, makeAdminGuard } = await import(pathToFileURL(join(source, 'admin-access.mjs')));
const { rateLimit } = createRequire(join(source, 'admin-app.mjs'))('express-rate-limit');
const profileDir = join(process.env.LOCALAPPDATA || homedir(), 'SportsChuteirasPrevia3002');
const accountsPath = join(profileDir, 'acessos-locais.json');
const configPath = join(profileDir, 'vitrine.json');
const cookie = 'sports_preview_admin';
const sessionAge = 60 * 60 * 1000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const hostedOrigin = process.env.RENDER_EXTERNAL_URL;
const options = { secure: Boolean(hostedOrigin), httpOnly: true, sameSite: 'strict', path: '/admin' };
const defaults = { revision: 'initial', title: 'O FUTEBOL COMEÇA NOS SEUS PÉS.', subtitle: 'Encontre a chuteira ideal para o seu jogo — campo, society, futsal ou trava mista.', cta: 'Encontre sua chuteira', hero: 'campo-adidas-f50-laranja-azul', featured: ['campo-mercurial-scary-good','campo-adidas-f50','campo-mercurial-vini-jr','mista-mercurial-united-001'] };

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

function shell(title, body, admin) {
  const navigation = admin ? `<aside class="admin-side"><a class="admin-brand" href="/admin">SportsChuteiras</a><nav aria-label="Painel"><a href="/admin">Painel</a><a href="/admin/pedidos">Pedidos</a><a href="/admin/catalogo">Catálogo e estoque</a><a href="/admin/vitrine">Editar vitrine</a>${admin.role === 'superadmin' ? '<a href="/admin/integracoes">Integrações</a>' : ''}<a href="${hostedOrigin ? 'https://sports-chuteiras-checkout-teste.victoriouscactus8.chatgpt.site/' : '/'}">Ver vitrine</a></nav><form method="post" action="/admin/logout"><button class="button">Sair</button></form></aside>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | SportsChuteiras</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/store.css"><link rel="stylesheet" href="/admin/style.css"></head><body class="admin-preview"><a class="skip" href="#conteudo">Ir ao conteúdo</a><div class="${admin ? 'admin-layout' : 'admin-login'}">${navigation}<main class="admin-main" id="conteudo"><p class="kicker">ADMINISTRAÇÃO</p><h1>${esc(title)}</h1>${body}</main></div></body></html>`;
}

export function registerLocalAdmin(app, express, cards, integratedCatalog) {
  mkdirSync(profileDir, { recursive: true });
  if (!hostedOrigin && !readJson(accountsPath, null)) {
    const generated = Object.fromEntries(['store_admin','superadmin'].map(role => [role, { id: randomUUID(), password: randomBytes(24).toString('base64url') }]));
    writeFileSync(accountsPath, JSON.stringify(generated, null, 2), { flag: 'wx', mode: 0o600 });
  }
  const loaded = hostedOrigin ? {
    store_admin:{id:randomUUID(),password:process.env.STORE_ADMIN_PASSWORD},
    superadmin:{id:randomUUID(),password:process.env.SUPERADMIN_PASSWORD},
  } : readJson(accountsPath, null);
  if (hostedOrigin && (new URL(hostedOrigin).protocol !== 'https:' ||
      Object.values(loaded).some(a=>!a.password || a.password.length < 16 || a.password.length > 128) ||
      loaded.store_admin.password === loaded.superadmin.password)) {
    throw new Error('Configure a origem HTTPS e duas senhas administrativas distintas de 16 a 128 caracteres.');
  }
  const salt = randomBytes(32);
  const digest = password => scryptSync(password, salt, 32);
  const roles = new Map(['store_admin','superadmin'].map(role => [role, { id: loaded[role].id, hash: digest(loaded[role].password) }]));
  const identities = new Map([...roles].map(([role, account]) => [account.id, { subject_id: account.id, role }]));
  const sessions = new Map();
  const productIds = new Set(cards.map(p => p.slug));
  let config = readJson(configPath, defaults);

  function sessionToken(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)sports_preview_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
  }
  const guard = makeAdminGuard({
    db: { async query(_sql, [id]) { return { rows: identities.has(id) ? [identities.get(id)] : [] }; } },
    async getVerifiedSession(req) {
      const token = sessionToken(req);
      const session = sessions.get(token);
      if (session?.until > Date.now()) return session;
      sessions.delete(token);
      return null;
    }
  });
  const auth = (capability, action) => async (req, res, next) => {
    try { return await action(req, res, await guard(req, capability)); }
    catch (error) {
      if (!(error instanceof AdminAccessError)) return next(error);
      if (error.status === 401 && req.method === 'GET') return res.redirect(303, '/admin/login');
      return res.status(error.status).type('html').send(shell('Acesso restrito','<p><a href="/admin">Voltar ao painel</a></p>'));
    }
  };
  const login = message => shell('Entrar no painel', `${message ? '<p role="alert">Acesso inválido.</p>' : ''}<form method="post" action="/admin/login"><label for="username">Usuário</label><input id="username" name="username" autocomplete="username" required maxlength="40"><label for="password">Senha</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128"><button class="button lime">Entrar</button></form>`);
  app.use('/admin', (req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    if (req.method === 'POST' && req.get('origin') !== (hostedOrigin ?? ('http://' + req.get('host')))) return res.sendStatus(403);
    next();
  });
  const form = express.urlencoded({ extended: false, limit: '4kb', parameterLimit: 12 });
  app.get('/admin/style.css', (_, res) => res.type('css').send(`
    .admin-login { width:min(100% - 32px,480px); margin:clamp(24px,10vh,100px) auto; background:#fff; border:1px solid #E5E5E5; border-radius:12px; }
    .admin-main form { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; max-width:720px; }
    .admin-main label { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; min-width:0; font-weight:650; }
    .admin-main input,.admin-main select,.admin-main textarea { min-height:44px; margin:0; padding:8px 12px; width:100%; min-width:0; font:inherit; color:#141414; background:#fff; border:1px solid #666; border-radius:8px; }
    .admin-main fieldset { min-width:0; display:grid; grid-template-columns:minmax(0,1fr); gap:10px; border:1px solid #E5E5E5; border-radius:8px; padding:12px; }
    .admin-main button { justify-self:start; }
    .admin-side form { margin-top:16px; }
    .admin-main [role=alert] { color:#A71919; }
    .admin-main [role=status] { color:#16834A; }
    @media(max-width:720px) { .admin-layout { grid-template-rows:auto 1fr; } .admin-side nav { display:flex; flex-wrap:wrap; gap:4px 10px; } .admin-side nav a { padding:10px 6px; } }
  `));
  app.get('/admin/login', (_, res) => res.type('html').send(login(false)));
  const throttle = rateLimit({ windowMs: 15 * 60_000, limit: 16, standardHeaders: 'draft-8', legacyHeaders: false });
  app.post('/admin/login', throttle, form, (req, res) => {
    const {username, password} = req.body ?? {};
    const account = roles.get(username);
    if (typeof password !== 'string' || password.length > 128) return res.status(401).type('html').send(login(true));
    const verified = timingSafeEqual(digest(password), (account ?? roles.get('store_admin')).hash);
    if (!account || !verified) return res.status(401).type('html').send(login(true));
    for (const [token, session] of sessions) if (session.until <= Date.now()) sessions.delete(token);
    sessions.delete(sessionToken(req));
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { subjectId: account.id, until: Date.now() + sessionAge });
    res.cookie(cookie, token, {...options, maxAge: sessionAge}).redirect(303, '/admin');
  });
  app.post('/admin/logout', (req, res) => {
    sessions.delete(sessionToken(req));
    res.clearCookie(cookie, options).redirect(303, '/admin/login');
  });
  app.get('/painel-previa', (_, res) => res.redirect(303, '/admin'));
  app.get('/admin', auth('orders:read', (_, res, admin) => {
    const role = admin.role === 'superadmin' ? 'Superadmin' : 'Administrador da loja';
    res.type('html').send(shell('Painel administrativo', `<p>Perfil: <strong>${role}</strong></p><div class="admin-metrics"><section><h2>Produtos na vitrine local</h2><strong>${cards.length}</strong></section><section><h2>Destaques configurados</h2><strong>${config.featured.length}</strong></section></div><p><a class="button lime" href="/admin/vitrine">Editar vitrine</a></p>`, admin));
  }));
  const sizes=Array.from({length:15},(_,i)=>String(32+i));
  if(integratedCatalog) app.get('/admin/catalogo-publicado',auth('catalog:manage',(req,res,actor)=>integratedCatalog(async()=>actor)(req,res)));
  app.get('/admin/catalogo',auth('catalog:manage',(req,res,admin)=>{
    const q=String(req.query.q??'').slice(0,80).trim();
    const found=cards.filter(p=>(p.slug+' '+p.product_name+' '+p.color).toLowerCase().includes(q.toLowerCase()));
    const page=Math.max(0,Math.min(Math.ceil(found.length/25)-1,Number.parseInt(req.query.pagina)||0));
    const link=n=>'/admin/catalogo?'+new URLSearchParams({q,pagina:n});
    const list=found.slice(page*25,page*25+25).map(p=>'<li><a href="/admin/catalogo/'+esc(p.slug)+'">'+esc(p.product_name)+'</a> · '+esc(p.color)+'</li>').join('');
    res.type('html').send(shell('Catálogo e estoque','<form><label>Modelo, cor ou identificador<input name="q" value="'+esc(q)+'"></label><button class="button">Buscar</button></form><p>'+found.length+' produtos</p><ul>'+list+'</ul>'+(page?'<a href="'+esc(link(page-1))+'">Anterior</a> ':'')+((page+1)*25<found.length?'<a href="'+esc(link(page+1))+'">Próxima</a>':''),admin));
  }));
  app.get('/admin/catalogo/:slug',auth('catalog:manage',(req,res,admin)=>{
    const p=cards.find(x=>x.slug===req.params.slug);
    if(!p)return res.sendStatus(404);
    const detail='<form method="post"><label>Nome do produto<input required maxlength="120" name="name" value="'+esc(p.product_name)+'"></label><label>Cor<input required maxlength="100" name="color" value="'+esc(p.color)+'"></label><input type="hidden" name="version" value="'+(p.version??0)+'"><button class="button">Salvar produto</button></form>';
    const rows=sizes.map(size=>{
      const row=stock(p.slug,size);
      return '<form class="sku-row" method="post" action="/admin/catalogo/'+esc(p.slug)+'/estoque"><input type="hidden" name="size" value="'+size+'"><input type="hidden" name="version" value="'+row.version+'"><label>BR '+size+' · '+esc(p.slug)+'-'+size+'<input type="number" name="quantity" min="0" max="99999" placeholder="Sem limite local" value="'+(row.quantity??'')+'"></label><button class="button">Salvar saldo</button></form>';
    }).join('');
    res.type('html').send(shell(p.product_name,'<a href="/admin/catalogo">Voltar ao catálogo</a>'+detail+'<h2 id="estoque">Estoque por SKU local</h2><p>Zero esgota a numeração. Deixe vazio para retirar o limite da simulação.</p>'+rows,admin));
  }));
  app.post('/admin/catalogo/:slug',form,auth('catalog:manage',(req,res)=>{
    const p=cards.find(x=>x.slug===req.params.slug);
    if(!p)return res.sendStatus(404);
    const {name,color,version}=req.body;
    if(typeof name!=='string'||typeof color!=='string'||!name.trim()||!color.trim()||name.length>120||color.length>100)return res.sendStatus(400);
    if(!saveProduct(p,name.trim(),color.trim(),Number(version)))return res.status(409).send('O produto mudou. Reabra a ficha.');
    return res.redirect(303,'/admin/catalogo/'+p.slug);
  }));
  app.post('/admin/catalogo/:slug/estoque',form,auth('inventory:manage',(req,res)=>{
    const p=cards.find(x=>x.slug===req.params.slug);
    if(!p)return res.sendStatus(404);
    const {quantity,size,version}=req.body;
    if(!sizes.includes(size)||typeof quantity!=='string'||!/^\d{0,5}$/.test(quantity))return res.sendStatus(400);
    if(!setStock(p.slug,size,quantity===''?null:Number(quantity),Number(version)))return res.status(409).send('O saldo mudou. Reabra a ficha.');
    return res.redirect(303,'/admin/catalogo/'+p.slug+'#estoque');
  }));
  app.get('/admin/pedidos',auth('orders:read',(req,res,admin)=>{
    const stage=/^[0-3]$/.test(req.query.etapa)?Number(req.query.etapa):-1;
    const query=String(req.query.q??'').trim().toUpperCase().slice(0,30);
    const page=Math.min(100000,Math.max(0,parseInt(req.query.pagina)||0));
    const rows=orderList(stage,query,page);
    const link=i=>'/admin/pedidos?'+new URLSearchParams({q:query,etapa:String(stage),pagina:String(i)});
    const filters='<form method="get"><label>Referência<input name="q" value="'+esc(query)+'"></label><label>Etapa<select name="etapa"><option value="">Todas</option>'+stages.map((v,i)=>'<option value="'+i+'"'+(i===stage?' selected':'')+'>'+v+'</option>').join('')+'</select></label><button class="button">Filtrar</button></form>';
    const list=rows.slice(0,25).map(r=>'<li><a href="/admin/pedidos/'+r.id+'">'+r.id+'</a> · '+stages[r.stage]+' · '+esc(new Date(r.created).toLocaleString('pt-BR'))+'</li>').join('');
    res.type('html').send(shell('Pedidos de teste',filters+(list?'<ul>'+list+'</ul>':'<p>Nenhum pedido encontrado.</p>')+(page?'<a href="'+esc(link(page-1))+'">Anterior</a> ':'')+(rows.length>25?'<a href="'+esc(link(page+1))+'">Próxima</a>':''),admin));
  }));
  app.get('/admin/pedidos/:id',auth('orders:read',(req,res,admin)=>{
    const receipt=order(req.params.id);
    if(!receipt)return res.sendStatus(404);
    const events=history(receipt.id), step=events.at(-1).step;
    const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    const items=receipt.items.map(i=>'<li>'+esc(i.name)+' · BR '+esc(i.size)+' · '+i.quantity+' × '+money(i.price)+'</li>').join('');
    const address=receipt.address;
    const shipping=address?'<h2>Endereço de teste</h2><p>'+[address.street,address.number,address.extra,address.district,address.city,address.uf,address.cep].filter(Boolean).map(esc).join(' · ')+'</p>':'';
    const timeline=events.map(e=>'<li>'+stages[e.step]+' · '+esc(e.actor)+' · '+esc(new Date(e.at).toLocaleString('pt-BR'))+'</li>').join('');
    const action=step<3?'<form method="post"><input type="hidden" name="step" value="'+step+'"><button class="button lime">Registrar '+stages[step+1].toLowerCase()+'</button></form>':'';
    res.type('html').send(shell(receipt.id,'<a href="/admin/pedidos">Todos os pedidos</a><h2>Itens</h2><ul>'+items+'</ul><p>Frete simulado: '+money(receipt.delivery.cents)+'</p><strong>Total: '+money(receipt.total)+'</strong>'+shipping+'<h2>Histórico</h2><ol>'+timeline+'</ol>'+action,admin));
  }));
  app.post('/admin/pedidos/:id',form,auth('orders:fulfill',(req,res,admin)=>{
    if(!order(req.params.id))return res.sendStatus(404);
    if(!/^[0-2]$/.test(req.body?.step)||!advance(req.params.id,Number(req.body.step),admin.role))return res.status(409).type('html').send(shell('Etapa já atualizada','<a href="/admin/pedidos/'+esc(req.params.id)+'">Revisar pedido</a>',admin));
    return res.redirect(303,'/admin/pedidos/'+req.params.id);
  }));
  app.get('/admin/integracoes', auth('integrations:manage', (_, res, admin) => {
    res.type('html').send(shell('Integrações', '<p>O frete e o pagamento desta prévia são simulados.</p>', admin));
  }));
  const fields = [
    ['title','Título do banner',75],
    ['subtitle','Texto do banner',180],
    ['cta','Texto do botão',45],
  ];
  function editor(req, res, admin, error = '', status = 200) {
    const select = (name, label, selected, optional = false) => `<label>${label}<select name="${name}"${optional ? '' : ' required'}>${optional ? '<option value="">Sem produto</option>' : ''}${cards.map(p => `<option value="${esc(p.slug)}"${selected === p.slug ? ' selected' : ''}>${esc(p.product_name)}${p.color ? ' — '+esc(p.color) : ''}</option>`).join('')}</select></label>`;
    const textFields = fields.map(([key,label,max]) => `<label>${label}<input name="${key}" value="${esc(config[key])}" maxlength="${max}" required></label>`).join('');
    res.status(status).type('html').send(shell('Editar vitrine', `<p>Escolha produtos do catálogo local e defina o texto exibido na página inicial.</p>${error ? '<p role="alert">'+esc(error)+'</p>' : req.query.salvo === '1' ? '<p role="status">Vitrine salva.</p>' : ''}<form method="post" action="/admin/vitrine"><input type="hidden" name="revision" value="${esc(config.revision)}"><fieldset><legend>Banner principal</legend>${textFields}${select('hero','Produto do banner',config.hero)}</fieldset><fieldset><legend>Produtos em destaque</legend>${Array.from({length:4}, (_,i) => select('featured'+i,'Posição '+(i+1),config.featured[i],i>0)).join('')}</fieldset><button class="button lime">Salvar vitrine</button></form>`,admin));
  }
  app.get('/admin/vitrine', auth('content:manage', editor));
  app.post('/admin/vitrine', form, auth('content:manage', (req, res, admin) => {
    const body = req.body ?? {};
    if (body.revision !== config.revision) return editor(req, res, admin, 'A vitrine mudou desde que você abriu o editor. Confira a versão atual antes de salvar.', 409);
    const text = Object.fromEntries(fields.map(([key]) => [key, typeof body[key] === 'string' ? body[key].trim() : '']));
    const featured = Array.from({length:4}, (_, i) => body['featured'+i]).filter(Boolean);
    if (fields.some(([key,,max]) => !text[key] || text[key].length > max) ||
        !productIds.has(body.hero) || !productIds.has(body.featured0) ||
        featured.some(id => !productIds.has(id)) || new Set(featured).size !== featured.length) {
      return editor(req, res, admin, 'Confira os textos e escolha produtos distintos do catálogo.', 400);
    }
    const next = {...text, hero: body.hero, featured, revision: randomUUID()};
    const temporary = configPath + '.' + next.revision + '.tmp';
    writeFileSync(temporary, JSON.stringify(next, null, 2), {flag:'wx', mode:0o600});
    renameSync(temporary, configPath);
    config = next;
    return res.redirect(303, '/admin/vitrine?salvo=1');
  }));
  return () => config;
}
