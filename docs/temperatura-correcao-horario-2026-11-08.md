# Temperatura — correção do horário após reabertura

Implementação local na branch `estabilizacao/experiencia-anterior-2026-10-28`,
partindo de `6e7fe23`. Git inicialmente limpo. Produção, Multitenant e `.env`
não foram alterados. Não houve acesso ao banco externo, migration, seed, reset,
db push, commit, push ou deploy.

## Causa e correção

`saved-record-page.tsx` mostrava o horário apenas como texto. O adapter também
sobrescrevia os três campos de horário com os valores anteriores e selecionava
novamente o horário antigo na projeção final. Assim, enviar um horário diferente
não produzia correção, mesmo com o fluxo REABERTO.

O formulário reutiliza `RetroactiveTemperatureTimeFields`, agora com valores
iniciais, controle da opção de ausência e indicação explícita da edição. O horário
é editável na aferição REABERTA, sob as mesmas permissões de edição e bloqueios
de competência. O campo é HH:mm; quem não pode editar permanece com os campos
desabilitados. Não foram criadas permissões ou etapas adicionais.

O adapter aceita a alteração somente em REABERTO e reutiliza `assertProcedureTime`
e `readUnreportedTime`. Horário inválido/futuro é recusado; a opção de ausência
continua exclusiva de datas retroativas e exige justificativa de até mil
caracteres. É possível informar um horário anteriormente ausente ou fazer a
operação inversa. Ao informar o horário, a marca de ausência é desativada e sua
justificativa sai do registro vigente, permanecendo nas versões e na auditoria.

Sem alteração ou sem campos de horário enviados, o valor persistido é preservado,
inclusive null em legado sem horário. Não é substituído pelo instante da edição.
A criação normal continua registrando automaticamente o horário da aplicação;
a criação retroativa continua usando o horário efetivamente informado.

Não foi preciso modificar `record-edit-form.tsx`: ele já envia os campos por
FormData e preserva os valores quando ocorre erro. `record-payload.ts` calcula os
dados sanitários e mantém o executor original, sem processar horários. Os helpers
compartilhados de `procedure-time.ts` foram reutilizados sem alterações.

## Auditoria e assinatura

O mecanismo existente cria nova versão e evento CORRECAO_REGISTRO contendo
campos anteriores/novos, usuário e instante da correção, versões e vínculo ao
evento REABERTURA, cuja justificativa continua preservada. A leitura dos valores
anteriores do horário agora usa o registro material, evitando divergência com
rascunhos antigos. Nenhum mecanismo paralelo de auditoria foi criado.

O executor original não muda. A assinatura anterior permanece intacta, inclusive
seu horário e seus vínculos. A reabertura remove sua vigência; salvar o novo
horário não assina nada. A nova versão exige assinatura válida pelo fluxo atual.
Em legados sem autoria comprovada, permanece a exigência existente de revisão
retroativa autorizada; a edição não dispensa esse controle.

## Relatórios e impressão

O mensal continua lendo o horário operacional vigente por
`temperatureMeasurementTime`, com a mesma célula, estilo e tipografia em registros
normais, retroativos ou corrigidos. Ao corrigir uma ausência para 14:35, apresenta
somente **14:35**, sem a justificativa antiga ou detalhes da correção.

Foi removido o texto automático “Pendente (reaberto)” da coluna do supervisor.
Antes da nova assinatura, aparece somente “Pendente”; depois, a assinatura vigente
segue a formatação atual do módulo. A antiga não é apresentada como vigente.

No relatório consolidado de Temperatura, a coluna antes denominada “Data/hora do
registro” passa a “Horário da aferição” e apresenta somente o horário vigente.
Não acrescenta instante de lançamento nem justificativa de horário ao documento.
Nenhum outro gerador de módulo foi alterado. Eventos, versões, autores da
correção e justificativas de reabertura não são incorporados ao documento
operacional. Permanecem na consulta interna, protegida pelos controles existentes
de acesso ao módulo e à data/Histórico.

## Testes e evidências

Todos os testes com persistência usaram bancos novos, sintéticos, em
127.0.0.1:55479, clonados do template local. A URL externa do `.env` não foi usada;
os testes conferem que o arquivo continua com o mesmo hash. Build/TypeScript
usaram URL localhost inválida como defesa adicional. O PostgreSQL portátil foi
encerrado após as validações.

- `test-temperature-time-correction.cjs`: 15 grupos passaram. Cobrem os 17
  cenários solicitados: horário existente, ausente e desconhecido; reabertura;
  alteração isolada/conjunta; entrada inválida/futura; ausência de reabertura;
  autorização; competência fechada; nova assinatura; assinaturas/versões antigas;
  valores anteriores/novos; relatório; ausência de mudanças. Também há rollback
  real após falha sintética na escrita de auditoria, versão desatualizada,
  relatório consolidado e relatório da competência anterior.
- `test-temperature-time-correction-browser.cjs`: passou com Chrome real,
  Next de produção e Server Actions reais. Usuário sem edição bloqueado;
  reabertura justificada; desmarcação de ausência; preenchimento de 14:35;
  salvamento; recarga persistente; senha incorreta recusada; nova assinatura;
  consulta interna com auditoria; relatório antes/depois; mês anterior e PDF.
- O navegador verificou 11 células com 14:35, com atributos de classe/estilo/título
  idênticos entre aferições normais, retroativas e corrigidas. A comparação com o
  banco preservou executor, temperatura, data, turno, ações, fotos, criação,
  versões e assinatura anterior. A nova assinatura tem outro ID e vigência atual.
- O texto do PDF foi extraído e confirmou o horário e supervisor vigente, sem
  avisos de reabertura, valores anteriores ou justificativas internas. Na página
  do equipamento corrigido, a assinatura anterior não aparece.
- `test-supervision-signatures.cjs`: 22 grupos passaram, incluindo segregação,
  bloqueio de colaboradores e relatórios dos sete módulos.
- `test-temperature-snapshot-integrity.cjs`: 12 grupos passaram, incluindo
  evidências, nomenclatura, bloqueios de assinatura e rollback.
- `test-temperature-full-actions.cjs`: seis cenários de relatório/PDF passaram,
  incluindo paginação excepcional de 31 páginas e textos históricos integrais.
- Prisma Generate 6.5.0, TypeScript, lint e build de produção Node 22.23.4 /
  Next 15.5.12 passaram. `git diff --check` passou, com aviso habitual LF/CRLF.

Capturas desktop 1440 e viewport mobile 390 foram inspecionadas: campo editável,
ausência de overflow, responsável original preservado e relatório sem marcas de
correção. Viewport Chrome não homologa Safari/iPhone. As evidências locais estão
em `.data/validation/temperature-time-correction-20261108/`, ignorado pelo Git:
`results.json`, `browser-results.json`, capturas PNG, `horarios-vigentes.pdf`,
texto extraído, relatórios e logs. Não houve validação autenticada em produção.

## Arquivos e publicação

Seis arquivos de código alterados:

1. `src/app/controle-temperatura-equipamentos/saved-record-page.tsx`.
2. `src/app/controle-temperatura-equipamentos/retroactive-time-fields.tsx`.
3. `src/app/controle-temperatura-equipamentos/workflow-adapter.ts`.
4. `src/app/controle-temperatura-equipamentos/correction-audit.ts`.
5. `src/app/relatorios/controle-temperatura-equipamentos/mensal/route.ts`.
6. `src/app/relatorios/report-service.ts`, somente o relatório de Temperatura.

Novos: os dois scripts de teste acima e este documento. Sem alteração de schema,
migrations, banco, autenticação, catálogo de permissões ou regras de reabertura.
Código validado localmente e preparado para publicação mediante autorização.
Nenhum horário ou assinatura real foi modificado nesta manutenção.
