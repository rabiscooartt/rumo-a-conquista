"use client";

import { useState } from "react";
import type { SiteGame } from "@/lib/useSiteGames";
import { masteryPlanPrompt, normalizeMasteryPlan, parseMasteryPlanAnswer, readMasteryPlan, type MasteryPlan } from "@/lib/achievements/masteryPlan";

// Planejamento de Maestria no Admin: runs, mesmo save x nova campanha, pós-campanha e fontes.
// Sem IA paga: "Copiar prompt" para o ChatGPT e "Colar resposta" preenche os campos.
// Perdíveis: a resposta lista os nomes; marque-os com "Colar perdíveis" nas Conquistas.

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const EMPTY: MasteryPlan = { runs: null, sameSave: null, newCampaign: null, postCampaign: "", notes: "", sources: [], missable: [], updatedAt: "" };

function TriState({ label, value, onChange }: { label: string; value: boolean | null; onChange: (value: boolean | null) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/30">{label}</span>
      <select value={value === null ? "" : value ? "sim" : "nao"} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value === "sim")} className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-bold text-white outline-none">
        <option value="">Não sei</option>
        <option value="sim">Sim</option>
        <option value="nao">Não</option>
      </select>
    </label>
  );
}

export default function MasteryPlanEditor({ game }: { game: SiteGame }) {
  const [plan, setPlan] = useState<MasteryPlan>(() => readMasteryPlan(game.review) ?? EMPTY);
  const [sourcesText, setSourcesText] = useState(() => plan.sources.map((item) => `${item.label} | ${item.url}`).join("\n"));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);

  const achievements = (Array.isArray(game.achievementsList) ? game.achievementsList : []).map((item) => ({
    title: String((item as { title?: unknown }).title ?? ""),
    description: String((item as { description?: unknown }).description ?? ""),
  }));

  function applyPlan(next: MasteryPlan) {
    setPlan(next);
    setSourcesText(next.sources.map((item) => `${item.label} | ${item.url}`).join("\n"));
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(masteryPlanPrompt({ title: game.title, platform: game.platform, achievements }));
      setNotice("✓ Prompt copiado. Cole no ChatGPT e depois cole a resposta aqui.");
    } catch {
      setNotice("Não consegui copiar. Tente de novo.");
    }
  }

  function pasteAnswer() {
    const answer = window.prompt("Cole aqui a resposta do ChatGPT (o bloco JSON):");
    if (!answer?.trim()) return;
    const parsed = parseMasteryPlanAnswer(answer, today());
    if (!parsed) {
      setNotice("Não encontrei o JSON do plano na resposta. Confira e cole de novo.");
      return;
    }
    applyPlan(parsed);
    setNotice("Resposta lida. Revise os campos e clique em Salvar planejamento.");
  }

  async function save() {
    if (busy) return;
    const sources = sourcesText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [label, url] = line.includes("|") ? line.split("|").map((part) => part.trim()) : ["", line];
        return { label, url };
      });
    const next = normalizeMasteryPlan({ ...plan, sources, updatedAt: today() });
    setBusy(true);
    setNotice("Salvando…");
    try {
      const response = await fetch("/api/admin/mastery-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ slug: game.slug, plan: next }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; plan?: MasteryPlan | null } | null;
      if (!response.ok || !payload?.ok) {
        setNotice(payload?.error || "Não foi possível salvar o planejamento.");
        return;
      }
      applyPlan(payload.plan ?? EMPTY);
      setNotice(payload.plan ? "✓ Planejamento salvo no site." : "Planejamento apagado.");
    } catch {
      setNotice("Não foi possível salvar o planejamento.");
    } finally {
      setBusy(false);
    }
  }

  const filled = Boolean(readMasteryPlan(game.review) || plan.updatedAt);

  return (
    <section className="rounded-[1.6rem] border border-white/10 bg-white/[0.02] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[9px] font-black uppercase tracking-[0.18em] text-red-300/80">Maestria</p>
          <h3 className="text-lg font-black text-white">Planejamento de Maestria</h3>
          <p className="text-[11px] text-white/40">Runs, mesmo save ou nova campanha, pós-campanha e fontes. O programa lê este plano.{plan.updatedAt ? ` Atualizado em ${plan.updatedAt.split("-").reverse().join("/")}.` : ""}</p>
        </div>
        <button type="button" onClick={() => setOpen((value) => !value)} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white/60">
          {open ? "Fechar" : filled ? "Ver planejamento" : "Montar planejamento"}
        </button>
      </div>
      {open && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copyPrompt()} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-[11px] font-black text-sky-100">📋 Copiar prompt para o ChatGPT</button>
            <button type="button" onClick={pasteAnswer} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-black text-emerald-100">📥 Colar resposta</button>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/30">Runs necessárias</span>
              <input type="number" min={1} max={20} value={plan.runs ?? ""} onChange={(event) => setPlan({ ...plan, runs: event.target.value ? Number(event.target.value) : null })} className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-bold text-white outline-none" />
            </label>
            <TriState label="Dá para terminar no mesmo save" value={plan.sameSave} onChange={(sameSave) => setPlan({ ...plan, sameSave })} />
            <TriState label="Precisa de nova campanha" value={plan.newCampaign} onChange={(newCampaign) => setPlan({ ...plan, newCampaign })} />
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/30">Pós-campanha (sem spoilers)</span>
            <textarea rows={2} value={plan.postCampaign} onChange={(event) => setPlan({ ...plan, postCampaign: event.target.value })} className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-bold text-white outline-none" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/30">Observações (ordem, cuidados)</span>
            <textarea rows={3} value={plan.notes} onChange={(event) => setPlan({ ...plan, notes: event.target.value })} className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-bold text-white outline-none" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/30">Fontes (uma por linha: nome | link)</span>
            <textarea rows={3} value={sourcesText} onChange={(event) => setSourcesText(event.target.value)} placeholder="Guia Steam | https://steamcommunity.com/..." className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs font-bold text-white outline-none placeholder:text-white/20" />
          </label>
          {plan.missable.length > 0 && (
            <div className="rounded-xl border border-amber-300/25 bg-amber-400/[0.06] p-3">
              <p className="text-[10px] font-black text-amber-100">⚠ Perdíveis apontadas pela pesquisa ({plan.missable.length})</p>
              <p className="mt-1 text-[11px] text-white/60">{plan.missable.join(" · ")}</p>
              <button type="button" onClick={() => { void navigator.clipboard.writeText(plan.missable.join("\n")).then(() => setNotice("✓ Nomes copiados. Use “Colar perdíveis” nas Conquistas para marcar.")); }} className="mt-2 rounded-lg border border-amber-300/30 px-2 py-1 text-[10px] font-black text-amber-100">Copiar nomes das perdíveis</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-[11px] font-black text-red-100 disabled:opacity-50">{busy ? "Salvando…" : "Salvar planejamento"}</button>
            {notice && <span className="text-[10px] font-bold text-white/60">{notice}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
