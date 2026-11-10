# Buffet / Amostras — horário coletivo em serviço vazio

Correção local na branch `estabilizacao/experiencia-anterior-2026-10-28`, partindo
de `40e7ed6`, com Git inicialmente limpo. Sem acesso ao banco externo, alteração
do `.env`, migration, seed, reset, db push, commit, push ou deploy. O Multitenant
não foi acessado.

## Causa

`buffetCollectiveTimeTargets()` exigia temperatura do alimento válida ou ambiente
antes de considerar um item. Assim, um Café da Manhã retroativo completamente
vazio não tinha alvos, embora seus campos estivessem autorizados para edição.
A mensagem e o texto de orientação também afirmavam que itens vazios eram
preservados, reforçando esse comportamento incorreto.

## Correção

Removida somente a exigência de temperatura para a aplicação temporária do
horário. Itens vazios e extras passam a participar, inclusive fora da busca.
As exclusões de Não servido, assinados e bloqueados foram mantidas.

O modo padrão preserva horários existentes e declarações de horário não
informado. A substituição exige confirmação se algum horário ou declaração
existente for sobrescrito. Se todos os alvos estiverem vazios, não há valor
anterior a substituir. Na confirmação, os alvos continuam sendo reavaliados para
impedir aplicar uma seleção que tenha mudado enquanto o diálogo estava aberto.

A mensagem passa a informar, por exemplo:

> Horário 07:52 aplicado a 33 itens. Preencha as informações obrigatórias e salve o serviço.

Quando não houver alvos, explica ausência de itens, proteção/Não servido,
preservação de valores existentes ou horário já aplicado. Não atribui o bloqueio
à falta de temperaturas.

Foram conferidos `executionTimes`, `executionTimesRef`, `changedFields`,
`valuesFor()`, `updateExecutionTimes()`, `applyCollectiveTime()`,
`collectPendingIssues()` e `handleSubmit()`. A implementação existente já atualiza
o estado React e a referência antes de recalcular pendências, identifica os campos
alterados e injeta seus valores no FormData enviado à action. Não foi preciso
modificá-la ou criar outro fluxo.

Aplicar o horário não altera temperaturas, ações, status persistido ou assinaturas
e não chama a action de salvamento. Os cartões continuam pendentes pelos campos
operacionais ausentes, mas deixam de acusar ausência do horário. A action de
salvamento já força validação completa no servidor, mesmo se um cliente enviar
`intent=draft`; essa proteção foi preservada e testada diretamente.

## Validação sintética

Persistência exclusivamente em bancos novos em 127.0.0.1:55479, clonados do
template local. Os scripts fixam DATABASE_URL/DIRECT_URL no processo antes dos
imports e verificam o hash inalterado do `.env`. Nenhuma migration foi executada.

- `test-buffet-collective-time.cjs`: cinco grupos passaram. Abrangem proteção de
  horários/declarações, Não servido, bloqueados, assinados, extras, edição
  individual, invalidação/reabertura, auditoria, preservação de autores e
  assinatura anterior, captura automática do dia e os novos serviços vazios de
  33/34 itens nos dois modos. Horários isolados foram recusados pelo serviço e
  pela Server Action real, inclusive com intenção de rascunho forjada. A comparação
  anterior/posterior comprovou ausência de novos fluxos, registros ou assinaturas.
- `test-buffet-collective-time-browser.cjs`: passou com Edge real, Next de produção,
  Server Actions e PostgreSQL sintético. Reproduziu especificamente Café da Manhã
  de **08/11/2026**, inicialmente sem fluxo ou registros, com 33 itens.
  Aplicou **07:52** a todos antes das temperaturas; os dois campos de temperatura
  permaneceram vazios, os 33 itens continuaram pendentes, e somente a pendência
  de horário desapareceu. Tentar salvar nesse ponto não gravou nada.
- Depois, o navegador preencheu as temperaturas, salvou os 33 itens e recarregou.
  Todos mantiveram **07:52**, temperaturas válidas e status PREENCHIDO. O serviço
  ficou COMPLETO, com assinatura ainda pendente; nenhuma assinatura automática.
- No serviço vazio de 34 itens, o modo substituir preencheu todos os horários
  imediatamente, sem persistir nada. Foram verificados ainda a preservação no
  modo padrão, confirmação/cancelamento quando há valores anteriores, itens
  extras/ocultos pela busca, Não servido, assinatura, reabertura, substituição
  auditada e preservação de executores e assinaturas anteriores.
- `test-buffet-structural.cjs`: sete grupos passaram, incluindo validação de
  temperaturas, ação corretiva, ambiente, garrafa, Não servido, horário,
  salvamento atômico, autorização, Histórico e assinatura independente.
- `test-buffet-corrections.cjs`: oito grupos passaram, incluindo autorização,
  integridade, rollback, autoria, auditoria, Histórico e relatórios.
- TypeScript, lint e build de produção passaram com Node 22.23.4 e Next 15.5.12.
  `git diff --check` passou; há somente o aviso habitual de normalização LF/CRLF.

Capturas de 33/34 itens foram inspecionadas visualmente, com a mensagem da
aplicação e as pendências de temperatura mantidas. A regressão de navegador
incluiu desktop e viewport mobile, sem overflow. Isso não homologa Safari/iPhone.

Evidências locais ignoradas pelo Git:

- `.data/validation/buffet-collective-time/empty-browser-results.json`.
- `.data/validation/buffet-collective-time/browser-results.json` e `results.json`.
- Capturas `empty-33-times-before-temperatures.png` e
  `empty-34-times-before-temperatures.png` no mesmo diretório.
- Logs desta execução em `.data/validation/buffet-empty-collective-20261109/`.

## Arquivos e entrega

Código alterado:

1. `src/app/controle-buffet-amostras/collective-time.ts`.
2. `src/app/controle-buffet-amostras/servico/[id]/collective-time-fields.tsx`.

Testes atualizados: `scripts/test-buffet-collective-time.cjs` e
`scripts/test-buffet-collective-time-browser.cjs`. Novo: este documento.

Não houve alteração de backend, schema, permissões, autenticação, assinaturas ou
outros módulos. O PostgreSQL portátil foi encerrado após os testes. Código
preparado para publicação autorizada; não houve validação ou alteração de
registros reais de produção.
