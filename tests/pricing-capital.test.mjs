// Margem por faixa, piso de lucro por pedido e custo do capital (condição de pagamento).
// Rodar: PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-capital.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const E = require('../assets/pricing/engine.js');
const DIR = resolve(process.env.PRICING_PRIVATE_DIR || join(process.cwd(), '..', 'fgl-precos-privado'));
if (!existsSync(join(DIR, 'premissas_precos_2027.json'))) { console.error('Pasta privada não encontrada: ' + DIR); process.exit(2); }
const { premissas: BASE, catalogo: CAT } = JSON.parse(readFileSync(join(DIR, 'premissas_precos_2027.json'), 'utf8'));

let checks = 0, fails = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; console.error('✗', msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg} (${a} vs ${b})`);
const calc = (itens, extra, opts) => E.calcEmbarque(itens, Object.assign({}, BASE, extra), CAT, opts);
const M80 = [{ size: 'M', qty: 80000 }];

// 1) Desligado = idêntico (valores neutros explícitos não mudam nada)
const a = calc(M80, {}).itens[0], b = calc(M80, { MargemPorFaixa: 0, TaxaCapitalMes: 0, PisoLucroPedido: 0 }).itens[0];
ok(a.direta.preco === b.direta.preco && a.encomenda.preco === b.encomenda.preco, 'recursos desligados não alteram o preço');
ok(a.encomenda.custoFinanceiroUn === 0 && a.encomenda.financeiro === null, 'sem taxa de capital não há custo financeiro');

// 2) Margem por faixa (pela quantidade TOTAL do pedido)
const FX = { MargemPorFaixa: 1, MargemFaixas: [[0, 0.28], [50000, 0.22], [100000, 0.19]] };
for (const [q, m] of [[30000, 0.28], [50000, 0.22], [80000, 0.22], [120000, 0.19]]) {
  const it = calc([{ size: 'M', qty: q }], FX).itens[0];
  near(it.encomenda.margemAplicada, m, 1e-12, `faixa ${q}`);
  near(it.encomenda.margem, m, 1e-9, `margem efetiva ${q}`);
}
const mix = calc([{ size: 'L', qty: 30000 }, { size: 'M', qty: 40000 }], FX).itens;
ok(mix.every(i => Math.abs(i.encomenda.margemAplicada - 0.22) < 1e-12), 'mix usa a quantidade total (70k → faixa 50k)');
const fxDesordenada = calc(M80, { MargemPorFaixa: 1, MargemFaixas: [[100000, 0.19], [0, 0.28], [50000, 0.22]] }).itens[0];
near(fxDesordenada.encomenda.margemAplicada, 0.22, 1e-12, 'faixas fora de ordem');

// 3) Piso de lucro por pedido
const pequeno = [{ size: 'M', qty: 10000 }];
const semPiso = calc(pequeno, FX).itens[0].encomenda;
const piso = 2 * semPiso.lucro * 10000;
const comPiso = calc(pequeno, Object.assign({ PisoLucroPedido: piso }, FX)).itens[0].encomenda;
ok(comPiso.pisoAplicado && comPiso.margemAplicada > 0.28, 'piso eleva a margem quando o lucro do pedido é baixo');
near(comPiso.lucro * 10000, piso, 1, 'lucro do pedido = piso');
near(comPiso.margem, comPiso.margemAplicada, 1e-9, 'margem efetiva = margem com piso');
const pisoBaixo = calc(pequeno, Object.assign({ PisoLucroPedido: 1 }, FX)).itens[0].encomenda;
ok(!pisoBaixo.pisoAplicado && pisoBaixo.preco === semPiso.preco, 'piso baixo não altera nada');

// 4) Custo do capital por condição de pagamento
const CAP = { TaxaCapitalMes: 0.04 };
const precos = {};
const C90 = { condicao: '90 dias após a entrega', parcelas: [[1, 'E', 90]] };
for (const c of ['100% antecipado', '70/30', 'AV padrão 50/50', '50/30/20', '40/30/30', C90]) {
  const it = calc(M80, CAP, typeof c === 'string' ? { condicao: c } : c).itens[0].encomenda;
  if (typeof c !== 'string') { precos[c.condicao] = it; continue; }
  precos[c] = it;
  near(it.margem, BASE.Margem, 1e-9, `margem mantida com capital (${c})`);
  ok(it.financeiro && it.financeiro.custo >= 0 && isFinite(it.preco), `fluxo válido (${c})`);
  near(it.custoFinanceiroUn * 80000, it.financeiro.custo, 1e-6, `custo financeiro convergiu (${c})`);
}
ok(precos['100% antecipado'].financeiro.custo === 0, 'antecipado: sem capital empatado');
ok(precos['100% antecipado'].preco === calc(M80, {}).itens[0].encomenda.preco, 'antecipado: preço igual ao sem capital');
const ordem = ['100% antecipado', '70/30', 'AV padrão 50/50', '50/30/20', '40/30/30', '90 dias após a entrega'];
// prazo maior nunca baixa o preço; empata quando o saldo do pedido já está positivo antes da parcela extra
for (let k = 1; k < ordem.length; k++) ok(precos[ordem[k]].preco >= precos[ordem[k - 1]].preco - 1e-12, `prazo maior → preço maior ou igual (${ordem[k]})`);
ok(precos['70/30'].preco > precos['100% antecipado'].preco && precos['40/30/30'].preco > precos['AV padrão 50/50'].preco && precos['90 dias após a entrega'].preco > precos['40/30/30'].preco, 'prazos claramente maiores sobem o preço');
ok(precos['90 dias após a entrega'].financeiro.retornoAnual > 0, 'retorno anual calculado');

// 5) Conferência manual do fluxo (juros simples sobre o saldo negativo)
const Pm = Object.assign({}, E.NEUTROS, BASE, { TaxaCapitalMes: 0.03, FornSinal: 0.5, DiasEmbarque: 10, DiasChegada: 20, DiasEntrega: 30,
  Comissao: 0, MktPct: 0, CustoFixo: 0, IRCS: 0, ICMSvenda: 0, SaldoCredor: 1, RealizICMS: 0, Cambio: 1 });
const item = { qty: 100, fobUSD: 1, cilUSD: 0, amostraUSD: 0 };              // FOB = 100
const pr = { preco: 4, custoEfetivo: 3 };                                     // custo total 300, recebível 400
const f = E.fluxoCaixa(item, null, pr, 0, Pm, { parcelas: [[1, 'E', 30]] }); // recebe 400 no dia 60
// saldos: d0 −50 (10 dias) · d10 −100 (10 dias) · d20 −300 (40 dias) · d60 +100
near(f.capitalDias, 50 * 10 + 100 * 10 + 300 * 40, 1e-9, 'capital × dias');
near(f.custo, 0.03 * (50 * 10 + 100 * 10 + 300 * 40) / 30, 1e-9, 'custo = taxa × capital × dias / 30');
near(f.pico, 300, 1e-9, 'pico de caixa');

// 6) Erros de entrada
let erro = false; try { calc(M80, CAP, { condicao: 'inexistente' }); } catch (e) { erro = true; } ok(erro, 'condição inexistente é recusada');
erro = false; try { calc(M80, Object.assign({ CondicoesPgto: { X: [[0.5, 'P', 0]] }, CondicaoPadrao: 'X' }, CAP)); } catch (e) { erro = true; } ok(erro, 'parcelas que não somam 100% são recusadas');

// 6b) Condição personalizada (negociação): 70% no pedido + 30% na entrega
const p7030 = calc(M80, CAP, { condicao: 'Sinal 70/30', parcelas: [[0.7, 'P', 0], [0.3, 'E', 0]] }).itens[0].encomenda;
ok(Math.abs(p7030.preco - precos['70/30'].preco) < 1e-12, '70/30 personalizada = 70/30 da lista');
ok(calc(M80, CAP, { condicao: 'AV padrão 40/30/30' }).condicao === '40/30/30', 'nome antigo da condição é aceito');
ok(calc(M80, CAP, { condicao: 'X', parcelas: [[0.7, 'P', 0], [0.3, 'E', 0]] }).condicao === 'X', 'nome da condição personalizada devolvido');
for (const bad of [[[0.7, 'P', 0]], [[0.7, 'P', 0], [0.3, 'Z', 0]], [[1, 'E', -1]], [[1, 'E', 1.5]], [], 'x'])
  { let e2 = false; try { calc(M80, CAP, { condicao: 'X', parcelas: bad }); } catch (e) { e2 = true; } ok(e2, 'parcelas inválidas recusadas ' + JSON.stringify(bad)); }

// 7) Tabela publicada: condição padrão e lista de condições, sem margens
const tab = E.tabelaPublica(E.tabelaPrecos(Object.assign({}, BASE, FX, CAP), CAT, { maxArtes: 1 }));
ok(tab.condicao === 'AV padrão 50/50' && tab.condicoes.length === 5, 'tabela informa a condição padrão');
ok(!JSON.stringify(tab).includes('argem'), 'tabela pública sem margens');

console.log(`${checks - fails}/${checks} verificações OK`);
process.exit(fails ? 1 : 0);
