import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../',import.meta.url));
const require = createRequire(join(root,'package.json'));
const service = name => import(pathToFileURL(join(root,'server',name+'.mjs')));
const {checkoutRepository,createCheckoutRouter} = await service('checkout');
const {orderAssemblyRepository} = await service('order-assembly');
const {customerTrackingRepository,createCustomerTrackingRouter} = await service('order-tracking');
const {createAdminCatalogHandler} = await service('admin-catalog');
const escape = value => String(value).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const money = value => (value/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const html = (title,content) => '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+title+'</title><main style="max-width:60rem;margin:auto;padding:1rem;font:1rem/1.6 system-ui"><a href="/">SportsChuteiras</a><h1>'+title+'</h1>'+content+'</main></html>';

let simulation;
async function localSchema(){
  const {PGlite} = require('@electric-sql/pglite');
  const local = new PGlite();
  for(const name of ['001_base','002_catalogo','003_estoque_ilimitado','004_checkout_catalog','005_customer_tracking','006_order_assembly']){
    await local.exec(await readFile(join(root,'db','migrations',name+'.sql'),'utf8'));
  }
  return local;
}
export async function closeSimulation(){
  if(simulation) await (await simulation).close();
  simulation = undefined;
}
export async function simulateOrder(item, quantity){
  return simulateBasket([{item,quantity}],1990);
}
export async function simulateBasket(lines,shippingCents){
  simulation ??= localSchema().catch(e=>{simulation=null;throw e});
  return (await simulation).transaction(async tx=>{
    await tx.exec("INSERT INTO sports.categories(slug,name) VALUES('teste','Teste')");
    const items=[];
    for(const [index,{item,quantity}] of lines.entries()){
      const {rows:[product]}=await tx.query("INSERT INTO sports.products(category_id,slug,name,published_at) SELECT id,$1,'Teste',now() FROM sports.categories RETURNING id",['teste-'+index]);
      const {rows:[variant]}=await tx.query('INSERT INTO sports.variants(product_id,sku,size_label,color_label,price_cents,active,unlimited_stock) VALUES($1,$2,$3,$4,$5,true,$6) RETURNING id',[product.id,item.sku,item.size_label,item.color_label,item.unit_price_cents,item.unlimited_stock]);
      if(!item.unlimited_stock) await tx.query('INSERT INTO sports.inventory(variant_id,on_hand,reserved) VALUES($1,$2,0)',[variant.id,item.available_quantity]);
      items.push({sku:item.sku,quantity,unitPriceCents:item.unit_price_cents});
    }
    const result=await orderAssemblyRepository(tx).assemble({checkoutScope:randomUUID(),attemptId:randomUUID(),acceptedQuote:{items,shipping:{offerId:'previa',costCents:shippingCents,expiresAt:new Date(Date.now()+60000).toISOString()}}});
    await tx.rollback();
    return {subtotal:result.subtotal_cents,total:result.total_cents};
  });
}

const sample={sku:'PREVIA-LOCAL-36',product_name:'Chuteira de homologação local',size_label:'36',color_label:'Laranja',unit_price_cents:14900,unlimited_stock:false,available_quantity:3};
function cartForm(item,source){
  return '<form method="post" action="/carrinho/sku"><input type="hidden" name="sku" value="'+escape(item.sku)+'"><input type="hidden" name="source" value="'+source+'"><label>Pares <input type="number" name="qty" value="1" min="1" max="99" required></label> <button>Adicionar ao carrinho</button></form>';
}
export function registerIntegration(app,express){
  if (process.env.SPORTS_ENABLE_SUPABASE_PREVIEW !== '1') {
    app.get('/catalogo/publicado', (_,res)=>res.status(503).send('Catálogo Supabase desativado nesta prévia local.'));
    return {lookup:async(source,sku)=>source==='local' && sku===sample.sku ? sample : null,simulateBasket};
  }
  const url = new URL(process.env.DATABASE_URL);
  for(const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) url.searchParams.delete(key);
  const db = new (require('pg').Pool)({connectionString:url.href,ssl:{rejectUnauthorized:true,ca:process.env.DATABASE_CA_PEM?.replace(/\\n/g,'\n')},max:3,connectionTimeoutMillis:4000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});
  db.on('error',()=>console.error('Conexão de leitura interrompida.'));
  const repo=checkoutRepository(db);
  app.use(createCheckoutRouter({repo,preview:true,shipping:{simulated:true,quote:async()=>[{id:'previa',label:'Frete de teste',cost_cents:1990,delivery_business_days:5}]}}));
  const auth=require('@supabase/supabase-js').createClient(process.env.SUPABASE_URL,process.env.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}).auth;
  app.use(createCustomerTrackingRouter({repository:customerTrackingRepository(db),verifyAccessToken:async token=>(await auth.getUser(token)).data.user?.id}));
  app.get('/catalogo/publicado',async(req,res)=>{
    const page=Number(req.query.pagina??1);
    if(!Number.isSafeInteger(page)||page<1||page>10000)return res.sendStatus(400);
    try{
      const {rows}=await db.query('SELECT sku,product_name,size_label,color_label,unit_price_cents FROM sports.checkout_catalog ORDER BY sku LIMIT 51 OFFSET $1',[(page-1)*50]);
      const entries=rows.slice(0,50).map(i=>'<li><strong>'+escape(i.product_name)+'</strong> · '+escape(i.color_label)+' · BR '+escape(i.size_label)+' · '+money(i.unit_price_cents)+cartForm(i,'publicado')+'</li>');
      res.send(html('Catálogo publicado', (entries.length?'<p>Simulação local com frete de '+money(1990)+'.</p><ul>'+entries.join('')+'</ul>':'<p>Nenhum SKU publicado nesta página.</p>')+'<section><h2>Teste local</h2><p>Chuteira de homologação · BR 36 · R$ 149,00 · 3 pares fictícios.</p>'+cartForm(sample,'local')+'</section>'+('')+(page>1?'<a href="?pagina='+(page-1)+'">Anterior</a> ':'')+(rows.length>50?'<a href="?pagina='+(page+1)+'">Próxima</a>':'')));
    }catch{res.status(503).send('Catálogo temporariamente indisponível.')}
  });
  app.post('/checkout/simular-pedido',express.urlencoded({extended:false,limit:'1kb'}),async(req,res)=>{
    if(req.headers.origin!=='http://'+req.headers.host)return res.sendStatus(403);
    const {sku,quantidade}=req.body??{};
    if(typeof sku!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sku)||typeof quantidade!=='string'||!/^[1-9][0-9]?$/.test(quantidade))return res.sendStatus(400);
    try{
      const [item]=await repo.publishedBySkus([sku]);
      if(!item||(!item.unlimited_stock&&item.available_quantity<Number(quantidade)))return res.status(409).send('SKU indisponível para esta quantidade.');
      const result=await simulateOrder(item,Number(quantidade));
      res.send(html('Pedido simulado','<p>Subtotal '+money(result.subtotal)+' · Frete de teste '+money(1990)+' · Total '+money(result.total)+'</p><a href="/catalogo/publicado">Voltar ao catálogo</a>'));
    }catch{res.status(503).send('Não foi possível simular o pedido.')}
  });
  return {
    admin:guard=>createAdminCatalogHandler({db,requireAdmin:guard,path:'/admin/catalogo-publicado'}),
    lookup:async(source,sku)=>source==='local'?(sku===sample.sku?sample:null):(await repo.publishedBySkus([sku]))[0],
    simulateBasket
  };
}
