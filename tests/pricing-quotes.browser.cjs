// UI integration test with an in-memory Supabase contract double (no live credentials).
// PLAYWRIGHT_MODULE / CHROMIUM_PATH / CHROMIUM_ARGS_MODULE may point to installed runtime tools.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), E = require('../assets/pricing/engine.js');
const draft = JSON.parse(fs.readFileSync(path.join(process.env.PRICING_PRIVATE_DIR, 'premissas_precos_2027.json')));
const pub = { versao: 1, payload: { tabela: E.tabelaPublica(E.tabelaPrecos(draft.premissas, draft.catalogo)), catalogoPublico: E.catalogoPublico(draft.catalogo) }, published_at: new Date().toISOString() };
const draftCap = structuredClone(draft); Object.assign(draftCap.premissas, { TaxaCapitalMes: 0.04 });
const rows = new Map(); let offline = false, saves = 0;
const sdk = `window.supabase={createClient(){ if(location.search.includes('demo=1'))throw Error('Demo accessed Supabase'); return {auth:{async getSession(){return {data:{session:{user:{id:window.TEST_USER,email:'test@example.invalid'}}}}},onAuthStateChange(){}},async rpc(name,args){return fetch('/__db',{method:'POST',body:JSON.stringify({user:window.TEST_USER,rpc:name,args})}).then(r=>r.json())},from(table){const q={table,eq:[]};const c={select(){return c},eq(k,v){q.eq.push([k,v]);return c},order(){return c},limit(){return c},maybeSingle(){q.single=true;return c},single(){q.single=true;return c},then(a,b){return fetch('/__db',{method:'POST',body:JSON.stringify({...q,user:window.TEST_USER})}).then(r=>r.json()).then(a,b)}};return c}}}}`;
(async () => {
 const server = http.createServer(async (req,res) => {
  if(req.url === '/__db') {
   let raw=''; for await(const chunk of req)raw+=chunk; const q=JSON.parse(raw); let result;
   if(q.rpc==='pricing_role') result={data:'fred'};
   else if(q.rpc==='pricing_save_quote') {
    const a=q.args, old=rows.get(a.p_id);
    if(offline) result={error:{message:'Offline'}};
    else if((a.p_revision===0 && old) || (a.p_revision>0 && (!old || old.user!==q.user || old.revision!==a.p_revision))) result={error:{code:'40001'}};
    else {saves++;const row={id:a.p_id,user:q.user,payload:a.p_payload,revision:(old?.revision||0)+1,title:a.p_payload.fields['q-cliente'],updated_at:new Date().toISOString()};rows.set(row.id,row);result={data:{revision:row.revision}};}
   } else if(q.table==='pricing_quotes') {const own=[...rows.values()].filter(x=>x.user===q.user); result={data:q.single?own.find(x=>q.eq.every(([k,v])=>x[k]===v)):own.reverse()};}
   else if(q.table==='pricing_config') result={data:{payload:draftCap}};
   else if(q.table==='pricing_published') result={data:pub};
   res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(result));
  }
  try {const file=path.join(root,new URL(req.url,'http://local').pathname);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(file));}catch{res.statusCode=404;res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try {
  const args=process.env.CHROMIUM_ARGS_MODULE?require(process.env.CHROMIUM_ARGS_MODULE).args:[];
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args});
  const origin='http://127.0.0.1:'+server.address().port;
  async function page(user='fred',demo=false) {const ctx=await browser.newContext();await ctx.addInitScript(u=>{window.TEST_USER=u},user);await ctx.route('https://**/*',r=>r.request().url().includes('supabase-js')?r.fulfill({contentType:'application/javascript',body:sdk}):r.abort());const p=await ctx.newPage();await p.goto(origin+'/precos.html'+(demo?'?demo=1':''));await p.waitForFunction(()=>COT.ready);await p.evaluate(()=>show('cot'));return p;}
  const a=await page();
  for(const [id,val] of Object.entries({'q-cliente':'Cliente teste','q-contato':'Contato','q-email':'teste@example.invalid','q-cidade':'Rio','q-projeto':'Coleção','q-visao':'Abertura editada','q-cond':'Frete: FOB','q-validade':'30'})) await a.locator('#'+id).fill(val);
  await a.locator('#q-fmt').selectOption('capa');assert.equal(await a.locator('#q-condicao').inputValue(),'AV padrão 40/30/30');await a.evaluate(()=>COT.addFromTable());await a.evaluate(async()=>{document.querySelector('#sim-in tr[data-size=M] input').value='80000';await SIM.calc();SIM.toQuote()});assert.equal(await a.evaluate(()=>COT.opts.length),2);assert(await a.evaluate(()=>COT.flush()));const first=await a.evaluate(()=>COT.id);
  const b=await page();assert.equal(await b.locator('#q-cliente').inputValue(),'Cliente teste');assert.equal(await b.locator('#q-visao').inputValue(),'Abertura editada');assert.equal(await b.locator('#q-fmt').inputValue(),'capa');assert.equal(await b.evaluate(()=>COT.opts.length),2);
  // Condição de pagamento: muda o preço (custo do capital), fica salva e vai para o PDF.
  const antes=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));await b.locator('#q-condicao').selectOption('90 dias após a entrega');assert.equal(await b.locator('#q-recalc').isHidden(),false);
  await b.evaluate(()=>COT.recalc());const depois=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));assert(depois.every((v,k)=>v>antes[k]),'prazo maior deve subir o preço');assert.equal(await b.locator('#q-recalc').isHidden(),true);
  assert(await b.evaluate(()=>COT.flush()));assert.equal(rows.get(first).payload.fields['q-condicao'],'90 dias após a entrega');assert(rows.get(first).payload.opts.every(o=>o.condicao==='90 dias após a entrega'));
  assert(!JSON.stringify(rows.get(first).payload).includes('custoEfetivo'));assert(!JSON.stringify(rows.get(first).payload).includes('desembolso'));
  const popup=b.context().waitForEvent('page');await b.evaluate(()=>COT.pdf());const pdf=await popup;await pdf.waitForLoadState();await pdf.waitForFunction(()=>document.querySelector('#root').textContent.includes('Abertura editada')&&document.querySelector('#root').textContent.includes('100% 90 dias após a entrega'));await pdf.close();
  await b.locator('#q-cliente').fill('Outro dispositivo');assert(await b.evaluate(()=>COT.flush()));await a.locator('#q-cliente').fill('Edição antiga');assert.equal(await a.evaluate(()=>COT.flush()),false);assert.equal(rows.get(first).payload.fields['q-cliente'],'Outro dispositivo');assert.equal(await a.evaluate(()=>COT.blocked),true);
  const c=await page('outra-conta');assert.equal(await c.locator('#q-cliente').inputValue(),'');assert.equal(await c.locator('#q-saved option').count(),1);
  await b.evaluate(()=>COT.newQuote());await b.locator('#q-cliente').fill('Segunda cotação');assert(await b.evaluate(()=>COT.flush()));assert.equal(rows.size,2);await b.evaluate(id=>COT.open(id),first);assert.equal(await b.locator('#q-cliente').inputValue(),'Outro dispositivo');
  offline=true;await b.locator('#q-projeto').fill('Não perder');assert.equal(await b.evaluate(()=>COT.flush()),false);assert.equal(await b.evaluate(()=>COT.dirty),true);offline=false;assert(await b.evaluate(()=>COT.retry()));assert.equal(rows.get(first).payload.fields['q-projeto'],'Não perder');
  const n=await b.evaluate(()=>COT.opts.length);await b.locator('#q-qty').fill('1000');await b.evaluate(()=>COT.addFromTable());assert.equal(await b.evaluate(()=>COT.opts.length),n);
  const demo=await page('fred',true), before=saves;await demo.locator('#q-cliente').fill('Demo');await demo.evaluate(()=>COT.flush());assert.equal(saves,before);assert.deepEqual(await demo.evaluate(()=>Object.keys(localStorage)),[]);
  // Old per-user browser draft is imported only on explicit request, into a new quote.
  await c.evaluate(()=>localStorage.setItem('fgl_pricing_quote_v2:outra-conta',JSON.stringify({opts:[{titulo:'Antiga',itens:[]}]})));await c.reload();await c.waitForFunction(()=>COT.ready);assert.equal(await c.locator('#q-import-local').getAttribute('hidden'),null);await c.evaluate(()=>COT.importLocal());assert.equal([...rows.values()].filter(x=>x.user==='outra-conta').length,1);
  console.log('PASS: payment condition repricing/save/PDF, cross-device restore, full form/options, account isolation UI, multiple quotes, revision conflict, failed save/retry, explicit legacy import, demo without storage, minimum quantity.');
 } finally {if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
