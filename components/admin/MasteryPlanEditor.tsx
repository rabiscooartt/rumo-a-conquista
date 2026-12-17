"use client";

import { useEffect, useState } from "react";
import { MASTERY_PLAN_LABELS as L, normalizeMasteryPlan, parseMasteryPlanAnswer, type MasteryPlan } from "@/lib/achievements/masteryPlan";

// Planejamento de Maestria no Admin (privado: nenhuma página pública mostra). Normalmente vem
// do programa do PC; aqui dá para ver, colar a resposta do ChatGPT e corrigir o JSON.

type Loaded = { plan: MasteryPlan | null; source: "agent" | "admin" | null; updatedAt: string | null };

const yesNo = (value: boolean | null) => (value === null ? "?" : value ? "sim" : "não");
const range = (min: number | null, max: number | null) => (min === null && max === null ? "?" : min === max || max === null ? String(min) : `${min ?? "?"}–${max}`);

function Row({ label, value, certainty }: { label: string; value: string; certainty?: "confirmado" | "a_confirmar" }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2">
      <p className="text-[9px] font-black uppercase tracking-[0.14em] text-white/30">{label}</p>
      <p className="mt-0.5 text-xs font-bold text-white/85">
        {value}
        {certainty && <span className={"ml-2 text-[10px] " + (certainty === "confirmado" ? "text-emerald-300" : "text-amber-200")}>· {L.certeza[certainty]}</span>}
      </p>
    </div>
  );
}

export default function MasteryPlanEditor({ slug, collapsed, onToggle }: { slug: string; collapsed: boolean; onToggle: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (collapsed || loaded) return;
    let cancelled = false;
    fetch(`/api/admin/mastery-plan?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as (Loaded & { ok?: boolean; error?: string }) | null;
        if (cancelled) return;
        if (!response.ok || !payload?.ok) setError(payload?.error || "Não foi possível ler o plano.");
        else setLoaded({ plan: payload.plan, source: payload.source, updatedAt: payload.updatedAt });
      })
      .catch(() => !cancelled && setError("Não foi possível ler o plano."));
    return () => {
      cancelled = true;
    };
  }, [collapsed, loaded, slug]);

  async function save(plan: MasteryPlan) {
    setBusy(true);
    setNotice("Salvando…");
    try {
      const response = await fetch("/api/admin/mastery-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ slug, plan }),
      });
      const payload = (await response.json().catch(() => null)) as (Loaded & { ok?: boolean; error?: string }) | null;
      if (!response.ok || !payload?.ok) {
        setNotice(payload?.error || "Não foi possível salvar o plano.");
        return;
      }
      setLoaded({ plan: payload.plan, source: payload.source, updatedAt: payload.updatedAt });
      setEditing(false);
      setNotice("✓ Plano salvo (privado).");
    } catch {
      setNotice("Não foi possível salvar o plano.");
    } finally {
      setBusy(false);
    }
  }

  function pasteAnswer() {
    const answer = window.prompt("Cole a resposta do ChatGPT (o bloco JSON do plano):");
    if (!answer?.trim()) return;
    const plan = parseMasteryPlanAnswer(answer);
    if (!plan) {
      setNotice("Não encontrei o JSON do plano na resposta.");
      return;
    }
    setDraft(JSON.stringify(plan, null, 2));
    setEditing(true);
    setNotice("Resposta lida: revise e clique em Salvar plano.");
  }

  function saveDraft() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setNotice("JSON inválido: confira vírgulas e aspas.");
      return;
    }
    const plan = normalizeMasteryPlan(parsed);
    if (!plan) {
      setNotice("O plano precisa ser um objeto JSON.");
      return;
    }
    void save(plan);
  }

  const plan = loaded?.plan ?? null;

  return (
    <section className="rounded-[1.6rem] border border-white/10 bg-white/[0.02] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[9px] font-black uppercase tracking-[0.18em] text-red-300/80">Privado · só no Admin</p>
          <h3 className="text-lg font-black text-white">Planejamento de Maestria</h3>
          <p className="text-[11px] text-white/40">Gerado no programa do PC. Nenhuma página pública mostra.</p>
        </div>
        <button type="button" onClick={onToggle} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white/60">
          {collapsed ? "Abrir" : "Fechar"}
        </button>
      </div>
      {!collapsed && (
        <div className="mt-4 space-y-3">
          {error && <p className="text-xs font-bold text-red-200">{error}</p>}
          {!error && !loaded && <p className="text-xs text-white/40">Carregando…</p>}
          {loaded && !plan && !editing && <p className="text-xs text-white/50">Este jogo ainda não tem plano. Gere no programa ou cole a resposta do ChatGPT.</p>}
          {plan && !editing && (
            <>
              <p className="text-[10px] text-white/40">
                {L.verificacao[plan.verificacao]}
                {loaded?.updatedAt ? ` · atualizado em ${new Date(loaded.updatedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}
                {loaded?.source ? ` · pelo ${loaded.source === "agent" ? "programa" : "Admin"}` : ""}
              </p>
              {plan.resumo && <p className="text-sm font-bold text-white/85">{plan.resumo}</p>}
              <div className="grid gap-2 md:grid-cols-3">
                <Row label="Runs" value={`${L.tipo[plan.runs.tipo]} · obrigatórias ${plan.runs.obrigatorias ?? "?"} · recomendadas ${plan.runs.recomendadas ?? "?"}`} certainty={plan.runs.certeza} />
                <Row label="Save" value={`${L.situacao[plan.save.situacao]} · limpeza depois do final: ${yesNo(plan.save.limpeza_depois_do_final)}`} certainty={plan.save.certeza} />
                <Row label="Perdíveis" value={plan.perdiveis.existe === false ? "Não há" : `${yesNo(plan.perdiveis.existe)} · ${range(plan.perdiveis.min, plan.perdiveis.max)}`} certainty={plan.perdiveis.certeza} />
                <Row label="Online" value={plan.online.existe === false ? "Não há" : `${yesNo(plan.online.existe)} · ${range(plan.online.min, plan.online.max)} · ${L.servidores[plan.online.servidores]}`} certainty={plan.online.certeza} />
                <Row label="Pós-campanha" value={L.pos[plan.pos_campanha.situacao]} certainty={plan.pos_campanha.certeza} />
                <Row label="DLC" value={plan.dlc.existe === false ? "Não há" : `${yesNo(plan.dlc.existe)} · ${plan.dlc.quantidade ?? "?"} · entra no 100%: ${yesNo(plan.dlc.entra_no_100)}`} certainty={plan.dlc.certeza} />
              </div>
              {plan.observacao && <p className="text-xs text-white/60">{plan.observacao}</p>}
              {plan.fontes.length > 0 && <p className="text-[11px] text-white/40">Fontes: {plan.fontes.join(" · ")}</p>}
            </>
          )}
          {editing && (
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={18} spellCheck={false} className="w-full rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-[11px] text-white outline-none" />
          )}
          {loaded && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={pasteAnswer} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-black text-emerald-100">📥 Colar resposta do ChatGPT</button>
              {editing ? (
                <>
                  <button type="button" disabled={busy} onClick={saveDraft} className="rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[11px] font-black text-red-100 disabled:opacity-50">{busy ? "Salvando…" : "Salvar plano"}</button>
                  <button type="button" onClick={() => setEditing(false)} className="rounded-xl border border-white/10 px-3 py-2 text-[11px] font-black text-white/60">Cancelar</button>
                </>
              ) : (
                plan && <button type="button" onClick={() => { setDraft(JSON.stringify(plan, null, 2)); setEditing(true); }} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-black text-white/70">✎ Editar</button>
              )}
              {notice && <span className="text-[10px] font-bold text-white/60">{notice}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
