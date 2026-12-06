// Cupons: criar, ativar e desativar. A loja confere tudo no servidor ao criar o pedido.
const brl=c=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const data=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
const centavos=v=>v===''?'':String(Math.round(Number(String(v).replace(',','.'))*100));
const isoLocal=v=>v?new Date(v).toISOString():'';
export async function cupons(box,request,esc,message,recarregar){
 const call=(acao,dados={})=>request('/rest/v1/rpc/sc_cupom',{acao,dados});
 const lista=await call('listar');
 const regra=c=>(c.tipo==='percent'?c.valor+'% nos produtos':brl(c.valor)+' nos produtos')+(c.minimo?' · pedido mínimo '+brl(c.minimo):'')+
  (c.inicio?' · de '+data(c.inicio):'')+(c.fim?' · até '+data(c.fim):'')+(c.limite?' · limite '+c.limite+' usos':'');
 box.innerHTML='<h2>Cupons de desconto</h2><p>O desconto vale só sobre os produtos (o frete não muda). Usos contam pedidos não cancelados; Pix expirado devolve o uso. Cupons não são apagados: desative quando não quiser mais.</p>'+
  '<details class="panel"'+(lista.length?'':' open')+'><summary>Criar cupom</summary><form id="novoCupom">'+
  '<label>Código (letras e números)<input name="codigo" required minlength="3" maxlength="30" pattern="[A-Za-z0-9]{3,30}" autocomplete="off"></label>'+
  '<label>Tipo<select name="tipo" required><option value="percent">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></label>'+
  '<label>Desconto (% de 1 a 90, ou valor em R$)<input name="valor" required inputmode="decimal"></label>'+
  '<label>Pedido mínimo em produtos (R$, opcional; obrigatório e maior que o desconto no valor fixo)<input name="minimo" inputmode="decimal"></label>'+
  '<label>Limite total de usos (opcional)<input name="limite" type="number" min="1" max="1000000"></label>'+
  '<label>Começa em (opcional)<input name="inicio" type="datetime-local"></label>'+
  '<label>Termina em (opcional)<input name="fim" type="datetime-local"></label>'+
  '<button>Criar cupom</button></form></details>'+
  (lista.length?lista.map(c=>'<section class="panel"><strong>'+esc(c.codigo)+'</strong> · '+(c.ativo?'Ativo':'Desativado')+'<p>'+esc(regra(c))+'</p><p>Usado em '+esc(c.usos)+' pedido(s), '+esc(c.pagos)+' pago(s).</p>'+
   '<form data-codigo="'+esc(c.codigo)+'" data-acao="'+(c.ativo?'desativar':'ativar')+'"><button class="secondary">'+(c.ativo?'Desativar':'Ativar')+'</button></form></section>').join(''):'<p>Nenhum cupom criado.</p>');
 const novo=box.querySelector('#novoCupom');
 novo.onsubmit=async e=>{e.preventDefault();const b=novo.querySelector('button');b.disabled=true;
  try{const f=Object.fromEntries(new FormData(novo));
   await call('criar',{codigo:f.codigo,tipo:f.tipo,valor:f.tipo==='fixed'?centavos(f.valor):String(Math.round(Number(String(f.valor).replace(',','.')))),
    minimo:centavos(f.minimo),limite:f.limite,inicio:isoLocal(f.inicio),fim:isoLocal(f.fim)});
   await recarregar();message('Cupom '+f.codigo.toUpperCase()+' criado.');
  }catch(err){message(err.message||'Falha de conexão.')}finally{b.disabled=false}};
 for(const f of box.querySelectorAll('form[data-codigo]'))f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;
  try{await call(f.dataset.acao,{codigo:f.dataset.codigo});await recarregar();message('Cupom '+f.dataset.codigo+' atualizado.')}catch(err){message(err.message||'Falha de conexão.')}finally{b.disabled=false}};
}
