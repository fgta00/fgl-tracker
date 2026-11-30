// Edge Function: pricing-quote
// Calcula o preço de um embarque (um ou vários tamanhos) com as premissas CONGELADAS da última
// versão publicada e devolve só preços. Custos, margens e cotações nunca saem do servidor.
//
// Autorização feita aqui no código: valida o token do usuário e exige papel em pricing_team
// (o usuário do Meta App Review é sempre recusado). Deploy: supabase functions deploy pricing-quote --no-verify-jwt
// Manter _shared/pricing-engine.js idêntico a assets/pricing/engine.js.
import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/pricing-engine.js';
// deno-lint-ignore no-explicit-any
const E = (globalThis as any).FGLPricing;

const META_REVIEWER_UID = '522a36fb-5716-4292-8b90-a455dfa6341b';
const HEADERS = {
  'Access-Control-Allow-Origin': 'https://fgta00.github.io',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...HEADERS, 'Content-Type': 'application/json' } });

// Documentação: /docs/guides/getting-started/migrating-to-new-api-keys
function secretKey(): string {
  const raw = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (raw) {
    try {
      const keys = JSON.parse(raw);
      if (keys && typeof keys === 'object' && typeof keys.default === 'string' && keys.default.trim()) return keys.default.trim();
    } catch (_) { /* Sem registrar o conteúdo de secrets; tenta variáveis compatíveis. */ }
  }
  return Deno.env.get('SUPABASE_SECRET_KEY')?.trim() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || '';
}
const SECRET = secretKey();
const admin = SECRET ? createClient(Deno.env.get('SUPABASE_URL')!, SECRET, { auth: { persistSession: false } }) : null;

type Item = { size: string; qty: number; artes: number };
function validar(body: unknown, tamanhos: string[]): Item[] | string {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { itens?: unknown }).itens)) return 'itens deve ser uma lista';
  const arr = (body as { itens: unknown[] }).itens;
  if (arr.length < 1 || arr.length > 8) return 'informe de 1 a 8 itens';
  const out: Item[] = [];
  const vistos = new Set<string>();
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') return 'item inválido';
    const r = raw as Record<string, unknown>;
    const size = r.size, qty = r.qty, artes = r.artes ?? 1;
    if (typeof size !== 'string' || !tamanhos.includes(size)) return 'tamanho inválido';
    if (vistos.has(size)) return 'tamanho repetido';
    vistos.add(size);
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1000 || qty > 2_000_000) return 'quantidade inválida (1.000 a 2.000.000, inteira)';
    if (typeof artes !== 'number' || !Number.isInteger(artes) || artes < 1 || artes > 4) return 'artes inválidas (1 a 4)';
    out.push({ size, qty, artes });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: HEADERS });
  if (req.method !== 'POST') return json({ error: 'método não permitido' }, 405);
  try {
    if (!admin) return json({ error: 'configuração do servidor indisponível' }, 503);
    // 1) usuário autenticado e membro do time comercial
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'não autenticado' }, 401);
    const { data: u, error: eu } = await admin.auth.getUser(token);
    if (eu || !u?.user) return json({ error: 'não autenticado' }, 401);
    if (u.user.id === META_REVIEWER_UID) return json({ error: 'sem acesso' }, 403);
    const { data: m } = await admin.from('pricing_team').select('role').eq('user_id', u.user.id).maybeSingle();
    if (!m) return json({ error: 'sem acesso ao módulo de preços' }, 403);

    // 2) última versão publicada + premissas congeladas dela
    const { data: pub, error: ep } = await admin.from('pricing_published').select('versao,payload')
      .order('versao', { ascending: false }).limit(1).maybeSingle();
    if (ep || !pub) return json({ error: 'nenhuma tabela publicada' }, 409);
    const { data: priv, error: ev } = await admin.from('pricing_published_private').select('payload').eq('versao', pub.versao).maybeSingle();
    if (ev || !priv) return json({ error: 'versão publicada incompleta' }, 500);

    // 3) entrada validada
    let body: unknown;
    try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
    const itens = validar(body, priv.payload.catalogo.produtos.map((p: { size: string }) => p.size));
    if (typeof itens === 'string') return json({ error: itens }, 400);
    // condição de pagamento: só nomes conhecidos das premissas congeladas (ou a padrão)
    const P = priv.payload.premissas;
    const lista = P.CondicoesPgto || E.CONDICOES;
    const conds = Object.keys(lista).concat(Object.keys(E.CONDICOES_ANTIGAS).filter(k => Object.prototype.hasOwnProperty.call(lista, E.CONDICOES_ANTIGAS[k])));
    const cRaw = (body as { condicao?: unknown }).condicao;
    const pRaw = (body as { parcelas?: unknown }).parcelas;
    let opts: { condicao?: string; parcelas?: unknown } = {};
    if (pRaw !== undefined && pRaw !== null) {
      // condição negociada: parcelas validadas pelo motor (1–6 parcelas, base P/E, 0–365 dias, soma 100%)
      if (typeof cRaw !== 'string' || cRaw.length > 160) return json({ error: 'condição de pagamento inválida' }, 400);
      try { E.condicaoPersonalizada(pRaw, cRaw); } catch { return json({ error: 'condição de pagamento inválida' }, 400); }
      opts = { condicao: cRaw, parcelas: pRaw };
    } else if (cRaw !== undefined && cRaw !== null) {
      if (typeof cRaw !== 'string' || !conds.includes(cRaw)) return json({ error: 'condição de pagamento inválida' }, 400);
      opts = { condicao: cRaw };
    }

    // 4) cálculo e resposta SEM custos (lista explícita de campos)
    const r = E.calcEmbarque(itens, P, priv.payload.catalogo, opts);
    return json({
      versao: pub.versao,
      condicao: r.condicao,
      fatorCBS: pub.payload.tabela.fatorCBS,
      embarque: { cbm: r.embarque.cbm, descricao: r.embarque.descricao, ocupacaoUltimo: r.embarque.ocupacaoUltimo },
      itens: r.itens.map((i: Record<string, number | string>) => ({
        size: i.size, qty: i.qty, artes: i.artes, faixa: i.faixa, unCaixa: i.unCaixa, preco: i.preco, precoComCBS: i.precoComCBS })),
    });
  } catch (_err) {
    return json({ error: 'erro interno' }, 500);
  }
});
