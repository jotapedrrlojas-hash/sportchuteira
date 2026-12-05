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
 const op=async(acao,dados={})=>(await db.query('select public.sc_operacao($1,$2::jsonb) as r',[acao,JSON.stringify(dados)])).rows[0].r;
 await db.exec("create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);insert into auth.users values(gen_random_uuid(),'fixture@example.invalid',now())");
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
  if(acesso.includes('catalogo'))assert.ok(Array.isArray(await op('produtos')));
  else await assert.rejects(op('produtos'),{code:'42501'});
  if(acesso.includes('pedidos'))assert.deepEqual(await op('pedidos',{estado:'confirmed'}),[]);
  else await assert.rejects(op('pedidos'),{code:'42501'});
  if(perfil!=='superadmin'){
   await assert.rejects(op('saude'),{code:'42501'});
   await assert.rejects(op('acesso_usuario',{email:'fixture@example.invalid',perfil:'gerente',ativo:true}),{code:'42501'});
  }
  if(perfil==='superadmin'){
   assert.equal((await op('saude')).produtos,0);
   assert.equal(await op('acesso_usuario',{email:'fixture@example.invalid',perfil:'estoque',ativo:true}),true);
   await assert.rejects(op('acesso_usuario',{email:'fixture@example.invalid',perfil:'superadmin',ativo:true}));
   await rpc('criar_produto',{slug:'produto',nome:'Produto',categoria});
   await rpc('criar_variante',{slug:'produto',sku:'TEST',tamanho:'36',cor:'Lima',centavos:14900,saldo:3});
   assert.equal(await op('publicacao',{slug:'produto',publicar:true,anterior:null}),true);
   assert.equal((await op('produtos',{busca:'produto'}))[0].variantes,1);
   await rpc('salvar_sku',{sku:'TEST',nome:'Produto',nome_anterior:'Produto',cor:'Lima',cor_anterior:'Lima',estoque:4,estoque_anterior:3});
   assert.equal((await rpc('movimentos'))[0].quantidade,1);
   const lote={sku:'TEST',preco_anterior:14900,saldo_anterior:4,preco_centavos:15000,saldo:5};
   await assert.rejects(op('importar_saldos',{itens:[lote,{...lote,sku:'ZZZ'}]}));
   assert.equal((await op('variantes_csv'))[0].saldo,4);
   assert.equal(await op('importar_saldos',{itens:[lote]}),1);
   await assert.rejects(op('importar_saldos',{itens:[lote]}));
   await rpc('abrir_chamado',{assunto:'Revisão'});
   await rpc('alterar_chamado',{id:1,anterior:'Aberto',estado:'Concluído'});
   await rpc('criar_campanha',{nome:'Teste',origem:'instagram',meio:'social'});
   assert.equal((await rpc('campanhas')).length,1);
  }
  await db.exec('reset role');
 }
 const financeira=randomUUID();await db.query("insert into sports.admins(subject_id,role) values ($1,'financeiro')",[financeira]);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[financeira]);
 const ordem=(await db.query("insert into sports.orders(subtotal_cents,shipping_cents) values (29800,1000) returning id")).rows[0].id;
 await db.query("insert into sports.order_items select $1,id,sku,'Produto','36','Lima',2,14900 from sports.variants where sku='TEST'",[ordem]);
 await db.query("insert into sports.payments(order_id,provider,provider_charge_id,idempotency_key,amount_cents,status,expires_at,paid_at) values ($1,'fixture','fixture',gen_random_uuid(),30800,'paid',now(),now())",[ordem]);
 await db.exec('set role authenticated');
 const agregados=(await db.query("select public.sc_relatorio(current_date-1,current_date+1,'week') r")).rows[0].r;
 assert.equal(agregados.ticket,30800);assert.equal(agregados.unidades,2);
 assert.equal(agregados.produtos[0].valor_centavos,29800);assert.equal(agregados.categorias[0].categoria,'Campo');
 assert.equal(agregados.serie[0].recebido,30800);assert.equal(agregados.anterior,0);
 await db.exec('reset role');
 await db.exec('set role anon');
 await assert.rejects(rpc('perfil'),{code:'42501'});
});
