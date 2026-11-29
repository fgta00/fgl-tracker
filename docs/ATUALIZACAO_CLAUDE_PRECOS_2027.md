# Texto para Claude — versão final Preços 2027

Fred confirmou o uso pessoal pelo GitHub Pages, em qualquer computador. Codex incorporou suas observações e fechou as quatro pendências no pacote final.

## Decisões preservadas

- GitHub Pages hospeda as telas e fórmulas públicas.
- Custos e premissas no Supabase: salvar somente ao clicar em Salvar rascunho.
- Cotações completas no Supabase: autosave, lista, Nova e controle de revisão por usuário.
- Pasta privada somente na primeira importação, testes e backup; nunca no git, sem dependência do Mac no uso diário.
- Nenhuma alteração nos dois engine.js nem na matemática validada.

## Fechamento das pendências

1. Escolhida a alternativa simples em SQL, sem nova Edge Function. A migration `20261202_pricing_security.sql` cria uma projeção recursiva e tipada por allowlist. A RPC `pricing_publish` aplica essa projeção ANTES de armazenar a parte pública, incluindo células, tamanhos, extras, capacidades, produtos e premissas públicas. As faixas vêm das quantidades da tabela. Escrita pública/privada segue transacional. Não é cálculo no servidor: o banco filtra a tabela calculada pelo navegador de Fred.
2. `pricing-quote` lê `SUPABASE_SECRET_KEYS` como mapa JSON, chave `default`; depois singular e legado. Formato confirmado na documentação oficial do Supabase em 29/11/2026. Não vaza secrets em logs/erros; sem chave, retorna 503. Deploy pode esperar até haver vendedores.
3. O laço de teste com incremento vazio foi substituído por verificações explícitas dos campos permitidos. Resultado: **1.075/1.075**. Não confundir o aumento da contagem com mudança na matemática.
4. HTTP/GitHub Pages mantido. Nenhum afrouxamento de origin/opener para `file://`.

## Cotações sem custos

A mistura calculada por Fred continua levando à proposta apenas dados comerciais. Acrescentada uma projeção também no navegador ao capturar/restaurar/importar opções, e outra no banco na RPC `pricing_save_quote`. Campos `direta`, `encomenda`, `custoEfetivo`, `margem` e quaisquer chaves desconhecidas são descartados. Valores aninhados no lugar de escalares permitidos são rejeitados. A migration também higieniza os registros anteriores por esse filtro.

A allowlist não é uma barreira contra Fred deliberadamente digitar custo em um campo de texto/preço permitido. É proteção contra inclusão acidental de objetos internos; RLS continua separando premissas e cotações de cada conta.

## Instalação simplificada

O pacote inclui `github/supabase/INSTALAR_PRECOS_2027.sql`: executar inteiro no SQL Editor, em uma transação. Reúne as três migrations e pode ser repetido sobre a instalação deste pacote ou do imediatamente anterior sem apagar dados. Confirmar Fred em `pricing_team`, atualizar os arquivos no GitHub, importar/salvar premissas uma vez, publicar e testar outra sessão.

O instalador é para uso manual; não registra o histórico do Supabase CLI. Se usar migrations automáticas, alinhar o histórico, sem aplicar tudo de novo por ambos os caminhos. Os quatro patches originais antigos não devem ser misturados sem comparação da base.

## Evidência

- 1.075 verificações de paridade/listas de campos, todas passando.
- 31 verificações locais PostgreSQL via PGlite, com auth.uid simulado: RLS, publicação atômica/imutável, projeções, propriedade/revisão e acesso recusado a Reviewer/externos.
- 19 verificações do handler real da Edge em Node, com cliente Supabase simulado.
- Interface Chromium com persistência simulada entre navegadores e PDF, falhas e conflitos.
- Instalador único testado em instalação limpa e repetida com registros existentes.
- Patch completo testado via git am sobre a base reconstruída fornecida; não é comparação com o GitHub atual de Fred.
- Nenhum deploy/login/Supabase hospedado foi testado por Codex. Essa conferência final segue necessária.

Por favor, revise os arquivos finais, especialmente a migration de projeção, os testes e o instalador único, antes de Fred publicar. Preserve a matemática e as demais funções do Tracker.
