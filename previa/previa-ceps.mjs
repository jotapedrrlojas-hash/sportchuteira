import {registerIntegration} from './integracao-supabase.mjs';
import {stock,catalogEdits} from './pedidos-local.mjs';
import {colorsOf} from './cores-local.mjs';
import {registerLocalAdmin} from './admin-local.mjs';
import {registerCart} from './carrinho-ceps.mjs';
import {createStorefront} from './storefront-redesign.mjs';
import {favicon} from '../server/store-markup.mjs';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
const checkout=join(import.meta.dirname,'..');
const require=createRequire(join(checkout,'server','storefront.mjs'));
const express=require('express');
const assetDir=join(import.meta.dirname,'midia','fotos');
const records=[
  ['campo-adidas-f50','Adidas F50 Elite','Adidas','Campo','Branca, verde e amarelo-lima',14900],
  ['campo-phantom-luna','Nike Phantom Luna Elite','Nike','Campo','Azul e turquesa',14900],
  ['campo-tiempo','Nike Tiempo Legend X Elite','Nike','Campo','Azul, preto e branco',14900],
  ['campo-mizuno','Mizuno Morelia Neo III','Mizuno','Campo','Preta e dourada',14900],
  ['mista-adidas-f50','Adidas F50 Elite','Adidas','Trava mista','Azul, rosa e amarelo-lima',14900],
  ['mista-mercurial-united-001','Nike Air Zoom Mercurial Vapor 16 Elite • United 001','Nike','Trava mista','Roxa e verde-lima',18990],
  ['campo-mercurial-vini-jr','Nike Air Zoom Mercurial Vapor 16 Elite • Vini Jr.','Nike','Campo','Preta, dourada e rosa',18990],
  ['campo-mercurial-scary-good','Nike Air Zoom Mercurial Vapor 16 Elite • Scary Good','Nike','Campo','Rosa e laranja',18990],
  ['campo-mercurial-deja-vu','Nike Air Zoom Mercurial Vapor 16 Elite • Déjà Vu','Nike','Campo','Laranja e preto',18990],
  ['campo-mercurial-max-voltage','Nike Air Zoom Mercurial Vapor 16 Elite • Max Voltage','Nike','Campo','Amarelo-lima e preto',18990]
];
const newRecords=JSON.parse(readFileSync(join(import.meta.dirname,'midia','lote02-stage/lote02-preview.json'),'utf8'));
const newSlugs=new Set(newRecords.map(([slug])=>slug));
records.push(...newRecords);
const lot02AssetDir=join(import.meta.dirname,'midia','lote02-stage/fotos-validadas/');
const thirdRecords=JSON.parse(readFileSync(join(import.meta.dirname,'midia','lote03-stage/lote03-preview.json'),'utf8'));
const thirdSlugs=new Set(thirdRecords.map(([slug])=>slug));
records.push(...thirdRecords);
const lot03AssetDir=join(import.meta.dirname,'midia','lote03-stage/fotos-validadas/');
const fourthRecords=JSON.parse(readFileSync(join(import.meta.dirname,'midia','lote04-stage/lote04-preview.json'),'utf8'));
const fourthSlugs=new Set(fourthRecords.map(([slug])=>slug));
records.push(...fourthRecords);
const lot04AssetDir=join(import.meta.dirname,'midia','lote04-stage/fotos-validadas/');
const fifthRecords=JSON.parse(readFileSync(join(import.meta.dirname,'midia','lote05-stage/lote05-preview.json'),'utf8'));
const fifthSlugs=new Set(fifthRecords.map(([slug])=>slug));
records.push(...fifthRecords);
const lot05AssetDir=join(import.meta.dirname,'midia','lote05-stage/fotos-validadas/');
const slugify=s=>s.toLowerCase().replaceAll(' ','-');
const sizes=Array.from({length:15},(_,i)=>String(32+i));
const cards=records.map(([slug,product_name,brand_name,category_name,color,price])=>({
  slug,product_name,brand_name,category_name,color,price,available:true,has_sale:false,
  storage_key:slug+'.webp',alt_text:product_name+' — '+color,
}));
for(const patch of catalogEdits()){
 const product=cards.find(p=>p.slug===patch.slug);
 if(product)Object.assign(product,{product_name:patch.name,color:patch.color,version:patch.version,alt_text:patch.name+' — '+patch.color});
}
const photos=new Map(cards.map(x=>{
  const photo=readFileSync(join(fifthSlugs.has(x.slug)?lot05AssetDir:fourthSlugs.has(x.slug)?lot04AssetDir:thirdSlugs.has(x.slug)?lot03AssetDir:newSlugs.has(x.slug)?lot02AssetDir:assetDir,x.storage_key));
  if(photo.toString('ascii',0,4)!=='RIFF'||photo.toString('ascii',8,12)!=='WEBP') throw Error('Invalid photo: '+x.storage_key);
  return [x.storage_key,photo];
}));
const group=key=>[...new Set(cards.map(x=>x[key]))].sort().map(name=>({slug:slugify(name),name}));
const db={async query(sql,args=[],color){
  if(sql.includes('WITH matches')) {
    const [q,cat,brand,size,pitch,min,max,available,sale,limit,offset]=args;
    const normalized=s=>s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
    const search=normalized(q).split(/\s+/).filter(Boolean);
    const out=cards.filter(x=>(!color||colorsOf(x.color).includes(color))&&!sale&&search.every(term=>normalized([x.product_name,x.brand_name,x.category_name,x.color].join(' ')).includes(term))&&(!cat||cat===slugify(x.category_name))&&(!brand||brand===slugify(x.brand_name))&&(!size||sizes.includes(size)&&stock(x.slug,size).quantity!==0)&&(!available||sizes.some(n=>stock(x.slug,n).quantity!==0))&&!pitch&&(min==null||x.price>=min)&&(max==null||x.price<=max));
    out.sort((a,b)=>(sql.includes('price ASC')?a.price-b.price:sql.includes('price DESC')?b.price-a.price:0)||a.slug.localeCompare(b.slug));
    return {rows:[{total:out.length,products:out.slice(offset,offset+limit)}]};
  }
  if(sql.includes('DISTINCT category_slug')) return {rows:[{categories:group('category_name'),brands:group('brand_name'),sizes,pitches:[]}]};
  if(sql.includes('WHERE slug = $1')){
    const item=cards.find(x=>x.slug===args[0]);
    return {rows:item?[{...item,description:'',images:[item],variants:sizes.map(size=>({size,color:item.color,price:item.price,sale:null,available:stock(item.slug,size).quantity!==0}))}]:[]};
  }
  throw Error('Unknown preview query');
}};
const app=express();
app.disable('x-powered-by');
const hostedOrigin=process.env.RENDER_EXTERNAL_URL;
if(hostedOrigin){
  const hostname=new URL(hostedOrigin).host;
  app.get('/healthz',(_,res)=>res.sendStatus(200));
  app.use((req,res,next)=>{
    if(req.headers.host!==hostname)return res.sendStatus(421);
    res.set({'Strict-Transport-Security':'max-age=31536000','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'});
    next();
  });
  app.get('/',(_,res)=>res.redirect(303,'/admin'));
  // Painel hospedado usa a mesma identidade visual da loja (server/assets/store.css).
  app.get('/assets/store.css',(_,res)=>res.type('text/css').sendFile(join(checkout,'server','assets','store.css')));
  app.get('/assets/favicon.svg',(_,res)=>res.type('image/svg+xml').send(favicon));
  const integration=process.env.DATABASE_URL ? registerIntegration(express(),express) : null;
  registerLocalAdmin(app,express,cards,integration?.admin);
  app.listen(Number(process.env.PORT || 10000),'0.0.0.0');
}else{
app.use((req,res,next)=>{
  if(!['127.0.0.1:3017','localhost:3017'].includes(req.headers.host)) return res.sendStatus(421);
  res.set({'X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  next();
});
app.get('/preview-media/:file',(req,res)=> {
  const photo=photos.get(req.params.file);
  return photo?res.type('image/webp').send(photo):res.sendStatus(404);
});
const integration=registerIntegration(app,express);
registerCart(app,express,cards,sizes,integration);
const homeSettings = registerLocalAdmin(app,express,cards,integration.admin);
app.use(createStorefront({db,previewProducts:cards,homeSettings,productMediaBaseUrl:'https://127.0.0.1:3017/preview-media/'}));
app.listen(3017,'127.0.0.1',()=>console.log('Local preview ready'));


}
