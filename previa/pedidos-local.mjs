import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const folder = join(process.env.LOCALAPPDATA || homedir(), 'SportsChuteirasPrevia3002');
mkdirSync(folder,{recursive:true});
const db = new DatabaseSync(join(folder,'pedidos.sqlite'));
db.exec(`
 CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, created TEXT NOT NULL, receipt TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS events(id TEXT REFERENCES orders(id), step INTEGER CHECK(step BETWEEN 0 AND 3), actor TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(id,step));
`);
db.exec(`
 CREATE TABLE IF NOT EXISTS sku_stock(slug TEXT,size TEXT,quantity INTEGER CHECK(quantity>=0),version INTEGER NOT NULL,PRIMARY KEY(slug,size));
 CREATE TABLE IF NOT EXISTS catalog_edits(slug TEXT PRIMARY KEY,name TEXT NOT NULL,color TEXT NOT NULL,version INTEGER NOT NULL);
`);
const findStock=db.prepare('SELECT quantity,version FROM sku_stock WHERE slug=? AND size=?');
export const stock=(slug,size)=>findStock.get(slug,size)??{quantity:null,version:0};
export function setStock(slug,size,quantity,version){
  if(stock(slug,size).version!==version)return false;
  db.prepare('INSERT OR REPLACE INTO sku_stock VALUES(?,?,?,?)').run(slug,size,quantity,version+1);
  return true;
}
export const catalogEdits=()=>db.prepare('SELECT * FROM catalog_edits').all();
export function saveProduct(product,name,color,version){
  if((product.version??0)!==version)return false;
  db.prepare('INSERT OR REPLACE INTO catalog_edits VALUES(?,?,?,?)').run(product.slug,name,color,version+1);
  Object.assign(product,{product_name:name,color,version:version+1,alt_text:name+' — '+color});
  return true;
}
export const stages=['Compra simulada concluída','Separação simulada','Envio simulado','Entrega simulada'];
export function recordOrder(receipt) {
  const now=new Date().toISOString();
  db.exec('BEGIN');
  try {
    for(const line of receipt.items){
      const current=stock(line.slug,line.size);
      if(current.quantity===null)continue;
      if(current.quantity<line.quantity){const error=new Error('Saldo insuficiente');error.code='SEM_ESTOQUE';throw error;}
      setStock(line.slug,line.size,current.quantity-line.quantity,current.version);
    }
    db.prepare('INSERT INTO orders VALUES(?,?,?)').run(receipt.id,now,JSON.stringify(receipt));
    db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(receipt.id,0,'Checkout local',now);
    db.exec('COMMIT');
  } catch(error){db.exec('ROLLBACK');throw error;}
}
export function history(id){return db.prepare('SELECT step,actor,at FROM events WHERE id=? ORDER BY step').all(id);}
export function advance(id,step,actor){
  return db.prepare('INSERT INTO events SELECT ?,?,?,? WHERE ? BETWEEN 0 AND 2 AND (SELECT MAX(step) FROM events WHERE id=?)=?').run(id,step+1,actor,new Date().toISOString(),step,id,step).changes===1;
}
export function order(id){
  const row=db.prepare('SELECT receipt FROM orders WHERE id=?').get(id);
  return row ? JSON.parse(row.receipt) : null;
}
export function orderList(step,query,page){
  return db.prepare(`SELECT o.id,o.created,MAX(e.step) AS stage FROM orders o JOIN events e ON e.id=o.id
    WHERE instr(o.id,?)>0 GROUP BY o.id HAVING (?=-1 OR MAX(e.step)=?) ORDER BY o.created DESC,o.id LIMIT 26 OFFSET ?`).all(query,step,step,page*25);
}
