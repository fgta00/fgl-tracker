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
  // Condições de pagamento do cliente: [fração, base ('P' = pedido, 'E' = entrega), dias após a base]
  const CONDICOES = Object.freeze({
    'AV padrão 50/50': [[0.5, 'P', 0], [0.5, 'E', 0]],          // 50% de sinal + 50% no recebimento
    '70/30': [[0.7, 'P', 0], [0.3, 'E', 0]],
    '100% antecipado': [[1, 'P', 0]],
    '40/30/30': [[0.4, 'P', 0], [0.3, 'E', 0], [0.3, 'E', 30]],
    '50/30/20': [[0.5, 'P', 0], [0.3, 'E', 0], [0.2, 'E', 30]]
  });
  // Nomes antigos (até 30/11/2026) → atuais, para cotações e premissas salvas antes da troca.
  const CONDICOES_ANTIGAS = Object.freeze({ 'AV padrão 40/30/30': '40/30/30', '50% no pedido / 50% na entrega': 'AV padrão 50/50' });
  const NEUTROS = Object.freeze({ CapLCL: 15, CapCtn20: 28, CapCtn40dry: 56, CapCtn40: 69, AliqIPI: 0, CBSnaBaseICMS: 0,
    // Margem por faixa, piso e custo do capital: DESLIGADOS por padrão (resultado idêntico à planilha).
    // Os valores reais ficam nas premissas privadas do Fred, nunca aqui.
    MargemPorFaixa: 0, MargemFaixas: [], PisoLucroPedido: 0, TaxaCapitalMes: 0,
    FornSinal: 0.3, DiasEmbarque: 63, DiasChegada: 98, DiasEntrega: 112,
    CondicoesPgto: CONDICOES, CondicaoPadrao: 'AV padrão 50/50',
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

  /** Condição de pagamento escolhida (ou a padrão). */
  function condicao(P, opts) {
    // Condição específica de uma negociação: parcelas informadas na hora (ex.: 70% no pedido + 30% na entrega).
    if (opts && opts.parcelas != null) return condicaoPersonalizada(opts.parcelas, opts.condicao);
    const lista = P.CondicoesPgto || CONDICOES;
    let nome = (opts && opts.condicao) || P.CondicaoPadrao;
    if (!lista[nome] && CONDICOES_ANTIGAS[nome] && lista[CONDICOES_ANTIGAS[nome]]) nome = CONDICOES_ANTIGAS[nome];
    const parcelas = lista[nome];
    if (!Array.isArray(parcelas) || !parcelas.length) throw new Error('Condição de pagamento desconhecida: ' + nome);
    const soma = parcelas.reduce((s, x) => s + x[0], 0);
    if (Math.abs(soma - 1) > 1e-6) throw new Error('Parcelas da condição "' + nome + '" não somam 100%');
    return { nome, parcelas };
  }

  /** Valida parcelas livres: 1 a 6 parcelas [fração 0–1, 'P' pedido | 'E' entrega, dias 0–365], somando 100%. */
  function condicaoPersonalizada(parcelas, nome) {
    if (!Array.isArray(parcelas) || parcelas.length < 1 || parcelas.length > 6) throw new Error('Condição personalizada: informe de 1 a 6 parcelas');
    const lim = parcelas.map(x => {
      if (!Array.isArray(x) || x.length !== 3) throw new Error('Condição personalizada: parcela inválida');
      const [pct, base, d] = x;
      if (typeof pct !== 'number' || !isFinite(pct) || pct <= 0 || pct > 1) throw new Error('Condição personalizada: percentual inválido');
      if (base !== 'P' && base !== 'E') throw new Error('Condição personalizada: base deve ser pedido ou entrega');
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 365) throw new Error('Condição personalizada: dias de 0 a 365');
      return [pct, base, d];
    });
    const soma = lim.reduce((s, x) => s + x[0], 0);
    if (Math.abs(soma - 1) > 1e-6) throw new Error('Condição personalizada: as parcelas devem somar 100%');
    return { nome: typeof nome === 'string' && nome ? nome.slice(0, 160) : 'Personalizada', parcelas: lim };
  }

  /** Margem do pedido: fixa ou pela faixa de quantidade total (maior faixa ≤ quantidade). */
  function margemPedido(P, qTot) {
    if (P.MargemPorFaixa !== 1 || !Array.isArray(P.MargemFaixas) || !P.MargemFaixas.length) return P.Margem;
    let m = P.MargemFaixas[0][1];
    for (const [q, mg] of P.MargemFaixas.slice().sort((a, b) => a[0] - b[0])) if (q <= qTot) m = mg;
    return m;
  }

  /**
   * Fluxo de caixa de um item e custo do capital empatado (juros simples sobre o saldo negativo).
   * Saídas: sinal do fornecedor + cilindros/amostra no pedido, saldo FOB no embarque, nacionalização na chegada.
   * Entradas: parcelas do cliente, líquidas de comissão, IR/CSLL e ICMS da venda.
   * Simplificação: CBS/IBS tratados como neutros (crédito e débito no mesmo período).
   */
  function fluxoCaixa(i, r, pr, finU, P, cond) {
    const q = i.qty, C = P.Cambio;
    const fob = q * i.fobUSD * C, cil = (i.cilUSD + i.amostraUSD) * C;
    const custo = (pr.custoEfetivo - finU) * q;
    const o = P.Comissao + P.MktPct + P.CustoFixo + P.IRCS;
    const recebivel = pr.preco * q * (1 - o - P.ICMSvenda * (P.SaldoCredor === 1 ? realizEfetivo(P) : 1));
    const ev = [[0, -(fob * P.FornSinal + cil)], [P.DiasEmbarque, -fob * (1 - P.FornSinal)], [P.DiasChegada, -Math.max(0, custo - fob - cil)]];
    for (const [pct, base, d] of cond.parcelas) ev.push([(base === 'E' ? P.DiasEntrega : 0) + d, recebivel * pct]);
    const porDia = new Map();
    for (const [d, v] of ev) porDia.set(d, (porDia.get(d) || 0) + v);   // eventos do mesmo dia se compensam
    ev.length = 0; for (const [d, v] of [...porDia].sort((a, b) => a[0] - b[0])) ev.push([d, v]);
    let saldo = 0, pico = 0, capDias = 0;
    for (let k = 0; k < ev.length; k++) {
      saldo += ev[k][1];
      pico = Math.max(pico, -saldo);
      const prox = k + 1 < ev.length ? ev[k + 1][0] : ev[k][0];
      if (saldo < 0) capDias += -saldo * (prox - ev[k][0]);
    }
    return { custo: P.TaxaCapitalMes * capDias / 30, pico, capitalDias: capDias };
  }

  /** Preço de uma rota para todos os itens do pedido: margem da faixa, custo financeiro (iterado) e piso de lucro. */
  function precificarPedido(items, rk, P, qTot, cond) {
    const comCapital = P.TaxaCapitalMes > 0;
    const avaliar = m => {
      const Pm = m === P.Margem ? P : Object.assign({}, P, { Margem: m });
      let lucro = 0;
      const res = items.map(i => {
        const r = i[rk];
        let finU = 0, pr = precificar(r._liqu, r._icmsu, Pm), fin = null;
        if (comCapital) {
          for (let k = 0; k < 30; k++) {
            fin = fluxoCaixa(i, r, pr, finU, P, cond);
            const novo = fin.custo / i.qty;
            const conv = Math.abs(novo - finU) < 1e-10;
            finU = novo; pr = precificar(r._liqu + finU, r._icmsu, Pm);
            if (conv) break;
          }
          fin = fluxoCaixa(i, r, pr, finU, P, cond);
        }
        lucro += i.qty * pr.lucro;
        return { pr, finU, fin };
      });
      return { res, lucro };
    };
    const m0 = margemPedido(P, qTot);
    let m = m0, ev = avaliar(m0);
    if (P.PisoLucroPedido > 0 && ev.lucro < P.PisoLucroPedido) {
      let lo = m0, hi = 0.9;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (avaliar(mid).lucro < P.PisoLucroPedido) lo = mid; else hi = mid; }
      m = hi; ev = avaliar(hi);
    }
    items.forEach((i, k) => {
      const r = i[rk], { pr, finU, fin } = ev.res[k];
      delete r._liqu; delete r._icmsu;
      Object.assign(r, pr, { margemAplicada: m, margemFaixa: m0, pisoAplicado: m > m0, custoFinanceiroUn: finU,
        financeiro: fin && { custo: fin.custo, picoCaixa: fin.pico, capitalDias: fin.capitalDias,
          retornoAnual: fin.capitalDias > 0 ? (pr.lucro * i.qty) / (fin.capitalDias / 365) : null } });
    });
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
      const direta = ({ desembolso: dBruto, custoLiquido: dLiq, icmsEntrada: dIcms,
        detalhe: { fob, frete: frt, seguro: seg, cif, ii, afrmm: dAfr, siscomex: dSis, cbsIbs: dCbs, icms: dIcms, despesas: dDesp, cilindros: cil },
        _liqu: dLiq / i.qty, _icmsu: dIcms / i.qty });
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
      const encomenda = ({ desembolso: eBruto, custoLiquido: eLiq, icmsEntrada: eIcms,
        detalhe: { fob, frete: frt, seguro: seg, cif, ii, capatazia: eThc, afrmm: eAfr, despesasTrading: eDesp,
                   notaTrading: base, cbsIbs: eCbs, icms: eIcms, repasse: rep, freteSC: frsc, cilindros: cil },
        _liqu: eLiq / i.qty, _icmsu: eIcms / i.qty });
      // ---- FY (venda FOB Ásia)
      const s = (fobU + i.cilUSD + i.amostraUSD) / i.qty;
      const fy = { custoUSD: s, precoUSD: s / (1 - P.MargemFY) };
      return Object.assign({}, i, { participacaoCBM: sh, direta, encomenda, fy });
    });
    // ---- Preço do pedido: margem (fixa ou por faixa), piso de lucro e custo do capital
    const cond = condicao(P, opts);
    const qTot = out.reduce((s, i) => s + i.qty, 0);
    for (const rk of ['direta', 'encomenda']) precificarPedido(out, rk, P, qTot, cond);
    for (const i of out) {
      i.rotaMelhor = i.encomenda.preco <= i.direta.preco ? 'ENCOMENDA' : 'DIRETA';
      i.rota = P.Rota === 'MELHOR' ? i.rotaMelhor : P.Rota;
      const esc = i.rota === 'DIRETA' ? i.direta : i.encomenda;
      i.preco = esc.preco; i.precoComCBS = esc.precoComCBS;
    }
    return { embarque: L, itens: out, premissas: P, condicao: cond.nome };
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
    const cond = condicao(P, opts);
    return { geradoEm: new Date().toISOString(), cambio: P.Cambio, fatorCBS: fc, aliqCBS: P.AliqCBS, aliqIBS: P.AliqIBS,
             margem: P.Margem, condicao: cond.nome,
             condicoes: Object.entries(P.CondicoesPgto || CONDICOES).map(([nome, parcelas]) => ({ nome, parcelas })), tamanhos };
  }

  /** Versão da tabela que pode ser publicada para o time: só preços, sem margem nem rota. */
  function tabelaPublica(t) {
    return { geradoEm: t.geradoEm, cambio: t.cambio, fatorCBS: t.fatorCBS, aliqCBS: t.aliqCBS, aliqIBS: t.aliqIBS,
      condicao: t.condicao, condicoes: (t.condicoes || []).map(c => ({ nome: c.nome, parcelas: c.parcelas.map(x => [x[0], x[1], x[2]]) })),
      tamanhos: t.tamanhos.map(s => ({ size: s.size, nome: s.nome, medidas: s.medidas, unCaixa: s.unCaixa, specs: s.specs,
        extras: s.extras, capacidade: s.capacidade,
        linhas: s.linhas.map(l => ({ qty: l.qty, cols: l.cols.map(c => c && ({ artes: c.artes, semCBS: c.semCBS, comCBS: c.comCBS,
          fobUSD: c.fobUSD, embarque: c.embarque })) })) })) };
  }
  /** Catálogo que pode ir para o time: produtos e faixas de quantidade, sem custo de fornecedor. */
  function catalogoPublico(cat) {
    return { produtos: cat.produtos, faixas: Object.fromEntries(Object.entries(cat.cotacoes).map(([k, v]) => [k, v.map(t => t[0])])) };
  }

  return { NEUTROS, OBRIGATORIAS, CONDICOES, CONDICOES_ANTIGAS, condicao, condicaoPersonalizada, margemPedido, fluxoCaixa, calcEmbarque, tabelaPrecos, tabelaPublica, catalogoPublico, layout, faixa, precificar,
           capacidadeCaixas, fatorCBS, realizEfetivo, version: '2027.3' };
});
