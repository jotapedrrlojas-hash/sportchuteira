import {relatorio,atalhos,pendencias} from './relatorios.js';
export const secoes = {
 resumo:'Visão geral', pedidos:'Pedidos', historico:'Histórico dos pedidos', catalogo:'Produtos e SKUs',
 estoque:'Saldos de estoque', movimentos:'Movimentações', clientes:'Clientes', entregas:'Entregas',
 chamados:'Atendimento', campanhas:'Campanhas', financeiro:'Pagamentos', arquivos:'Imagens do catálogo',
 vitrine:'Editar vitrine', usuarios:'Usuários e acessos', integracoes:'Integrações', auditoria:'Auditoria'
};
export const perfis = {superadmin:'Superadministrador',store_admin:'Administrador da loja',gerente:'Gerente',estoque:'Estoque',atendimento:'Atendimento',marketing:'Marketing',financeiro:'Financeiro'};
const moeda = centavos => (Number(centavos)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const titulos = {valor_centavos:'Valor',id:'ID',meio:'Mídia',posicao:'Posição',origem:'Origem',acao:'Ação',descricao:'Descrição',disponivel:'Disponível',servico:'Serviço',usuario:'Usuário',responsavel:'Responsável'};
const datas = new Set(['data','criado','cadastro','pago','envio']);
function formatar(chave,valor){
 if(valor==null)return '—';
 if(datas.has(chave))return new Date(valor).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
 if(chave==='valor_centavos')return moeda(valor);
 if(chave==='ativo')return valor?'Sim':'Não';
 return String(valor);
}
export function desenharGestao({box,view,data,esc,bindSave,paging,access,filtrar}){
 box.innerHTML='<h2>'+secoes[view]+'</h2>';
 if(view==='resumo'){
  if(data.pendencias)pendencias(box,data.pendencias,esc,access);
  box.insertAdjacentHTML('beforeend','<h3>Resultados do período</h3><form class="periodo"><label>De<input name="inicio" type="date" required></label><label>Até<input name="fim" type="date" required></label><label>Agrupar por<select name="agrupamento"><option value="day">Dia</option><option value="week">Semana</option><option value="month">Mês</option></select></label><button>Aplicar período</button></form><div class="metricas"></div>');
  const f=box.querySelector('form');f.inicio.value=data.inicio;f.fim.value=data.fim;
  f.onsubmit=e=>{e.preventDefault();filtrar(Object.fromEntries(new FormData(f)))};
  for(const [titulo,valor] of [['Pedidos criados',data.pedidos],['Pedidos com pagamento recebido',data.pagos],['Recebido no período',moeda(data.recebido)]]){
   box.querySelector('.metricas').insertAdjacentHTML('beforeend','<article><span>'+titulo+'</span><strong>'+esc(valor)+'</strong></article>');
  }
  const hoje=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  atalhos(f,filtrar,hoje,data.agrupamento);
  relatorio(box,data.relatorio,esc);
  return;
 }
 if(view==='chamados'&&access.includes('abrir_chamado')){
  box.insertAdjacentHTML('beforeend','<details><summary>Abrir chamado</summary><form><label>Assunto<input name="assunto" required maxlength="180"></label><label>Número do pedido (opcional)<input name="pedido" type="number" min="1"></label><button>Abrir chamado</button></form></details>');
  bindSave(box.querySelector('form'),'abrir_chamado',{});
 }
 if(view==='campanhas'){
  box.insertAdjacentHTML('beforeend','<details><summary>Cadastrar campanha</summary><form><label>Nome da campanha<input name="nome" required maxlength="120"></label><label>Origem do tráfego<input name="origem" required maxlength="100" placeholder="instagram"></label><label>Mídia<input name="meio" required maxlength="100" placeholder="social"></label><button>Salvar campanha</button></form></details>');
  bindSave(box.querySelector('form'),'criar_campanha',{});
 }
 if(data.length){
  const campos=Object.keys(data[0]);
  const cabecalho=campos.map(k=>'<th scope="col">'+esc(titulos[k]||k)+'</th>').join('');
  const linhas=data.map(row=>'<tr>'+campos.map(k=>'<td>'+esc(formatar(k,row[k]))+'</td>').join('')+(view==='chamados'?'<td><form data-ticket="'+esc(row.id)+'"><select name="estado" aria-label="Situação do chamado">'+['Aberto','Em atendimento','Concluído'].map(v=>'<option '+(row.estado===v?'selected':'')+'>'+v+'</option>').join('')+'</select><button>Atualizar</button></form></td>':view==='campanhas'?'<td><a href="'+esc('/?'+new URLSearchParams({utm_source:row.origem,utm_medium:row.meio,utm_campaign:row.nome}))+'">Abrir link da campanha</a></td>':'')+'</tr>').join('');
  box.insertAdjacentHTML('beforeend','<div class="tabela" tabindex="0" aria-label="Registros"><table><thead><tr>'+cabecalho+(['chamados','campanhas'].includes(view)?'<th>Ação</th>':'')+'</tr></thead><tbody>'+linhas+'</tbody></table></div>');
  for(const f of box.querySelectorAll('[data-ticket]'))bindSave(f,'alterar_chamado',{id:f.dataset.ticket,anterior:data.find(t=>String(t.id)===f.dataset.ticket).estado});
 }else box.insertAdjacentHTML('beforeend','<p class="panel">Nenhum registro nesta página.</p>');
 box.insertAdjacentHTML('beforeend',paging(data));
}
