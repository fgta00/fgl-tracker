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
   if(q.rpc==='pricing_role') result={data:q.user==='fred'?'fred':'vendedor'};
   else if(q.rpc==='pricing_team_quotes') result=q.user!=='fred'?{error:{code:'42501'}}:{data:[...rows.values()].reverse().map(x=>({id:x.id,title:x.title,updated_at:x.updated_at,owner_email:x.user+'@example.invalid',mine:x.user===q.user}))};
   else if(q.rpc==='pricing_save_quote') {
    const a=q.args, old=rows.get(a.p_id);
    if(offline) result={error:{message:'Offline'}};
    else if((a.p_revision===0 && old) || (a.p_revision>0 && (!old || old.user!==q.user || old.revision!==a.p_revision))) result={error:{code:'40001'}};
    else {saves++;const row={id:a.p_id,user:q.user,user_id:q.user,payload:a.p_payload,revision:(old?.revision||0)+1,title:a.p_payload.fields['q-cliente'],updated_at:new Date().toISOString()};rows.set(row.id,row);result={data:{revision:row.revision}};}
   } else if(q.table==='pricing_quotes') {const own=[...rows.values()].filter(x=>x.user===q.user||q.user==='fred'); result={data:q.single?own.find(x=>q.eq.every(([k,v])=>x[k]===v)):own.reverse()};}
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
  await a.locator('#q-fmt').selectOption('capa');assert.equal(await a.locator('#q-condicao').inputValue(),'AV padrão 50/50');await a.evaluate(()=>COT.addFromTable());await a.evaluate(async()=>{document.querySelector('#sim-in tr[data-size=M] input').value='80000';await SIM.calc();SIM.toQuote()});assert.equal(await a.evaluate(()=>COT.opts.length),2);assert(await a.evaluate(()=>COT.flush()));const first=await a.evaluate(()=>COT.id);
  const b=await page();assert.equal(await b.locator('#q-cliente').inputValue(),'Cliente teste');assert.equal(await b.locator('#q-visao').inputValue(),'Abertura editada');assert.equal(await b.locator('#q-fmt').inputValue(),'capa');assert.equal(await b.evaluate(()=>COT.opts.length),2);
  // Condição de pagamento: muda o preço (custo do capital), fica salva e vai para o PDF.
  const antes=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));await b.locator('#q-condicao').selectOption('40/30/30');assert.equal(await b.locator('#q-recalc').isHidden(),false);
  await b.evaluate(()=>COT.recalc());const depois=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));assert(depois.every((v,k)=>v>antes[k]),'prazo maior deve subir o preço');assert.equal(await b.locator('#q-recalc').isHidden(),true);
  assert(await b.evaluate(()=>COT.flush()));assert.equal(rows.get(first).payload.fields['q-condicao'],'40/30/30');assert(rows.get(first).payload.opts.every(o=>o.condicao==='40/30/30'));
  assert(!JSON.stringify(rows.get(first).payload).includes('custoEfetivo'));assert(!JSON.stringify(rows.get(first).payload).includes('desembolso'));
  const popup=b.context().waitForEvent('page');await b.evaluate(()=>COT.pdf());const pdf=await popup;await pdf.waitForLoadState();await pdf.waitForFunction(()=>document.querySelector('#root').textContent.includes('Abertura editada')&&document.querySelector('#root').textContent.includes('40% no pedido · 30% na entrega · 30% 30 dias após a entrega'));
  // PDF editável: liga a edição, altera o texto e confere que o original da cotação não muda.
  await pdf.click('#btn-ed');assert.equal(await pdf.getAttribute('#root .pg','contenteditable'),'true');await pdf.evaluate(()=>{const h=document.querySelector('#root .to h1');h.textContent='Cliente ajustado no PDF';h.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await pdf.locator('#btn-undo').isHidden(),false);await pdf.click('#btn-ed');assert.equal(await pdf.getAttribute('#root .pg','contenteditable'),null);assert(await pdf.evaluate(()=>document.querySelector('#root').textContent.includes('Cliente ajustado no PDF')));
  // Trocar o formato preserva as edições (1 página ↔ com capa), inclusive as da capa.
  const fmt0=await pdf.inputValue('#sel-fmt');await pdf.selectOption('#sel-fmt',fmt0==='capa'?'1p':'capa');await pdf.selectOption('#sel-fmt','capa');
  assert.equal(await pdf.locator('#root .pg.cover').count(),1);assert(await pdf.evaluate(()=>document.querySelector('#root').textContent.includes('Cliente ajustado no PDF')));
  await pdf.evaluate(()=>{document.querySelector('#root .pg.cover h1').textContent='Capa editada';});await pdf.selectOption('#sel-fmt','1p');assert.equal(await pdf.locator('#root .pg.cover').count(),0);
  assert(await pdf.evaluate(()=>document.querySelector('#root').textContent.includes('Cliente ajustado no PDF')));await pdf.selectOption('#sel-fmt','capa');assert(await pdf.evaluate(()=>document.querySelector('#root .pg.cover h1').textContent==='Capa editada'));await pdf.close();
  // Condição personalizada: 70% no pedido + 30% na entrega
  const p90=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));await b.locator('#q-condicao').selectOption('__custom');assert.equal(await b.locator('#q-parc-box').isHidden(),false);
  await b.evaluate(()=>PARC.save([[0.7,'P',0],[0.3,'E',0]]));await b.evaluate(()=>COT.recalc());const p70=await b.evaluate(()=>COT.opts.map(o=>o.itens[0].precoComCBS));assert(p70.every((v,k)=>v<p90[k]),'70/30 mais barato que 40/30/30');
  assert(await b.evaluate(()=>COT.flush()));assert.equal(rows.get(first).payload.fields['q-condicao'],'__custom');assert.equal(rows.get(first).payload.fields['q-parcelas'],'[[0.7,"P",0],[0.3,"E",0]]');assert(rows.get(first).payload.opts.every(o=>o.condicao.startsWith('Personalizada: 70%')));
  const pop2=b.context().waitForEvent('page');await b.evaluate(()=>COT.pdf());const pdf2=await pop2;await pdf2.waitForFunction(()=>document.querySelector('#root').textContent.includes('70% no pedido · 30% na entrega'));await pdf2.close();
  const b2=await page();assert.equal(await b2.locator('#q-condicao').inputValue(),'__custom');assert.equal(await b2.locator('#q-parc-box').isHidden(),false);await b2.close();
  // Simulador com condição personalizada; cotação vazia herda a condição ao receber a opção.
  const d=await page();await d.evaluate(()=>COT.newQuote());await d.evaluate(()=>show('sim'));await d.evaluate(()=>{document.querySelector('#sim-in tr[data-size=M] input').value='80000';});
  await d.locator('#sim-cond').selectOption('40/30/30');await d.evaluate(()=>SIM.calc());const pAV=await d.evaluate(()=>SIM.last.res.itens[0].preco);
  await d.locator('#sim-cond').selectOption('__custom');assert.equal(await d.locator('#sim-parc-box').isHidden(),false);await d.evaluate(()=>SIMPARC.save([[0.4,'P',0],[0.3,'E',0],[0.3,'E',30]]));
  await d.evaluate(()=>SIM.calc());const sc=await d.evaluate(()=>({c:SIM.last.condicao,p:SIM.last.res.itens[0].preco}));assert(sc.c.startsWith('Personalizada: 40% no pedido'));assert(Math.abs(sc.p-pAV)<1e-9,'personalizada = condição equivalente da lista');
  await d.evaluate(()=>SIM.toQuote());assert.equal(await d.locator('#q-condicao').inputValue(),'__custom');assert.equal(await d.evaluate(()=>COT.opts[0].condicao),sc.c);assert.equal(await d.locator('#q-recalc').isHidden(),true);await d.close();
  await b.locator('#q-cliente').fill('Outro dispositivo');assert(await b.evaluate(()=>COT.flush()));await a.locator('#q-cliente').fill('Edição antiga');assert.equal(await a.evaluate(()=>COT.flush()),false);assert.equal(rows.get(first).payload.fields['q-cliente'],'Outro dispositivo');assert.equal(await a.evaluate(()=>COT.blocked),true);
  const c=await page('outra-conta');assert.equal(await c.locator('#q-cliente').inputValue(),'');assert.equal(await c.locator('#q-saved option').count(),1);
  await b.evaluate(()=>COT.newQuote());await b.locator('#q-cliente').fill('Segunda cotação');assert(await b.evaluate(()=>COT.flush()));assert.equal(rows.size,2);await b.evaluate(id=>COT.open(id),first);assert.equal(await b.locator('#q-cliente').inputValue(),'Outro dispositivo');
  offline=true;await b.locator('#q-projeto').fill('Não perder');assert.equal(await b.evaluate(()=>COT.flush()),false);assert.equal(await b.evaluate(()=>COT.dirty),true);offline=false;assert(await b.evaluate(()=>COT.retry()));assert.equal(rows.get(first).payload.fields['q-projeto'],'Não perder');
  const n=await b.evaluate(()=>COT.opts.length);await b.locator('#q-qty').fill('1000');await b.evaluate(()=>COT.addFromTable());assert.equal(await b.evaluate(()=>COT.opts.length),n);
  const demo=await page('fred',true), before=saves;await demo.locator('#q-cliente').fill('Demo');await demo.evaluate(()=>COT.flush());assert.equal(saves,before);assert.deepEqual(await demo.evaluate(()=>Object.keys(localStorage)),[]);
  // Vendedor (sem papel fred): PROD ASIA e Premissas não aparecem.
  assert.deepEqual(await demo.evaluate(()=>{document.body.classList.remove('is-fred');return [...document.querySelectorAll('.fred')].filter(e=>e.getClientRects().length).length;}),0);
  // Old per-user browser draft is imported only on explicit request, into a new quote.
  await c.evaluate(()=>localStorage.setItem('fgl_pricing_quote_v2:outra-conta',JSON.stringify({opts:[{titulo:'Antiga',itens:[]}]})));await c.reload();await c.waitForFunction(()=>COT.ready);assert.equal(await c.locator('#q-import-local').getAttribute('hidden'),null);await c.evaluate(()=>COT.importLocal());assert.equal([...rows.values()].filter(x=>x.user==='outra-conta').length,1);
  // Fred abre a cotação do vendedor: somente leitura, PDF liberado, duplicar cria cópia dele.
  const f=await page();const grupos=await f.evaluate(()=>[...document.querySelectorAll('#q-saved optgroup')].map(g=>g.label));assert(grupos.includes('Minhas cotações')&&grupos.includes('Time · outra-conta@example.invalid'));
  const vid=[...rows.values()].find(x=>x.user==='outra-conta').id;await f.evaluate(id=>COT.open(id),vid);assert.equal(await f.locator('#q-ro').isHidden(),false);assert.equal(await f.locator('#q-cliente').isDisabled(),true);assert.equal(await f.locator('#q-pdf').isDisabled(),false);
  const antesF=saves;await f.evaluate(()=>COT.changed());assert(await f.evaluate(()=>COT.flush()));assert.equal(saves,antesF);
  await f.evaluate(()=>COT.duplicate());assert.equal(await f.locator('#q-ro').isHidden(),true);assert.equal(await f.locator('#q-cliente').isDisabled(),false);assert.equal(saves,antesF+1);assert.equal(rows.get(await f.evaluate(()=>COT.id)).user,'fred');assert.equal(rows.get(vid).user,'outra-conta');
  console.log('PASS: Fred sees team quotes read-only + duplicate, editable PDF, custom payment terms (quote + simulator), payment condition repricing/save/PDF, cross-device restore, full form/options, account isolation UI, multiple quotes, revision conflict, failed save/retry, explicit legacy import, demo without storage, minimum quantity.');
 } finally {if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
