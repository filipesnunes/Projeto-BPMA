"use client";
import { useState } from "react";
import { UnreportedTimeFields } from "@/components/forms/unreported-time-fields";

export function RetroactiveTemperatureTimeFields({ editing = false, time = "", unknown: initialUnknown = false, justification: initialJustification = "", allowUnknown = true }: {
  editing?: boolean; time?: string | null; unknown?: boolean; justification?: string | null; allowUnknown?: boolean;
} = {}) {
  const [unknown, setUnknown] = useState(initialUnknown);
  const [value, setValue] = useState(time ?? "");
  const [justification, setJustification] = useState(initialJustification ?? "");
  return <>
    {editing && <><input type="hidden" name="corrigirHorario" value="true"/><input type="hidden" name="horarioNaoInformado" value={String(unknown)}/></>}
    {(allowUnknown || initialUnknown) && <UnreportedTimeFields unknown={unknown} onChange={setUnknown} justification={justification} onJustificationChange={setJustification} />}
    {!unknown ? <label className="text-sm text-slate-700 dark:text-slate-200">Horário da aferição{!editing || Boolean(time) || initialUnknown ? " *" : ""}
      <input type="time" name="horarioAfericao" value={value} onChange={event=>setValue(event.target.value)} required={!editing || Boolean(time) || initialUnknown} className="bpma-input" />
    </label> : null}
  </>;
}
