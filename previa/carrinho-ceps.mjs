import {stock} from './pedidos-local.mjs';
import {registerPreviewCheckout} from './finalizacao-ceps.mjs';
import {pageLayout, brandLockup, icon} from '../server/store-markup.mjs';
import { randomBytes } from 'node:crypto';
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const hidden=(n,v)=>'<input type="hidden" name="'+n+'" value="'+esc(v)+'">';
const qty=n=>'<label>Quantidade <input name="qty" type="number" min="1" max="99" value="'+n+'" required></label>';
const CSP="default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

/** Moldura do carrinho (com cabeçalho e rodapé da loja). */
const shell=body=>pageLayout({
  title:'Carrinho',
  description:'Revise os itens do carrinho de teste.',
  preview:true,
  cart:{href:'/carrinho',drawer:true,count:''},
  scripts:['/assets/cart-drawer.js'],
  body,
});
/** Moldura enxuta do checkout: uma saída clara para o carrinho. */
const checkoutShell=body=>'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Finalizar compra | SportsChuteiras</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/store.css"></head><body><a class="skip" href="#conteudo">Ir ao conteúdo</a><header class="checkout-head"><div class="wrap">'+brandLockup()+'<a href="/carrinho">← Voltar ao carrinho</a></div></header><main id="conteudo" class="wrap block flow" tabindex="-1">'+body+'</main></body></html>';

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
      const photo=product?'':'<img src="/preview-media/'+esc(p.storage_key)+'" alt="'+esc(p.alt_text)+'">';
      const name=esc(p.product_name);
      return '<article class="preview-cart-item">'+photo+'<div><h2><a href="'+(product?'/catalogo/publicado':'/produto/'+slug)+'">'+name+'</a></h2><p>Tamanho '+esc(size)+' · '+esc(p.color)+'</p><p>'+brl(p.price)+' por par · Subtotal: <strong>'+brl(amount)+'</strong></p><form class="preview-cart-controls" action="/carrinho/editar" method="post">'+hidden('slug',slug)+hidden('size',size)+qty(quantity)+'<button class="button" name="op" value="menos" aria-label="Diminuir quantidade"'+(quantity===1?' disabled':'')+'>−</button><button class="button" name="op" value="mais" aria-label="Aumentar quantidade"'+(quantity===99?' disabled':'')+'>+</button><label>Tamanho BR <select name="novoTamanho">'+(product?[size]:sizes).map(n=>'<option value="'+esc(n)+'"'+(n===size?' selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><button class="button" name="op" value="atualizar">Atualizar</button><button class="button" name="op" value="remover" formnovalidate>Remover</button></form></div></article>';
    });
    const empty='<div class="empty"><h2>Seu carrinho está vazio</h2><p>Escolha uma chuteira e selecione a numeração para começar.</p><a class="button lime" href="/catalogo">Ver chuteiras</a></div>';
    res.set('Content-Security-Policy',CSP);
    return res.status(status).type('html').send(shell('<section class="wrap block flow"><h1 class="page-title">Seu carrinho</h1><p class="notice">Só para teste. Nenhum pedido ou pagamento será enviado.</p>'+'<div data-cart-content>'+(warning?'<p role="alert" class="alert-error">'+warning+'</p>':'')+(lines.length?'<div class="basket"><section aria-label="Itens do carrinho">'+lines.join('')+'</section><aside class="basket-summary"><h2>Resumo do pedido</h2><p>Produtos <strong>'+brl(total)+'</strong></p><p>Frete <strong>A calcular</strong></p><a class="button lime" href="/carrinho/finalizar" data-track-begin-checkout>Simular frete e finalizar '+icon('arrow')+'</a></aside></div>':empty)+'<p class="cart-continue"><a class="back-shopping" href="/catalogo">← Continuar comprando</a></p></div></section>'));
  }
  const origin=(req,res,next)=>req.get('origin')==='http://'+req.get('host')?next():res.sendStatus(403);
  const form=express.urlencoded({extended:false,limit:'2kb',parameterLimit:12});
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
  registerPreviewCheckout(app,{current,data,shell:checkoutShell,origin,form,integration});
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
