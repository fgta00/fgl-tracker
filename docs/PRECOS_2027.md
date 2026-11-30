# Preços 2027 — versão final para uso pessoal

O Tracker continua hospedado no GitHub Pages. Abra o endereço, entre com sua conta e trabalhe de qualquer computador. O Mac não precisa estar ligado.

## Instalação simples

1. No Supabase, abra o **SQL Editor**, cole o conteúdo completo de `supabase/INSTALAR_PRECOS_2027.sql` e execute. Ele reúne as quatro migrations, em uma transação, cria/atualiza as regras e preserva cotações e versões existentes. Também pode ser usado se o pacote imediatamente anterior já foi instalado.
2. Confirme o resultado com `select user_id, role from public.pricing_team;`. O instalador associa `fred@animaverde.com.br` ao papel `fred` se essa conta já existir em Auth. Se seu login usa outro e-mail, associe o UUID correto no SQL Editor; não crie outra conta.
3. Envie o conteúdo de `github/` do pacote para a raiz do repositório, preservando as pastas. Não envie o ZIP nem a pasta `github` como subpasta. Aguarde a publicação do GitHub Pages.
4. No Tracker, faça login e abra **Preços 2027** (`precos.html?v=5`). Na primeira configuração: **Premissas → Importar JSON → Salvar rascunho → Publicar tabela**. Se as premissas já estiverem salvas, não precisa importar de novo.
5. Crie uma cotação, espere **Salvo no Supabase**, entre com a mesma conta em outro navegador/computador e confira.

A Edge Function **não é necessária para Fred**: seu simulador calcula no navegador com as premissas autorizadas. Não há nova `pricing-publish` para implantar. Só implante `pricing-quote` quando houver vendedores.

O instalador único é para o fluxo manual pelo SQL Editor. As migrations individuais ficam no repositório para histórico/integração; não execute ambas as formas nem reaplique migrations antigas isoladamente. O instalador não registra histórico no Supabase CLI. Se você já usa migrações automáticas via CLI, integre o histórico antes de rodá-las.

Se instalou os quatro patches originais anteriores ao patch único revisado, compare sua base antes de substituir arquivos. Não apague dados nem faça reset destrutivo.

## Uso diário

- **Premissas/custos:** salvos no Supabase apenas ao clicar em **Salvar rascunho**. Entrando como Fred em outro computador, eles são carregados automaticamente.
- **Publicar tabela:** monta a tabela no navegador e envia à RPC. O banco reconstrói a parte pública com uma lista explícita de campos e tipos permitidos, incluindo objetos internos. As faixas públicas são derivadas das quantidades da própria tabela. As partes pública e privada são gravadas juntas ou nenhuma é gravada. As versões são imutáveis para usuários.
- **Cotações:** salvamento automático, após 700 ms sem edição, de cliente, contato, projeto, abertura, validade, condição de pagamento, condições, opções e formato do PDF. Aguarde **Salvo no Supabase** antes de fechar.
- **Retomar:** a cotação mais recente abre automaticamente. A lista permite reabrir até 100 mais recentes; **＋ Nova** cria outra. O código sugerido tem sufixo identificador e continua editável; não é numeração fiscal sequencial.
- **Cada vendedor vê só as próprias cotações.** Fred vê também as do time (lista agrupada por e-mail), em **somente leitura**: pode gerar o PDF ou **Duplicar como minha** para alterar. Ninguém grava na cotação de outra pessoa.
- **Falha:** aparece **Não salvo**, o conteúdo permanece na tela e há opção para tentar novamente. Não há cópia automática das novas cotações em localStorage.
- **Conflito:** se outro dispositivo já salvou uma revisão, a tela bloqueia a sobrescrita. Recarregar pede confirmação antes de descartar alterações locais.
- **Rascunho antigo:** o botão **Importar rascunho deste navegador**, quando disponível, cria uma nova cotação a partir das opções antigas vinculadas à conta. O original é preservado. Campos que a versão antiga nunca salvou não podem ser recuperados.

## Margem por faixa e custo do capital (dez/2026)

Tudo fica em **Premissas → Margem por faixa e custo do capital** e é salvo só no rascunho privado/`pricing_published_private`. Com “Margem por faixa” = 0, lucro mínimo = 0 e custo do capital = 0, os preços são idênticos aos da planilha.

- **Margem por faixa:** a margem líquida alvo passa a depender da quantidade **total do pedido** (soma dos tamanhos do mix). Vale a última faixa cujo “a partir de” é menor ou igual ao total. Sugestão para começar: 0 → 28% · 30.000 → 25% · 50.000 → 22% · 100.000 → 19%. Sem faixas, vale a margem da seção Venda AV.
- **Lucro mínimo por pedido:** se o lucro líquido total do pedido ficar abaixo do valor, a margem sobe até atingi-lo (aparece a etiqueta “piso” no Simulador).
- **Custo do capital (% ao mês):** juros simples sobre o saldo negativo do pedido, dia a dia: sinal ao fornecedor + cilindros no dia 0, saldo do FOB no embarque, impostos/frete/despesas na chegada, e entradas do cliente conforme a condição de pagamento (com comissão, marketing, custo fixo, IR/CS e ICMS da venda já descontados). O custo entra no preço e a margem é mantida sobre o novo preço. Use a taxa da **conta garantida (4% a.m.)**; cheque especial (15% a.m.) não deve ser fonte de financiamento de pedido.
- **Prazos:** dias do pedido até embarque, chegada/nacionalização e entrega ao cliente; sinal ao fornecedor em % do FOB.
- **Condição da tabela publicada:** a tabela do time comercial é calculada nessa condição (padrão “AV padrão 50/50”) e mostra o nome dela. As demais condições são calculadas por pedido.

**Condições pré-definidas** (Premissas → Condições de pagamento pré-definidas): AV padrão 50/50 (50% de sinal + 50% no recebimento), 70/30, 100% antecipado, 40/30/30 e 50/30/20 (as duas últimas com a última parcela 30 dias após a entrega). Dá para editar parcelas, renomear, excluir e criar novas; a condição da tabela não pode ser excluída. Salve e **publique** para os vendedores receberem a lista nova. Rascunhos com a lista antiga (até 30/11/2026) são convertidos automaticamente; cotações antigas com “AV padrão 40/30/30” passam a “40/30/30”.

**Simulador:** escolha a condição antes de calcular. Para Fred aparecem custo do capital no pedido, pico de caixa empatado, retorno anualizado sobre o capital empatado e a coluna Capital/un.

**Cotação:** o campo **Condição de pagamento** substitui as três porcentagens. Cada opção guarda a condição com que foi calculada; ao trocar a condição aparece **Recalcular opções para esta condição**. A linha “Pagamento” do PDF é escrita a partir da condição. Cotações antigas abrem na condição padrão; as opções antigas aparecem como “condição não registrada” até serem recalculadas.

**Condição personalizada:** no Simulador e na Cotação, escolha **Personalizada (definir parcelas)…** e monte até 6 parcelas (%, do pedido ou da entrega, dias depois), por exemplo 70% no pedido + 30% na entrega, ou o sinal em 1+2 (três parcelas do sinal a 0, 30 e 60 dias do pedido). A soma precisa dar 100%. O preço é recalculado pelo custo do capital dessa condição, as parcelas ficam salvas na cotação e a linha “Pagamento” do PDF sai delas. No Simulador as parcelas valem só na tela; ao usar “＋ Usar na cotação” numa cotação ainda sem opções, a cotação herda a condição do Simulador.

**PDF editável:** na página da proposta, **✎ Editar texto** libera a edição direta de qualquer texto antes de imprimir/salvar o PDF; **Desfazer edições** volta ao gerado. Trocar entre 1 página e com capa mantém as edições. As edições valem só para aquele PDF (não voltam para a cotação nem recalculam valores). Colar traz só texto simples.

**Vendedores:** o cálculo em outras condições passa pela função `pricing-quote`. **Reimplante a função** com esta versão; se a função antiga continuar no ar, a tela recusa o resultado em vez de mostrar preço de outra condição. Depois de instalar, **publique a tabela de novo** para registrar a condição e a lista de condições.

## Dados privados

`fgl-precos-privado/` fica fora do repositório. Contém o JSON para a primeira importação e os dados privados de testes/backup. Não precisa acompanhar o computador usado no dia a dia.

Os dois arquivos `engine.js` continuam só com fórmulas e exigem premissas explícitas. Custos de fornecedor e margens ficam em `pricing_config` e `pricing_published_private`, acessíveis somente a Fred. Os vendedores recebem apenas informações comerciais.

`pricing_quotes` recebe somente campos comerciais, opções, preços de venda, quantidades, artes, embarque e versão. A projeção ocorre no navegador e novamente no banco: `direta`, `encomenda`, `custoEfetivo`, `margem` e outros campos desconhecidos são descartados, inclusive em importações antigas.

A projeção elimina campos indevidos; ela não recalcula os preços no servidor nem impede que Fred escreva manualmente um valor em um campo comercial permitido. Para uso pessoal isso preserva a simplicidade e a paridade do motor.

## Acesso e segurança

- `pricing_team` associa o papel ao UUID do usuário, nunca ao e-mail do JWT. Só SQL/service role altera a equipe. A conta Meta Reviewer é excluída por UUID.
- Fred lê/edita premissas e publica. O time lê preços publicados; cada usuário lê suas próprias cotações por RLS.
- A RPC de cotação define proprietário, revisão e data no servidor. Não permite escrita direta de `anon`/`authenticated` nas cotações nem sobrescrita de revisão antiga.
- Na saída/troca de conta, a tela recarrega e descarta o estado. Premissas não vão para localStorage.
- `?demo=1` é explícito, somente em memória, sem Supabase e sem localStorage. Para testes, use HTTP: `python3 -m http.server 8000`, depois `http://localhost:8000/precos.html?demo=1` e importe o JSON privado.
- Documentos recebem dados apenas da janela que os abriu e da mesma origem; textos são escapados. Use HTTP/GitHub Pages, não `file://`.
- A migration de fechamento também higieniza os JSONs públicos e cotações já existentes pelo mesmo filtro, preservando os identificadores.

## Edge Function — só quando houver vendedores

`supabase functions deploy pricing-quote --no-verify-jwt`

A função valida o JWT do usuário no código, confere a equipe, bloqueia o Reviewer e devolve só preços. Aceita POST/OPTIONS, CORS para `https://fgta00.github.io` e `Cache-Control: no-store`.

As chaves são lidas nesta ordem: `JSON.parse(SUPABASE_SECRET_KEYS).default`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. JSON inválido/valor ausente permite a alternativa compatível; sem chave válida, responde 503. Nunca imprime a chave. Chave secreta fica só no servidor.

Formato confirmado em 29/11/2026 na documentação oficial: https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys . Confirme as variáveis no projeto antes do deploy.

## Testes executados em 30/11/2026 (margem por faixa e capital)

- **1.094/1.094** verificações de paridade (planilha) com os novos recursos desligados.
- **45 verificações** novas (`tests/pricing-capital.test.mjs`): desligado = idêntico; faixas pela quantidade total, inclusive mix e faixas fora de ordem; piso atingido exatamente; antecipado sem custo de capital; preço crescente com o prazo; conta manual do fluxo; condições inválidas recusadas; tabela pública sem margens.
- **38 verificações de banco** (PGlite): condição e parcelas publicadas; objetos escondidos em parcelas recusados; campos extras descartados; condição salva na cotação.
- **27 verificações da Edge:** condição válida devolvida; nomes inválidos, `__proto__`, números e listas recusados.
- Interface Chromium: troca de condição sobe os preços, botão de recálculo, salvamento da condição e linha de pagamento no PDF, além dos testes anteriores.

## Testes executados em 29/11/2026

- **1.075/1.075** verificações de paridade e lista de campos. Os cálculos continuam iguais; a diferença na contagem substitui o teste vazio por verificações reais em raiz, tamanhos, capacidades, extras, linhas e células.
- **31 verificações de banco**, PostgreSQL via PGlite com `auth.uid()` simulado: RLS, Fred/vendedor/Reviewer/conta externa, publicação atômica, versões imutáveis, campos aninhados descartados, tipos indevidos rejeitados, propriedade/revisão das cotações e escrita direta negada.
- **19 verificações da Edge** com backend simulado: prioridade/alternativas de chave, respostas de autenticação/permissão, métodos, CORS, no-store e resposta sem custos.
- Interface Chromium com backend simulado: restauração em outro navegador, formulário e opções, PDF após restauração, múltiplas cotações, contas distintas, conflito, falha/repetição, importação antiga e demo sem armazenamento.
- Os dois `engine.js` permanecem idênticos e não foram alterados nesta atualização. Patch completo conferido por aplicação em checkout isolado da base fornecida.

### Como repetir

```sh
PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-parity.test.mjs
PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-capital.test.mjs
PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-edge-security.cjs
PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-security-db.cjs
PRICING_PRIVATE_DIR=~/fgl-precos-privado node tests/pricing-quotes.browser.cjs
```

Os testes adicionais precisam de Node 24 (stripTypeScriptTypes), PGlite e Playwright/Chromium instalados fora do repositório. Aceitam os caminhos pelas variáveis `PGLITE_MODULE`, `PLAYWRIGHT_MODULE`, `CHROMIUM_PATH` e `CHROMIUM_ARGS_MODULE`. Nenhum teste inclui dados privados.

### Conferência no projeto real antes de usar

Nada foi publicado ou executado no Supabase real por Codex. Após instalar, confira login, papel Fred, salvar/carregar premissas, publicar, gerar PDF e recuperar cotação em outro navegador. Se houver vendedores, teste também acesso restrito e a Edge Function no gateway real.
