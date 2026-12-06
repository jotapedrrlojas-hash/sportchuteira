import {recordOrder, stages, history} from './pedidos-local.mjs';
import { randomBytes } from 'node:crypto';
const format = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const brl = cents => format.format(cents/100);
const token = () => randomBytes(12).toString('hex');
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const path = '/carrinho/finalizar';
const modes = new Map([
  ['economico',{ label:'Econômico', cents:1990, days:'5 a 8 dias úteis' }],
  ['expresso',{ label:'Expresso', cents:3290, days:'2 a 4 dias úteis' }]
]);
const destinations = new Map([
  ['01001000',{display:'01001-000',label:'São Paulo · cenário de teste',extra:0}],
  ['20040020',{display:'20040-020',label:'Rio de Janeiro · cenário de teste',extra:500}]
]);
const cepOf = raw => typeof raw==='string' && /^[0-9]{5}-?[0-9]{3}$/.test(raw.trim())
  ? raw.trim().replace('-','') : null;
const ttl=15*60*1000;
const snapshot = (s,data) => {
  const lines = [...(s?.lines.values()??[])].sort((a,b)=>(a.slug+':'+a.size).localeCompare(b.slug+':'+b.size));
  return {
    key:JSON.stringify(lines.map(l=>[l.slug,l.size,l.quantity,(l.product??data.get(l.slug)).price])),
    cents:lines.reduce((sum,l)=>sum+l.quantity*(l.product??data.get(l.slug)).price,0),
    count:lines.reduce((sum,l)=>sum+l.quantity,0)
  };
};
const picked = (q,snap) => q&&q.key===snap.key&&q.until>Date.now();
const listing = (modeType, extra) => {
  const value = modes.get(modeType);
  return {...value,cents:value.cents+extra};
};
export function previewEstimate(raw) {
  if (!raw) return '<p>Consulte um par com o CEP de exemplo 01001-000 ou 20040-020.</p>';
  const destination = destinations.get(cepOf(raw));
  if (!destination) return '<p role="alert">CEP fora dos cenários de teste disponíveis.</p>';
  return '<p role="status">Frete simulado para '+destination.display+'</p><ul>'+[...modes.keys()].map(key=>{
    const offer=listing(key,destination.extra);
    return '<li>'+offer.label+' · '+brl(offer.cents)+' · '+offer.days+'</li>';
  }).join('')+'</ul>';
}
export function registerPreviewCheckout(app, {current,data,shell,origin,form,integration}) {
  function send(res,status,body){
    res.set('Content-Security-Policy',"default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    return res.status(status).type('html').send(shell('<p class="kicker">Ambiente local · checkout simulado, sem cobrança</p>'+body));
  }
  function summaryItems(lines){
    return lines.map(({slug,size,quantity,product})=>{
      const p=product??data.get(slug);
      return '<div class="receipt-line">'+(product?'':'<img src="/preview-media/'+esc(p.storage_key)+'" alt="">')+'<div><strong>'+esc(p.product_name)+'</strong><small>Tamanho '+esc(size)+' · '+quantity+' par(es)</small></div></div>';
    }).join('');
  }
  function render(req,res,{status=200,notice='',cepInput}={}){
    const session=current(req), snap=snapshot(session,data), q=session?.previewQuote;
    if(!snap.count)return res.redirect(303,'/carrinho');
    const valid=picked(q,snap);
    const address=valid && destinations.get(q.destination);
    const choice=valid && q.mode && listing(q.mode,q.extra);
    const progress='<nav aria-label="Etapas da compra de teste"><ol class="checkout-steps"><li><a href="/carrinho">1. Carrinho</a></li><li'+(!choice?' aria-current="step"':'')+'>2. Entrega</li><li'+(choice?' aria-current="step"':'')+'>3. Revisão</li></ol></nav>';
    const cep=cepInput??address?.display??'';
    const shippingForm='<form method="post" action="'+path+'/frete" class="checkout-block"><h2>CEP de entrega</h2><p id="cep-dica">Use um exemplo: <strong>01001-000</strong> ou <strong>20040-020</strong>. Não use seu CEP real.</p><div class="cep-row"><label for="cep">CEP de teste</label><input id="cep" name="cep" value="'+esc(cep)+'" type="text" inputmode="numeric" autocomplete="off" maxlength="9" pattern="[0-9]{5}-?[0-9]{3}" placeholder="00000-000" aria-describedby="cep-dica" required><button class="button" type="submit">Simular frete</button></div></form>';
    let options='';
    if(valid){
      const offers=[...modes.keys()].map(key=>{
        const {label,cents,days}=listing(key,q.extra);
        return '<form method="post" action="'+path+'/escolher" class="shipping-option"><input type="hidden" name="quote" value="'+q.id+'"><div><strong>'+label+' · '+brl(cents)+'</strong><small>'+days+' · Total: '+brl(snap.cents+cents)+'</small></div><button class="button" name="mode" value="'+key+'" type="submit"'+(q.mode===key?' aria-disabled="true" disabled':'')+'>'+(q.mode===key?'Selecionado':'Escolher '+label)+'</button></form>';
      }).join('');
      options='<section class="checkout-block" aria-label="Opções de entrega de teste"><h2>Opções de entrega</h2><p>CEP '+address.display+' · '+address.label+'</p>'+offers+'</section>';
    }
    const total=choice?brl(snap.cents+choice.cents):(valid?'Escolha a entrega':'A calcular');
    const saved=session.address??{};
    const city=q?.destination==='20040020'?'Rio de Janeiro':'São Paulo';
    const uf=q?.destination==='20040020'?'RJ':'SP';
    const fields=[['street','Rua',100],['number','Número ou S/N',16],['extra','Complemento (opcional)',60],['district','Bairro',70],['city','Cidade',70],['uf','UF',2]];
    const addressForm=choice?'<form class="checkout-block address-form" action="'+path+'/endereco" method="post"><h2>Endereço de teste</h2><p>Use dados fictícios. CEP '+address.display+'</p><input type="hidden" name="quote" value="'+q.id+'">'+fields.map(([key,label,max])=>'<label>'+label+'<input name="'+key+'" maxlength="'+max+'" value="'+esc(saved[key]??(key==='city'?city:key==='uf'?uf:''))+'"'+(key==='extra'?'':' required')+'></label>').join('')+'<button class="button">Revisar pedido</button></form>':'';
    const reviewed=choice && q.review;
    const preview=reviewed?'<section class="checkout-block"><h2>Revise a entrega</h2><p>'+[saved.street,saved.number,saved.extra,saved.district,saved.city,saved.uf,address.display].filter(Boolean).map(esc).join(' · ')+'</p><p>'+choice.label+' · '+choice.days+'</p><a href="#endereco">Editar endereço</a></section>':'';
    const payment=reviewed?'<p class="notice">Pagamento de teste. Nenhum PIX será gerado.</p><form method="post" action="'+path+'/confirmar"><input type="hidden" name="review" value="'+q.review+'"><input type="hidden" name="quote" value="'+q.id+'"><input type="hidden" name="mode" value="'+q.mode+'"><button class="button lime">Confirmar simulação</button></form>':'<p>Escolha uma opção de entrega para confirmar o teste.</p>';
    return send(res,status,'<h1 class="page-title">Finalizar compra de teste</h1>'+progress+'<p class="notice">Os prazos e preços de entrega são fictícios. Nenhum dado é enviado à transportadora.</p>'+(notice?'<p role="alert" class="checkout-error">'+esc(notice)+'</p>':'')+'<div class="basket checkout-grid"><div>'+shippingForm+options+'<div id="endereco">'+addressForm+'</div>'+preview+'</div><aside id="resumo" class="basket-summary" aria-label="Resumo da compra"><h2>Resumo da compra</h2>'+summaryItems([...session.lines.values()])+'<dl><div><dt>Produtos ('+snap.count+')</dt><dd>'+brl(snap.cents)+'</dd></div><div><dt>Frete '+(choice?'('+choice.label+')':'')+'</dt><dd>'+(choice?brl(choice.cents):'A calcular')+'</dd></div>'+(choice?'<div><dt>Prazo simulado</dt><dd>'+choice.days+'</dd></div>':'')+'<div class="checkout-total"><dt>Total simulado</dt><dd>'+total+'</dd></div></dl>'+payment+'</aside></div><p><a class="back-shopping" href="/carrinho">← Voltar ao carrinho</a></p>');
  }
  app.get(path,(req,res)=>render(req,res));
  app.post(path+'/frete',origin,form,(req,res)=>{
    const session=current(req),snap=snapshot(session,data);
    if(!snap.count)return res.redirect(303,'/carrinho');
    const destination=cepOf(req.body?.cep);
    session.previewQuote=null;
    if(!destination)return render(req,res,{status:400,notice:'Informe um CEP de teste com oito dígitos.'});
    const scenario=destinations.get(destination);
    if(!scenario)return render(req,res,{status:422,notice:'Este CEP não faz parte da simulação. Use 01001-000 ou 20040-020.'});
    if(session.address?.destination!==destination)session.address=null;
    session.previewQuote={id:token(),key:snap.key,until:Date.now()+ttl,destination,extra:scenario.extra,mode:null};
    return res.redirect(303,path);
  });
  app.post(path+'/escolher',origin,form,(req,res)=>{
    const session=current(req),snap=snapshot(session,data),q=session?.previewQuote;
    if(!snap.count)return res.redirect(303,'/carrinho');
    if(!picked(q,snap)||q.id!==req.body?.quote)return render(req,res,{status:409,notice:'O carrinho mudou ou a simulação venceu. Simule o frete novamente.'});
    if(!modes.has(req.body?.mode))return render(req,res,{status:400,notice:'Escolha uma entrega simulada.'});
    q.review=null;
    q.mode=req.body.mode;
    return res.redirect(303,path);
  });
  app.post(path+'/endereco',origin,form,(req,res)=>{
    const session=current(req),q=session?.previewQuote;
    if(!session||!picked(q,snapshot(session,data))||q.id!==req.body.quote||!q.mode)return res.redirect(303,path);
    q.review=null;
    const draft={};
    for(const [key,max] of Object.entries({street:100,number:16,extra:60,district:70,city:70,uf:2})){
      const value=req.body[key]??'';
      if(typeof value!=='string'||value.length>max)return render(req,res,{status:400,notice:'Confira os campos do endereço.'});
      draft[key]=value.trim();
    }
    draft.uf=draft.uf.toUpperCase();
    session.address={...draft,destination:q.destination};
    if(!draft.street||!draft.number||!draft.district||draft.city.localeCompare(q.destination==='20040020'?'Rio de Janeiro':'São Paulo','pt-BR',{sensitivity:'base'})!==0||draft.uf!==(q.destination==='20040020'?'RJ':'SP'))return render(req,res,{status:400,notice:'Preencha rua, número e bairro. Cidade e UF devem corresponder ao CEP de teste.'});
    q.review=token();
    return res.redirect(303,path+'#resumo');
  });
  app.post(path+'/confirmar',origin,form,async(req,res)=>{
    const session=current(req), snap=snapshot(session,data), quote=session?.previewQuote;
    const {quote:id,mode}=req.body??{};
    const previous=session?.previewReceipt;
    if(previous&&previous.quoteId===id)return res.redirect(303,path+'/confirmacao');
    if(!snap.count)return res.redirect(303,'/carrinho');
    if(!picked(quote,snap)||quote.id!==id)return render(req,res,{status:409,notice:'O carrinho mudou ou a simulação venceu. Simule o frete novamente.'});
    if(!quote.mode || quote.mode!==mode)return render(req,res,{status:409,notice:'Revise a opção de entrega antes de confirmar.'});
    if(!quote.review||req.body.review!==quote.review)return render(req,res,{status:409,notice:'Revise o endereço antes de continuar.'});
    const delivery=listing(mode,quote.extra);
    const cart=[...session.lines.values()];
    if(cart.some(line=>line.sku)){
      try{
        const lines=[];
        for(const line of cart){
          const item=line.sku?await integration.lookup(line.source,line.sku):{sku:'demo-'+lines.length,size_label:line.size,color_label:data.get(line.slug).color,unit_price_cents:data.get(line.slug).price,unlimited_stock:true};
          if(!item||item.size_label!==line.size||(line.product&&(item.unit_price_cents!==line.product.price||item.color_label!==line.product.color))||(!item.unlimited_stock&&item.available_quantity<line.quantity))return render(req,res,{status:409,notice:'Preço, variante ou saldo mudou. Atualize o item no carrinho antes de confirmar.'});
          lines.push({item:{...item,sku:'item-'+lines.length},quantity:line.quantity});
        }
        const assembled=await integration.simulateBasket(lines,delivery.cents);
        if(session.previewReceipt?.quoteId===id)return res.redirect(303,path+'/confirmacao');
        if(assembled.total!==snap.cents+delivery.cents||session.previewQuote!==quote||quote.review!==req.body.review||!picked(quote,snapshot(session,data)))return render(req,res,{status:409,notice:'O carrinho mudou. Revise o pedido novamente.'});
      }catch(error){return render(req,res,{status:error.code==='INVALID_QUOTE'?400:503,notice:error.code==='INVALID_QUOTE'?'Use até 25 itens e 99 pares por pedido.':'Não foi possível validar o pedido. Tente novamente.'});}
    }
    const receipt={id:'TESTE-'+token().slice(0,10).toUpperCase(),quoteId:quote.id,subtotal:snap.cents,total:snap.cents+delivery.cents,delivery,address:{...session.address,cep:destinations.get(quote.destination).display},items:[...session.lines.values()].map(line=>({...line,name:(line.product??data.get(line.slug)).product_name,price:(line.product??data.get(line.slug)).price})),step:0};
    try {recordOrder(receipt);} catch(error){
      if(error.code!=='SEM_ESTOQUE')throw error;
      session.previewQuote=null;
      return render(req,res,{status:409,notice:'O estoque mudou. Atualize as quantidades no carrinho.'});
    }
    session.previewReceipt=receipt;
    session.previewQuote=null;
    session.lines.clear();
    return res.redirect(303,path+'/confirmacao');
  });
  app.get(path+'/pix',(req,res)=>{
    const receipt=current(req)?.previewReceipt;
    if(!receipt)return res.redirect(303,'/carrinho');
    return send(res,200,'<h1 class="page-title">Pagamento via Pix</h1><div class="basket"><section class="checkout-block"><h2>Pix indisponível nesta prévia</h2><p>O gateway está desligado. Nenhuma cobrança foi criada.</p></section><aside class="basket-summary"><h2>Resumo da simulação</h2>'+summaryItems(receipt.items)+'<p>'+esc(receipt.id)+'</p><strong>'+brl(receipt.total)+'</strong><p><a href="'+path+'/acompanhar">Acompanhar teste</a></p></aside></div>');
  });
  app.get(path+'/confirmacao',(req,res)=>{
    const receipt=current(req)?.previewReceipt;
    if(!receipt)return res.redirect(303,'/carrinho');
    const {id,subtotal,total,delivery}=receipt;
    return send(res,200,'<h1 class="page-title">Simulação concluída</h1><p class="notice">Nada foi cobrado ou enviado. Este código não é um rastreio real.</p><p>Referência do teste: <strong>'+id+'</strong></p><p>Produtos: '+brl(subtotal)+'</p><p>Frete fictício ('+delivery.label+'): '+brl(delivery.cents)+' · '+delivery.days+'</p><p class="big-price">Total simulado: '+brl(total)+'</p><p><a class="button lime" href="'+path+'/acompanhar">Ver acompanhamento de teste</a> <a href="'+path+'/pix">Consultar Pix</a> <a href="/catalogo">Voltar ao catálogo</a></p>');
  });

  app.get(path+'/acompanhar',(req,res)=>{
    const receipt=current(req)?.previewReceipt;
    if(!receipt)return res.redirect(303,'/carrinho');
    receipt.step=history(receipt.id).at(-1)?.step??0;
    const entries=stages.map((label,i)=>'<li'+(i===receipt.step?' aria-current="step"':'')+'>'+esc(label)+(i===receipt.step?' <strong>(etapa atual)</strong>':'')+'</li>').join('');
    return send(res,200,'<h1 class="page-title">Acompanhamento de teste</h1><p class="notice">Nenhum pacote real. As etapas são atualizadas pela equipe no painel local.</p><p>Referência: <strong>'+receipt.id+'</strong></p><ol class="tracking-timeline">'+entries+'</ol><aside class="basket-summary"><h2>Itens do pedido de teste</h2>'+summaryItems(receipt.items)+'</aside><p><a href="'+path+'/confirmacao">Voltar à confirmação</a></p>');
  });
}
