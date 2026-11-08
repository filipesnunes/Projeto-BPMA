import { reconcileTemperatureNames, type NameConfirmation } from "./nomenclature";
import {workflowReviewEligibility} from "@/lib/operational-workflow/review-eligibility";
import "server-only";
import { Prisma, type FluxoOperacional } from "@prisma/client";
import type { WorkflowAdapter, WorkflowContent } from "@/lib/operational-workflow/contracts";
import type { WorkflowSignatureBridge } from "@/lib/operational-workflow/service";
import { formatAppDateInput, getAppDate, getAppNow } from "@/lib/date-time";
import { assertProcedureTime, operationalTime, readUnreportedTime } from "@/lib/procedure-time";
import { parseImageUploadFromFormData } from "@/lib/image-upload";
import { TEMPERATURE_EVIDENCE_IMAGE_MAX_BYTES } from "@/lib/image-upload-rules";
import { getRegistroPayload } from "./record-payload";
import { getDefaultPermissionCodes } from "@/lib/permissions";
import { canSignModuleDay } from "@/lib/module-signatures";
import { verifyPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/auth-session";
import {temperatureCorrectionAudit,temperatureAuditValues} from "./correction-audit";
import { assertTemperatureSnapshotIntegrity, temperatureSnapshot, parseTemperatureKey } from "./snapshot-integrity";
export { temperatureSnapshot, parseTemperatureKey } from "./snapshot-integrity";

export type TemperatureDraft = Record<string, string>;
const fields = ["temperaturaAferida", "statusOperacionalEquipamento", "observacaoStatusOperacional", "horarioAfericao", "horarioNaoInformado", "justificativaHorario"];
export async function refreshWorkflowActor(tx: Prisma.TransactionClient, authenticated: AuthenticatedUser): Promise<AuthenticatedUser> {
  const session = await tx.usuarioSessao.findFirst({ where: { id: authenticated.sessaoId, usuarioId: authenticated.id, expiraEm: { gt: getAppNow() } } });
  const user = await tx.usuario.findUnique({ where: { id: authenticated.id }, include: { perfilAcesso: { include: {
    permissoes: { where: { permitido: true }, include: { permissao: true } }
  } } } });
  if (!session || !user || user.status !== "ATIVO" || user.obrigarTrocaSenha || user.perfilAcesso?.ativo === false) throw new Error("Sessão inválida ou perfil inativo.");
  return { ...authenticated, perfil: user.perfil, nomeCompleto: user.nomeCompleto, nomeUsuario: user.nomeUsuario,
    perfilAcessoId: user.perfilAcessoId, permissoes: user.perfilAcesso ? user.perfilAcesso.permissoes.map(p => p.permissao.codigo) : getDefaultPermissionCodes(user.perfil) };
}

export const temperatureAdapter: WorkflowAdapter = {
  module: "temperatura",
  async load(tx, key) {
    if (/^legacy:\d+$/.test(key)) {
      const flow=await tx.fluxoOperacional.findUnique({where:{modulo_chave:{modulo:"temperatura",chave:key}},include:{temperatura:true}});
      if(!flow?.temperatura||flow.temperatura.excluidoEm)throw Error("Registro legado indisponível. Recarregue a consulta.");
      return {date:flow.temperatura.data,legacy:false,content:{snapshot:{},draft:{},complete:false,resolved:0,required:1}};
    }
    const { equipmentId, date, shift } = parseTemperatureKey(key);
    const equipment = await tx.controleTemperaturaEquipamentoOpcao.findUnique({ where: { id: equipmentId } });
    if (!equipment || equipment.tipo !== "EQUIPAMENTO") throw new Error("Equipamento não encontrado.");
    const identity = key.split(":").slice(0, 3).join(":");
    const duplicate = await tx.fluxoOperacional.findFirst({ where: { modulo: "temperatura", excluidoEm: null,
      chave: { not: key }, OR: [{ chave: identity }, { chave: { startsWith: identity + ":" } }, {temperatura:{equipamento:equipment.nome,data:date,turno:shift,excluidoEm:null}}] } });
    if (duplicate) throw new Error("Este equipamento já possui registro para este dia/turno. Abra a aferição existente.");
    const existing = await tx.controleTemperaturaEquipamento.findFirst({ where: { equipamento: equipment.nome, data: date, turno: shift, fluxoId: null } });
    return { date, legacy: Boolean(existing), content: { snapshot: {}, draft: {}, complete: false, resolved: 0, required: 1 } };
  },
  async save(tx, key, input, user, unit) {
    if (!(input instanceof FormData)) throw new Error("Formulário inválido.");
    const previous = await tx.fluxoOperacional.findUniqueOrThrow({ where: { id: unit.id }, include: { temperatura: true, versoes: { orderBy: { versao: "desc" }, take: 1 } } });
    const legacy=/^legacy:\d+$/.test(key);
    const identity=legacy?null:parseTemperatureKey(key);
    const date=identity?.date??previous.temperatura!.data,shift=identity?.shift??previous.temperatura!.turno;
    const equipment=legacy?await tx.controleTemperaturaEquipamentoOpcao.findFirstOrThrow({where:{tipo:"EQUIPAMENTO",nome:previous.temperatura!.equipamento}}):await tx.controleTemperaturaEquipamentoOpcao.findUniqueOrThrow({where:{id:identity!.equipmentId}});
    if (!equipment.ativo || !(shift === "MANHA" ? equipment.turnoManha : equipment.turnoTarde)) throw new Error("Equipamento/turno não disponível para preenchimento.");
    const oldDraft = (previous.versoes[0]?.rascunho ?? {}) as TemperatureDraft;
    const draft: TemperatureDraft = {};
    for (const field of fields) {
      const value = input.get(field); draft[field] = typeof value === "string" ? value.trim() : oldDraft[field]??"";
      if (draft[field].length > 4000) throw new Error("Texto excede o limite de 4000 caracteres.");
    }
    if(oldDraft.registroLegadoOriginal)draft.registroLegadoOriginal=oldDraft.registroLegadoOriginal;
    let correctedTime: {horarioAfericao:string|null;horarioNaoInformado:boolean;justificativaHorario:string|null}|undefined;
    if(previous.temperatura){
      const record=previous.temperatura;
      const requested=input.has("corrigirHorario")||["horarioAfericao","horarioNaoInformado","justificativaHorario"].some(field=>input.has(field));
      const submittedUnknown=input.has("corrigirHorario") ? input.get("horarioNaoInformado")==="true" : input.has("horarioNaoInformado") ? input.get("horarioNaoInformado")==="true" : record.horarioNaoInformado;
      const submittedTime=submittedUnknown?null:input.has("horarioAfericao")?draft.horarioAfericao||null:record.horarioAfericao;
      const submittedJustification=submittedUnknown?(input.has("justificativaHorario")?draft.justificativaHorario:record.justificativaHorario):submittedTime===record.horarioAfericao&&submittedUnknown===record.horarioNaoInformado?record.justificativaHorario:null;
      const changed=requested&&(submittedTime!==record.horarioAfericao||submittedUnknown!==record.horarioNaoInformado||submittedJustification!==record.justificativaHorario);
      if(changed){
        if(previous.estado!=="REABERTO")throw Error("Reabra a aferição antes de corrigir o horário.");
        const timeForm=new FormData();timeForm.set("horarioNaoInformado",String(submittedUnknown));timeForm.set("justificativaHorario",submittedJustification??"");
        const unknown=readUnreportedTime(timeForm,date<getAppDate());
        if(!unknown.horarioNaoInformado)assertProcedureTime(submittedTime??"",date);
        correctedTime={horarioAfericao:submittedTime,...unknown};
      }
      const effective=correctedTime??record;
      draft.horarioAfericao=effective.horarioAfericao??"";
      draft.horarioNaoInformado=String(effective.horarioNaoInformado);
      draft.justificativaHorario=effective.justificativaHorario??"";
    }
    if (!["EM_OPERACAO", "INATIVO", "MANUTENCAO"].includes(draft.statusOperacionalEquipamento)) throw new Error("Situação do equipamento inválida.");
    const photo = await parseImageUploadFromFormData({ formData: input, key: "fotoDesvio", maxBytes: TEMPERATURE_EVIDENCE_IMAGE_MAX_BYTES });
    draft.fotoBase64 = photo?.base64 ?? oldDraft.fotoBase64 ?? previous.temperatura?.fotoBase64 ?? "";
    draft.fotoMimeType = photo?.mimeType ?? oldDraft.fotoMimeType ?? previous.temperatura?.fotoMimeType ?? "";
    draft.fotoNome = photo?.fileName ?? oldDraft.fotoNome ?? previous.temperatura?.fotoNome ?? "";
    draft.fotoUrl = oldDraft.fotoUrl ?? previous.temperatura?.fotoUrl ?? "";
    const operating = draft.statusOperacionalEquipamento === "EM_OPERACAO";
    const retroactive = formatAppDateInput(date) < formatAppDateInput(getAppDate());
    let complete = !operating || Boolean(draft.temperaturaAferida);
    if (!previous.temperatura && operating && retroactive && !draft.horarioAfericao && draft.horarioNaoInformado !== "true") complete = false;
    if (!previous.temperatura && operating && draft.horarioNaoInformado === "true" && (!retroactive || !draft.justificativaHorario)) complete = false;
    const payloadForm = new FormData();
    for (const field of fields) payloadForm.set(field, draft[field]);
    payloadForm.set("equipamento", equipment.nome);
    const payload = complete ? await getRegistroPayload(payloadForm, previous.temperatura?.responsavel??user.nomeCompleto, { data: date, turno: shift }, tx) : null;
    const settings = await tx.moduloConfiguracao.findUnique({ where: { modulo: "CONTROLE_TEMPERATURA" } });
    if (payload && operating && payload.status !== "CONFORME" && (settings?.exigirFotoEmAlertaCritico ?? true) && !draft.fotoBase64 && !draft.fotoUrl) complete = false;
    if (!complete || !payload) {
      if (input.get("intent") === "complete") throw new Error("Preencha temperatura, horário e evidência obrigatória antes de concluir. Você pode salvar o rascunho.");
      if(previous.versoes.length)await temperatureCorrectionAudit(tx,unit,user,oldDraft,draft,false);
      return { snapshot: {}, draft, complete: false, resolved: 0, required: 1 };
    }
    const unknown = correctedTime?.horarioNaoInformado ?? previous.temperatura?.horarioNaoInformado ?? (operating && draft.horarioNaoInformado === "true");
    const time = correctedTime ? correctedTime.horarioAfericao : previous.temperatura ? previous.temperatura.horarioAfericao : !operating || unknown ? null : retroactive ? draft.horarioAfericao : operationalTime(getAppNow());
    if (time !== null) assertProcedureTime(time, date);
    const { turnosConferencia, ...data } = payload; void turnosConferencia;
    const projected = { ...data, data: date, turno: shift, horarioAfericao: time,
      horarioNaoInformado: unknown, justificativaHorario: unknown ? draft.justificativaHorario : null,
      fotoNome: draft.fotoNome || null, fotoMimeType: draft.fotoMimeType || null,
      fotoBase64: draft.fotoBase64 || null, fotoUrl: draft.fotoUrl || null,
      ...(photo ? { fotoTamanhoBytes: photo.size, fotoCriadoEm: getAppNow(), fotoCriadoPorUsuarioId: user.id } : {}) };
    const record = previous.temperatura
      ? await tx.controleTemperaturaEquipamento.update({ where: { id: previous.temperatura.id }, data: projected })
      : await tx.controleTemperaturaEquipamento.create({ data: { ...projected, fluxoId: unit.id } });
    draft.horarioAfericao = time ?? "";
    if(previous.versoes.length)await temperatureCorrectionAudit(tx,unit,user,temperatureAuditValues(previous.temperatura,oldDraft),temperatureAuditValues(record,draft),true);
    return { snapshot: temperatureSnapshot(record), draft, complete: true, resolved: 1, required: 1 };
  }
};

export function temperatureSignatureBridge(password: string, daily: boolean, confirmation: NameConfirmation = {}): WorkflowSignatureBridge {
  const authorize = async (tx: Prisma.TransactionClient, user: AuthenticatedUser, units: readonly FluxoOperacional[]) => {
    if (!units.length || units.some(unit=>unit.dataReferencia>getAppDate())) throw Error("Selecione aferições válidas, sem datas futuras.");
    if (daily && !canSignModuleDay(user, "temperatura")) throw Error("Você não possui permissão para assinar este dia.");
    for (const unit of units) {
      const eligibility = await workflowReviewEligibility(tx, user, "temperatura", unit.id, unit.versao, daily ? "modulo.temperatura.assinar_dia" : "modulo.temperatura.assinar_historico");
      if (!eligibility.allowed) throw Error(eligibility.reason);
    }
    if (!daily && units.length !== 1) throw Error("A revisão individual abrange uma única aferição.");
    const day = formatAppDateInput(units[0].dataReferencia);
    if (units.some(unit=>formatAppDateInput(unit.dataReferencia)!==day)) throw Error("A assinatura diária deve abranger uma única data.");
    const credentials = await tx.usuario.findUniqueOrThrow({where:{id:user.id},select:{senhaHash:true}});
    if (!password.trim() || !verifyPassword(password.trim(),credentials.senhaHash)) throw Error("Senha inválida para confirmar a assinatura.");
    return day;
  };
  return {
    async reconcileBeforeSign(tx, user, scope) {
      const units = await Promise.all(scope.map(item=>tx.fluxoOperacional.findUniqueOrThrow({where:{id:item.id,modulo:"temperatura"}})));
      await authorize(tx,user,units);
      return reconcileTemperatureNames(tx,user,scope,confirmation);
    },
    module: "temperatura", mechanism: daily ? "ASSINATURA_DIARIA" : "REVISAO_INDIVIDUAL",
    async validate(tx, unit): Promise<WorkflowContent> {
      const source = await tx.fluxoOperacional.findUniqueOrThrow({ where: { id: unit.id }, include: {
        temperatura: true, versoes: { where: { versao: unit.versao } }
      } });
      const version = source.versoes[0];
      if (!source.temperatura || source.temperatura.excluidoEm || !version?.completo) throw new Error("Aferição incompleta ou excluída.");
      const snapshot = temperatureSnapshot(source.temperatura);
      assertTemperatureSnapshotIntegrity(source.temperatura, version.dados, snapshot);
      return { snapshot, draft: version.rascunho as Prisma.InputJsonObject,
        complete: true, resolved: 1, required: 1 };
    },
    async sign(tx, user, units, signedAt) {
      const day = await authorize(tx, user, units);
      // Versioned daily scope lives in FluxoAssinatura; never create a blanket
      // legacy daily row that could implicitly validate unsigned legacy records.
      const log = await tx.logAssinatura.create({ data: { usuarioId: user.id, nomeUsuario: user.nomeUsuario,
        nomeCompleto: user.nomeCompleto, perfil: user.perfil, tipo: daily ? "RESPONSAVEL_TECNICO" : "REVISAO_NUTRICIONISTA",
        modulo: "temperatura", referenciaId: day, assinadoEm: signedAt,
        observacao: JSON.stringify({ mecanismo: daily ? "DIARIA" : "INDIVIDUAL", unidades: units.map(u => ({ id: u.id, versao: u.versao })) }) } });
      return `log:${log.id}`;
    }
  };
}
