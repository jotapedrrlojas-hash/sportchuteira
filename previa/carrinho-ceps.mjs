import {stock} from './pedidos-local.mjs';
import {header,footer} from './storefront-redesign.mjs';
import {registerPreviewCheckout} from './finalizacao-ceps.mjs';
import { randomBytes } from 'node:crypto';
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const hidden=(n,v)=>'<input type="hidden" name="'+n+'" value="'+esc(v)+'">';
const qty=n=>'<label>Quantidade <input name="qty" type="number" min="1" max="99" value="'+n+'" required></label>';
function previewProductForm(p){
  return '<form class="filters" method="post" action="/carrinho/adicionar"><div class="controls"><input type="hidden" name="slug" value="'+esc(p.slug)+'"><label>Tamanho <select name="size" required><option value="">Selecione</option>'+p.variants.filter(v=>v.available).map(v=>'<option value="'+esc(v.size)+'">'+esc(v.size)+'</option>').join('')+'</select></label><label>Quantidade <input name="qty" type="number" min="1" max="99" value="1" required></label></div><div class="filter-actions"><button type="submit" class="button lime">Adicionar ao carrinho</button></div></form>';
}
export function addCartNavigation(source){
  const anchor='<div class="variants">', end='</nav></div></header>';
  if(!source.includes(anchor)||!source.includes(end))throw Error('Missing preview form anchor');
  return source.replace(end,'<a href="/carrinho">Carrinho</a>'+end).replace(anchor,()=>'$'+'{previewProductForm(p)}'+anchor)+'\n'+previewProductForm.toString()+'\n';
}
const shell=(body,checkout=false)=>'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carrinho e compra de teste | Sports Chuteiras</title><link rel="stylesheet" href="/assets/store.css"><link rel="stylesheet" href="/assets/preview-cart.css"></head><body><a class="skip" href="#conteudo">Ir para o conteúdo</a>'+(checkout?'<header class="checkout-head"><div class="wrap"><a href="/">Sports Chuteiras</a><a href="/carrinho">Voltar ao carrinho</a></div></header>':header())+'<main id="conteudo" class="wrap block flow" tabindex="-1">'+body+'</main>'+(checkout?'':footer())+'</body></html>';
export function registerCart(app,express,cards,sizes,integration){
  const data=new Map(cards.map(p=>[p.slug,p])), sessions=new Map(), ttl=10800000;
  function current(req){
    const id=(req.headers.cookie||'').match(/(?:^|;\s*)sports_preview_cart=([a-f0-9]{48})(?:;|$)/)?.[1];
    const s=sessions.get(id);
    return s&&s.until>Date.now()?s:null;
  }
  function create(res){
    for(const [key,s] of sessions)if(s.until<=Date.now())sessions.delete(key);
    if(sessions.size>=200)sessions.delete(sessions.keys().next().value);
    const id=randomBytes(24).toString('hex');
    const s={lines:new Map(),until:Date.now()+ttl};
    sessions.set(id,s);
    res.cookie('sports_preview_cart',id,{httpOnly:true,sameSite:'strict',path:'/carrinho',maxAge:ttl});
    return s;
  }
  function page(req,res,status=200,warning=''){
    let total=0;
    const lines=[...(current(req)?.lines.values()??[])].map(({slug,size,quantity,product})=>{
      const p=product??data.get(slug), amount=p.price*quantity;
      total+=amount;
      return '<article class="preview-cart-item">'+(product?'':'<img src="/preview-media/'+esc(p.storage_key)+'" alt="'+esc(p.alt_text)+'">')+'<div><h2><a href="'+(product?'/catalogo/publicado':'/produto/'+slug)+'">'+esc(p.product_name)+'</a></h2><p>Tamanho '+esc(size)+' · '+esc(p.color)+'</p><p>'+brl(p.price)+' por par · Subtotal: <strong>'+brl(amount)+'</strong></p><form class="preview-cart-controls" action="/carrinho/editar" method="post">'+hidden('slug',slug)+hidden('size',size)+qty(quantity)+'<button class="button" name="op" value="menos" aria-label="Diminuir quantidade"'+(quantity===1?' disabled':'')+'>−</button><button class="button" name="op" value="mais" aria-label="Aumentar quantidade"'+(quantity===99?' disabled':'')+'>+</button><label>Tamanho BR <select name="novoTamanho">'+(product?[size]:sizes).map(n=>'<option value="'+esc(n)+'"'+(n===size?' selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><button class="button" name="op" value="atualizar">Atualizar</button><button class="button" name="op" value="remover" formnovalidate>Remover</button></form></div></article>';
    });
    res.set('Content-Security-Policy',"default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    return res.status(status).type('html').send(shell('<p class="kicker">PRÉVIA LOCAL</p><h1 class="page-title">Seu carrinho</h1><p class="notice">Só para teste. Nenhum pedido ou pagamento será enviado.</p>'+'<div data-cart-content>'+(warning?'<p role="alert" class="notice">'+warning+'</p>':'')+(lines.length?'<div class="basket"><section aria-label="Itens do carrinho">'+lines.join('')+'</section><aside class="basket-summary"><h2>Resumo do pedido</h2><p>Produtos <strong>'+brl(total)+'</strong></p><p>Frete <strong>A calcular</strong></p><a class="button lime" href="/carrinho/finalizar">Simular frete e finalizar</a></aside></div>':'<p>Seu carrinho está vazio.</p>')+'<p><a class="back-shopping" href="/catalogo">← Continuar comprando</a></p></div>'));
  }
  const origin=(req,res,next)=>req.get('origin')==='http://'+req.get('host')?next():res.sendStatus(403);
  const form=express.urlencoded({extended:false,limit:'2kb',parameterLimit:12});
  app.get('/assets/preview-cart.css',(_,res)=>res.type('text/css').send('.preview-cart-item{display:grid;grid-template-columns:8rem minmax(0,1fr);gap:1rem;padding-block:1rem;border-bottom:1px solid #888}.preview-cart-item img{width:100%;border-radius:.45rem}.preview-cart-item h2,.preview-cart-item p{margin:.35rem 0}.preview-cart-controls{display:flex;align-items:end;flex-wrap:wrap;gap:.6rem}.preview-cart-controls input{display:block;width:6rem;padding:.5rem;background:#fff;color:#171717;border-radius:.3rem}@media(max-width:550px){.preview-cart-item{grid-template-columns:5rem minmax(0,1fr)}.preview-cart-item h2{font-size:1.05rem}}'));
  app.get('/carrinho/quantidade',(req,res)=>res.json({count:[...(current(req)?.lines.values()??[])].reduce((sum,line)=>sum+line.quantity,0)}));
  app.get('/carrinho',(req,res)=>page(req,res));
  app.post('/carrinho/sku',origin,form,async(req,res)=>{
    const {source,sku,qty}=req.body??{};
    if(!['publicado','local'].includes(source)||typeof sku!=='string'||!/^[A-Za-z0-9._-]{1,128}$/.test(sku)||!/^([1-9][0-9]?)$/.test(String(qty)))return res.sendStatus(400);
    let row;
    try{row=await integration.lookup(source,sku);}catch{return page(req,res,503,'Não foi possível consultar o catálogo. Tente novamente.');}
    if(!row)return page(req,res,409,'SKU indisponível.');
    const slug='sku:'+source+':'+sku, size=row.size_label, key=slug+':'+size;
    const session=current(req)??create(res), quantity=(session.lines.get(key)?.quantity??0)+Number(qty);
    if(quantity>99||(!row.unlimited_stock&&quantity>row.available_quantity))return page(req,res,409,'Saldo insuficiente para a quantidade.');
    session.lines.set(key,{slug,size,quantity,sku,source,product:{product_name:row.product_name,color:row.color_label,price:row.unit_price_cents}});
    session.previewQuote=null;
    return res.redirect(303,'/carrinho');
  });
  registerPreviewCheckout(app,{current,data,shell,origin,form,integration});
  for(const [path,adding] of [['/carrinho/adicionar',true],['/carrinho/editar',false]]){
    app.post(path,origin,form,async(req,res)=>{
      const {slug,size,qty:quantityInput,op}=req.body??{};
      const n=typeof quantityInput==='string'&&/^[1-9][0-9]?$/.test(quantityInput)?Number(quantityInput):null;
      const remove=!adding&&op==='remover';
      const integrated=!adding&&current(req)?.lines.get(slug+':'+size);
      if((!integrated?.sku&&(!data.has(slug)||!sizes.includes(size)))||(!adding&&!['remover','atualizar','mais','menos'].includes(op))||(!remove&&n===null))return page(req,res,400,'Confira o tamanho e a quantidade.');
      const s=current(req)??(adding?create(res):null), key=slug+':'+size;
      if(!s||(!adding&&!s.lines.has(key)))return res.redirect(303,'/carrinho');
      if(remove)s.lines.delete(key);
      else{
        const previous=s.lines.get(key)?.quantity??0;
        const nextSize=!adding && op==='atualizar' ? req.body.novoTamanho??size : size;
        if(integrated?.sku?nextSize!==size:!sizes.includes(nextSize))return page(req,res,400,'Selecione uma numeração válida.');
        const nextKey=slug+':'+nextSize;
        let quantity=adding ? previous+n : op==='mais' ? previous+1 : op==='menos' ? Math.max(1,previous-1) : n;
        if(nextKey!==key)quantity+=s.lines.get(nextKey)?.quantity??0;
        let saldo;
        if(integrated?.sku){
          let row;
          try{row=await integration.lookup(integrated.source,integrated.sku);}catch{return page(req,res,503,'Catálogo indisponível.');}
          if(!row||row.size_label!==size)return page(req,res,409,'SKU indisponível. Remova o item.');
          saldo=row.unlimited_stock?null:row.available_quantity;
          if(s.lines.get(key)!==integrated)return page(req,res,409,'O carrinho mudou. Atualize a página.');
          integrated.product={product_name:row.product_name,color:row.color_label,price:row.unit_price_cents};
        }else saldo=stock(slug,nextSize).quantity;
        if(saldo!==null && quantity>saldo)return page(req,res,409,'Saldo insuficiente nesta numeração.');
        if(quantity>99)return page(req,res,400,'O limite por item é 99 pares.');
        if(nextKey!==key)s.lines.delete(key);
        s.lines.set(nextKey,{...integrated,slug,size:nextSize,quantity});
      }
      s.previewQuote=null;
      return res.redirect(303,'/carrinho');
    });
  }
}

