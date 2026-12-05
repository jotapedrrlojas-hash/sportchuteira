import {endpoint,key} from './admin/conexao.js';
if(location.pathname==='/'&&!location.search){
  const copy=await fetch(endpoint+'/rest/v1/rpc/sc_vitrine',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(4500)}).then(r=>r.ok?r.json():null).catch(()=>null);
  if(copy){
    const headline=document.querySelector('.hero h1'),subtitle=document.querySelector('.hero-lede');
    if(headline&&copy.headline!=='O JOGO COMEÇA AQUI.')headline.textContent=copy.headline;
    if(subtitle)subtitle.textContent=copy.subtitle;
  }
}
