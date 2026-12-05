import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';

test('gestão administrativa com sete perfis e estoque transacional',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 const dir=new URL('../db/migrations/',import.meta.url);
 for(const nome of (await readdir(dir)).filter(s=>s.endsWith('.sql')).sort())await db.exec(await readFile(new URL(nome,dir),'utf8'));
 const rpc=async(acao,dados={})=>(await db.query('select public.sc_painel($1,$2::jsonb) as r',[acao,JSON.stringify(dados)])).rows[0].r;
 const leitura=['resumo','catalogo','categorias','estoque','movimentos','clientes','entregas','historico','pedidos','financeiro','arquivos','usuarios','auditoria','chamados','campanhas','integracoes'];
 const categoria=(await db.query("insert into sports.categories(slug,name) values ('campo','Campo') returning id")).rows[0].id;
 for(const perfil of ['superadmin','store_admin','gerente','atendimento','marketing','estoque','financeiro']){
  const id=randomUUID();
  await db.query('insert into sports.admins(subject_id,role) values ($1,$2)',[id,perfil]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  await db.exec('set role authenticated');
  assert.equal(await rpc('perfil'),perfil);
  const acesso=await rpc('acesso');
  const report=()=>db.query("select public.sc_relatorio(current_date,current_date,'day') r");
  if(acesso.includes('resumo'))assert.equal((await report()).rows[0].r.unidades,0);
  else await assert.rejects(report(),{code:'42501'});
  for(const acao of leitura){
   if(acesso.includes(acao))assert.notEqual(await rpc(acao),null);
   else await assert.rejects(rpc(acao),{code:'42501'});
  }
  if(perfil==='superadmin'){
   await rpc('criar_produto',{slug:'produto',nome:'Produto',categoria});
   await rpc('criar_variante',{slug:'produto',sku:'TEST',tamanho:'36',cor:'Lima',centavos:14900,saldo:3});
   await rpc('salvar_sku',{sku:'TEST',nome:'Produto',nome_anterior:'Produto',cor:'Lima',cor_anterior:'Lima',estoque:4,estoque_anterior:3});
   assert.equal((await rpc('movimentos'))[0].quantidade,1);
   await rpc('abrir_chamado',{assunto:'Revisão'});
   await rpc('alterar_chamado',{id:1,anterior:'Aberto',estado:'Concluído'});
   await rpc('criar_campanha',{nome:'Teste',origem:'instagram',meio:'social'});
   assert.equal((await rpc('campanhas')).length,1);
  }
  await db.exec('reset role');
 }
 await db.exec('set role anon');
 await assert.rejects(rpc('perfil'),{code:'42501'});
});
