/* FGL · Preços 2027 — aplicação da tela precos.html
 * Segurança:
 *  - Este arquivo e o engine.js são públicos: não contêm custos, cotações nem margens.
 *  - Papel vem do Supabase (pricing_role), nunca do e-mail no navegador.
 *  - Custos só existem na memória da sessão do Fred (pricing_config); nada de custo vai para localStorage.
 *  - Troca de conta ou logout recarrega a página e descarta o estado.
 *  - ?demo=1 abre um modo de demonstração isolado: sem Supabase, sem gravar nada.
 */
(function () {
'use strict';
const SUPA_URL = 'https://zytlxglrzjzcybxhhgso.supabase.co', SUPA_KEY = 'sb_publishable_R059JG4GGKZa2aacg3ceHQ_v9vgLSzD';
const E = window.FGLPricing;
const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v, d = 2) => v == null || !isFinite(v) ? '–' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v, d = 3) => v == null || !isFinite(v) ? '–' : 'US$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const num = (v, d = 0) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const clone = o => JSON.parse(JSON.stringify(o));
const toast = m => { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => t.style.display = 'none', 3600); };

// limpa chaves antigas da versão anterior (podiam conter custos)
if (!DEMO) ['fgl_pricing_draft_v1', 'fgl_pricing_published_v1'].forEach(k => { try { localStorage.removeItem(k); } catch (e) { } });

let supa = null, user = null, role = null;
const ST = { draft: null, pub: null }; // draft = {premissas, catalogo} (custos, só Fred) · pub = versão publicada (só preços)
const isFred = () => role === 'fred';
const quoteKey = () => 'fgl_pricing_quote_v2:' + (user && user.id);

/* ════════ PERSISTÊNCIA ════════ */
const DB = {
  async loadDraft() {
    if (DEMO) return null;
    const { data, error } = await supa.from('pricing_config').select('payload').eq('id', 'draft').maybeSingle();
    if (error) throw error;
    return data && data.payload;
  },
  async saveDraft(d) {
    if (DEMO) return;
    const { error } = await supa.from('pricing_config').upsert({ id: 'draft', payload: d, updated_at: new Date().toISOString() });
    if (error) throw error;
  },
  async loadPublished() {
    if (DEMO) return ST.pub;
    const { data, error } = await supa.from('pricing_published').select('versao,payload,published_at').order('versao', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return data ? Object.assign({ versao: data.versao, publicadoEm: data.published_at }, data.payload) : null;
  },
  async quoteList() {
    if (isFred()) {   // Fred: as próprias + as do time (somente leitura), com o e-mail de quem fez
      const { data, error } = await supa.rpc('pricing_team_quotes');
      if (error) throw error;
      return data || [];
    }
    const { data, error } = await supa.from('pricing_quotes').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data || [];
  },
  async quoteLoad(id) {
    const { data, error } = await supa.from('pricing_quotes').select('id,payload,revision,user_id').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  async quoteSave(id, revision, payload) {
    const { data, error } = await supa.rpc('pricing_save_quote', { p_id: id, p_revision: revision, p_payload: payload });
    if (error) throw error;
    if (!data || !Number.isInteger(data.revision)) throw new Error('Resposta inesperada ao salvar');
    return data;
  },
  async publish(pub, priv) {
    if (DEMO) return Object.assign({ versao: 'demo', publicadoEm: new Date().toISOString() }, pub);
    const { data, error } = await supa.rpc('pricing_publish', { p_public: pub, p_private: priv });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.versao == null) throw new Error('resposta inesperada do servidor');
    return Object.assign({ versao: row.versao, publicadoEm: row.published_at }, pub);
  }
};
const PRICER = {
  async mix(itens, c) {
    const cond = typeof c === 'string' ? { condicao: c } : (c || {}), condicao = cond.condicao;
    if (isFred()) {
      if (!ST.draft) throw new Error('carregue as premissas primeiro');
      return { local: true, res: E.calcEmbarque(itens, ST.draft.premissas, ST.draft.catalogo, cond) };
    }
    const { data, error } = await supa.functions.invoke('pricing-quote', { body: Object.assign({ itens }, cond) });
    if (error) throw new Error((data && data.error) || error.message || 'erro no servidor');
    if (!data || !Array.isArray(data.itens) || data.versao == null) throw new Error('resposta inesperada do servidor');
    if (condicao && data.condicao !== condicao) throw new Error('o servidor ainda não calcula por condição de pagamento — peça ao Fred para atualizar a função pricing-quote');
    return { local: false, res: data };
  }
};
const pubPrem = () => (ST.pub && ST.pub.premissasPublicas) || null;
/* ════════ CONDIÇÕES DE PAGAMENTO ════════ */
const CONDS_ATE_NOV26 = ['AV padrão 40/30/30', '50% no pedido / 50% na entrega', '100% antecipado', '30 dias após a entrega', '60 dias após a entrega', '90 dias após a entrega', '30/60/90 dias após a entrega'];
const condAtual = n => (E.CONDICOES_ANTIGAS[n] || n);
function normDraft(d) {
  const P = Object.assign(clone(E.NEUTROS), d.premissas);
  // Rascunho salvo com a lista antiga (padrão de nov/2026, sem edição) → lista atual de condições.
  const ks = Object.keys(P.CondicoesPgto || {});
  if (ks.length === CONDS_ATE_NOV26.length && ks.every(k => CONDS_ATE_NOV26.includes(k))) { P.CondicoesPgto = clone(E.CONDICOES); P.CondicaoPadrao = E.NEUTROS.CondicaoPadrao; }
  if (!P.CondicoesPgto[P.CondicaoPadrao]) P.CondicaoPadrao = P.CondicoesPgto[condAtual(P.CondicaoPadrao)] ? condAtual(P.CondicaoPadrao) : Object.keys(P.CondicoesPgto)[0];
  return { premissas: P, catalogo: d.catalogo };
}
const condLista = () => isFred() && ST.draft ? Object.entries(ST.draft.premissas.CondicoesPgto || E.CONDICOES).map(([nome, parcelas]) => ({ nome, parcelas }))
  : ((ST.pub && ST.pub.tabela && ST.pub.tabela.condicoes) || Object.entries(E.CONDICOES).map(([nome, parcelas]) => ({ nome, parcelas })));
const condPadrao = () => isFred() && ST.draft ? ST.draft.premissas.CondicaoPadrao : ((ST.pub && ST.pub.tabela && ST.pub.tabela.condicao) || E.NEUTROS.CondicaoPadrao);
const pctTxt = x => (Math.round(x * 1000) / 10).toLocaleString('pt-BR') + '%';
const CUSTOM = '__custom';
const parcTxt = parcelas => parcelas.map(([pct, base, d]) => pctTxt(pct) + ' ' + (base === 'P' ? (d ? `${d} dias após o pedido` : 'no pedido') : (d ? `${d} dias após a entrega` : 'na entrega'))).join(' · ');
/** Parcelas da condição personalizada da cotação (campo oculto q-parcelas, JSON [[fração, 'P'|'E', dias]]). */
function parcelasCot() { try { const v = JSON.parse($('q-parcelas').value || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } }
/** Condição atual da cotação: nome da lista ou personalizada (nome = descrição das parcelas). */
function condCot() { return PARC.cond(); }
function descreverCondicao(nome) {
  const c = condLista().find(x => x.nome === nome); if (!c) return nome;
  return c.parcelas.map(([pct, base, d]) => pctTxt(pct) + ' ' + (base === 'P' ? (d ? `${d} dias após o pedido` : 'no pedido') : (d ? `${d} dias após a entrega` : 'na entrega'))).join(' · ') + '.';
}
function fillCondSelects() {
  const opts = condLista().map(c => `<option value="${esc(c.nome)}">${esc(c.nome)}${c.nome === condPadrao() ? ' (tabela)' : ''} — ${esc(parcTxt(c.parcelas))}</option>`).join('');
  for (const id of ['sim-cond', 'q-condicao']) {
    const el = $(id), v = el.value; el.innerHTML = opts + `<option value="${CUSTOM}">Personalizada (definir parcelas)…</option>`;
    el.value = condLista().some(c => c.nome === v) || v === CUSTOM ? v : condPadrao();
  }
}
/* Editor das parcelas da condição personalizada (ex.: 70% no pedido + 30% na entrega; sinal em 1+2 = três parcelas do sinal).
   Usado na Cotação (salvo no campo q-parcelas) e no Simulador (só na tela). */
function mkParc(selId, boxId, read, write, onChange) {
  const P = {
    render() {
      const on = $(selId).value === CUSTOM; $(boxId).hidden = !on; if (!on) return;
      let ps = read(); if (!ps.length) { ps = [[0.7, 'P', 0], [0.3, 'E', 0]]; write(ps); }
      const soma = ps.reduce((t, x) => t + (+x[0] || 0), 0);
      $(boxId).innerHTML = `<table style="max-width:560px"><thead><tr><th>Parcela</th><th>%</th><th>Quando</th><th>Dias depois</th><th></th></tr></thead><tbody>${ps.map((x, k) =>
        `<tr><td>${k + 1}</td><td><input type="number" step="1" min="1" max="100" value="${+(x[0] * 100).toFixed(4)}" data-pk="${k}" data-c="0" style="width:80px"></td>
         <td><select data-pk="${k}" data-c="1"><option value="P" ${x[1] === 'P' ? 'selected' : ''}>do pedido</option><option value="E" ${x[1] === 'E' ? 'selected' : ''}>da entrega</option></select></td>
         <td><input type="number" step="1" min="0" max="365" value="${x[2]}" data-pk="${k}" data-c="2" style="width:80px"></td>
         <td>${ps.length > 1 ? `<button class="btn" data-pdel="${k}">Remover</button>` : ''}</td></tr>`).join('')}</tbody></table>
        <div class="row" style="margin-top:6px">${ps.length < 6 ? '<button class="btn" data-padd="1">＋ Parcela</button>' : ''}<span class="${Math.abs(soma - 1) > 1e-6 ? 'tag warn' : 'tag'}">Soma ${pctTxt(soma)}</span><span class="hint">${esc(parcTxt(ps))}</span></div>`;
      $(boxId).querySelectorAll('[data-pk]').forEach(el => el.addEventListener('change', () => {
        const ps2 = read(), k = +el.dataset.pk, c = +el.dataset.c;
        ps2[k][c] = c === 0 ? Math.max(0, Math.min(100, +el.value || 0)) / 100 : c === 1 ? el.value : Math.max(0, Math.min(365, Math.round(+el.value || 0)));
        P.save(ps2);
      }));
      $(boxId).querySelectorAll('[data-pdel]').forEach(b => b.onclick = () => { const ps2 = read(); ps2.splice(+b.dataset.pdel, 1); P.save(ps2); });
      const add = $(boxId).querySelector('[data-padd]');
      if (add) add.onclick = () => { const ps2 = read(), resto = Math.max(0, 1 - ps2.reduce((t, x) => t + x[0], 0)); ps2.push([resto || 0.1, 'E', 30]); P.save(ps2); };
    },
    save(ps, notify = true) { write(ps); if (notify) { P.render(); if (onChange) onChange(); } },
    ok() { try { E.condicaoPersonalizada(read()); return true; } catch (e) { toast(e.message); return false; } },
    /** Condição escolhida: nome da lista ou personalizada (nome = descrição das parcelas). */
    cond() { const v = $(selId).value; if (v !== CUSTOM) return { condicao: v }; const parcelas = read(); return { condicao: 'Personalizada: ' + parcTxt(parcelas), parcelas }; }
  };
  return P;
}
const PARC = mkParc('q-condicao', 'q-parc-box', parcelasCot, ps => { $('q-parcelas').value = JSON.stringify(ps); }, () => { COT.changed(); COT.render(false); });
let simParcelas = [];
const SIMPARC = mkParc('sim-cond', 'sim-parc-box', () => simParcelas.map(x => x.slice()), ps => { simParcelas = ps.map(x => x.slice()); }, null);
const fatorAtual = local => local ? E.fatorCBS(ST.draft.premissas) : (ST.pub && ST.pub.tabela.fatorCBS);

/* ════════ SIMULADOR ════════ */
const SIM = { last: null,
  catalog() { return isFred() && ST.draft ? E.catalogoPublico(ST.draft.catalogo) : (ST.pub && ST.pub.catalogoPublico) || null; },
  init() {
    const cat = SIM.catalog(), tb = $('sim-in').querySelector('tbody');
    if (!cat) { tb.innerHTML = '<tr><td colspan="6" class="hint">Sem tabela publicada ainda.</td></tr>'; return; }
    tb.innerHTML = cat.produtos.map(p => `<tr data-size="${esc(p.size)}"><td><b>${esc(p.size)}</b> · ${esc(p.nome)}<br><span class="hint">${esc(p.medidas)} · caixa ${num(p.unCaixa)} un</span></td>
      <td><input type="number" step="1000" min="0" value="0"></td><td><select><option>1</option><option>2</option><option>3</option><option>4</option></select></td>
      <td class="mono f"></td><td class="mono c"></td><td class="mono v"></td></tr>`).join('');
    tb.querySelectorAll('input,select').forEach(el => el.addEventListener('input', SIM.preview));
    SIM.preview();
  },
  items() { return [...$('sim-in').querySelectorAll('tbody tr[data-size]')].map(tr => ({ size: tr.dataset.size, qty: Math.round(+tr.querySelector('input').value || 0), artes: +tr.querySelector('select').value })); },
  preview() {
    const cat = SIM.catalog(); if (!cat) return; let cbm = 0;
    $('sim-in').querySelectorAll('tbody tr[data-size]').forEach(tr => {
      const p = cat.produtos.find(x => x.size === tr.dataset.size), q = +tr.querySelector('input').value || 0;
      const cx = Math.ceil(q / p.unCaixa), v = cx * p.caixaCm.reduce((a, b) => a * b, 1) / 1e6; cbm += v;
      const fx = cat.faixas[p.size] || []; let f = fx[0] || 0; fx.forEach(t => { if (t <= q) f = t; });
      tr.querySelector('.f').textContent = q ? num(f) : ''; tr.querySelector('.c').textContent = q ? num(cx) : ''; tr.querySelector('.v').textContent = q ? num(v, 2) : '';
    });
    const P = isFred() && ST.draft ? ST.draft.premissas : pubPrem();
    if (!P) return;
    const L = E.layout(cbm, Object.assign({}, E.NEUTROS, P));
    $('sim-status').textContent = cbm ? `${num(cbm, 1)} CBM → ${L.descricao} · ocupação do último equipamento ${num(L.ocupacaoUltimo * 100)}%` : '';
  },
  async calc() {
    const it = SIM.items().filter(i => i.qty > 0); if (!it.length) return toast('Informe ao menos uma quantidade');
    for (const i of it) if (i.qty / i.artes < 10000) toast(`Atenção: ${i.size} com menos de 10.000 un por arte`);
    try {
      const c = SIMPARC.cond(), condicao = c.condicao; if (c.parcelas && !SIMPARC.ok()) return;
      const { local, res } = await PRICER.mix(it, c);
      if (!local && ST.pub && res.versao !== ST.pub.versao) { ST.pub = await DB.loadPublished(); TAB.render(); toast('Tabela atualizada para a versão ' + res.versao); }
      SIM.last = { res, local, condicao, parcelas: c.parcelas, versao: local ? 'rascunho' : res.versao, fator: local ? fatorAtual(true) : res.fatorCBS }; SIM.render();
    } catch (e) { toast('Não foi possível calcular: ' + (e.message || e)); }
  },
  kpisCapital(res) {
    const rs = res.itens.map(i => ({ i, r: i.rota === 'DIRETA' ? i.direta : i.encomenda })).filter(x => x.r.financeiro);
    if (!rs.length) return '';
    const custo = rs.reduce((s, x) => s + x.r.financeiro.custo, 0), pico = rs.reduce((s, x) => s + x.r.financeiro.picoCaixa, 0);
    const capDias = rs.reduce((s, x) => s + x.r.financeiro.capitalDias, 0), lucro = rs.reduce((s, x) => s + x.i.qty * x.r.lucro, 0);
    return `<div class="kpi"><b>${brl(custo, 0)}</b><span>custo do capital no pedido</span></div><div class="kpi"><b>${brl(pico, 0)}</b><span>pico de caixa empatado</span></div>` +
      (capDias > 0 ? `<div class="kpi"><b>${num(lucro / (capDias / 365) * 100, 0)}% a.a.</b><span>retorno sobre o capital empatado</span></div>` : '');
  },
  render() {
    const { res, local, fator } = SIM.last, L = res.embarque;
    const rows = res.itens.map(i => { const sem = r2(i.preco), com = r2(sem * fator); return { i, sem, com }; });
    const tot = rows.reduce((s, r) => s + r.i.qty * r.com, 0);
    $('sim-kpis').innerHTML = `<div class="kpi"><b>${esc(L.descricao)}</b><span>${num(L.cbm, 1)} CBM · ocupação ${num(L.ocupacaoUltimo * 100)}%</span></div>
      <div class="kpi"><b>${brl(tot)}</b><span>valor do pedido c/ CBS/IBS · ${local ? 'premissas em rascunho' : 'tabela versão ' + esc(SIM.last.versao)}</span></div>` +
      (local ? `<div class="kpi"><b>${brl(res.itens.reduce((s, i) => s + (i.rota === 'DIRETA' ? i.direta : i.encomenda).desembolso, 0), 0)}</b><span>desembolso (rota escolhida)</span></div>
      <div class="kpi"><b>${brl(res.itens.reduce((s, i) => s + i.qty * (i.rota === 'DIRETA' ? i.direta : i.encomenda).lucro, 0), 0)}</b><span>lucro líquido estimado</span></div>` + SIM.kpisCapital(res) : '') +
      `<div class="kpi"><b>${esc(SIM.last.condicao)}</b><span>condição de pagamento</span></div>`;
    const fredCols = local ? '<th>Direta</th><th>Encomenda</th><th>Rota</th><th>Custo efetivo</th><th>Capital/un</th><th>Margem</th>' : '';
    $('sim-out').innerHTML = `<thead><tr><th>Tamanho</th><th>Qtd</th><th>Artes</th><th>Faixa</th>${fredCols}<th>Preço s/ CBS/IBS</th><th>Preço c/ CBS/IBS</th><th>Por caixa c/ CBS/IBS</th><th>Total c/ CBS/IBS</th></tr></thead><tbody>` +
      rows.map(({ i, sem, com }) => { const r = local ? (i.rota === 'DIRETA' ? i.direta : i.encomenda) : null;
        return `<tr><td><b>${esc(i.size)}</b></td><td class="mono">${num(i.qty)}</td><td>${num(i.artes)}</td><td class="mono">${num(i.faixa)}</td>` +
          (local ? `<td class="mono">${brl(i.direta.preco, 4)}</td><td class="mono">${brl(i.encomenda.preco, 4)}</td><td><span class="tag">${esc(i.rota)}</span></td><td class="mono">${brl(r.custoEfetivo, 4)}</td><td class="mono">${brl(r.custoFinanceiroUn || 0, 4)}</td><td class="mono">${num(r.margem * 100, 1)}%${r.pisoAplicado ? ' <span class="tag warn">piso</span>' : ''}</td>` : '') +
          `<td class="mono">${brl(sem)}</td><td class="mono"><b>${brl(com)}</b></td><td class="mono">${brl(com * i.unCaixa)}</td><td class="mono">${brl(com * i.qty)}</td></tr>`; }).join('') + '</tbody>';
    $('sim-note').textContent = 'Mudou a quantidade de algum tamanho? Recalcule — frete e despesas fixas mudam.';
  },
  toQuote() {
    if (!COT.ready) return toast('Aguarde o carregamento das cotações');
    if (!SIM.last) return toast('Calcule o embarque primeiro');
    const { res, fator, versao, condicao, parcelas } = SIM.last;
    if (!COT.opts.length && condicao !== condCot().condicao) {   // cotação vazia: herda a condição do simulador
      if (parcelas) { $('q-condicao').value = CUSTOM; $('q-parcelas').value = JSON.stringify(parcelas); } else $('q-condicao').value = condicao;
      PARC.render(); COT.changed();
    }
    if (condicao !== condCot().condicao) toast('Atenção: a cotação está com outra condição de pagamento — use “Recalcular opções”.');
    COT.opts.push({ condicao, titulo: res.itens.length > 1 ? 'Mix ' + res.itens.map(i => i.size + ' ' + num(i.qty / 1000) + 'k').join(' + ') : `${res.itens[0].size} ${num(res.itens[0].qty)} un`,
      embarque: res.embarque.descricao, versao,
      itens: res.itens.map(i => { const sem = r2(i.preco); return { size: i.size, descricao: COT.desc(i.size), qty: i.qty, artes: i.artes, precoSemCBS: sem, precoComCBS: r2(sem * fator) }; }) });
    COT.render(); show('cot'); toast('Opção adicionada à cotação');
  }
};

/* ════════ TABELA ════════ */
const TAB = { mode: 'com',
  render() {
    const P = ST.pub; if (!P) { $('tab-body').innerHTML = '<p class="hint">Nenhuma tabela publicada ainda.</p>'; $('tab-ver').textContent = ''; return; }
    $('tab-ver').textContent = 'versão ' + P.versao;
    $('tab-info').textContent = `Publicada em ${new Date(P.publicadoEm).toLocaleString('pt-BR')} · câmbio US$ 1 = ${brl(P.tabela.cambio)} · CBS/IBS ${num((P.tabela.aliqCBS + P.tabela.aliqIBS) * 100, 1)}% sobre o preço sem ICMS · faixa = quantidade igual ou imediatamente abaixo do pedido · preços para pagamento “${P.tabela.condicao || 'padrão'}”; outras condições: calcular no Simulador ou na Cotação.`;
    const m = TAB.mode;
    $('tab-body').innerHTML = P.tabela.tamanhos.map(t => `<h3 style="margin:14px 0 6px">${esc(t.nome)} · ${esc(t.medidas)} <span class="hint">caixa ${num(t.unCaixa)} un · 20': ${num(t.capacidade["20'"])} cx · 40': ${num(t.capacidade["40'"])} cx · 40'HC: ${num(t.capacidade["40'HC"])} cx</span></h3>
      <table class="ttab"><thead><tr><th>Quantidade</th><th>1 arte</th><th>2 artes</th><th>3 artes</th><th>4 artes</th></tr></thead><tbody>${t.linhas.map(l => `<tr><td class="mono">${num(l.qty)}</td>${l.cols.map(c => !c ? '<td class="na">—</td>' : `<td class="mono">${m === 'fob' ? usd(c.fobUSD) : brl(m === 'com' ? c.comCBS : c.semCBS)}</td>`).join('')}</tr>`).join('')}</tbody></table>`).join('');
  },
  pdf(doc) { if (!ST.pub) return toast('Nenhuma tabela publicada'); openWin('docs-comercial.html?v=2&doc=' + doc, 'fgl-docs-comercial', { doc, tabela: ST.pub.tabela }); }
};

/* ════════ COTAÇÃO ════════ */
function commercialOptions(opts) {
  return (Array.isArray(opts) ? opts : []).map(o => ({
    titulo: String(o.titulo || ''), embarque: String(o.embarque || ''), condicao: String(o.condicao || ''), versao: typeof o.versao === 'number' ? o.versao : String(o.versao ?? ''),
    itens: (Array.isArray(o.itens) ? o.itens : []).map(i => ({ size: String(i.size || ''), descricao: String(i.descricao || ''),
      qty: Number(i.qty) || 0, artes: Number(i.artes) || 1, precoSemCBS: Number(i.precoSemCBS) || 0, precoComCBS: Number(i.precoComCBS) || 0 }))
  }));
}
const QUOTE_FIELDS = ['q-codigo', 'q-validade', 'q-cliente', 'q-contato', 'q-email', 'q-cidade', 'q-projeto', 'q-visao', 'q-condicao', 'q-parcelas', 'q-cond', 'q-fmt'];
const COT = { opts: [], ready: false, initialized: false, id: null, revision: 0, dirty: false, saving: null, timer: null, blocked: false, defaults: null,
  desc(size) { const p = SIM.catalog().produtos.find(x => x.size === size); return `${p.nome} · ${p.medidas}`; },
  busy(on) { document.querySelectorAll('#pane-cot input, #pane-cot textarea, #pane-cot select, #pane-cot button').forEach(el => { if (el.id !== 'q-retry') el.disabled = on; }); },
  status(text, retry = false) { $('q-save-state').textContent = text; $('q-retry').hidden = !retry; },
  capture() { return { fields: Object.fromEntries(QUOTE_FIELDS.map(id => [id, $(id).value])), opts: commercialOptions(COT.opts) }; },
  apply(payload) {
    const fields = payload && payload.fields || {};
    QUOTE_FIELDS.forEach(id => { $(id).value = typeof fields[id] === 'string' ? fields[id] : COT.defaults[id]; });
    COT.opts = commercialOptions(payload && payload.opts);
    const fq = (payload && payload.fields && payload.fields['q-condicao']) || '';
    if ($('q-condicao').value === '' && fq) $('q-condicao').value = condAtual(fq);   // nomes antigos de condição
    if ($('q-condicao').value === '') $('q-condicao').value = condPadrao();
    COT.opts.forEach(o => { o.condicao = condAtual(o.condicao); });
    PARC.render(); COT.render(false);
  },
  async list() {
    if (DEMO) return;
    const rows = await DB.quoteList();
    COT.rows = rows;
    const opt = q => `<option value="${esc(q.id)}">${esc(q.title || 'Sem título')} · ${esc(new Date(q.updated_at).toLocaleDateString('pt-BR'))}</option>`;
    if (rows.some(q => q.owner_email !== undefined)) {
      const grupos = new Map(); rows.forEach(q => { const g = q.mine ? 'Minhas cotações' : 'Time · ' + q.owner_email; if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(q); });
      $('q-saved').innerHTML = '<option value="">Nova cotação</option>' + [...grupos].sort((a, b) => (b[0] === 'Minhas cotações') - (a[0] === 'Minhas cotações') || a[0].localeCompare(b[0]))
        .map(([g, qs]) => `<optgroup label="${esc(g)}">${qs.map(opt).join('')}</optgroup>`).join('');
      $('q-saved').value = COT.id || ''; return rows.filter(q => q.mine);
    }
    $('q-saved').innerHTML = '<option value="">Nova cotação</option>' + rows.map(q => `<option value="${esc(q.id)}">${esc(q.title || 'Sem título')} · ${esc(new Date(q.updated_at).toLocaleDateString('pt-BR'))}</option>`).join('');
    $('q-saved').value = COT.id || '';
    return rows;
  },
  async init() {
    const cat = SIM.catalog(); if (cat) $('q-size').innerHTML = cat.produtos.map(p => `<option value="${esc(p.size)}">${esc(p.size)} · ${esc(p.nome)}</option>`).join('');
    if (COT.initialized) return;
    COT.busy(true);
    COT.initialized = true;
    if (!COT.defaults) {
      COT.defaults = Object.fromEntries(QUOTE_FIELDS.map(id => [id, $(id).value]));
      QUOTE_FIELDS.forEach(id => { $(id).addEventListener('input', COT.changed); $(id).addEventListener('change', COT.changed); });
      window.addEventListener('beforeunload', e => { if (!DEMO && (COT.dirty || COT.saving)) { e.preventDefault(); e.returnValue = ''; } });
    }
    $('q-saved').onchange = () => COT.open($('q-saved').value);
    if (!DEMO) {
      try { $('q-import-local').hidden = !localStorage.getItem(quoteKey()); } catch (_) { }
      try {
        COT.status('Carregando cotações…');
        const rows = await COT.list();
        if (rows.length) { const q = await DB.quoteLoad(rows[0].id); COT.id = q.id; COT.revision = q.revision; COT.apply(q.payload); $('q-saved').value = q.id; }
        else COT.blank();
      } catch (e) { COT.status('Não foi possível carregar. Confira a migration e tente novamente.', true); COT.initialized = false; return; }
    } else { COT.blank(); $('q-saved').disabled = true; }
    COT.ready = true; COT.busy(false); if (DEMO) $('q-saved').disabled = true;
    COT.status(DEMO ? 'Demonstração · somente nesta sessão' : COT.revision ? 'Salvo no Supabase' : 'Nova cotação · salvamento automático ao editar');
  },
  blank() {
    COT.id = crypto.randomUUID(); COT.revision = 0; COT.dirty = false; COT.blocked = false;
    COT.apply({ fields: COT.defaults, opts: [] });
    const d = new Date(); $('q-codigo').value = 'AV Q' + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + '-' + COT.id.slice(0, 8).toUpperCase();
  },
  changed() {
    if (!COT.ready || COT.readonly) return;
    if (DEMO) return COT.status('Demonstração · somente nesta sessão');
    COT.dirty = true;
    if (COT.blocked) return;
    COT.status('Alterações pendentes…'); clearTimeout(COT.timer);
    COT.timer = setTimeout(() => COT.flush(), 700);
  },
  async flush() {
    clearTimeout(COT.timer);
    if (DEMO) return true;
    if (COT.saving) return COT.saving;
    if (COT.blocked || !COT.ready) return false;
    if (COT.readonly) { COT.dirty = false; return true; }
    if (!COT.dirty) return true;
    COT.saving = (async () => {
      try {
        do {
        while (COT.dirty) {
          const payload = COT.capture(); COT.dirty = false; COT.status('Salvando…');
          try { const row = await DB.quoteSave(COT.id, COT.revision, payload); COT.revision = row.revision; }
          catch (e) { COT.dirty = true; throw e; }
        }
        try { await COT.list(); } catch (_) { /* A gravação já foi confirmada. */ }
        } while (COT.dirty);
        COT.status('Salvo no Supabase');
        return true;
      } catch (e) {
        COT.blocked = e.code === '40001';
        COT.status(COT.blocked ? 'Esta cotação mudou em outro dispositivo. Recarregue para evitar sobrescrever.' : 'Não salvo. Verifique a conexão e tente novamente.', true);
        return false;
      } finally { COT.saving = null; }
    })();
    return COT.saving;
  },
  async retry() {
    if (!COT.ready) return COT.init();
    if (COT.blocked) {
      if (!confirm('Descartar as alterações desta tela e carregar a versão salva no Supabase?')) return;
      try { const q = await DB.quoteLoad(COT.id); COT.revision = q.revision; COT.apply(q.payload); COT.dirty = false; COT.blocked = false; COT.status('Salvo no Supabase'); }
      catch (_) { COT.status('Falha ao recarregar. Tente novamente.', true); }
      return;
    }
    return COT.flush();
  },
  async open(id) {
    if (!COT.ready || !(await COT.flush())) { $('q-saved').value = COT.id || ''; return; }
    if (!id) return COT.newQuote();
    COT.ready = false; COT.busy(true);
    try {
      const q = await DB.quoteLoad(id); COT.id = q.id; COT.revision = q.revision; COT.apply(q.payload);
      const dono = (COT.rows || []).find(r => r.id === q.id);
      COT.setReadonly(q.user_id && user && q.user_id !== user.id ? (dono && dono.owner_email) || 'outro usuário' : null);
      if (!COT.readonly) COT.status('Salvo no Supabase');
    }
    catch (_) { $('q-saved').value = COT.id; COT.status('Não foi possível abrir a cotação. Tente novamente.'); }
    finally { COT.ready = true; COT.busy(false); if (COT.readonly) COT.setReadonly(COT.readonly); }
  },
  /** Cotação de outra pessoa do time (só o Fred abre): somente leitura; dá para gerar o PDF ou duplicar como sua. */
  setReadonly(dono) {
    COT.readonly = dono || null;
    $('q-ro').hidden = !dono; if (dono) $('q-ro-txt').textContent = `Cotação de ${dono} — somente leitura. Para alterar, duplique como sua.`;
    document.querySelectorAll('#pane-cot input, #pane-cot textarea, #pane-cot select, #pane-cot button').forEach(el => {
      if (['q-saved', 'q-dup', 'q-pdf', 'q-new', 'q-fmt'].includes(el.id)) return; el.disabled = !!dono; });
    if (dono) COT.status('Somente leitura');
  },
  async duplicate() {
    if (!COT.readonly) return;
    const titulo = $('q-cliente').value;
    COT.id = crypto.randomUUID(); COT.revision = 0; COT.blocked = false; COT.setReadonly(null);
    const d = new Date(); $('q-codigo').value = 'AV Q' + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + '-' + COT.id.slice(0, 8).toUpperCase();
    COT.dirty = true; await COT.flush(); toast('Cópia criada nas suas cotações' + (titulo ? ': ' + titulo : ''));
  },
  async newQuote() {
    if (!COT.ready || !(await COT.flush())) return;
    COT.setReadonly(null); COT.blank(); $('q-saved').value = ''; COT.status(DEMO ? 'Demonstração · somente nesta sessão' : 'Nova cotação · salvamento automático ao editar');
  },
  async importLocal() {
    if (DEMO || !COT.ready || !(await COT.flush())) return;
    try {
      const old = JSON.parse(localStorage.getItem(quoteKey()) || 'null');
      if (!old || !Array.isArray(old.opts)) return toast('Nenhum rascunho antigo neste navegador');
      COT.blank(); COT.opts = commercialOptions(old.opts); COT.render(); await COT.flush();
    } catch (_) { toast('Não foi possível importar o rascunho antigo'); }
  },
  /** Preço de uma opção na condição escolhida: tabela publicada (condição da tabela, 1 tamanho) ou cálculo do pedido. */
  async priceOption(itens, c) {
    if (itens.length === 1 && !c.parcelas && c.condicao === ((ST.pub && ST.pub.tabela.condicao) || E.NEUTROS.CondicaoPadrao) && ST.pub) {
      const { size, qty, artes } = itens[0];
      const t = ST.pub.tabela.tamanhos.find(x => x.size === size); let l = t.linhas[0]; t.linhas.forEach(x => { if (x.qty <= qty) l = x; });
      const c = l.cols[artes - 1]; if (!c) throw new Error(`com ${artes} artes o mínimo é ${num(10000 * artes)} un`);
      return { embarque: c.embarque, versao: ST.pub.versao, itens: [{ size, descricao: COT.desc(size), qty, artes, precoSemCBS: c.semCBS, precoComCBS: c.comCBS }] };
    }
    const { local, res } = await PRICER.mix(itens.map(i => ({ size: i.size, qty: i.qty, artes: i.artes })), c);
    const fator = local ? fatorAtual(true) : res.fatorCBS;
    return { embarque: res.embarque.descricao, versao: local ? 'rascunho' : res.versao,
      itens: res.itens.map(i => { const sem = r2(i.preco); return { size: i.size, descricao: COT.desc(i.size), qty: i.qty, artes: i.artes, precoSemCBS: sem, precoComCBS: r2(sem * fator) }; }) };
  },
  async addFromTable() {
    if (!COT.ready) return toast('Aguarde o carregamento das cotações');
    if (!ST.pub && !isFred()) return toast('Nenhuma tabela publicada');
    const size = $('q-size').value, qty = Math.round(+$('q-qty').value), artes = +$('q-artes').value, c = condCot(), condicao = c.condicao;
    if (c.parcelas && !PARC.ok()) return;
    if (!Number.isSafeInteger(qty) || !Number.isInteger(artes) || artes < 1 || artes > 4 || qty < 10000 * artes) return toast(`Informe ao menos ${num(10000 * artes)} unidades para ${artes} arte(s)`);
    try {
      const o = await COT.priceOption([{ size, qty, artes }], c);
      COT.opts.push(Object.assign({ titulo: `${size} ${num(qty)} un${artes > 1 ? ' · ' + artes + ' artes' : ''}`, condicao }, o));
      COT.render();
    } catch (e) { toast('Não foi possível calcular: ' + (e.message || e)); }
  },
  async recalc() {
    if (!COT.ready || !COT.opts.length) return;
    const c = condCot(), condicao = c.condicao; if (c.parcelas && !PARC.ok()) return; COT.busy(true);
    try {
      for (const o of COT.opts) Object.assign(o, await COT.priceOption(o.itens, c), { condicao });
      COT.render(); toast('Opções recalculadas para: ' + condicao);
    } catch (e) { toast('Não foi possível recalcular: ' + (e.message || e)); }
    finally { COT.busy(false); }
  },
  remove(k) { if (!COT.ready) return; COT.opts.splice(k, 1); COT.render(); },
  render(save = true) {
    if (save) COT.changed();
    const box = $('q-opts');
    const condAtual = condCot().condicao, diverge = COT.opts.some(o => o.condicao !== condAtual);
    $('q-recalc').hidden = !diverge || !COT.opts.length;
    $('q-cond-hint').textContent = diverge && COT.opts.length ? 'Há opções calculadas com outra condição de pagamento.' : 'Os preços das opções dependem desta condição (custo do capital).';
    if (!COT.opts.length) { box.innerHTML = '<p class="hint">Nenhuma opção ainda.</p>'; return; }
    box.innerHTML = COT.opts.map((o, k) => `<div class="opt"><div class="row"><b>Opção ${String.fromCharCode(65 + k)}</b><span class="grow">${esc(o.titulo)}</span><span class="hint">${esc(o.embarque || '')} · tabela ${esc(o.versao ?? '')} · ${esc(o.condicao || 'condição não registrada')}</span><button class="btn" data-rm="${k}">Remover</button></div>
      <table><thead><tr><th>Item</th><th>Qtd</th><th>Artes</th><th>Unit. s/ CBS/IBS</th><th>Unit. c/ CBS/IBS</th><th>Total c/ CBS/IBS</th></tr></thead><tbody>${o.itens.map(i => `<tr><td>${esc(i.descricao)}</td><td class="mono">${num(i.qty)}</td><td>${num(i.artes)}</td><td class="mono">${brl(i.precoSemCBS)}</td><td class="mono"><b>${brl(i.precoComCBS)}</b></td><td class="mono">${brl(i.qty * i.precoComCBS)}</td></tr>`).join('')}</tbody></table></div>`).join('');
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => COT.remove(+b.dataset.rm));
  },
  pdf() {
    if (!COT.ready) return toast('Aguarde o carregamento das cotações');
    if (!COT.opts.length) return toast('Adicione ao menos uma opção');
    const cat = SIM.catalog();
    const dias = +$('q-validade').value || 15, emissao = new Date(), validade = new Date(Date.now() + dias * 864e5);
    if (COT.opts.some(o => o.condicao !== condCot().condicao) && !confirm('Há opções calculadas com outra condição de pagamento. Gerar o PDF assim mesmo?')) return;
    const cc = condCot(), pag = cc.parcelas ? parcTxt(cc.parcelas) + '.' : descreverCondicao(cc.condicao);
    const linhas = $('q-cond').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const k = l.indexOf(':'); return k > 0 ? [l.slice(0, k).trim(), l.slice(k + 1).trim()] : ['Observação', l]; });
    const ins = linhas.findIndex(c => /^frete/i.test(c[0])); const cond = linhas.slice(); cond.splice(ins >= 0 ? ins : cond.length, 0, ['Pagamento', pag]);
    cond.push(['Validade e câmbio', 'Proposta válida até ' + validade.toLocaleDateString('pt-BR') + '; preços sujeitos ao câmbio no fechamento do pedido.']);
    // ficha do produto a partir dos tamanhos cotados
    const sizes = [...new Set(COT.opts.flatMap(o => o.itens.map(i => i.size)))];
    const prods = sizes.map(s => cat.produtos.find(p => p.size === s)).filter(Boolean);
    const curto = p => p.nome.split(' (')[0].toLowerCase().replace(/^./, c => c.toUpperCase());
    const porTam = (f) => { const v = prods.map(f); return new Set(v).size === 1 ? v[0] : prods.map((p, k) => `${curto(p)}: ${v[k]}`).join(' · '); };
    const specs = [['Material', 'Ráfia PP + laminação BOPP'], ['Impressão', '5 cores (cromia) nos 5 lados'],
      ['Alça', porTam(p => (p.specs[1] || '').replace(/^Alça\s*/i, ''))], ['Embalagem', porTam(p => `caixas com ${p.unCaixa} un`)]];
    const cot = { codigo: $('q-codigo').value, emissao: emissao.toISOString(), validade: validade.toISOString(),
      cliente: $('q-cliente').value || 'Cliente', contato: $('q-contato').value || $('q-email').value, local: $('q-cidade').value, projeto: $('q-projeto').value,
      lead: $('q-visao').value, specs, opcoes: COT.opts.map(o => ({ embarque: o.embarque, itens: o.itens })), cond };
    openWin('proposta.html?v=2', 'fgl-proposta', { cotacao: cot, formato: $('q-fmt').value });
  }
};

/* ════════ PREMISSAS (Fred) ════════ */
const LABELS = [['Geral', [['Cambio', 'Câmbio US$→R$', 4], ['Seguro', 'Seguro (% FOB+frete)', '%'], ['MargemFY', 'Margem FY HK', '%'], ['CilQtd', 'Cilindros por arte', 0], ['CilUSD', 'US$ por cilindro', 2], ['MinPorArte', 'Mínimo un por arte', 0]]],
 ['Tributos importação 2027', [['AliqII', 'II', '%'], ['AliqCBS', 'CBS', '%'], ['AliqIBS', 'IBS', '%'], ['ICMSimpRJ', 'ICMS importação RJ', '%'], ['AliqAFRMM', 'AFRMM', '%'], ['Siscomex', 'Siscomex R$', 2]]],
 ['Logística', [['CapLCL', 'Limite LCL (CBM)', 1], ['CapCtn20', "Cap. 20' (CBM)", 1], ['CapCtn40dry', "Cap. 40' (CBM)", 1], ['CapCtn40', "Cap. 40'HC (CBM)", 1], ['FreteLCL', 'Frete LCL US$/CBM', 2], ['Frete20', "Frete 20' US$", 2], ['Frete40', "Frete 40'HC US$", 2], ['THCctn', 'THC R$/ctn', 2], ['THCmin', 'THC LCL mín R$', 2], ['THCcbm', 'THC LCL R$/CBM', 2]]],
 ['Direta (RJ)', [['D_ArmLCL', 'Armazenagem LCL', 2], ['D_Arm20', "Armazenagem 20'", 2], ['D_Arm40', "Armazenagem 40'HC", 2], ['D_DevCtn', 'Dev. ctn US$', 2], ['D_TRS', 'TRS US$', 2], ['D_ISPS', 'ISPS US$', 2], ['D_Descons', 'Desconsol. US$', 2], ['D_Liber', 'Liberação US$', 2], ['D_Boleto', 'Boleto R$', 2], ['D_Mercante', 'Mercante R$', 2], ['D_OutrosAd', 'Outras aduaneiras R$', 2], ['D_Despach', 'Despachante R$', 2], ['D_FechCamb', 'Fech. câmbio US$', 2], ['D_Motoboy', 'Motoboy R$', 2], ['D_FretePorto', 'Frete porto→depósito R$', 2], ['D_OutrosNAd', 'Outras não aduaneiras R$', 2]]],
 ['Encomenda (trading SC)', [['E_ArmLCL', 'Armazenagem LCL', 2], ['E_ArmCtn', 'Armazenagem/ctn', 2], ['E_AFRMMfixo', 'AFRMM fixo', 2], ['E_Descons', 'Desconsolidação', 2], ['E_IOF', 'IOF', 2], ['E_AdValorem', 'Ad valorem (% CIF)', '%'], ['E_TaxaAdm', 'Taxa adm', 2], ['E_Pesagem', 'Pesagem', 2], ['E_DevVazio', 'Dev. vazio', 2], ['E_Picking', 'Picking R$/CBM', 2], ['E_Carreg', 'Carregamento', 2], ['E_Despach', 'Despachante', 2], ['E_Markup', 'Mark-up trading', '%'], ['E_ICMS', 'ICMS saída SC', '%'], ['E_Repasse', 'Repasse', '%'], ['E_FreteCtn', 'Frete SC→AV R$/ctn', 2], ['E_FreteLCL', 'Frete SC→AV R$/CBM LCL', 2]]],
 ['Venda AV', [['ICMSvenda', 'ICMS venda', '%'], ['Comissao', 'Comissão', '%'], ['MktPct', 'Marketing', '%'], ['CustoFixo', 'Custo fixo', '%'], ['IRCS', 'IRPJ+CSLL', '%'], ['FreteEntrega', 'Frete entrega R$/un', 4], ['Margem', 'MARGEM LÍQUIDA ALVO', '%'], ['SaldoCredor', 'Saldo credor ICMS (1/0)', 0], ['RealizICMS', '% crédito ICMS realizável', '%'], ['TaxaFin', 'Taxa p/ valor presente do crédito ICMS (a.a.)', '%'], ['MesesICMS', 'Meses p/ realizar crédito', 0]]]];
/* Condições de pagamento pré-definidas (Premissas): nome + parcelas; a padrão é a da tabela publicada. */
const PREMC = { edit: null,
  lista() { return ST.draft.premissas.CondicoesPgto; },
  render() {
    const L = PREMC.lista(), P = ST.draft.premissas;
    if (PREMC.edit && !L[PREMC.edit]) PREMC.edit = null;
    $('conds-grid').innerHTML = `<h3 style="margin:14px 0 6px">Condições de pagamento pré-definidas</h3><table style="max-width:820px"><thead><tr><th>Nome</th><th>Parcelas</th><th></th></tr></thead><tbody>${Object.entries(L).map(([n, ps]) =>
      `<tr${n === PREMC.edit ? ' style="background:var(--av-l)"' : ''}><td><b>${esc(n)}</b>${n === P.CondicaoPadrao ? ' <span class="tag">tabela</span>' : ''}</td><td class="hint">${esc(parcTxt(ps))}</td>
       <td style="white-space:nowrap"><button class="btn" data-cedit="${esc(n)}">Editar</button> ${n === P.CondicaoPadrao ? '' : `<button class="btn" data-cdel="${esc(n)}">Excluir</button>`}</td></tr>`).join('')}</tbody></table>
      <div class="row" style="margin-top:6px"><button class="btn" id="cond-add">＋ Nova condição</button><span class="hint">A condição personalizada continua disponível no Simulador e na Cotação para casos específicos.</span></div>
      <div id="cond-edit" ${PREMC.edit ? '' : 'hidden'} style="margin-top:10px"><label>Nome <input id="cond-nome" value="${esc(PREMC.edit || '')}" maxlength="60" style="width:260px"></label>
      <select id="cond-sel" hidden><option value="${CUSTOM}" selected></option></select><div id="cond-box" style="margin-top:6px"></div></div>`;
    $('conds-grid').querySelectorAll('[data-cedit]').forEach(b => b.onclick = () => { PREMC.edit = b.dataset.cedit; PREMC.render(); });
    $('conds-grid').querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => {
      if (!confirm('Excluir a condição “' + b.dataset.cdel + '”?')) return; delete L[b.dataset.cdel]; PREMC.changed(); });
    $('cond-add').onclick = () => { let n = 'Nova condição', k = 2; while (L[n]) n = 'Nova condição ' + k++; L[n] = [[0.5, 'P', 0], [0.5, 'E', 0]]; PREMC.edit = n; PREMC.changed(); };
    if (PREMC.edit) {
      $('cond-nome').onchange = e => {
        const novo = e.target.value.trim(), velho = PREMC.edit;
        if (!novo || novo === CUSTOM || (novo !== velho && L[novo])) { toast('Nome vazio ou já existente'); e.target.value = velho; return; }
        const ent = Object.entries(L).map(([n, ps]) => [n === velho ? novo : n, ps]);
        for (const k of Object.keys(L)) delete L[k]; for (const [n, ps] of ent) L[n] = ps;
        if (P.CondicaoPadrao === velho) P.CondicaoPadrao = novo; PREMC.edit = novo; PREMC.changed();
      };
      mkParc('cond-sel', 'cond-box', () => clone(L[PREMC.edit]), ps => { L[PREMC.edit] = ps; }, () => PREMC.changed()).render();
    }
  },
  changed() { PREM.dirty(); PREMC.render(); fillCondSelects(); PREM.renderCondPadrao(); },
  validar() { for (const [n, ps] of Object.entries(PREMC.lista())) { try { E.condicaoPersonalizada(ps); } catch (e) { throw new Error(`condição “${n}”: ${e.message.replace('Condição personalizada: ', '')}`); } } }
};
const PREM = {
  render() {
    if (!ST.draft) { $('prem-grid').innerHTML = '<p class="hint" style="grid-column:1/-1">Nenhuma premissa carregada. Use “Importar JSON” com o arquivo privado <b>premissas_precos_2027.json</b> e depois “Salvar rascunho”.</p>'; $('quotes-grid').innerHTML = ''; $('prem-check').textContent = ''; return; }
    const P = ST.draft.premissas;
    $('prem-grid').innerHTML = LABELS.map(([sec, arr]) => `<div class="prem-sec">${esc(sec)}</div>` + arr.map(([k, l, f]) => `<label>${esc(l)}<input type="number" step="any" data-k="${k}" data-f="${f}" value="${f === '%' ? +(P[k] * 100).toFixed(4) : P[k]}"></label>`).join('')).join('') +
      `<div class="prem-sec">Rota da tabela</div><label>Rota<select id="prem-rota">${['MELHOR', 'DIRETA', 'ENCOMENDA'].map(r => `<option ${P.Rota === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>`;
    $('prem-grid').querySelectorAll('input[data-k]').forEach(el => el.addEventListener('input', () => PREM.set(el)));
    $('prem-rota').onchange = e => { ST.draft.premissas.Rota = e.target.value; PREM.dirty(); };
    const C = ST.draft.catalogo;
    $('quotes-grid').innerHTML = C.produtos.map(p => `<h3 style="margin:10px 0 4px">${esc(p.size)} · ${esc(p.nome)} · ${esc(p.medidas)}</h3><table><thead><tr><th>Faixa (un)</th><th>FOB US$/un</th><th>Amostra US$</th></tr></thead><tbody>${(C.cotacoes[p.size] || []).map((t, i) => `<tr><td class="mono">${num(t[0])}</td><td><input type="number" step="0.001" value="${t[1]}" data-s="${esc(p.size)}" data-i="${i}" data-c="1"></td><td><input type="number" step="1" value="${t[2]}" data-s="${esc(p.size)}" data-i="${i}" data-c="2"></td></tr>`).join('')}</tbody></table>`).join('');
    $('quotes-grid').querySelectorAll('input[data-s]').forEach(el => el.addEventListener('input', () => { ST.draft.catalogo.cotacoes[el.dataset.s][+el.dataset.i][+el.dataset.c] = +el.value; PREM.dirty(); }));
    PREM.renderCapital();
    PREM.check();
  },
  renderCapital() {
    const P = ST.draft.premissas;
    const campos = [['MargemPorFaixa', 'Margem por faixa (1 = ligada)', 0], ['PisoLucroPedido', 'Lucro mínimo por pedido (R$)', 2], ['TaxaCapitalMes', 'Custo do capital (% ao mês)', '%'],
      ['FornSinal', 'Sinal ao fornecedor (% do FOB)', '%'], ['DiasEmbarque', 'Dias do pedido até o embarque', 0], ['DiasChegada', 'Dias até chegada/nacionalização', 0], ['DiasEntrega', 'Dias até a entrega ao cliente', 0]];
    $('cap-grid').innerHTML = campos.map(([k, l, f]) => `<label>${esc(l)}<input type="number" step="any" data-k="${k}" data-f="${f}" value="${f === '%' ? +(P[k] * 100).toFixed(4) : P[k]}"></label>`).join('') +
      `<label>Condição da tabela publicada<select id="prem-cond">${Object.keys(P.CondicoesPgto || E.CONDICOES).map(n => `<option ${P.CondicaoPadrao === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    $('cap-grid').querySelectorAll('input[data-k]').forEach(el => el.addEventListener('input', () => PREM.set(el)));
    PREMC.render();
    $('prem-cond').onchange = e => { P.CondicaoPadrao = e.target.value; PREM.dirty(); fillCondSelects(); PREMC.render(); };
    const fx = P.MargemFaixas || (P.MargemFaixas = []);
    $('faixas-grid').innerHTML = `<table style="max-width:520px"><thead><tr><th>A partir de (un no pedido)</th><th>Margem líquida</th><th></th></tr></thead><tbody>${fx.map((r, k) =>
      `<tr><td><input type="number" step="1000" min="0" value="${r[0]}" data-fx="${k}" data-c="0"></td><td><input type="number" step="0.5" value="${+(r[1] * 100).toFixed(4)}" data-fx="${k}" data-c="1"> %</td><td><button class="btn" data-fxdel="${k}">Remover</button></td></tr>`).join('')}</tbody></table>
      <button class="btn" id="fx-add" style="margin-top:6px">＋ Faixa</button> <span class="hint">Sem faixas (ou “Margem por faixa” = 0), vale a margem líquida alvo da seção Venda AV.</span>`;
    $('faixas-grid').querySelectorAll('input[data-fx]').forEach(el => el.addEventListener('input', () => { const v = +el.value; if (!isFinite(v)) return; fx[+el.dataset.fx][+el.dataset.c] = el.dataset.c === '1' ? v / 100 : v; PREM.dirty(); }));
    $('faixas-grid').querySelectorAll('[data-fxdel]').forEach(b => b.onclick = () => { fx.splice(+b.dataset.fxdel, 1); PREM.renderCapital(); PREM.dirty(); });
    $('fx-add').onclick = () => { const last = fx[fx.length - 1]; fx.push([last ? last[0] + 50000 : 0, last ? last[1] : P.Margem]); PREM.renderCapital(); PREM.dirty(); };
  },
  renderCondPadrao() { const P = ST.draft.premissas, el = $('prem-cond'); if (!el) return; el.innerHTML = Object.keys(P.CondicoesPgto).map(n => `<option ${P.CondicaoPadrao === n ? 'selected' : ''}>${esc(n)}</option>`).join(''); },
  set(el) { const v = +el.value; if (!isFinite(v)) return; ST.draft.premissas[el.dataset.k] = el.dataset.f === '%' ? v / 100 : v; PREM.dirty(); },
  dirty() { $('prem-state').textContent = 'alterado — não salvo'; $('prem-state').className = 'tag warn'; PREM.check(); },
  check() { try { const r = E.calcEmbarque([{ size: 'M', qty: 80000 }], ST.draft.premissas, ST.draft.catalogo).itens[0]; $('prem-check').textContent = `Agora: M 80.000 → Direta ${brl(r.direta.preco, 4)} · Encomenda ${brl(r.encomenda.preco, 4)}.`; } catch (e) { $('prem-check').textContent = 'Erro: ' + e.message; } },
  async save() {
    if (!ST.draft) return toast('Nada para salvar');
    try { PREMC.validar(); } catch (e) { toast('Corrija antes de salvar — ' + e.message); return false; }
    try { await DB.saveDraft(ST.draft); $('prem-state').textContent = DEMO ? 'demonstração (não salvo)' : 'salvo'; $('prem-state').className = 'tag'; toast(DEMO ? 'Modo demonstração: nada foi salvo' : 'Rascunho salvo no Supabase'); return true; }
    catch (e) { toast('Erro ao salvar: ' + (e.message || e)); return false; }
  },
  async publish() {
    if (!ST.draft) return toast('Carregue as premissas primeiro');
    if (!confirm('Publicar nova tabela para o time comercial?')) return;
    if (!(await PREM.save())) return;
    try {
      const P = ST.draft.premissas;
      const pub = { tabela: E.tabelaPublica(E.tabelaPrecos(P, ST.draft.catalogo)), catalogoPublico: E.catalogoPublico(ST.draft.catalogo),
        premissasPublicas: { CapLCL: P.CapLCL, CapCtn20: P.CapCtn20, CapCtn40dry: P.CapCtn40dry, CapCtn40: P.CapCtn40, ICMSvenda: P.ICMSvenda, AliqCBS: P.AliqCBS, AliqIBS: P.AliqIBS } };
      ST.pub = await DB.publish(pub, { premissas: P, catalogo: ST.draft.catalogo });
      TAB.render(); fillCondSelects(); toast('Tabela publicada — versão ' + ST.pub.versao);
    } catch (e) { toast('Publicação NÃO concluída: ' + (e.message || e)); }
  },
  export() { if (!ST.draft) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(ST.draft, null, 1)], { type: 'application/json' })); a.download = 'premissas_precos_2027.json'; a.click(); },
  import(f) {
    if (!f) return;
    f.text().then(t => { const d = JSON.parse(t); if (!d || !d.premissas || !d.catalogo) throw new Error('arquivo inválido');
      E.calcEmbarque([{ size: d.catalogo.produtos[0].size, qty: 10000 }], d.premissas, d.catalogo); // valida
      ST.draft = normDraft(d); PREM.render(); PREM.dirty(); fillCondSelects(); SIM.init(); COT.init(); if (DEMO) { ST.pub = Object.assign({ versao: 'demo', publicadoEm: new Date().toISOString() }, { tabela: E.tabelaPublica(E.tabelaPrecos(ST.draft.premissas, d.catalogo)), catalogoPublico: E.catalogoPublico(d.catalogo) }); TAB.render(); } })
      .catch(e => toast('Erro: ' + e.message));
  }
};

/* ════════ DOCUMENTOS (abre a página e envia os dados) ════════ */
function openWin(url, type, msg) {
  const w = window.open(url, '_blank'); if (!w) return toast('Libere pop-ups para abrir o documento');
  let sent = false;
  const onMsg = ev => {
    if (ev.origin === location.origin && ev.source === w && ev.data && ev.data.type === type + '-ready' && !sent) {
      sent = true; w.postMessage(Object.assign({}, msg, { type }), location.origin); window.removeEventListener('message', onMsg);
    }
  };
  window.addEventListener('message', onMsg);
  setTimeout(() => { if (!sent) toast('O documento não respondeu — confirme que ' + url.split('?')[0] + ' está publicado'); }, 8000);
}

/* ════════ NAVEGAÇÃO, SESSÃO E BOOT ════════ */
function show(p) { document.querySelectorAll('.pane').forEach(x => x.classList.toggle('active', x.id === 'pane-' + p)); document.querySelectorAll('header .tab').forEach(t => t.classList.toggle('active', t.dataset.pane === p)); }
document.querySelectorAll('header .tab').forEach(t => t.onclick = () => show(t.dataset.pane));
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => { document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b)); TAB.mode = b.dataset.m; TAB.render(); });
function gate(html) { $('gate').innerHTML = html; $('gate').style.display = 'block'; $('app').style.display = 'none'; }

async function boot() {
  if (DEMO) {
    role = 'fred'; $('demo-banner').style.display = 'block'; $('who').textContent = 'demonstração';
  } else {
    if (!window.supabase) return gate('<h2>Sem conexão</h2><p class="hint">Não foi possível carregar o Supabase.</p>');
    supa = window.supabase.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await supa.auth.getSession(); user = data && data.session && data.session.user || null;
    // qualquer troca de conta ou saída descarta tudo o que está carregado
    const uid0 = user && user.id;
    supa.auth.onAuthStateChange((_ev, session) => { if (((session && session.user && session.user.id) || null) !== (uid0 || null)) { ST.draft = null; ST.pub = null; location.reload(); } });
    if (!user) return gate('<h2>Entre para continuar</h2><p class="hint">Faça login no <a href="precificacao.html">PROD BR</a> e volte para esta página.</p>');
    const r = await supa.rpc('pricing_role');
    role = r.error ? null : r.data;
    $('who').textContent = user.email || '';
    if (!role) return gate('<h2>Sem acesso ao módulo de preços</h2><p class="hint">Peça ao Fred para incluir sua conta no time comercial.</p>');
  }
  document.body.classList.toggle('is-fred', isFred());
  $('app').style.display = 'block';
  try {
    if (isFred() && !DEMO) { const d = await DB.loadDraft(); if (d && d.premissas) ST.draft = normDraft(d); }
    ST.pub = await DB.loadPublished();
  } catch (e) { toast('Erro ao carregar: ' + (e.message || e)); }
  if (isFred()) PREM.render();
  fillCondSelects(); $('q-condicao').addEventListener('change', () => { PARC.render(); COT.render(false); }); $('sim-cond').addEventListener('change', () => SIMPARC.render());
  SIM.init(); TAB.render(); await COT.init();
  if (isFred() && !ST.draft) show('prem');
}

Object.assign(window, { SIM, TAB, COT, PREM, PARC, SIMPARC, show });
boot();
})();
