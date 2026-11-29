/* FGL · Motor de custo e preço de sacolas importadas (regime 2027)
 * Porta fiel da planilha "Calculadora_Sacolas_Direta_x_Encomenda_2027.xlsx" (abas Direta, Encomenda,
 * Container Mix, Tabela Interna e Tabela Comercial). A planilha é o oráculo dos testes:
 * tests/pricing-parity.test.mjs compara este motor com valores exportados do Excel.
 *
 * Sem dependências e SEM DADOS: premissas e catálogo são sempre passados como parâmetro.
 * Funciona no navegador (window.FGLPricing), no Node (module.exports) e no Deno (globalThis).
 * Todos os valores monetários em R$, salvo sufixo USD.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FGLPricing = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ PARÂMETROS
  // Este arquivo é público (GitHub Pages): contém SÓ a matemática. Custos, cotações e margens
  // nunca ficam aqui — vêm do Supabase (pricing_config / pricing_published_private) ou de um
  // JSON privado importado pelo Fred.
  const NEUTROS = Object.freeze({ CapLCL: 15, CapCtn20: 28, CapCtn40dry: 56, CapCtn40: 69, AliqIPI: 0, CBSnaBaseICMS: 0,
    Rota: 'MELHOR', MinPorArte: 10000, AmostraPorArte: true });
  const OBRIGATORIAS = ['Cambio', 'Seguro', 'MargemFY', 'CilQtd', 'CilUSD', 'AliqII', 'AliqCBS', 'AliqIBS', 'ICMSimpRJ',
    'AliqAFRMM', 'Siscomex', 'FreteLCL', 'Frete20', 'Frete40', 'THCmin', 'THCcbm', 'THCctn',
    'D_ArmLCL', 'D_Arm20', 'D_Arm40', 'D_DevCtn', 'D_TRS', 'D_ISPS', 'D_Descons', 'D_Liber', 'D_Boleto', 'D_Mercante',
    'D_OutrosAd', 'D_Despach', 'D_FechCamb', 'D_Motoboy', 'D_FretePorto', 'D_OutrosNAd',
    'E_ArmLCL', 'E_ArmCtn', 'E_AFRMMfixo', 'E_Descons', 'E_IOF', 'E_AdValorem', 'E_TaxaAdm', 'E_Pesagem', 'E_DevVazio',
    'E_Picking', 'E_Carreg', 'E_Despach', 'E_Markup', 'E_ICMS', 'E_Repasse', 'E_FreteCtn', 'E_FreteLCL',
    'ICMSvenda', 'Comissao', 'MktPct', 'CustoFixo', 'IRCS', 'FreteEntrega', 'Margem', 'SaldoCredor', 'RealizICMS',
    'TaxaFin', 'MesesICMS'];

  // ------------------------------------------------------------------ HELPERS
  const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
  function prem(p) {
    const P = Object.assign({}, NEUTROS, p || {});
    const falta = OBRIGATORIAS.filter(k => typeof P[k] !== 'number' || !isFinite(P[k]));
    if (falta.length) throw new Error('Premissas ausentes ou inválidas: ' + falta.join(', '));
    return P;
  }
  const cat_ = c => { if (!c || !c.produtos || !c.cotacoes) throw new Error('Catálogo ausente'); return c; };
  const produto = (cat, size) => {
    const p = cat.produtos.find(x => x.size === size);
    if (!p) throw new Error('Tamanho desconhecido: ' + size);
    return p;
  };
  const cbmCaixa = p => (p.caixaCm[0] * p.caixaCm[1] * p.caixaCm[2]) / 1e6;
  const realizEfetivo = P => P.RealizICMS / Math.pow(1 + P.TaxaFin, P.MesesICMS / 12);
  const fatorCBS = P => 1 + (1 - P.ICMSvenda) * (P.AliqCBS + P.AliqIBS);

  /** Faixa da cotação: maior faixa ≤ qtd; abaixo da primeira usa a primeira. */
  function faixa(cat, size, qty) {
    const tab = cat.cotacoes[size];
    if (!tab || !tab.length) throw new Error('Sem cotação para ' + size);
    let row = tab[0];
    for (const t of tab) if (t[0] <= qty) row = t;
    return { faixa: row[0], fobUSD: row[1], amostraUSD: row[2] };
  }

  /** Monta o embarque: 40'HC cheios + resto em LCL, 20' ou mais um 40'HC. */
  function layout(cbm, P) {
    const n40a = Math.floor(cbm / P.CapCtn40 + 1e-12);
    const resto = cbm - n40a * P.CapCtn40;
    const tipo = resto <= 0.0001 ? '-' : resto <= P.CapLCL ? 'LCL' : resto <= P.CapCtn20 ? "20'" : "40'HC";
    const n20 = tipo === "20'" ? 1 : 0;
    const n40 = n40a + (tipo === "40'HC" ? 1 : 0);
    const lcl = tipo === 'LCL' ? resto : 0;
    const nCtn = n20 + n40;
    const unid = nCtn + (lcl > 0 ? 1 : 0);
    const freteUSD = n20 * P.Frete20 + n40 * P.Frete40 + (lcl > 0 ? Math.max(lcl, 1) * P.FreteLCL : 0);
    const cap = tipo === "20'" ? P.CapCtn20 : tipo === "40'HC" ? P.CapCtn40 : tipo === 'LCL' ? P.CapLCL : 1;
    const parts = [];
    if (n40) parts.push(n40 + "x40'HC");
    if (n20) parts.push("1x20'");
    if (lcl > 0) parts.push('LCL ' + lcl.toFixed(1) + ' CBM');
    return { cbm, n40, n20, lcl, nCtn, unid, freteUSD, tipoResto: tipo, ocupacaoUltimo: tipo === '-' ? 1 : resto / cap,
             descricao: parts.join(' + ') || '-' };
  }

  /** Preço com margem-alvo a partir do custo líquido e do crédito de ICMS de entrada (por unidade). */
  function precificar(liqu, icmsu, P) {
    const rv = realizEfetivo(P);
    const o = P.Comissao + P.MktPct + P.CustoFixo + P.IRCS;
    const m = P.Margem;
    const FE = P.FreteEntrega;
    const p1 = (liqu + FE + icmsu * (1 - rv)) / (1 - (P.ICMSvenda + o) - m + P.ICMSvenda * (1 - rv));
    let preco;
    if (P.SaldoCredor === 1) preco = (liqu + FE + icmsu * (1 - rv)) / (1 - o - m - P.ICMSvenda * rv);
    else preco = icmsu >= P.ICMSvenda * p1 ? p1 : (liqu + FE) / (1 - (P.ICMSvenda + o) - m);
    const sobra = icmsu - P.ICMSvenda * preco;
    const acum = P.SaldoCredor === 1 ? sobra : Math.max(0, sobra);
    const efet = P.SaldoCredor === 1 ? liqu + icmsu * (1 - rv) : liqu + acum * (1 - rv);
    const lucro = preco * (1 - o - P.ICMSvenda * (P.SaldoCredor === 1 ? rv : 1)) - FE - efet;
    return { preco, precoComCBS: preco * fatorCBS(P), custoEfetivo: efet, creditoIcmsSobra: acum, lucro,
             margem: preco ? lucro / preco : 0 };
  }

  /**
   * Calcula um embarque (um ou vários tamanhos).
   * @param {Array<{size:string, qty:number, artes?:number}>} itens
   * @returns {{embarque, itens:[{size, qty, artes, faixa, fobUSD, direta, encomenda, fy, rota, preco, precoComCBS}]}}
   */
  function calcEmbarque(itens, premissas, catalogo, opts) {
    const P = prem(premissas);
    const cat = cat_(catalogo);
    const amostraPorArte = opts && 'amostraPorArte' in opts ? opts.amostraPorArte : P.AmostraPorArte;
    const C = P.Cambio;
    const its = itens.filter(i => i.qty > 0).map(i => {
      const p = produto(cat, i.size);
      const f = faixa(cat, i.size, i.qty);
      const artes = i.artes || 1;
      const caixas = Math.ceil(i.qty / p.unCaixa);
      return { size: i.size, qty: i.qty, artes, faixa: f.faixa, fobUSD: f.fobUSD,
               amostraUSD: f.amostraUSD * (amostraPorArte ? artes : 1),
               cilUSD: artes * P.CilQtd * P.CilUSD, caixas, cbm: caixas * cbmCaixa(p), unCaixa: p.unCaixa };
    });
    const cbm = its.reduce((s, i) => s + i.cbm, 0);
    const L = layout(cbm, P);
    const lclThc = L.lcl > 0 ? Math.max(P.THCmin, L.lcl * P.THCcbm) : 0;
    const out = its.map(i => {
      const sh = cbm ? i.cbm / cbm : 0;
      const fobU = i.qty * i.fobUSD;
      const fob = fobU * C;
      const frt = L.freteUSD * sh * C;
      const seg = (fobU + L.freteUSD * sh) * P.Seguro * C;
      const cif = fob + frt + seg;
      const ii = cif * P.AliqII;
      const cil = (i.cilUSD + i.amostraUSD) * C;
      // ---- Direta
      const dAfr = frt * P.AliqAFRMM;
      const dSis = P.Siscomex * sh;
      const dCbs = (cif + ii + dAfr + dSis) * (P.AliqCBS + P.AliqIBS);
      const dIcms = (cif + ii + dAfr + dSis + P.CBSnaBaseICMS * dCbs) / (1 - P.ICMSimpRJ) * P.ICMSimpRJ;
      const dDesp = sh * (L.nCtn * P.THCctn + lclThc + L.n20 * P.D_Arm20 + L.n40 * P.D_Arm40 + (L.lcl > 0 ? P.D_ArmLCL : 0)
        + L.nCtn * (P.D_DevCtn + P.D_TRS + P.D_ISPS) * C + (P.D_Descons + P.D_Liber) * C + P.D_Boleto + P.D_Mercante
        + P.D_OutrosAd + P.D_Despach + P.D_FechCamb * C + P.D_Motoboy + P.D_FretePorto * L.unid + P.D_OutrosNAd);
      const dBruto = fob + frt + seg + ii + dAfr + dSis + dCbs + dIcms + dDesp + cil;
      const dLiq = dBruto - dCbs - dIcms;
      const direta = Object.assign({ desembolso: dBruto, custoLiquido: dLiq, icmsEntrada: dIcms,
        detalhe: { fob, frete: frt, seguro: seg, cif, ii, afrmm: dAfr, siscomex: dSis, cbsIbs: dCbs, icms: dIcms, despesas: dDesp, cilindros: cil } },
        precificar(dLiq / i.qty, dIcms / i.qty, P));
      // ---- Encomenda
      const eThc = sh * (L.nCtn * P.THCctn + lclThc);
      const eAfr = (frt + eThc) * P.AliqAFRMM + P.E_AFRMMfixo * sh;
      const eDesp = sh * (L.nCtn * P.E_ArmCtn + (L.lcl > 0 ? P.E_ArmLCL : 0) + L.unid * (P.E_Pesagem + P.E_Carreg)
        + L.nCtn * P.E_DevVazio + P.E_Descons + P.E_IOF + P.E_TaxaAdm + P.E_Despach + P.Siscomex)
        + i.cbm * P.E_Picking + cif * P.E_AdValorem;
      const ent = cif + ii + eThc + eAfr + eDesp;
      const base = ent / (1 - P.E_ICMS - P.E_Markup);
      const eIcms = base * P.E_ICMS;
      const eCbs = base * (1 - P.E_ICMS) * (P.AliqCBS + P.AliqIBS);
      const rep = base * P.E_Repasse;
      const frsc = sh * (L.nCtn * P.E_FreteCtn + L.lcl * P.E_FreteLCL);
      const eBruto = base + eCbs + frsc + cil;
      const eLiq = eBruto - eCbs - eIcms - rep;
      const encomenda = Object.assign({ desembolso: eBruto, custoLiquido: eLiq, icmsEntrada: eIcms,
        detalhe: { fob, frete: frt, seguro: seg, cif, ii, capatazia: eThc, afrmm: eAfr, despesasTrading: eDesp,
                   notaTrading: base, cbsIbs: eCbs, icms: eIcms, repasse: rep, freteSC: frsc, cilindros: cil } },
        precificar(eLiq / i.qty, eIcms / i.qty, P));
      // ---- FY (venda FOB Ásia)
      const s = (fobU + i.cilUSD + i.amostraUSD) / i.qty;
      const fy = { custoUSD: s, precoUSD: s / (1 - P.MargemFY) };
      const melhor = encomenda.preco <= direta.preco ? 'ENCOMENDA' : 'DIRETA';
      const rota = P.Rota === 'MELHOR' ? melhor : P.Rota;
      const esc = rota === 'DIRETA' ? direta : encomenda;
      return Object.assign({}, i, { participacaoCBM: sh, direta, encomenda, fy, rotaMelhor: melhor, rota,
        preco: esc.preco, precoComCBS: esc.precoComCBS });
    });
    return { embarque: L, itens: out, premissas: P };
  }

  /** Capacidade de caixas por equipamento (para a tabela de preços). */
  function capacidadeCaixas(cat, size, P) {
    const p = produto(cat, size), c = cbmCaixa(p);
    const f = cap => Math.floor(cap / c / 10) * 10;
    return { "20'": f(P.CapCtn20), "40'": f(P.CapCtn40dry), "40'HC": f(P.CapCtn40) };
  }

  /**
   * Tabela de preços por tamanho × faixa × nº de artes, embarque dedicado.
   * Regra comercial: o preço não sobe quando a quantidade aumenta (por coluna de artes).
   */
  function tabelaPrecos(premissas, catalogo, opts) {
    const P = prem(premissas);
    const cat = cat_(catalogo);
    const maxArtes = (opts && opts.maxArtes) || 4;
    const fc = fatorCBS(P);
    const tamanhos = cat.produtos.filter(p => cat.cotacoes[p.size]).map(p => {
      const linhas = [];
      const prev = {};
      for (const [q] of cat.cotacoes[p.size]) {
        const cols = [];
        for (let a = 1; a <= maxArtes; a++) {
          if (q / a < P.MinPorArte) { cols.push(null); continue; }
          const it = calcEmbarque([{ size: p.size, qty: q, artes: a }], P, cat, opts).itens[0];
          let sem = r2(it.preco);
          if (prev[a] != null) sem = Math.min(sem, prev[a]);
          prev[a] = sem;
          cols.push({ artes: a, rota: it.rota, semCBS: sem, comCBS: r2(sem * fc), fobUSD: Math.round(it.fy.precoUSD * 1000) / 1000,
                      embarque: calcEmbarque([{ size: p.size, qty: q, artes: a }], P, cat, opts).embarque.descricao });
        }
        linhas.push({ qty: q, cols });
      }
      return { size: p.size, nome: p.nome, medidas: p.medidas, unCaixa: p.unCaixa, specs: p.specs, extras: p.extras,
               capacidade: capacidadeCaixas(cat, p.size, P), linhas };
    });
    return { geradoEm: new Date().toISOString(), cambio: P.Cambio, fatorCBS: fc, aliqCBS: P.AliqCBS, aliqIBS: P.AliqIBS,
             margem: P.Margem, tamanhos };
  }

  /** Versão da tabela que pode ser publicada para o time: só preços, sem margem nem rota. */
  function tabelaPublica(t) {
    return { geradoEm: t.geradoEm, cambio: t.cambio, fatorCBS: t.fatorCBS, aliqCBS: t.aliqCBS, aliqIBS: t.aliqIBS,
      tamanhos: t.tamanhos.map(s => ({ size: s.size, nome: s.nome, medidas: s.medidas, unCaixa: s.unCaixa, specs: s.specs,
        extras: s.extras, capacidade: s.capacidade,
        linhas: s.linhas.map(l => ({ qty: l.qty, cols: l.cols.map(c => c && ({ artes: c.artes, semCBS: c.semCBS, comCBS: c.comCBS,
          fobUSD: c.fobUSD, embarque: c.embarque })) })) })) };
  }
  /** Catálogo que pode ir para o time: produtos e faixas de quantidade, sem custo de fornecedor. */
  function catalogoPublico(cat) {
    return { produtos: cat.produtos, faixas: Object.fromEntries(Object.entries(cat.cotacoes).map(([k, v]) => [k, v.map(t => t[0])])) };
  }

  return { NEUTROS, OBRIGATORIAS, calcEmbarque, tabelaPrecos, tabelaPublica, catalogoPublico, layout, faixa, precificar,
           capacidadeCaixas, fatorCBS, realizEfetivo, version: '2027.2' };
});
