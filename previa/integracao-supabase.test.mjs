import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateOrder,closeSimulation} from './integracao-supabase.mjs';

test('montagem local usa preço e saldo da variante e desfaz a reserva',async t=>{
  t.after(closeSimulation);
  const variant={sku:'TESTE-36',size_label:'36',color_label:'Azul',unit_price_cents:14900,unlimited_stock:false,available_quantity:2};
  for(let i=0;i<2;i++){
    assert.deepEqual(await simulateOrder(variant,2),{subtotal:29800,total:31790});
  }
  await assert.rejects(simulateOrder(variant,3),{code:'OUT_OF_STOCK'});
  assert.deepEqual(await simulateOrder(variant,1),{subtotal:14900,total:16890});
});
