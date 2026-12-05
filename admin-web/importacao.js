import {exportar} from './relatorios.js';
function lerCsv(texto){
 const linhas=[];let row=[],valor='',aberto=false,fechado=false;
 for(let i=0;i<texto.length;i++){
  const ch=texto[i];
  if(aberto&&ch==='"'&&texto[i+1]==='"'){valor+='"';i++;continue}
  if(ch==='"'&&aberto){aberto=false;fechado=true;continue}
  if(!aberto&&(ch===';'||ch==='\n'||ch==='\r')){
   row.push(valor);valor='';fechado=false;
   if(ch!==';'){if(ch==='\r'&&texto[i+1]==='\n')i++;if(row.some(s=>s.length))linhas.push(row);row=[]}
   continue;
  }
  if(!aberto&&ch==='"'&&!valor&&!fechado){aberto=true;continue}
  if(!aberto&&(fechado||ch==='"'))throw Error('Aspas inválidas no CSV.');
  valor+=ch;
 }
 if(aberto)throw Error('Campo sem fechamento no CSV.');
 row.push(valor);if(row.some(s=>s.length))linhas.push(row);return linhas;
}
export function importacao(box,operacao,esc){
 box.innerHTML='<h2>Importação e exportação</h2><section class="panel"><h3>Catálogo e estoque por SKU</h3><button id="exportar">Exportar CSV</button></section><form class="panel" id="importar"><h3>Atualizar preços e saldos</h3><p>Use um CSV separado por ponto e vírgula com as colunas sku, preco_centavos e saldo. Selecione até 500 variantes com estoque finito. Você pode usar o arquivo exportado.</p><label>Arquivo CSV<input name="arquivo" type="file" accept=".csv,text/csv" required></label><button>Conferir alterações</button></form><section id="previaCsv" aria-live="polite"></section>';
 const preview=box.querySelector('#previaCsv'),f=box.querySelector('form'),download=box.querySelector('#exportar');
 const registros=async()=>{
  const rows=[];
  for(let pagina=0;pagina<=9999;pagina++){const lote=await operacao('variantes_csv',{pagina});rows.push(...lote);if(lote.length<100)return rows}
  throw Error('Catálogo excedeu o limite de exportação.');
 };
 f.arquivo.onchange=()=>preview.replaceChildren();
 download.onclick=async()=>{download.disabled=true;try{const rows=await registros();const cols=['sku','preco_centavos','saldo','reservado','produto','tamanho','cor','ilimitado'];exportar('catalogo-estoque',cols,rows.map(r=>cols.map(k=>r[k])))}catch(e){preview.textContent=e.message}finally{download.disabled=false}};
 f.onsubmit=async e=>{
  e.preventDefault();preview.replaceChildren();const arquivo=f.arquivo.files[0];const btn=f.querySelector('button');btn.disabled=true;
  try{
   if(!arquivo||arquivo.size>1024*1024)throw Error('Escolha um CSV de até 1 MB.');
   const [cab,...linhas]=lerCsv((await arquivo.text()).replace(/^\uFEFF/,''));
   const cols=['sku','preco_centavos','saldo'].map(k=>cab?.indexOf(k)??-1);
   if(cols.includes(-1)||new Set(cab).size!==cab.length||!linhas.length||linhas.length>500)throw Error('Confira o cabeçalho e o limite de 500 linhas.');
   const base=new Map((await registros()).map(r=>[r.sku,r])),itens=[],vistos=new Set();
   for(const linha of linhas){
    const [sku,p,q]=cols.map(i=>linha[i]?.trim()??''),atual=base.get(sku);
    if(linha.length!==cab.length||!atual||atual.ilimitado||atual.saldo==null||vistos.has(sku)||!/^\d+$/.test(p)||!/^\d+$/.test(q)||Number(p)<1||Number(p)>2147483647||Number(q)<atual.reservado||Number(q)>1000000)throw Error('Confira o SKU, o preço e o saldo na linha '+(vistos.size+2)+'.');
    vistos.add(sku);
    if(Number(p)!==atual.preco_centavos||Number(q)!==atual.saldo)itens.push({sku,preco_centavos:Number(p),saldo:Number(q),preco_anterior:atual.preco_centavos,saldo_anterior:atual.saldo});
   }
   if(arquivo!==f.arquivo.files[0])return;
   if(!itens.length){preview.textContent='O arquivo corresponde aos valores atuais.';return}
   preview.innerHTML='<h3>Alterações a confirmar</h3><div class="tabela"><table><thead><tr><th>SKU</th><th>Preço em centavos</th><th>Saldo</th></tr></thead><tbody>'+itens.map(v=>'<tr><td>'+esc(v.sku)+'</td><td>'+v.preco_anterior+' → '+v.preco_centavos+'</td><td>'+v.saldo_anterior+' → '+v.saldo+'</td></tr>').join('')+'</tbody></table></div><button>Aplicar alterações em '+itens.length+' SKU(s)</button>';
   const aplicar=preview.querySelector('button');aplicar.onclick=async()=>{aplicar.disabled=true;try{const n=await operacao('importar_saldos',{itens});preview.textContent=n+' SKU(s) atualizados.';f.reset()}catch(e){preview.textContent=e.message}};
  }catch(e){preview.textContent=e.message}finally{btn.disabled=false}
 };
}
