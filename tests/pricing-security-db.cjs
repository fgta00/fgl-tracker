// PostgreSQL WASM (PGlite), with a local auth.uid() stub. No hosted project touched.
// PGLITE_MODULE may point to an existing installation of @electric-sql/pglite.
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const E = require('../assets/pricing/engine.js');
const root = path.resolve(__dirname, '..');
const draft = JSON.parse(fs.readFileSync(path.join(process.env.PRICING_PRIVATE_DIR, 'premissas_precos_2027.json')));
const ids={fred:'00000000-0000-0000-0000-000000000001',seller:'00000000-0000-0000-0000-000000000002',outside:'00000000-0000-0000-0000-000000000003',reviewer:'522a36fb-5716-4292-8b90-a455dfa6341b'};
const pub={tabela:E.tabelaPublica(E.tabelaPrecos(draft.premissas,draft.catalogo)),catalogoPublico:E.catalogoPublico(draft.catalogo),premissasPublicas:Object.fromEntries(['CapLCL','CapCtn20','CapCtn40dry','CapCtn40','ICMSvenda','AliqCBS','AliqIBS'].map(k=>[k,draft.premissas[k]]))};
const bad=structuredClone(pub);bad.custo=1;bad.tabela.margem=1;bad.tabela.tamanhos[0].custo=1;bad.tabela.tamanhos[0].capacidade.custo=1;bad.tabela.tamanhos[0].extras[0].custo=1;bad.tabela.tamanhos[0].linhas[0].cols[0].direta={custo:1};bad.catalogoPublico.produtos[0].custo=1;bad.catalogoPublico.cotacoes={custo:1};bad.catalogoPublico.faixas.custo=[1];bad.premissasPublicas.custo=1;
const quote={fields:{'q-cliente':'Teste','custo':'privado'},opts:[{titulo:'Opção',embarque:'LCL',versao:1,direta:{custo:1},encomenda:{custo:1},margem:1,itens:[{size:'M',descricao:'Sacola',qty:10000,artes:1,precoSemCBS:1,precoComCBS:1.1,custoEfetivo:1}]}]};
(async()=>{const db=new PGlite();let checks=0;
try {
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;grant usage on schema auth,public to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;alter default privileges in schema public grant all on tables to authenticated;`);
 for(const [name,id] of Object.entries(ids))await db.query('insert into auth.users values($1,$2)',[id,name==='fred'?'fred@animaverde.com.br':name+'@example.invalid']);
 await db.exec(fs.readFileSync(path.join(root,'supabase/INSTALAR_PRECOS_2027.sql'),'utf8'));
 await db.query("insert into public.pricing_team(user_id,role) values($1,'vendedor'),($2,'fred')",[ids.seller,ids.reviewer]);
 async function as(name,sql,params=[]) {await db.exec('begin');try{await db.exec('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[ids[name]]);const r=await db.query(sql,params);await db.exec('commit');return r.rows;}catch(e){await db.exec('rollback');throw e;}}
 async function denied(name,sql,params=[]){checks++;await assert.rejects(()=>as(name,sql,params));}
 const version=(await as('fred','select * from pricing_publish($1::jsonb,$2::jsonb)',[bad,draft]))[0].versao;checks++;
 const payload=(await as('seller','select payload from pricing_published'))[0].payload;assert(!/"custo"|"margem"|"direta"|"cotacoes"/.test(JSON.stringify(payload)));assert.deepEqual(payload.tabela,pub.tabela);checks+=2;
 for(const name of ['seller','outside','reviewer']){assert.equal((await as(name,'select * from pricing_config')).length,0);assert.equal((await as(name,'select * from pricing_published_private')).length,0);checks+=2;await denied(name,'select * from pricing_publish($1::jsonb,$2::jsonb)',[pub,draft]);}
 for(const name of ['outside','reviewer']){assert.equal((await as(name,'select * from pricing_published')).length,0);checks++;await denied(name,'select pricing_save_quote($1,0,$2::jsonb)',['00000000-0000-0000-0000-000000000101',quote]);}
 await denied('seller',"insert into pricing_team(user_id,role) values(auth.uid(),'fred') on conflict(user_id) do update set role='fred'");
 assert.equal((await as('seller',"update pricing_published set payload='{}' returning *")).length,0);assert.equal((await as('fred','delete from pricing_published returning *')).length,0);checks+=2;
 // Validate the JSON scalar types too: costs hidden in a permitted scalar must be rejected.
 const nested=structuredClone(pub);nested.tabela.cambio={custo:1};await denied('fred','select * from pricing_publish($1::jsonb,$2::jsonb)',[nested,draft]);
 // Condições de pagamento: nomes e parcelas passam; qualquer objeto dentro das parcelas é recusado.
 assert.equal(payload.tabela.condicao,pub.tabela.condicao);assert.deepEqual(payload.tabela.condicoes,pub.tabela.condicoes);checks+=2;
 const badCond=structuredClone(pub);badCond.tabela.condicoes[0].parcelas[0][1]={margem:0.3};await denied('fred','select * from pricing_publish($1::jsonb,$2::jsonb)',[badCond,draft]);
 const extraCond=structuredClone(pub);extraCond.tabela.condicoes[0].taxa=0.04;await as('fred','select * from pricing_publish($1::jsonb,$2::jsonb)',[extraCond,draft]);checks++;
 assert(!/taxa/.test(JSON.stringify((await as('seller','select payload from pricing_published order by versao desc limit 1'))[0].payload)));checks++;
 quote.fields['q-condicao']='60 dias após a entrega';quote.fields['q-parcelas']='[[0.7,"P",0],[0.3,"E",0]]';quote.opts[0].condicao='60 dias após a entrega';
 const qid='00000000-0000-0000-0000-000000000100';await as('fred','select pricing_save_quote($1,0,$2::jsonb)',[qid,quote]);
 const stored=(await as('fred','select payload from pricing_quotes where id=$1',[qid]))[0].payload;assert(!/custo|direta|encomenda|margem/.test(JSON.stringify(stored)));checks++;assert.equal(stored.fields['q-condicao'],'60 dias após a entrega');assert.equal(stored.opts[0].condicao,'60 dias após a entrega');checks+=2;assert.equal(stored.fields['q-parcelas'],'[[0.7,"P",0],[0.3,"E",0]]');checks++;
 assert.equal((await as('seller','select * from pricing_quotes')).length,0);checks++;await denied('seller','select pricing_save_quote($1,1,$2::jsonb)',[qid,quote]);await denied('seller','select pricing_save_quote($1,0,$2::jsonb)',[qid,quote]);
 await as('fred','select pricing_save_quote($1,1,$2::jsonb)',[qid,quote]);await denied('fred','select pricing_save_quote($1,1,$2::jsonb)',[qid,quote]);assert.equal((await as('fred','select revision from pricing_quotes where id=$1',[qid]))[0].revision,2);checks++;
 await denied('fred',"update pricing_quotes set revision=100 where id=$1",[qid]);
 await denied('seller',"insert into pricing_quotes(id,user_id,payload) values($1,auth.uid(),$2::jsonb)",['00000000-0000-0000-0000-000000000102',quote]);
 // Fred vê as cotações do time (somente leitura); vendedor continua vendo só as próprias.
 const sq='00000000-0000-0000-0000-000000000103';await as('seller','select pricing_save_quote($1,0,$2::jsonb)',[sq,quote]);
 assert.equal((await as('fred','select id from pricing_quotes where id=$1',[sq])).length,1);assert.equal((await as('seller','select id from pricing_quotes')).length,1);checks+=2;
 const team=await as('fred','select * from pricing_team_quotes()');assert.equal(team.find(r=>r.id===sq).owner_email,'seller@example.invalid');assert.equal(team.find(r=>r.id===sq).mine,false);assert.equal(team.find(r=>r.id===qid).mine,true);checks+=3;
 for(const name of ['seller','outside','reviewer'])await denied(name,'select * from pricing_team_quotes()');
 await denied('fred','select pricing_save_quote($1,1,$2::jsonb)',[sq,quote]);await denied('fred','select pricing_save_quote($1,0,$2::jsonb)',[sq,quote]);
 const count=(await db.query('select count(*)::int n from pricing_published')).rows[0].n;
 await db.exec(`create function reject_private() returns trigger language plpgsql as $$begin raise exception 'test rollback';end$$;create trigger reject_private before insert on pricing_published_private for each row execute function reject_private();`);
 await denied('fred','select * from pricing_publish($1::jsonb,$2::jsonb)',[pub,draft]);assert.equal((await db.query('select count(*)::int n from pricing_published')).rows[0].n,count);checks++;await db.exec('drop trigger reject_private on pricing_published_private');
 // Reapplying the forward migration is safe and preserves existing versions/quotes.
 await db.exec(fs.readFileSync(path.join(root,'supabase/INSTALAR_PRECOS_2027.sql'),'utf8'));
 assert.equal((await db.query('select count(*)::int n from pricing_published')).rows[0].n,count);checks++;
 console.log(`PASS: ${checks} database checks (PGlite PostgreSQL; local auth stub), publication projections, atomicity, RLS, quote ownership/revisions and no-cost storage. Version ${version}.`);
}finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1});
