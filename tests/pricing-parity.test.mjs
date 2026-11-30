// Paridade motor JS × planilha Excel.
// Os dados (premissas, cotações e valores do Excel) são PRIVADOS e não ficam no repositório.
// Rodar: PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-parity.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const E = require('../assets/pricing/engine.js');

const DIR = resolve(process.env.PRICING_PRIVATE_DIR || join(process.cwd(), '..', 'fgl-precos-privado'));
if (!existsSync(join(DIR, 'premissas_precos_2027.json'))) {
  console.error(`Pasta privada não encontrada: ${DIR}\nDefina PRICING_PRIVATE_DIR apontando para fgl-precos-privado.`);
  process.exit(2);
}
const read = f => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
const CAT = read('premissas_precos_2027.json').catalogo;

const TOL = 1e-6, TOL_TOTAL = 1e-4;
let fails = 0, checks = 0;
const near = (a, b, tol, ctx) => { checks++; if (!(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)))) { fails++; console.error('✗', ctx, 'motor=', a, 'excel=', b); } };
const eq = (a, b, ctx) => { checks++; if (a !== b) { fails++; console.error('✗', ctx, a, '≠', b); } };

for (const file of ['fixture_saldo_credor.json', 'fixture_sem_saldo.json']) {
  const fx = read(file), P = fx.premissas;
  for (const row of fx.rows) {
    const it = E.calcEmbarque([{ size: row.size, qty: row.qty, artes: 1 }], P, CAT).itens[0];
    const tag = `${fx.label} ${row.size} ${row.qty}`;
    near(it.direta.preco, row.d_preco, TOL, tag + ' preço Direta');
    near(it.encomenda.preco, row.e_preco, TOL, tag + ' preço Encomenda');
    near(it.direta.custoEfetivo, row.d_efet, TOL, tag + ' custo efetivo Direta');
    near(it.encomenda.custoEfetivo, row.e_efet, TOL, tag + ' custo efetivo Encomenda');
    near(it.direta.desembolso, row.d_bruto, TOL_TOTAL, tag + ' desembolso Direta');
    near(it.encomenda.desembolso, row.e_bruto, TOL_TOTAL, tag + ' desembolso Encomenda');
    near(it.fy.custoUSD, row.fy_s, TOL, tag + ' custo FY');
    near(it.fy.precoUSD, row.fy_t, TOL, tag + ' preço FY');
    eq(it.rotaMelhor, row.rota, tag + ' rota');
  }
  const tab = E.tabelaPrecos(P, CAT, { maxArtes: 1 });
  for (const c of fx.comercial) {
    const t = tab.tamanhos.find(x => x.size === c.size).linhas.find(l => l.qty === c.qty).cols[0];
    near(t.semCBS, c.sem, 1e-9, `${fx.label} tabela ${c.size} ${c.qty} sem CBS`);
    near(t.comCBS, c.com, 1e-9, `${fx.label} tabela ${c.size} ${c.qty} com CBS`);
  }
  const mix = E.calcEmbarque(fx.mix.items, P, CAT);
  for (const r of fx.mix.res) {
    const it = mix.itens.find(x => x.size === r.size);
    if (!it) { eq(r.d_preco, 0, `${fx.label} mix ${r.size} vazio`); continue; }
    near(it.direta.preco, r.d_preco, TOL, `${fx.label} mix ${r.size} preço Direta`);
    near(it.encomenda.preco, r.e_preco, TOL, `${fx.label} mix ${r.size} preço Encomenda`);
    near(it.direta.desembolso, r.d_bruto, TOL_TOTAL, `${fx.label} mix ${r.size} desembolso Direta`);
    near(it.encomenda.desembolso, r.e_bruto, TOL_TOTAL, `${fx.label} mix ${r.size} desembolso Encomenda`);
  }
}
// A tabela pública só pode carregar campos explicitamente permitidos, em todos os níveis.
const pub = E.tabelaPublica(E.tabelaPrecos(read('fixture_saldo_credor.json').premissas, CAT));
const keys = (o, allowed, ctx) => eq(Object.keys(o).sort().join(','), [...allowed].sort().join(','), ctx);
keys(pub, ['geradoEm', 'cambio', 'fatorCBS', 'aliqCBS', 'aliqIBS', 'tamanhos', 'condicao', 'condicoes'], 'raiz pública');
for (const c of pub.condicoes) { keys(c, ['nome', 'parcelas'], 'condição pública'); for (const x of c.parcelas) eq(x.length === 3 && typeof x[0] === 'number' && (x[1] === 'P' || x[1] === 'E') && typeof x[2] === 'number', true, 'parcela pública'); }
for (const size of pub.tamanhos) {
  keys(size, ['size', 'nome', 'medidas', 'unCaixa', 'specs', 'extras', 'capacidade', 'linhas'], 'tamanho público');
  keys(size.capacidade, ["20'", "40'", "40'HC"], 'capacidade pública');
  for (const extra of size.extras) keys(extra, ['nome', 'brl'], 'extra público');
  for (const line of size.linhas) {
    keys(line, ['qty', 'cols'], 'linha pública');
    for (const cell of line.cols) if (cell) keys(cell, ['artes', 'semCBS', 'comCBS', 'fobUSD', 'embarque'], 'célula pública');
  }
}
// Motor sem premissas deve falhar (não há valores embutidos)
checks++; try { E.calcEmbarque([{ size: 'M', qty: 1000 }], {}, CAT); fails++; console.error('✗ motor aceitou premissas vazias'); } catch (e) { /* ok */ }
console.log(`${checks - fails}/${checks} verificações OK`);
process.exit(fails ? 1 : 0);
