"use client";

import { useEffect, useMemo, useState } from "react";
import { finalMasteryDate } from "@/lib/achievements/finalMastery";
import {
  type FlexibleAchievementInput,
  type SiteGame,
  slugify,
  formatAchievementTitle,
  formatAchievementDescription,
} from "@/lib/useSiteGames";
import TrophyIcon from "@/components/TrophyIcon";
import { normalizeAchievementVersion, type AchievementVersion } from "@/lib/achievements/version";
import { findUnmarkedOnline, onlineFinding } from "@/lib/achievements/online";
import { assignDlcFrom, campaignGroups, dlcOf, guessFirstDlc, steamOrder } from "@/lib/achievements/campaign";
import { matchCompletedList, matchGuideList, parseGuideList, type GuideMatchResult } from "@/lib/achievements/guideList";

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
import { findSimilarAchievements, type SimilarAchievement } from "@/lib/achievements/similarity";
import { buildProbablePrompt, defaultRanges, estimateLive, parseProbableAnswer, type PromptAchievement, type EpisodeLive, type EpisodeRange, type ProbableCampaign, type ProbableItem } from "@/lib/achievements/probable";
import { artUploadFilename, buildArtNamesList, buildArtParts, nextArtPart, orderDownloadedFiles, type ArtPart } from "@/lib/achievements/artParts";
import { looksLikeOldList, mergeSteamAchievements, type SteamAchievement, type SteamRank, type SteamSyncResult } from "@/lib/achievements/steamSync";

type AchievementRank = "Bronze" | "Prata" | "Ouro";
type AchievementStatus = "locked" | "progress" | "completed";
type AchievementFilter = "all" | "completed" | "locked";
/** Filtros de revisão: online confirmadas, que parecem online, perdíveis. */
type FlagFilter = "none" | "online" | "maybeOnline" | "missable";
type AchievementRecordMeta = {
  episode?: string;
  earnedDate?: string;
};

type EditableAchievement = FlexibleAchievementInput & {
  id: string;
  title: string;
  description: string;
  trophy: string;
  difficulty: AchievementRank;
  status: AchievementStatus;
  image: string;
  isCustom: boolean;
  isHidden: boolean;
  /** Exige jogo online: fora do total e da Maestria na versão não oficial. */
  isOnline: boolean;
  /** Conquista secreta: o nome não aparece no modo sem spoiler do overlay. */
  isSecret: boolean;
  /** Perdível: some se o jogador avançar sem fazê-la. */
  isMissable: boolean;
  /** Nome da DLC da conquista; vazio = jogo base. */
  dlc: string;
  isExophase: boolean;
};

function readText(value: unknown, fallback = "") {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function normalizeText(value: unknown) {
  return readText(value, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function readBoolean(value: unknown, fallback = false) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.toLowerCase().trim();
    if (["true", "1", "sim", "yes", "oculta", "hidden"].includes(normalized)) return true;
    if (["false", "0", "nao", "não", "no", "visivel", "visível"].includes(normalized)) return false;
  }
  return fallback;
}

function rankLabel(rank: AchievementRank) {
  return rank;
}

function formatRecordedDate(value?: string) {
  const raw = readText(value, "").trim();
  if (!raw) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [year, month, day] = raw.split("-");
    return day + "/" + month + "/" + year;
  }

  return raw;
}

function rankToTrophy(rank: AchievementRank) {
  if (rank === "Ouro") return "🥇";
  if (rank === "Prata") return "🥈";
  return "🥉";
}

function normalizeRank(value?: string): AchievementRank {
  // Compatibilidade: registros antigos com "Diamante" passam a usar o
  // Emblema como recompensa final; entre os ranks individuais, só existem
  // Bronze, Prata e Ouro.
  if (value === "Diamante") return "Ouro";
  if (value === "Ouro") return "Ouro";
  if (value === "Prata") return "Prata";
  return "Bronze";
}

function normalizeStatus(value?: string): AchievementStatus {
  if (value === "completed") return "completed";
  if (value === "progress") return "progress";
  return "locked";
}

function normalizeAchievements(
  achievements: FlexibleAchievementInput[] | undefined,
  slug: string
): EditableAchievement[] {
  if (!Array.isArray(achievements)) return [];

  return achievements.map((achievement, index) => {
    const raw = achievement as FlexibleAchievementInput & {
      isHidden?: unknown;
      hidden?: unknown;
      isExophase?: unknown;
    };

    const title = formatAchievementTitle(readText(achievement.title, `Conquista ${index + 1}`));
    const rank = normalizeRank(
      readText(achievement.difficulty, readText(achievement.rank, "Bronze"))
    );

    return {
      ...achievement,
      id:
        readText(achievement.id, "") ||
        `${slug}-achievement-${index + 1}-${slugify(title)}`,
      title,
      description: formatAchievementDescription(readText(achievement.description, "")),
      trophy:
        readText(achievement.trophy, "") ||
        readText(achievement.icon, "") ||
        rankToTrophy(rank),
      difficulty: rank,
      status: normalizeStatus(readText(achievement.status, "locked")),
      image: readText(achievement.image, ""),
      isCustom: Boolean(achievement.isCustom ?? false),
      isHidden: readBoolean(raw.isHidden ?? raw.hidden, false),
      isOnline: readBoolean(raw.isOnline, false),
      isSecret: readBoolean(raw.isSecret, false),
      isMissable: readBoolean(raw.isMissable, false),
      dlc: dlcOf(achievement),
      isExophase: readBoolean(raw.isExophase, false),
    };
  });
}

function toSavePayload(achievements: EditableAchievement[]): FlexibleAchievementInput[] {
  return achievements.map((achievement, index) => {
    const title = formatAchievementTitle(achievement.title.trim() || `Nova conquista ${index + 1}`);
    const rank = normalizeRank(achievement.difficulty);
    const trophy = achievement.trophy || rankToTrophy(rank);

    return {
      id: achievement.id || crypto.randomUUID(),
      title,
      description: formatAchievementDescription(achievement.description.trim()),
      trophy,
      icon: trophy,
      difficulty: rank,
      rank,
      status: achievement.status,
      earnedDate: readText(achievement.earnedDate, "").trim(),
      image: achievement.image.trim(),
      source: achievement.isExophase
        ? readText(achievement.source, "").trim().toLowerCase() === "steam" ? "steam" : "exophase"
        : readText(achievement.source, "").trim().toLowerCase() === "exophase"
          ? "manual"
          : readText(achievement.source, "manual").trim() || "manual",
      externalId: readText(achievement.externalId, "").trim() || undefined,
      officialImage:
        readText(achievement.officialImage, "").trim() || undefined,
      isCustom: Boolean(achievement.isCustom),
      isHidden: Boolean(achievement.isHidden),
      isOnline: Boolean(achievement.isOnline),
      isSecret: Boolean(achievement.isSecret),
      isMissable: Boolean(achievement.isMissable),
      dlc: dlcOf(achievement),
      isExophase: Boolean(achievement.isExophase),
    };
  });
}

const CONFIDENCE_ORDER = { muito_alta: 0, alta: 1, incerta: 2 } as const;
const CONFIDENCE_LABEL = { muito_alta: "Confiança muito alta", alta: "Confiança alta", incerta: "Incerta" } as const;

function AchievementImage({
  achievement,
}: {
  achievement: EditableAchievement;
}) {
  const [error, setError] = useState(false);

  useEffect(() => {
    setError(false);
  }, [achievement.image]);

  if (!achievement.image || error) {
    return <span className="text-xl opacity-55">{achievement.trophy}</span>;
  }

  return (
    <img
      src={achievement.image}
      alt=""
      className="h-full w-full object-cover"
      onError={() => setError(true)}
    />
  );
}

/** Mesma chave de nome do servidor (sem acento, caixa ou pontuação). */
function achievementTitleKey(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/** Nome livre na lista: "Um Novo Feito" já existe → "Um Novo Feito 2". */
function uniqueAchievementTitle(title: string, list: { title: string }[]) {
  const taken = new Set(list.map((item) => achievementTitleKey(item.title)));
  if (!taken.has(achievementTitleKey(title))) return title;
  let index = 2;
  while (taken.has(achievementTitleKey(`${title} ${index}`))) index++;
  return `${title} ${index}`;
}

export default function NewGameAchievementsEditor({
  game,
  onSave,
  journeyIds = [],
  manualRecords = {},
  journeySelectionEnabled = false,
  onJourneyIdsChange,
  collapsed = false,
  onToggle,
  onSaveMastery,
}: {
  game: SiteGame;
  onSave: (update: Partial<SiteGame>) => Promise<boolean>;
  /** Salva só a Maestria Final (nome, descrição e imagem), sem mexer na lista de conquistas. */
  onSaveMastery?: (finalBadge: NonNullable<SiteGame["finalBadge"]>) => Promise<boolean>;
  journeyIds?: string[];
  manualRecords?: Record<string, AchievementRecordMeta>;
  journeySelectionEnabled?: boolean;
  onJourneyIdsChange?: (ids: string[]) => void;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const initialAchievements = normalizeAchievements(
    game.achievementsList,
    game.slug
  );
  const [achievements, setAchievements] = useState(initialAchievements);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AchievementFilter>("all");
  const [exophaseOnly, setExophaseOnly] = useState(false);
  const [flagFilter, setFlagFilter] = useState<FlagFilter>("none");
  const [version, setVersion] = useState<AchievementVersion>(normalizeAchievementVersion(game.achievementVersion));
  // Jogo base e DLC: nome da DLC e a primeira conquista dela (vazio = o palpite pelo nome).
  const [dlcOpen, setDlcOpen] = useState(false);
  const [dlcName, setDlcName] = useState("");
  const [dlcFirstId, setDlcFirstId] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideText, setGuideText] = useState("");
  const [guideResult, setGuideResult] = useState<GuideMatchResult<EditableAchievement> | null>(null);
  const [guideChecked, setGuideChecked] = useState<Record<string, boolean>>({});
  // "Colar perdíveis" e "Colar concluídas" usam o mesmo painel.
  const [guideMode, setGuideMode] = useState<"missable" | "completed">("missable");
  // Sincronizar Steam: busca, mostra o resumo e só salva depois de confirmar.
  const [steamOpen, setSteamOpen] = useState(false);
  const [steamBusy, setSteamBusy] = useState(false);
  const [steamAppId, setSteamAppId] = useState("");
  const [steamNotice, setSteamNotice] = useState("");
  const [steamPlan, setSteamPlan] = useState<{ appId: string; name: string; list: SteamAchievement[]; rejected: Set<string>; result: SteamSyncResult<EditableAchievement> } | null>(null);
  // Prováveis por zerar: a IA aponta as da história; o destaque some ao fechar; só salva ao confirmar.
  const [probOpen, setProbOpen] = useState(false);
  const [probBusy, setProbBusy] = useState(false);
  const [probBase, setProbBase] = useState(true);
  const [probDlc, setProbDlc] = useState(false);
  const [probDlcName, setProbDlcName] = useState("");
  const [probNotice, setProbNotice] = useState("");
  const [probItems, setProbItems] = useState<ProbableItem[] | null>(null);
  const [probLives, setProbLives] = useState<EpisodeLive[]>([]);
  const [probRanges, setProbRanges] = useState<Record<ProbableCampaign, EpisodeRange | null>>({ base: null, dlc: null });
  const [probChecked, setProbChecked] = useState<Set<string>>(new Set());
  const [probFallbackDate, setProbFallbackDate] = useState(todayInSaoPaulo);
  // Lista numerada mandada no prompt: a resposta do ChatGPT volta com esses números.
  const [probList, setProbList] = useState<PromptAchievement[] | null>(null);
  const [probAnswer, setProbAnswer] = useState("");
  // Conquistas fora da Steam marcadas para apagar (sobras da lista antiga do Exophase).
  const [steamDelete, setSteamDelete] = useState<Set<string>>(new Set());
  const [doneDate, setDoneDate] = useState(todayInSaoPaulo);
  // Anotar conquista: avisa se já existe uma parecida e, se não, sugere título, descrição e rank.
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [noteCandidates, setNoteCandidates] = useState<SimilarAchievement<EditableAchievement>[] | null>(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteNotice, setNoteNotice] = useState("");
  // Artes das conquistas: uma conversa do ChatGPT por parte, uma imagem por conquista.
  const [artOpen, setArtOpen] = useState(false);
  const [artNamesCopied, setArtNamesCopied] = useState<number | null>(null);
  const [artUpload, setArtUpload] = useState<{ part: number; rows: { file: File; url: string; achievementId: string; status?: "saving" | "saved" | "error"; message?: string }[] } | null>(null);
  const [artBusy, setArtBusy] = useState(false);
  const [artNotice, setArtNotice] = useState("");
  const [mastery, setMastery] = useState(() => ({
    title: game.finalBadge?.title?.trim() || "",
    description: game.finalBadge?.description?.trim() || "",
    image: game.finalBadge?.image?.trim() || "",
  }));
  const [masteryBusy, setMasteryBusy] = useState(false);
  // Imagem que não carrega (ex.: o caminho padrão de um jogo sem arte): mostra o 💎.
  const [masteryImageBroken, setMasteryImageBroken] = useState(false);
  // "Zerei o jogo" (platina): libera a Maestria e o Emblema na data escolhida. Separado da Jornada.
  const masteryUnlockedAt = finalMasteryDate(game.slug, game.firstJourney?.achievementMeta);
  const [zereiDate, setZereiDate] = useState(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
  );
  const [zereiBusy, setZereiBusy] = useState(false);
  const [zereiNotice, setZereiNotice] = useState("");
  // Já publicada: "Alterar data" reabre o campo de data para corrigir.
  const [changingMasteryDate, setChangingMasteryDate] = useState(false);
  const [masteryNotice, setMasteryNotice] = useState("");
  const isPirate = version === "unofficial";
  const [minimized, setMinimized] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(initialAchievements.map((item) => [item.id, true]))
  );
  const [saving, setSaving] = useState(false);

  const journeyIdSet = useMemo(() => new Set(journeyIds), [journeyIds]);

  const completedCount = achievements.filter((item) => item.status === "completed" || journeyIdSet.has(item.id)).length;
  // Maestria: contam as não escondidas e, no jogo pirata, as que não são online (mesma regra do site).
  const countedForMastery = achievements.filter((item) => !item.isHidden && !(isPirate && item.isOnline));
  const countedTotal = countedForMastery.length;
  const masteryPendingCount = countedForMastery.filter((item) => item.status !== "completed" && !journeyIdSet.has(item.id)).length;

  const journeyCount = achievements.filter((item) =>
    journeyIdSet.has(item.id)
  ).length;

  const manualRecordCount = achievements.filter((item) => {
    if (journeyIdSet.has(item.id)) return false;
    const record = manualRecords[item.id];
    return Boolean(
      readText(record?.episode, "").trim() ||
        readText(record?.earnedDate, "").trim()
    );
  }).length;

  const rankCounts = useMemo(() => {
    const counts = { Bronze: 0, Prata: 0, Ouro: 0 };
    for (const achievement of achievements) {
      counts[achievement.difficulty] += 1;
    }
    return counts;
  }, [achievements]);

  // Parecem online e ainda não estão marcadas (com o motivo, para conferir).
  const maybeOnline = useMemo(() => findUnmarkedOnline(achievements), [achievements]);

  const filteredAchievements = useMemo(() => {
    const q = normalizeText(search);

    return achievements.filter((achievement) => {
      if (q && !normalizeText(achievement.title).includes(q) && !normalizeText(achievement.description).includes(q)) return false;
      if (exophaseOnly && !achievement.isExophase) return false;
      if (flagFilter === "online" && !achievement.isOnline) return false;
      if (flagFilter === "maybeOnline" && !maybeOnline.has(achievement.id)) return false;
      if (flagFilter === "missable" && !achievement.isMissable) return false;
      // Jogo pirata: as online não podem ser feitas e saem da lista (o filtro "Online" ainda as mostra).
      if (isPirate && achievement.isOnline && flagFilter !== "online") return false;
      const completedByJourney = journeyIdSet.has(achievement.id);
      if (filter === "completed" && achievement.status !== "completed" && !completedByJourney) return false;
      if (filter === "locked" && (achievement.status !== "locked" || completedByJourney)) return false;
      return true;
    });
  }, [achievements, exophaseOnly, filter, flagFilter, isPirate, journeyIdSet, maybeOnline, search]);

  const onlineCount = achievements.filter((item) => item.isOnline).length;
  const maybeOnlineCount = maybeOnline.size;
  const missableAchievements = achievements.filter((item) => item.isMissable);
  // Mesma contagem da página do jogo: sem escondidas nem online de jogo pirata.
  const campaigns = campaignGroups(countedForMastery, (item) => item.status === "completed" || journeyIdSet.has(item.id));
  const dlcOptions = dlcOpen ? steamOrder(achievements) : [];
  const dlcStart = dlcFirstId || guessFirstDlc(dlcOptions, dlcName);
  const dlcStartIndex = dlcOptions.findIndex((item) => item.id === dlcStart);

  function updateAchievement(id: string, update: Partial<EditableAchievement>) {
    setAchievements((current) =>
      current.map((achievement) =>
        achievement.id === id ? { ...achievement, ...update } : achievement
      )
    );
  }

  // Online, Secreta, Perdível e Visível já salvam ao clicar, como o Status.
  async function toggleFlag(id: string, flag: "isHidden" | "isOnline" | "isSecret" | "isMissable") {
    const previous = achievements;
    const next = achievements.map((item) => (item.id === id ? { ...item, [flag]: !item[flag] } : item));
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) {
      setAchievements(previous);
      window.alert("A marca não foi salva. Tente de novo.");
    }
  }

  function toggleJourneySelection(id: string) {
    if (!journeySelectionEnabled || !onJourneyIdsChange) return;

    const next = new Set(journeyIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }

    onJourneyIdsChange(Array.from(next));
  }

  async function saveAchievements(next = achievements) {
    // O servidor guarda uma conquista por nome: com nome repetido, a de baixo seria descartada
    // sem aviso (e sumia no F5). Bloqueia e avisa qual nome está repetido.
    const seen = new Set<string>();
    const repeated = next.find((item) => {
      const key = achievementTitleKey(item.title);
      if (!key) return false;
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (repeated) {
      window.alert(`Duas conquistas com o mesmo nome: "${formatAchievementTitle(repeated.title)}". Troque o nome de uma delas para salvar.`);
      return false;
    }
    setSaving(true);
    try {
      const ok = await onSave({
        achievementsList: toSavePayload(next),
      });
      return ok;
    } finally {
      setSaving(false);
    }
  }

  // Trocar o status já salva no site (sem precisar do "Salvar conquistas"). Concluída sem data
  // recebe a de hoje; se o salvamento falhar, volta ao status anterior.
  async function changeAchievementStatus(id: string, status: AchievementStatus) {
    const previous = achievements;
    const next = achievements.map((achievement) =>
      achievement.id === id
        ? {
            ...achievement,
            status,
            ...(status === "completed" && !readText(achievement.earnedDate, "").trim() ? { earnedDate: todayInSaoPaulo() } : {}),
          }
        : achievement
    );
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) {
      setAchievements(previous);
      window.alert("O status não foi salvo. Tente de novo.");
    }
  }

  async function changeAchievementRank(
    id: string,
    rank: AchievementRank
  ) {
    const next = achievements.map((achievement) =>
      achievement.id === id
        ? {
            ...achievement,
            difficulty: rank,
            trophy: rankToTrophy(rank),
          }
        : achievement
    );

    setAchievements(next);
    await saveAchievements(next);
  }

  function importAchievements() {
    const input = window.prompt("Jogo fora da Steam: cole os nomes das conquistas, um por linha (entram bloqueadas, como Bronze; depois ajuste descrição e rank):");
    if (!input?.trim()) return;

    const imported = input
      .split("\n")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((title) => ({
        id: `${game.slug}-achievement-${crypto.randomUUID()}`,
        title,
        description: "",
        trophy: "🥉",
        difficulty: "Bronze" as AchievementRank,
        status: "locked" as AchievementStatus,
        image: "",
        isCustom: true,
        isHidden: false,
        isOnline: false,
        isSecret: false,
        isMissable: false,
        dlc: "",
        isExophase: false,
      }));

    const next = [...imported, ...achievements];
    setAchievements(next);
    void saveAchievements(next);
  }

  async function removeAchievement(id: string) {
    const target = achievements.find((item) => item.id === id);
    if (!target) return;
    if (!window.confirm(`Remover a conquista "${target.title}"?`)) return;

    const next = achievements.filter((item) => item.id !== id);
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) setAchievements(achievements);
  }

  async function saveDlc(next: EditableAchievement[]) {
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) setAchievements(achievements);
    return ok;
  }

  async function applyDlc() {
    if (!dlcStart || !dlcName.trim()) return;
    if (await saveDlc(assignDlcFrom(achievements, dlcStart, dlcName))) {
      setDlcName("");
      setDlcFirstId("");
      setDlcOpen(false);
    }
  }

  async function clearDlc() {
    if (!window.confirm("Juntar tudo de novo? A separação entre jogo base e DLC sai do site; as conquistas continuam iguais.")) return;
    await saveDlc(achievements.map((item) => ({ ...item, dlc: "" })));
  }

  async function toggleVersion() {
    const next: AchievementVersion = isPirate ? "official" : "unofficial";
    setSaving(true);
    try {
      const ok = await onSave({ achievementVersion: next });
      if (ok) setVersion(next);
    } finally {
      setSaving(false);
    }
  }

  async function confirmSuggestedOnline() {
    const suggested = achievements.filter((item) => maybeOnline.has(item.id));
    if (suggested.length === 0) return;
    if (!window.confirm(`Marcar ${suggested.length} ${suggested.length === 1 ? "conquista sugerida" : "conquistas sugeridas"} como online?\n\n${suggested.map((item) => `• ${item.title}: ${maybeOnline.get(item.id)?.reason ?? ""}`).join("\n")}`)) return;
    const ids = new Set(suggested.map((item) => item.id));
    const next = achievements.map((item) => (ids.has(item.id) ? { ...item, isOnline: true } : item));
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) setAchievements(achievements);
  }

  function closeNote() {
    setNoteOpen(false);
    setNoteText("");
    setNoteCandidates(null);
    setNoteNotice("");
  }

  function searchNote() {
    const note = noteText.trim();
    if (!note) return;
    // No jogo pirata as online não podem ser feitas: não entram como candidatas.
    const pool = achievements.filter((item) => !(isPirate && item.isOnline));
    const candidates = findSimilarAchievements(note, pool);
    if (candidates.length === 0) {
      void createFromNote();
      return;
    }
    setNoteCandidates(candidates);
    setNoteNotice("");
  }

  /** "É esta": mostra a conquista existente aberta na lista, sem criar outra. */
  function openExisting(achievement: EditableAchievement) {
    setFilter("all");
    setFlagFilter("none");
    setExophaseOnly(false);
    setSearch(achievement.title);
    setMinimized((current) => ({ ...current, [achievement.id]: false }));
    closeNote();
  }

  async function createFromNote() {
    const note = noteText.trim();
    if (!note || noteBusy) return;
    setNoteBusy(true);
    setNoteNotice("");
    try {
      const response = await fetch("/api/admin/achievement-prep/suggest-manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          gameTitle: game.title,
          note,
          // Contexto para a IA seguir o estilo do jogo: as mais parecidas primeiro.
          gameContext: [
            ...findSimilarAchievements(note, achievements, 18).map((item) => item.achievement),
            ...achievements,
          ]
            .filter((item, index, list) => item.title.trim() && list.indexOf(item) === index)
            .slice(0, 18)
            .map((item) => ({ title: item.title.trim(), description: item.description.trim().slice(0, 200) })),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload !== "object") {
        throw new Error(payload?.error || "Não foi possível sugerir título, descrição e rank.");
      }
      const rank = normalizeRank(String(payload.rank ?? ""));
      const created: EditableAchievement = {
        id: `${game.slug}-achievement-${crypto.randomUUID()}`,
        title: uniqueAchievementTitle(String(payload.title || "").trim() || "Nova conquista", achievements),
        description: String(payload.description || "").trim() || note,
        trophy: rankToTrophy(rank),
        difficulty: rank,
        status: "locked",
        image: "",
        isCustom: true,
        isHidden: false,
        isOnline: false,
        isSecret: false,
        isMissable: false,
        dlc: "",
        isExophase: false,
      };
      const next = [created, ...achievements];
      setAchievements(next);
      const ok = await saveAchievements(next);
      if (!ok) {
        setAchievements(achievements);
        throw new Error("A conquista não foi salva. Tente de novo.");
      }
      setMinimized((current) => ({ ...current, [created.id]: false }));
      setNoteText("");
      setNoteCandidates(null);
      const reason = typeof payload.rankReason === "string" && payload.rankReason.trim() ? ` ${payload.rankReason.trim()}` : "";
      const source = typeof payload.notice === "string" && payload.notice.trim() ? ` ${payload.notice.trim()}` : "";
      setNoteNotice(`Criada e salva: ${formatAchievementTitle(created.title)} · ${rank}.${reason}${source} Ela está no topo da lista para revisar.`);
    } catch (error) {
      setNoteNotice(error instanceof Error ? error.message : "Não foi possível criar a conquista.");
    } finally {
      setNoteBusy(false);
    }
  }

  function searchGuide() {
    const names = parseGuideList(guideText);
    const result = guideMode === "completed" ? matchCompletedList(names, achievements) : matchGuideList(names, achievements);
    setGuideResult(result);
    setGuideChecked(Object.fromEntries(result.matches.map((match) => [match.achievement.id, true])));
  }

  function closeGuide() {
    setGuideOpen(false);
    setGuideText("");
    setGuideResult(null);
    setGuideChecked({});
  }

  async function applyGuide() {
    if (!guideResult) return;
    const ids = new Set(guideResult.matches.filter((match) => guideChecked[match.achievement.id]).map((match) => match.achievement.id));
    if (ids.size === 0) return;
    const completing = guideMode === "completed";
    if (completing && !/^\d{4}-\d{2}-\d{2}$/.test(doneDate)) return;
    // Concluída já com data mantém a data; as outras recebem a data escolhida (ela decide o EP).
    const next = achievements.map((item) =>
      !ids.has(item.id)
        ? item
        : completing
          ? { ...item, status: "completed" as AchievementStatus, earnedDate: item.status === "completed" && readText(item.earnedDate, "").trim() ? item.earnedDate : doneDate }
          : { ...item, isMissable: true }
    );
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) {
      setAchievements(achievements);
      return;
    }
    closeGuide();
    if (completing) setFilter("completed");
    else setFlagFilter("missable");
  }

  async function searchSteam() {
    setSteamBusy(true);
    setSteamNotice("");
    setSteamPlan(null);
    try {
      const query = steamAppId.trim() ? `appid=${encodeURIComponent(steamAppId.trim())}` : `title=${encodeURIComponent(game.title)}`;
      const response = await fetch(`/api/admin/steam-achievements?${query}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (payload.appId) setSteamAppId(String(payload.appId));
      if (!response.ok) throw new Error(payload.error || "Não foi possível ler a Steam.");
      const list = (payload.achievements ?? []) as SteamAchievement[];
      // As conquistas personalizadas nunca viram uma da Steam só por terem o texto parecido:
      // os pares por semelhança ficam recusados (dá para aceitar um a um quando o painel abre).
      const first = planSteam(list, new Set<string>());
      const rejected = new Set(first.similar.map((pair) => pair.pairKey));
      const result = rejected.size ? planSteam(list, rejected) : first;
      const toDelete = new Set(result.notOnSteam.filter((item) => looksLikeOldList(item.title)).map((item) => item.id));
      const plan = { appId: String(payload.appId), name: String(payload.name ?? ""), list, rejected, result };
      // Nada para conferir (sem pares só parecidos e nada para apagar): já salva.
      if (toDelete.size === 0) {
        await applySteam(plan, toDelete);
        return;
      }
      setSteamDelete(toDelete);
      setSteamPlan(plan);
      setSteamNotice("Quase lá: confira os itens abaixo e clique em Aplicar e salvar.");
    } catch (error) {
      setSteamNotice(error instanceof Error ? error.message : "Não foi possível ler a Steam.");
    } finally {
      setSteamBusy(false);
    }
  }

  function toggleSteamPair(pairKey: string) {
    if (!steamPlan) return;
    const rejected = new Set(steamPlan.rejected);
    if (rejected.has(pairKey)) rejected.delete(pairKey);
    else rejected.add(pairKey);
    setSteamPlan({ ...steamPlan, rejected, result: planSteam(steamPlan.list, rejected) });
  }

  function planSteam(list: SteamAchievement[], rejected: Set<string>) {
    return mergeSteamAchievements(achievements, list, (item, rank: SteamRank) => ({
        id: `${game.slug}-achievement-${crypto.randomUUID()}`,
        title: item.name,
        description: item.description,
        trophy: rankToTrophy(rank),
        difficulty: rank,
        status: "locked" as AchievementStatus,
        image: "",
        source: "steam",
        externalId: item.apiName,
        officialImage: item.icon || undefined,
        isCustom: false,
        isHidden: false,
        // Nova da Steam: já entra como online quando o texto diz isso com todas as letras.
        isOnline: onlineFinding({ title: item.name, description: item.description })?.level === "certain",
        isSecret: item.hidden,
        isMissable: false,
        dlc: "",
        isExophase: true,
      }), rejected);
  }

  async function applySteam(plan = steamPlan, toDelete = steamDelete) {
    if (!plan) return;
    const removing = plan.result.notOnSteam.filter((item) => toDelete.has(item.id));
    if (removing.length && !window.confirm(`Apagar ${removing.length} ${removing.length === 1 ? "conquista que não está" : "conquistas que não estão"} na Steam? Isso não pode ser desfeito.`)) return;
    const drop = new Set(removing.map((item) => item.id));
    const next = plan.result.achievements
      .filter((item) => !drop.has(item.id))
      .map((item) => ({ ...item, trophy: rankToTrophy(item.difficulty) }));
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) {
      setAchievements(achievements);
      setSteamNotice("Não foi possível salvar. Tente de novo.");
      return;
    }
    setSteamNotice(`Sincronizado com a Steam (${plan.name}): ${plan.result.updated} atualizadas, ${plan.result.added} novas${removing.length ? `, ${removing.length} apagadas` : ""}.`);
    setSteamPlan(null);
  }

  // Sem IA paga: o site monta o prompt, você cola no ChatGPT e cola a resposta de volta.
  async function copyProbablePrompt() {
    // Vai a lista inteira (menos as online): a IA vê a campanha toda. As já concluídas aparecem
    // só para conferência e nunca são alteradas.
    const list: PromptAchievement[] = achievements
      .filter((item) => !item.isOnline)
      .map((item) => ({ id: item.id, title: formatAchievementTitle(item.title), description: item.description }));
    if (list.length === 0) {
      setProbNotice("Este jogo não tem conquistas para analisar.");
      return;
    }
    const prompt = buildProbablePrompt(game.title, probBase, probDlc, probDlcName, list, game.platform ?? "");
    setProbList(list);
    setProbItems(null);
    setProbAnswer("");
    try {
      await navigator.clipboard.writeText(prompt);
      setProbNotice(`Prompt copiado (${list.length} conquistas). Cole no ChatGPT e depois cole a resposta dele aqui embaixo.`);
    } catch {
      setProbNotice("Não consegui copiar sozinho: selecione o texto abaixo e copie.");
    }
    setProbBusy(true);
    try {
      const response = await fetch(`/api/admin/achievement-probable?title=${encodeURIComponent(game.title)}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      const lives = (payload.lives ?? []) as EpisodeLive[];
      setProbLives(lives);
      setProbRanges(defaultRanges(lives, probBase, probDlc));
    } finally {
      setProbBusy(false);
    }
  }

  function readProbableAnswer(text: string) {
    setProbAnswer(text);
    if (!probList || !text.trim()) return;
    const campaigns = new Set<ProbableCampaign>([...(probBase ? ["base" as const] : []), ...(probDlc ? ["dlc" as const] : [])]);
    const items = parseProbableAnswer(text, probList, campaigns);
    if (!items) {
      setProbItems(null);
      setProbNotice("Não achei a lista na resposta. Cole a resposta inteira do ChatGPT (o bloco com {\"itens\": ...}).");
      return;
    }
    setProbItems(items);
    // Só a confiança MUITO ALTA entra na estimativa; alta e incerta ficam visíveis, desmarcadas.
    const doneIds = new Set(achievements.filter((item) => item.status === "completed").map((item) => item.id));
    const sure = items.filter((item) => item.confidence === "muito_alta" && !doneIds.has(item.id));
    const alreadyDone = items.filter((item) => doneIds.has(item.id)).length;
    setProbChecked(new Set(sure.map((item) => item.id)));
    const others = items.length - sure.length - alreadyDone;
    setProbNotice(
      sure.length
        ? `${sure.length} com confiança MUITO ALTA marcadas, com EP e data estimados.${others ? ` ${others} de confiança alta/incerta ficam desmarcadas (só marque se lembrar que fez).` : ""}${alreadyDone ? ` ${alreadyDone} já estavam concluídas e não mudam.` : ""} Confira e confirme.`
        : alreadyDone && !others
          ? `As ${alreadyDone} apontadas já estão concluídas: nada a marcar.`
          : others
          ? `Nenhuma nova com confiança MUITO ALTA. ${others} de confiança alta/incerta ficam desmarcadas.${alreadyDone ? ` ${alreadyDone} já estavam concluídas.` : ""}`
          : "O ChatGPT não apontou conquistas da história."
    );
  }

  function closeProbable() {
    setProbOpen(false);
    setProbItems(null);
    setProbList(null);
    setProbAnswer("");
    setProbChecked(new Set());
    setProbNotice("");
  }

  function probableEstimate(item: ProbableItem) {
    return estimateLive(item.progress, probRanges[item.campaign], probLives);
  }

  async function confirmProbable() {
    if (!probItems) return;
    const chosen = probItems.filter((item) => probChecked.has(item.id));
    if (chosen.length === 0) return;
    const dates = new Map(chosen.map((item) => [item.id, probableEstimate(item)?.date ?? probFallbackDate]));
    const next = achievements.map((item) =>
      dates.has(item.id) && item.status !== "completed" ? { ...item, status: "completed" as AchievementStatus, earnedDate: dates.get(item.id) } : item
    );
    setAchievements(next);
    const ok = await saveAchievements(next);
    if (!ok) {
      setAchievements(achievements);
      setProbNotice("Não foi possível salvar. Tente de novo.");
      return;
    }
    closeProbable();
    setFilter("completed");
  }

  const artParts = useMemo(
    () => buildArtParts(achievements.map((item) => ({ id: item.id, title: formatAchievementTitle(item.title), description: item.description, hasArt: Boolean(item.image.trim()) }))),
    [achievements]
  );
  const artNext = nextArtPart(artParts);

  function openArt() {
    setArtNotice("");
    setArtOpen(true);
  }

  async function saveMastery(next = mastery) {
    if (!onSaveMastery) return false;
    if (!next.title.trim()) {
      setMasteryNotice("Escreva o nome da Maestria antes de salvar.");
      return false;
    }
    setMasteryBusy(true);
    try {
      const ok = await onSaveMastery({
        title: next.title.trim(),
        description: next.description.trim(),
        image: next.image.trim(),
        icon: game.finalBadge?.icon?.trim() || "💎",
      });
      setMasteryNotice(ok ? "✓ Maestria salva no site." : "Não foi possível salvar a Maestria. Tente de novo.");
      return ok;
    } finally {
      setMasteryBusy(false);
    }
  }

  async function sendMasteryImage(file: File | undefined) {
    if (!file || masteryBusy) return;
    if (file.size > 4 * 1024 * 1024) {
      setMasteryNotice(`A imagem tem ${(file.size / 1024 / 1024).toFixed(2)} MB; o limite é 4 MB.`);
      return;
    }
    setMasteryBusy(true);
    setMasteryNotice("Enviando a imagem da Maestria…");
    let image = "";
    try {
      const form = new FormData();
      form.append("gameSlug", game.slug);
      form.append("file", file);
      const response = await fetch("/api/admin/final-mastery-image", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload?.image !== "string") {
        setMasteryNotice(response.status === 413 ? "A imagem passa do limite da Vercel; reduza o tamanho." : payload?.error || "Não foi possível enviar a imagem.");
        return;
      }
      image = payload.image;
    } catch {
      setMasteryNotice("Não foi possível enviar a imagem. Tente de novo.");
      return;
    } finally {
      setMasteryBusy(false);
    }
    const next = { ...mastery, image };
    setMasteryImageBroken(false);
    setMastery(next);
    await saveMastery(next);
  }

  async function zereiOJogo() {
    if (zereiBusy) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(zereiDate)) {
      setZereiNotice("Escolha a data do encerramento.");
      return;
    }
    const shown = zereiDate.split("-").reverse().join("/");
    if (!window.confirm(masteryUnlockedAt ? `Alterar a data da Maestria publicada?

A Maestria Final e o Emblema passam para ${shown}, com o EP da live desse dia.` : `Zerei o jogo?

A Maestria Final e o Emblema serão liberados com a data ${shown} e o EP da live desse dia.
Só funciona com todas as conquistas concluídas e salvas.`)) return;
    setZereiBusy(true);
    setZereiNotice("Liberando a Maestria…");
    try {
      const response = await fetch("/api/admin/mastery-unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ slug: game.slug, date: zereiDate }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload?.ok) {
        setZereiNotice(payload?.error || "Não foi possível liberar a Maestria. Tente de novo.");
        return;
      }
      // Recarrega para o Admin não regravar a Jornada antiga (sem a data) num próximo salvamento.
      window.location.reload();
    } catch {
      setZereiNotice("Não foi possível liberar a Maestria. Tente de novo.");
    } finally {
      setZereiBusy(false);
    }
  }

  function closeArtUpload() {
    artUpload?.rows.forEach((row) => URL.revokeObjectURL(row.url));
    setArtUpload(null);
  }

  async function copyArtNames(part: ArtPart) {
    const text = buildArtNamesList({ gameTitle: game.title, part, totalParts: artParts.length });
    try {
      await navigator.clipboard.writeText(text);
      setArtNamesCopied(part.index);
      setArtNotice(`Nomes da parte ${part.index} copiados. Cole junto com as imagens na conversa de revisão.`);
    } catch {
      window.prompt("Copie os nomes:", text);
    }
  }

  function pickArtFiles(part: ArtPart, list: FileList | null) {
    const files = orderDownloadedFiles(Array.from(list ?? []).filter((file) => /\.(png|jpe?g|webp)$/i.test(file.name)));
    if (!files.length) return;
    closeArtUpload();
    // Na ordem em que foram baixadas: a 1ª imagem vai para a 1ª conquista da parte, e assim por diante.
    setArtUpload({ part: part.index, rows: files.map((file, i) => ({ file, url: URL.createObjectURL(file), achievementId: part.items[i]?.id ?? "" })) });
    setArtNotice(files.length > part.items.length ? `Vieram ${files.length} imagens para ${part.items.length} conquistas: as que sobraram ficam sem conquista.` : "");
  }

  /** Acima de ~3,5 MB, reduz para 1024 px no navegador antes de enviar (o servidor otimiza de novo). */
  async function shrinkForUpload(file: File): Promise<File> {
    if (file.size <= 3.5 * 1024 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.92));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, ".webp"), { type: "image/webp" }) : file;
    } catch {
      return file;
    }
  }

  async function sendArtFiles() {
    if (!artUpload) return;
    const rows = artUpload.rows.filter((row) => row.achievementId);
    const ids = rows.map((row) => row.achievementId);
    if (!rows.length) { setArtNotice("Nenhuma imagem está ligada a uma conquista."); return; }
    if (new Set(ids).size !== ids.length) { setArtNotice("Duas imagens estão na mesma conquista. Ajuste antes de salvar."); return; }
    setArtBusy(true);
    setArtNotice("");
    const byId = new Map(achievements.map((item) => [item.id, item]));
    const markRow = (url: string, patch: { status: "saving" | "saved" | "error"; message?: string }) =>
      setArtUpload((current) => (current ? { ...current, rows: current.rows.map((item) => (item.url === url ? { ...item, ...patch } : item)) } : current));
    let savedCount = 0;
    let failedCount = 0;
    // Uma imagem por envio: a Vercel recusa pedidos acima de ~4,5 MB, e cada linha mostra o próprio resultado.
    for (const row of rows) {
      if (row.status === "saved") { savedCount += 1; continue; }
      markRow(row.url, { status: "saving" });
      try {
        const title = formatAchievementTitle(byId.get(row.achievementId)?.title ?? "");
        const file = await shrinkForUpload(row.file);
        const form = new FormData();
        form.append("gameSlug", game.slug);
        form.append("files", new File([file], artUploadFilename(title, file.name), { type: file.type || "image/png" }));
        const response = await fetch("/api/admin/achievement-art", { method: "POST", body: form });
        const payload = await response.json().catch(() => ({}));
        const image = Array.isArray(payload?.saved) ? (payload.saved[0]?.image as string | undefined) : undefined;
        if (!response.ok || !image) {
          const reason = response.status === 413 ? "imagem grande demais para enviar" : payload?.error || `erro ${response.status}`;
          throw new Error(reason);
        }
        setAchievements((current) => current.map((item) => (item.id === row.achievementId ? { ...item, image } : item)));
        markRow(row.url, { status: "saved" });
        savedCount += 1;
      } catch (error) {
        markRow(row.url, { status: "error", message: error instanceof Error ? error.message : "não foi possível salvar" });
        failedCount += 1;
      }
    }
    setArtBusy(false);
    setArtNotice(
      failedCount
        ? `${savedCount} salvas, ${failedCount} com erro (marcadas em vermelho). Clique em Salvar de novo para tentar só as que falharam.`
        : `✓ ${savedCount} ${savedCount === 1 ? "imagem salva" : "imagens salvas"} na parte ${artUpload.part}.`
    );
  }

  function useAutomaticImage(id: string, title: string) {
    const image = `/images/games/${game.slug}/achievements/${slugify(title || "conquista")}.png`;
    updateAchievement(id, { image });
  }

  return (
    <section className="rounded-[20px] border border-white/[0.08] bg-[#090909] p-5">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            className="group inline-flex items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-red-500/50"
          >
            <span className="flex flex-col">
              <span className="text-[9px] font-black uppercase tracking-[0.18em] text-white/35">03</span>
              <span className="mt-1 text-xl font-black text-white transition-colors group-hover:text-red-100">Conquistas</span>
            </span>
            <span aria-hidden="true" className="mt-3 text-lg font-black text-white/45 transition-colors group-hover:text-red-300">
              {collapsed ? "+" : "−"}
            </span>
          </button>
          <p className="mt-1 text-xs text-white/45">
            {completedCount}/{achievements.length} concluídas
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {([
              ["Bronze", rankCounts.Bronze],
              ["Prata", rankCounts.Prata],
              ["Ouro", rankCounts.Ouro],
            ] as const).map(([rank, count]) => (
              <span key={rank} title={rank} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/20 px-2.5 py-1.5 text-[10px] font-black">
                <TrophyIcon rank={rank} className="h-4 w-4" />
                {count}
              </span>
            ))}

            {journeyCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/[0.08] px-2.5 py-1.5 text-[10px] font-black text-red-200">
                ✦ Jornada de Estreia {journeyCount}
              </span>
            )}

            {manualRecordCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/20 bg-sky-500/[0.06] px-2.5 py-1.5 text-[10px] font-black text-sky-200">
                ✎ Registros manuais {manualRecordCount}
              </span>
            )}
          </div>
        </div>

        {!collapsed && (
        <div className="flex flex-wrap gap-2">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar conquista..."
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-red-500/40 sm:w-[220px]"
          />
          <button type="button" onClick={() => (noteOpen ? closeNote() : setNoteOpen(true))} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-black text-emerald-200">
            {noteOpen ? "Fechar" : "+ Adicionar conquista"}
          </button>
          <button type="button" onClick={importAchievements} title="Para jogos fora da Steam (PS1, PS2, console): cole os nomes das conquistas, um por linha" className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-4 py-2.5 text-xs font-black text-cyan-200">
            📋 Lista manual (sem Steam)
          </button>
          <button type="button" onClick={() => { if (guideOpen && guideMode === "completed") { closeGuide(); return; } closeGuide(); setGuideMode("completed"); setDoneDate(todayInSaoPaulo()); setGuideOpen(true); }} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-black text-emerald-200">
            {guideOpen && guideMode === "completed" ? "Fechar lista de concluídas" : "🏆 Colar concluídas"}
          </button>
          <button type="button" onClick={() => { if (guideOpen && guideMode === "missable") { closeGuide(); return; } closeGuide(); setGuideMode("missable"); setGuideOpen(true); }} className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-xs font-black text-amber-200">
            {guideOpen && guideMode === "missable" ? "Fechar lista de perdíveis" : "Colar perdíveis"}
          </button>
          <button type="button" onClick={() => { if (steamOpen) { setSteamOpen(false); setSteamPlan(null); setSteamNotice(""); return; } setSteamOpen(true); void searchSteam(); }} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2.5 text-xs font-black text-sky-200">
            {steamOpen ? "Fechar Steam" : "⟳ Sincronizar Steam"}
          </button>
          <button type="button" onClick={() => (probOpen ? closeProbable() : setProbOpen(true))} className={probOpen ? "rounded-xl border border-fuchsia-400/50 bg-fuchsia-500/20 px-4 py-2.5 text-xs font-black text-fuchsia-100" : "rounded-xl border border-fuchsia-400/30 bg-fuchsia-500/10 px-4 py-2.5 text-xs font-black text-fuchsia-200"}>
            {probOpen ? "Fechar prováveis" : "🔮 Prováveis por zerar"}
          </button>
          <button type="button" onClick={() => { if (artOpen) { closeArtUpload(); setArtOpen(false); return; } openArt(); }} className={artOpen ? "rounded-xl border border-orange-400/50 bg-orange-500/20 px-4 py-2.5 text-xs font-black text-orange-100" : "rounded-xl border border-orange-400/30 bg-orange-500/10 px-4 py-2.5 text-xs font-black text-orange-200"}>
            {artOpen ? "Fechar artes" : "🎨 Criar artes das conquistas"}
          </button>
        </div>
        )}

      </div>

      {!collapsed && (
        <>
      <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-white/[0.07] bg-black/20 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-[8px] font-black uppercase tracking-[0.16em] text-white/30">Versão do jogo</p>
          <p className="mt-1 text-sm font-black text-white">{isPirate ? "Jogo pirata (versão não oficial)" : "Versão oficial"}</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            {isPirate
              ? `As conquistas online não podem ser feitas: saem da lista, do total e da Maestria.${onlineCount > 0 ? ` ${onlineCount} ${onlineCount === 1 ? "escondida" : "escondidas"}.` : ""}`
              : "Todas as conquistas contam, inclusive as online."}
          </p>
        </div>
        <button type="button" disabled={saving} onClick={() => void toggleVersion()} aria-pressed={isPirate} className={isPirate ? "flex min-w-[200px] items-center justify-between gap-4 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 disabled:opacity-50" : "flex min-w-[200px] items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 disabled:opacity-50"}>
          <span className={isPirate ? "text-sm font-black text-amber-100" : "text-sm font-black text-white/60"}>Jogo pirata</span>
          <span className={isPirate ? "relative h-7 w-12 rounded-full bg-amber-500/20" : "relative h-7 w-12 rounded-full bg-black/30"}><span className={isPirate ? "absolute left-6 top-1 h-5 w-5 rounded-full bg-amber-400" : "absolute left-1 top-1 h-5 w-5 rounded-full bg-white/30"} /></span>
        </button>
      </div>

      <div className="mt-3 rounded-2xl border border-white/10 bg-black/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[8px] font-black uppercase tracking-[0.16em] text-white/30">Jogo base e DLC</p>
            <p className="mt-1 text-sm font-black text-white">
              {campaigns.length > 0 ? campaigns.map((group) => `${group.label} ${group.done}/${group.total}`).join(" · ") : "Tudo junto"}
            </p>
            <p className="mt-1 text-[10px] leading-relaxed text-white/40">
              {campaigns.length > 0
                ? "A página do jogo mostra um filtro para cada parte. O total e a Maestria continuam únicos."
                : "Se o jogo tem DLC, separe aqui para a página do jogo ganhar o filtro."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {campaigns.length > 0 && (
              <button type="button" disabled={saving} onClick={() => void clearDlc()} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-black text-white/50 disabled:opacity-50">Juntar tudo</button>
            )}
            <button type="button" aria-expanded={dlcOpen} onClick={() => setDlcOpen((open) => !open)} className="rounded-xl border border-violet-400/30 bg-violet-500/10 px-3 py-2 text-[11px] font-black text-violet-100">{dlcOpen ? "Fechar" : "Separar DLC"}</button>
          </div>
        </div>
        {dlcOpen && (
          <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] md:items-end">
            <label>
              <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Nome da DLC</span>
              <input value={dlcName} maxLength={60} onChange={(event) => setDlcName(event.target.value)} placeholder="Ex.: Iceborne" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40" />
            </label>
            <label>
              <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Primeira conquista da DLC (dali em diante, na ordem da Steam)</span>
              <select value={dlcStart} onChange={(event) => setDlcFirstId(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40">
                <option value="">Escolha a conquista</option>
                {dlcOptions.map((item, position) => <option key={item.id} value={item.id}>{position + 1}. {formatAchievementTitle(item.title)}</option>)}
              </select>
            </label>
            <button type="button" disabled={saving || !dlcName.trim() || dlcStartIndex < 0} onClick={() => void applyDlc()} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-black text-emerald-200 disabled:opacity-40">{saving ? "Salvando..." : "Separar e salvar"}</button>
            <p className="text-[10px] text-white/40 md:col-span-3">
              {dlcOptions.length === 0
                ? "Este jogo não tem conquistas da Steam: abra cada conquista, preencha o campo DLC e salve."
                : dlcStartIndex >= 0 && dlcName.trim()
                  ? `${dlcStartIndex} ficam como estão e ${dlcOptions.length - dlcStartIndex} vão para ${dlcName.trim()}.`
                  : "Escreva o nome da DLC. Se alguma conquista citar esse nome, eu já escolho por onde ela começa."}
            </p>
          </div>
        )}
      </div>

      {isPirate && maybeOnlineCount > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-400/30 bg-sky-500/[0.06] p-4">
          <p className="text-xs font-bold text-sky-100">
            🌐 {maybeOnlineCount === 1 ? "1 conquista parece exigir online e ainda conta" : `${maybeOnlineCount} conquistas parecem exigir online e ainda contam`} neste jogo pirata.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setFilter("all"); setFlagFilter("maybeOnline"); }} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-black text-white/70">Ver quais são</button>
            <button type="button" disabled={saving} onClick={() => void confirmSuggestedOnline()} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-[11px] font-black text-sky-100 disabled:opacity-50">Marcar como online</button>
          </div>
        </div>
      )}

      {missableAchievements.length > 0 && (
        <div className="mt-3 rounded-2xl border border-amber-400/25 bg-amber-500/[0.05] p-4">
          <p className="text-[8px] font-black uppercase tracking-[0.16em] text-amber-300/80">⚠ Perdíveis — faça antes de avançar</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {missableAchievements.map((item) => (
              <span key={item.id} className="rounded-full border border-amber-400/25 bg-black/20 px-3 py-1.5 text-[10px] font-black text-amber-100">{formatAchievementTitle(item.title)}</span>
            ))}
          </div>
        </div>
      )}

      {noteOpen && (
        <div className="mt-3 rounded-2xl border border-emerald-400/25 bg-black/30 p-4">
          <p className="text-sm font-black text-white">Adicionar conquista</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            Escreva o que você fez ou quer fazer, do seu jeito. Se já existir uma conquista parecida, ela aparece aqui antes; se não, o site sugere título, descrição e rank e salva a nova no topo da lista.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              value={noteText}
              maxLength={600}
              onChange={(event) => { setNoteText(event.target.value); setNoteCandidates(null); setNoteNotice(""); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); searchNote(); } }}
              placeholder="Ex.: derrotei o Nergigante sem carregar a partida"
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-emerald-400/40"
            />
            <button type="button" disabled={!noteText.trim() || noteBusy} onClick={searchNote} className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-black text-emerald-100 disabled:opacity-40">
              {noteBusy ? "Preparando..." : "Procurar e criar"}
            </button>
          </div>
          {noteCandidates && noteCandidates.length > 0 && (
            <div className="mt-4">
              <p className="text-[8px] font-black uppercase tracking-[0.16em] text-yellow-200/70">⚠ Parece com uma conquista que já existe</p>
              <div className="mt-2 space-y-1.5">
                {noteCandidates.map(({ achievement, score }) => (
                  <div key={achievement.id} className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0">
                      <span className="block text-xs font-black text-white">{formatAchievementTitle(achievement.title)}</span>
                      {achievement.description && <span className="block text-[10px] text-white/40">{formatAchievementDescription(achievement.description)}</span>}
                      <span className="block text-[10px] font-black text-yellow-200/70">Parecida em {Math.round(score * 100)}%</span>
                    </span>
                    <button type="button" onClick={() => openExisting(achievement)} className="shrink-0 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[10px] font-black text-emerald-100">
                      É esta — abrir
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" disabled={noteBusy} onClick={() => void createFromNote()} className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs font-black text-white/60 disabled:opacity-40">
                {noteBusy ? "Preparando..." : "Não é nenhuma — criar com sugestão"}
              </button>
            </div>
          )}
          {noteNotice && (
            <p className="mt-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-[11px] text-white/60">{noteNotice}</p>
          )}
        </div>
      )}

      {artOpen && (
        <div className="mt-3 rounded-2xl border border-orange-400/25 bg-black/30 p-4">
          <p className="text-sm font-black text-white">Artes das conquistas</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            1) Clique em 📝 Copiar nomes e cole na conversa do Claude das artes. 2) Cole no ChatGPT as mensagens que ele montar, uma por vez, e baixe cada imagem. 3) Envie as imagens aqui: o site mostra a prévia e cada linha fica verde ao salvar.
          </p>
          <p className="mt-3 text-xs font-black text-orange-100">
            {achievements.length === 0
              ? "Nenhuma conquista cadastrada."
              : `${artParts.reduce((sum, part) => sum + part.done, 0)} de ${achievements.length} com arte · ${artParts.length} ${artParts.length === 1 ? "parte" : "partes"}${artNext ? ` · próxima: parte ${artNext.index}` : " · tudo pronto ✓"}`}
          </p>
          <div className="mt-3 space-y-2">
            {artParts.map((part) => {
              const complete = part.done === part.items.length;
              const isNext = artNext?.index === part.index;
              const uploading = artUpload?.part === part.index;
              return (
                <div key={part.index} className={isNext ? "rounded-xl border border-orange-400/40 bg-orange-500/[0.06] p-3" : "rounded-xl border border-white/10 bg-black/20 p-3"}>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 text-xs font-black text-white">
                      Parte {part.index} <span className="font-bold text-white/40">· conquistas {part.start}–{part.start + part.items.length - 1}</span>
                      <span className={complete ? "ml-2 text-emerald-300" : "ml-2 text-white/45"}>{complete ? "✓ feita" : `${part.done}/${part.items.length} com arte`}</span>
                      {isNext && <span className="ml-2 text-orange-200">← próxima</span>}
                    </p>
                    <button type="button" onClick={() => void copyArtNames(part)} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-[11px] font-black text-sky-100">
                      {artNamesCopied === part.index ? "✓ Copiados" : "📝 Copiar nomes"}
                    </button>
                    <label className="cursor-pointer rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-black text-emerald-100">
                      ⬆ Enviar imagens
                      <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" onChange={(event) => { pickArtFiles(part, event.target.files); event.target.value = ""; }} />
                    </label>
                  </div>
                  {uploading && artUpload && (
                    <div className="mt-3 space-y-2">
                      {artUpload.rows.map((row, rowIndex) => (
                        <div key={row.url} className={row.status === "saved" ? "flex flex-wrap items-center gap-3 rounded-lg border border-emerald-400/50 bg-emerald-500/10 p-2" : row.status === "error" ? "flex flex-wrap items-center gap-3 rounded-lg border border-red-400/50 bg-red-500/10 p-2" : "flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-black/30 p-2"}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={row.url} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" />
                          <select disabled={artBusy || row.status === "saved"} value={row.achievementId} onChange={(event) => setArtUpload({ ...artUpload, rows: artUpload.rows.map((item, i) => (i === rowIndex ? { ...item, achievementId: event.target.value } : item)) })} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2 py-2 text-xs font-bold text-white outline-none">
                            <option value="">— Sem conquista (não salvar) —</option>
                            {part.items.map((item, i) => <option key={item.id} value={item.id}>#{part.start + i} — {item.title}{item.hasArt ? " (já tem arte: troca)" : ""}</option>)}
                          </select>
                          {row.status && (
                            <span className={row.status === "saved" ? "shrink-0 text-xs font-black text-emerald-300" : row.status === "error" ? "w-full text-xs font-bold text-red-300 sm:w-auto" : "shrink-0 text-xs font-bold text-white/60"}>
                              {row.status === "saved" ? "✓ Salva" : row.status === "error" ? `✗ ${row.message ?? "erro"}` : "Salvando..."}
                            </span>
                          )}
                        </div>
                      ))}
                      {(() => {
                        const linked = artUpload.rows.filter((row) => row.achievementId);
                        const allSaved = linked.length > 0 && linked.every((row) => row.status === "saved");
                        const pending = linked.filter((row) => row.status !== "saved").length;
                        return (
                          <>
                            {artNotice && (
                              <p className={allSaved ? "rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-sm font-black text-emerald-200" : "rounded-lg border border-orange-400/30 bg-orange-500/10 px-3 py-2 text-xs font-bold text-orange-100"} role="status">
                                {artNotice}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-2">
                              {!allSaved && (
                                <button type="button" disabled={artBusy} onClick={() => void sendArtFiles()} className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs font-black text-emerald-100 disabled:opacity-40">
                                  {artBusy ? `Salvando... (${linked.filter((row) => row.status === "saved").length}/${linked.length})` : `Salvar ${pending} ${pending === 1 ? "imagem" : "imagens"}`}
                                </button>
                              )}
                              <button type="button" disabled={artBusy} onClick={() => { closeArtUpload(); setArtNotice(""); }} className="rounded-xl border border-white/10 px-4 py-2 text-xs font-black text-white/60">{allSaved ? "Fechar" : "Cancelar"}</button>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {artNotice && !artUpload && <p className="mt-3 text-xs font-bold text-orange-100" role="status">{artNotice}</p>}
        </div>
      )}

      {probOpen && (
        <div className="mt-3 rounded-2xl border border-fuchsia-400/25 bg-black/30 p-4">
          <p className="text-sm font-black text-white">Conquistas prováveis por ter zerado</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            1) Marque o que zerou e copie o prompt. 2) Cole no ChatGPT (o site, de graça). 3) Cole a resposta dele aqui: as prováveis já vêm marcadas, com o EP e a data estimados pelas suas lives. Nada é salvo antes de você confirmar; fechar o painel tira o destaque.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-bold text-white/70">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-fuchsia-400" checked={probBase} onChange={(event) => { setProbBase(event.target.checked); setProbItems(null); setProbList(null); }} /> Zerei o jogo base</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-fuchsia-400" checked={probDlc} onChange={(event) => { setProbDlc(event.target.checked); setProbItems(null); setProbList(null); }} /> Zerei a DLC</label>
            {probDlc && <input value={probDlcName} onChange={(event) => setProbDlcName(event.target.value)} placeholder="Nome da DLC (ex.: Iceborne)" className="w-56 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-fuchsia-400/40" />}
            <button type="button" disabled={!probBase && !probDlc} onClick={() => void copyProbablePrompt()} className="rounded-xl border border-fuchsia-400/30 bg-fuchsia-500/10 px-4 py-2 text-xs font-black text-fuchsia-100 disabled:opacity-40">{probList ? "📋 Copiar prompt de novo" : "📋 Copiar prompt"}</button>
          </div>
          {probNotice && <p className="mt-3 text-xs font-bold text-fuchsia-100/80">{probNotice}</p>}
          {probList && (
            <textarea
              value={probAnswer}
              onChange={(event) => readProbableAnswer(event.target.value)}
              placeholder={probBusy ? "Buscando suas lives..." : "Cole aqui a resposta do ChatGPT"}
              rows={4}
              className="mt-3 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-[11px] text-white outline-none placeholder:font-sans placeholder:text-white/25 focus:border-fuchsia-400/40"
            />
          )}
          {probItems && probItems.length > 0 && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-[10px] font-black uppercase tracking-[0.12em] text-white/40">
                {(["base", "dlc"] as const).filter((campaign) => probRanges[campaign]).map((campaign) => (
                  <span key={campaign} className="flex items-center gap-1.5">
                    {campaign === "base" ? "Jogo base" : "DLC"}: EP
                    <input type="number" value={probRanges[campaign]!.start} onChange={(event) => setProbRanges((current) => ({ ...current, [campaign]: { ...current[campaign]!, start: Number(event.target.value) } }))} className="w-16 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs normal-case tracking-normal text-white outline-none" />
                    a
                    <input type="number" value={probRanges[campaign]!.end} onChange={(event) => setProbRanges((current) => ({ ...current, [campaign]: { ...current[campaign]!, end: Number(event.target.value) } }))} className="w-16 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs normal-case tracking-normal text-white outline-none" />
                  </span>
                ))}
                <span className="flex items-center gap-1.5">Sem live: <input type="date" value={probFallbackDate} max={todayInSaoPaulo()} onChange={(event) => setProbFallbackDate(event.target.value)} className="rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs normal-case tracking-normal text-white outline-none" /></span>
              </div>
              <div className="space-y-1.5">
                {[...probItems].sort((a, b) => (CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence]) || (a.campaign === b.campaign ? a.progress - b.progress : a.campaign === "base" ? -1 : 1)).map((item) => {
                  const achievement = achievements.find((entry) => entry.id === item.id);
                  const live = probableEstimate(item);
                  const done = achievement?.status === "completed";
                  return (
                    <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
                      <input type="checkbox" className="mt-0.5 accent-fuchsia-400" disabled={done} checked={!done && probChecked.has(item.id)} onChange={() => setProbChecked((current) => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-black text-white">{formatAchievementTitle(achievement?.title ?? item.id)}</span>
                        <span className="block text-[10px] text-white/45">
                          <span className={item.confidence === "muito_alta" ? "font-black text-emerald-300/80" : item.confidence === "alta" ? "font-black text-amber-300/80" : "font-black text-white/35"}>
                            {CONFIDENCE_LABEL[item.confidence]}
                          </span>
                          {item.campaign === "dlc" ? " · DLC" : " · Jogo base"}{done ? " · já concluída" : ""} · {item.reason}
                        </span>
                        {item.evidence && <span className="block text-[10px] italic text-white/30">{item.evidence}</span>}
                      </span>
                      <span className="shrink-0 text-right text-[10px] font-black text-fuchsia-100/80">
                        {live ? <>≈ EP {live.number}<br />{live.date.split("-").reverse().join("/")}</> : <>sem live<br />{probFallbackDate.split("-").reverse().join("/")}</>}
                      </span>
                    </label>
                  );
                })}
              </div>
              <button type="button" disabled={saving || probChecked.size === 0} onClick={() => void confirmProbable()} className="rounded-xl border border-fuchsia-400/30 bg-fuchsia-500/15 px-4 py-2.5 text-xs font-black text-fuchsia-100 disabled:opacity-40">
                {saving ? "Salvando..." : `Marcar ${probChecked.size} como concluídas e salvar`}
              </button>
            </div>
          )}
        </div>
      )}

      {steamOpen && (
        <div className="mt-3 rounded-2xl border border-sky-400/25 bg-black/30 p-4">
          <p className="text-sm font-black text-white">Sincronizar com a Steam</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            Ao clicar no botão, o site já puxa e salva todas as conquistas deste jogo na Steam: nome e descrição em português, ícone, secretas e o rank pela raridade. As que já existem são atualizadas e mantêm status, data, imagem e marcações; as que faltam entram bloqueadas. Só pede confirmação quando há algo para conferir (nomes só parecidos ou conquistas para apagar).
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input value={steamAppId} onChange={(event) => { setSteamAppId(event.target.value.replace(/\D/g, "")); setSteamPlan(null); }} placeholder="ID da Steam (opcional)" inputMode="numeric" className="w-44 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-sky-400/40" />
            <button type="button" disabled={steamBusy} onClick={() => void searchSteam()} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2.5 text-xs font-black text-sky-100 disabled:opacity-40">{steamBusy ? "Sincronizando com a Steam..." : "Sincronizar de novo"}</button>
          </div>
          {steamNotice && <p className="mt-3 text-xs font-bold text-sky-100/80">{steamNotice}</p>}
          {steamPlan && (
            <div className="mt-4 space-y-2 text-xs text-white/60">
              <p className="font-black text-white">{steamPlan.name} · ID {steamPlan.appId} · {steamPlan.list.length} conquistas na Steam</p>
              <p>{steamPlan.result.updated} já existem e serão atualizadas · {steamPlan.result.added} novas entram bloqueadas.</p>
              {(steamPlan.result.similar.length > 0 || steamPlan.rejected.size > 0) && (
                <details className="rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
                  <summary className="cursor-pointer font-bold text-sky-200/80">{steamPlan.result.similar.length + steamPlan.rejected.size} com texto parecido — marcada = vira a da Steam; desmarcada = ficam separadas</summary>
                  <div className="mt-2 space-y-1.5">
                    {[...steamPlan.result.similar.map((pair) => ({ ...pair, on: true })), ...[...steamPlan.rejected].map((pairKey) => ({ pairKey, before: achievements.find((item) => item.id === pairKey.split("|")[0])?.title ?? "", after: steamPlan.list.find((item) => item.apiName === pairKey.split("|")[1])?.name ?? "", description: "", on: false }))].map((pair) => (
                      <label key={pair.pairKey} className="flex cursor-pointer items-start gap-3 text-[11px]">
                        <input type="checkbox" className="mt-0.5 accent-sky-400" checked={pair.on} onChange={() => toggleSteamPair(pair.pairKey)} />
                        <span className="min-w-0 text-white/55">{formatAchievementTitle(pair.before)} <span className="text-white/30">→</span> <span className="font-black text-white">{pair.after}</span>{pair.description ? <span className="text-white/35"> · {pair.description}</span> : null}</span>
                      </label>
                    ))}
                  </div>
                </details>
              )}
              {steamPlan.result.notOnSteam.length > 0 && (
                <details className="rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
                  <summary className="cursor-pointer font-bold text-amber-200/80">{steamPlan.result.notOnSteam.length} do site não estão na Steam — {steamDelete.size} marcadas para apagar</summary>
                  <p className="mt-2 text-[10px] text-white/35">As criadas por você ficam. Marque só as sobras da lista antiga (Exophase); as com “- DLC” já vêm marcadas.</p>
                  <div className="mt-2 space-y-1">
                    {steamPlan.result.notOnSteam.map((item) => (
                      <label key={item.id} className="flex cursor-pointer items-start gap-3 text-[11px] text-white/55">
                        <input type="checkbox" className="mt-0.5 accent-red-400" checked={steamDelete.has(item.id)} onChange={() => setSteamDelete((current) => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })} />
                        <span>{steamDelete.has(item.id) ? <span className="font-black text-red-200">apagar · </span> : null}{formatAchievementTitle(item.title)}</span>
                      </label>
                    ))}
                  </div>
                </details>
              )}
              <p className="text-[10px] text-white/35">Se o jogo não for este, informe o ID da Steam (o número no endereço da loja) e busque de novo.</p>
              <button type="button" disabled={saving} onClick={() => void applySteam()} className="rounded-xl border border-sky-400/30 bg-sky-500/15 px-4 py-2.5 text-xs font-black text-sky-100 disabled:opacity-40">{saving ? "Salvando..." : "Aplicar e salvar"}</button>
            </div>
          )}
        </div>
      )}

      {guideOpen && (
        <div className="mt-3 rounded-2xl border border-amber-400/25 bg-black/30 p-4">
          <p className="text-sm font-black text-white">{guideMode === "completed" ? "Colar conquistas concluídas" : "Colar lista de perdíveis"}</p>
          <p className="mt-1 text-[10px] leading-relaxed text-white/40">
            {guideMode === "completed"
              ? "Cole os nomes das conquistas que você já fez, uma por linha (anotadas do jogo, de prints ou do ChatGPT). Nome exato, parecido ou pela descrição: o site procura e mostra para você conferir antes de salvar. A data decide o EP da Jornada."
              : "Cole a lista de um guia ou do ChatGPT, uma conquista por linha. Numeração, marcadores e a explicação depois do nome são ignorados. Para achar mais, peça os nomes no mesmo idioma das conquistas daqui. Nada é marcado antes de você conferir."}
          </p>
          {guideMode === "completed" && (
            <label className="mt-3 flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-white/40">
              Data em que foram feitas
              <input type="date" value={doneDate} max={todayInSaoPaulo()} onChange={(event) => setDoneDate(event.target.value)} className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs font-bold normal-case tracking-normal text-white outline-none focus:border-emerald-400/40" />
              <span className="normal-case tracking-normal font-bold text-white/30">As que já estão concluídas com data mantêm a data delas.</span>
            </label>
          )}
          <textarea value={guideText} onChange={(event) => { setGuideText(event.target.value); setGuideResult(null); }} rows={6} placeholder={"1. Nome da conquista – explicação\n2. Outra conquista"} className="mt-3 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-amber-400/40" />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={!guideText.trim()} onClick={searchGuide} className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-xs font-black text-amber-100 disabled:opacity-40">Procurar conquistas</button>
            <button type="button" onClick={closeGuide} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs font-black text-white/50">Cancelar</button>
          </div>
          {guideResult && (
            <div className="mt-4 space-y-3">
              {guideResult.matches.length > 0 ? (
                <div>
                  <p className="text-[8px] font-black uppercase tracking-[0.16em] text-white/30">Encontradas ({guideResult.matches.length}) — desmarque o que não {guideMode === "completed" ? "fez" : "for perdível"}</p>
                  <div className="mt-2 space-y-1.5">
                    {guideResult.matches.map((match) => (
                      <label key={match.achievement.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
                        <input type="checkbox" className="mt-0.5 accent-amber-400" checked={Boolean(guideChecked[match.achievement.id])} onChange={(event) => setGuideChecked((current) => ({ ...current, [match.achievement.id]: event.target.checked }))} />
                        <span className="min-w-0">
                          <span className="block text-xs font-black text-white">{formatAchievementTitle(match.achievement.title)}{(guideMode === "completed" ? match.achievement.status === "completed" : match.achievement.isMissable) ? " (já marcada)" : ""}</span>
                          {match.kind !== "exact" && <span className="block text-[10px] text-amber-200/70">Nome parecido com “{match.line}” — confira</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-white/45">Nenhuma conquista do jogo foi encontrada nessa lista.</p>
              )}
              {guideResult.unmatched.length > 0 && (
                <div>
                  <p className="text-[8px] font-black uppercase tracking-[0.16em] text-white/30">Não encontradas ({guideResult.unmatched.length}) — nome diferente, ambíguo ou inexistente</p>
                  <ul className="mt-2 space-y-1 text-[11px] text-white/45">
                    {guideResult.unmatched.map((line) => <li key={line}>• {line}</li>)}
                  </ul>
                </div>
              )}
              {guideResult.matches.length > 0 && (
                <button type="button" disabled={saving || !guideResult.matches.some((match) => guideChecked[match.achievement.id])} onClick={() => void applyGuide()} className="rounded-xl border border-amber-400/30 bg-amber-500/15 px-4 py-2.5 text-xs font-black text-amber-100 disabled:opacity-40">
                  {saving ? "Salvando..." : `Marcar ${guideResult.matches.filter((match) => guideChecked[match.achievement.id]).length} como ${guideMode === "completed" ? "concluídas" : "perdíveis"} e salvar`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {([
          ["all", "📋 Todas"],
          ["completed", "🏆 Concluídas"],
          ["locked", "🔒 Bloqueadas"],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={filter === value
              ? "rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs font-black text-red-100"
              : "rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-black text-white/45"}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setExophaseOnly((value) => !value)}
          className={exophaseOnly
            ? "rounded-xl border border-violet-400/40 bg-violet-500/15 px-3 py-2 text-xs font-black text-violet-100"
            : "rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-black text-white/45"}
        >
          ◉ Steam
        </button>
        {([
          ["online", `🌐 Online ${onlineCount}`],
          ["maybeOnline", `❓ Parece online ${maybeOnlineCount}`],
          ["missable", `⚠ Perdíveis ${missableAchievements.length}`],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFlagFilter((current) => (current === value ? "none" : value))}
            className={flagFilter === value
              ? "rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs font-black text-amber-100"
              : "rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-black text-white/45"}
          >
            {label}
          </button>
        ))}
        {flagFilter === "maybeOnline" && maybeOnlineCount > 0 && (
          <button type="button" disabled={saving} onClick={() => void confirmSuggestedOnline()} className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-xs font-black text-sky-100 disabled:opacity-50">
            Confirmar todas como online
          </button>
        )}
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-[10px] font-bold text-white/30">
          Exibindo {filteredAchievements.length} de {achievements.length}
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {/* Maestria Final: sempre no topo, fora da contagem das conquistas. */}
        {onSaveMastery && (
          <div className="rounded-xl border border-red-400/30 bg-red-500/[0.05] p-3">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40">
                {mastery.image && !masteryImageBroken ? <img src={mastery.image} alt="" className="h-full w-full object-cover" onError={() => setMasteryImageBroken(true)} /> : <span className="text-2xl opacity-55">💎</span>}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-[9px] font-black uppercase tracking-[0.16em] text-red-200/80">Maestria Final <span className={"ml-2 normal-case tracking-normal " + (masteryUnlockedAt ? "text-emerald-300" : masteryPendingCount === 0 && countedTotal > 0 ? "text-amber-200" : "text-white/40")}>{masteryUnlockedAt ? "· publicada no site" : countedTotal === 0 ? "· sem conquistas ainda" : masteryPendingCount === 0 ? "· pronta para liberar" : `· bloqueada · ${masteryPendingCount === 1 ? "falta 1 conquista" : "faltam " + masteryPendingCount + " conquistas"}`}</span></p>
                <input value={mastery.title} onChange={(event) => setMastery({ ...mastery, title: event.target.value })} placeholder="Nome da Maestria" className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs font-bold text-white outline-none placeholder:text-white/20 focus:border-red-400/40" />
                <textarea value={mastery.description} onChange={(event) => setMastery({ ...mastery, description: event.target.value })} rows={2} placeholder="Descrição da Maestria" className="w-full resize-y rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs font-bold leading-relaxed text-white outline-none placeholder:text-white/20 focus:border-red-400/40" />
                <div className="flex flex-wrap items-center gap-2">
                  <label className={"cursor-pointer rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-black text-emerald-100" + (masteryBusy ? " pointer-events-none opacity-50" : "")}>
                    ⬆ Enviar imagem da Maestria
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { void sendMasteryImage(event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                  <button type="button" disabled={masteryBusy} onClick={() => void saveMastery()} className="rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[11px] font-black text-red-100 disabled:opacity-50">
                    {masteryBusy ? "Salvando…" : "Salvar Maestria"}
                  </button>
                  {masteryNotice && <span className="text-[10px] font-bold text-white/60">{masteryNotice}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2">
                  {masteryUnlockedAt && (
                    <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2">
                      <span className="text-[11px] font-black text-emerald-100">✓ Publicada no site · Maestria liberada em {masteryUnlockedAt.split("-").reverse().join("/")}</span>
                      <a href={`/games/${game.slug}`} target="_blank" rel="noreferrer" className="text-[10px] font-black text-emerald-200 underline underline-offset-2">Ver no site ↗</a>
                      <button type="button" onClick={() => { setChangingMasteryDate((open) => !open); setZereiDate(masteryUnlockedAt); }} className="ml-auto rounded-lg border border-white/15 bg-white/[0.04] px-2 py-1 text-[10px] font-black text-white/70">{changingMasteryDate ? "Cancelar" : "Alterar data"}</button>
                      <span className="w-full text-[10px] font-bold text-emerald-100/60">Nome, descrição e imagem continuam editáveis: altere e clique em Salvar Maestria.</span>
                    </div>
                  )}
                  {(!masteryUnlockedAt || changingMasteryDate) && (
                    <>
                      <label className="flex items-center gap-2 text-[9px] font-black uppercase tracking-[0.14em] text-white/40">
                        {masteryUnlockedAt ? "Nova data" : "Data do encerramento"}
                        <input type="date" value={zereiDate} onChange={(event) => setZereiDate(event.target.value)} className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] font-bold normal-case tracking-normal text-white [color-scheme:dark]" />
                      </label>
                      <button type="button" disabled={zereiBusy} onClick={() => void zereiOJogo()} title="Libera a Maestria Final e o Emblema nessa data. Precisa de todas as conquistas concluídas." className="rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 py-2 text-[11px] font-black text-amber-100 disabled:opacity-50">
                        {zereiBusy ? "Salvando…" : masteryUnlockedAt ? "Salvar nova data" : "🏆 Zerei o jogo"}
                      </button>
                    </>
                  )}
                  {zereiNotice && <span className="text-[10px] font-bold text-white/60">{zereiNotice}</span>}
                </div>
              </div>
            </div>
          </div>
        )}
        {filteredAchievements.length > 0 ? filteredAchievements.map((achievement) => {
          const isMinimized = minimized[achievement.id] ?? true;
          const index = achievements.findIndex((item) => item.id === achievement.id);
          const isJourneyAchievement = journeyIdSet.has(achievement.id);
          // A conquista selecionada como obtida na Jornada é considerada liberada
          // no site, mesmo que o status legado do registro ainda diga "locked".
          const isVisuallyLocked = achievement.status === "locked" && !isJourneyAchievement;
          const manualRecord = isJourneyAchievement
            ? undefined
            : manualRecords[achievement.id];
          const recordEpisode = readText(manualRecord?.episode, "").trim();
          const recordDate = formatRecordedDate(manualRecord?.earnedDate);
          const hasManualRecord = Boolean(recordEpisode || recordDate);
          // Clicar na conquista abre; clicar na imagem ou no nome fecha.
          const setOpen = (open: boolean) => setMinimized((current) => ({ ...current, [achievement.id]: !open }));

          return (
            <article key={achievement.id} className={isVisuallyLocked
              ? "rounded-2xl border border-white/5 bg-white/[0.015]"
              : achievement.isHidden
                ? "rounded-2xl border border-yellow-400/25 bg-yellow-500/[0.035]"
                : "rounded-2xl border border-white/[0.08] bg-black/20"}
            >
              {isMinimized ? (
                <div onClick={() => setOpen(true)} className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl p-3 transition hover:bg-white/[0.04]">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={false}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      setOpen(true);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl"
                  >
                    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40">
                      <AchievementImage achievement={achievement} />
                      {isVisuallyLocked && (
                        <>
                          <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/35" />
                          <span
                            title="Conquista bloqueada"
                            aria-label="Conquista bloqueada"
                            className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-tl-md border-l border-t border-white/20 bg-black/90 text-[10px]"
                          >
                            🔒
                          </span>
                        </>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-white">{formatAchievementTitle(achievement.title)}</p>
                      {achievement.description.trim() && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-white/45">{achievement.description}</p>
                      )}
                      <p className="mt-1 flex flex-wrap items-center gap-1 text-[8px] font-black uppercase tracking-[0.14em] text-white/25">
                        <TrophyIcon rank={achievement.difficulty} className="inline-block h-4 w-4 align-middle" />
                        {probOpen && probItems?.some((item) => item.id === achievement.id && item.confidence === "muito_alta") ? " • 🔮 Provável" : ""}
                        {achievement.isExophase ? " • Steam" : ""}
                        {achievement.isHidden ? " • Oculta" : ""}
                        {achievement.isOnline ? " • Online" : ""}
                        {achievement.dlc ? ` • ${achievement.dlc}` : ""}
                        {achievement.isSecret ? " • Secreta" : ""}
                        {achievement.isMissable ? " • Perdível" : ""}
                        {isJourneyAchievement ? " • Jornada de Estreia" : ""}
                        {hasManualRecord ? " • Registro manual" : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {journeySelectionEnabled && (
                      <label
                        className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2 text-[9px] font-black uppercase tracking-[0.12em] text-emerald-200"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isJourneyAchievement}
                          onChange={() => toggleJourneySelection(achievement.id)}
                          className="accent-emerald-400"
                        />
                        Jornada
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 p-4 lg:grid-cols-[82px_minmax(0,1fr)]">
                  <div onClick={() => setOpen(false)} title="Clique para fechar" className="relative flex h-[82px] w-[82px] cursor-pointer items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/40">
                    <AchievementImage achievement={achievement} />
                    {isVisuallyLocked && (
                      <>
                        <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/35" />
                        <span
                          title="Conquista bloqueada"
                          aria-label="Conquista bloqueada"
                          className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-tl-lg border-l border-t border-white/20 bg-black/90 text-xs"
                        >
                          🔒
                        </span>
                      </>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div onClick={() => setOpen(false)} title="Clique para fechar" className="cursor-pointer">
                        <p className="text-[8px] font-black uppercase tracking-[0.18em] text-white/25">
                          Conquista {index + 1}
                        </p>
                        <h4 className="mt-1 text-lg font-black text-white">{formatAchievementTitle(achievement.title)}</h4>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {isJourneyAchievement && (
                            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-red-200">
                              ✦ Jornada de Estreia
                            </span>
                          )}
                          {hasManualRecord && (
                            <>
                              <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-sky-100">
                                ✎ Registro manual
                              </span>
                              {recordEpisode && (
                                <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-white/60">
                                  🎬 {recordEpisode}
                                </span>
                              )}
                              {recordDate && (
                                <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-white/60">
                                  📅 {recordDate}
                                </span>
                              )}
                            </>
                          )}
                          {achievement.dlc && <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-violet-200">{achievement.dlc}</span>}
                          {achievement.isHidden && <span className="rounded-full border border-yellow-400/30 bg-yellow-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-yellow-200">Oculta</span>}
                          {achievement.isOnline && <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-sky-200">Online</span>}
                          {maybeOnline.has(achievement.id) && <span title={`Motivo: ${maybeOnline.get(achievement.id)?.reason}. Confirme no botão Online.`} className="rounded-full border border-dashed border-sky-400/30 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-sky-200/70">Parece online?</span>}
                          {achievement.isMissable && <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-amber-200">⚠ Perdível</span>}
                          {achievement.isSecret && <span className="rounded-full border border-fuchsia-400/30 bg-fuchsia-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-fuchsia-200">Secreta</span>}
                          {achievement.isExophase && <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-[8px] font-black uppercase tracking-[0.12em] text-violet-200">Steam</span>}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {journeySelectionEnabled && (
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2 text-[9px] font-black uppercase tracking-[0.12em] text-emerald-200">
                            <input
                              type="checkbox"
                              checked={isJourneyAchievement}
                              onChange={() => toggleJourneySelection(achievement.id)}
                              className="accent-emerald-400"
                            />
                            Jornada
                          </label>
                        )}
                        <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-black text-white/50">− Minimizar</button>
                        <button type="button" disabled={saving} onClick={() => void toggleFlag(achievement.id, "isHidden")} className="disabled:opacity-50 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.06] px-3 py-2 text-xs font-black text-cyan-200">{achievement.isHidden ? "🙈 Oculta" : "👁️ Visível"}</button>
                        <button type="button" title="Exige jogo online. Na versão não oficial, fica fora do total e da Maestria." disabled={saving} onClick={() => void toggleFlag(achievement.id, "isOnline")} className="disabled:opacity-50 rounded-xl border border-sky-400/25 bg-sky-500/[0.06] px-3 py-2 text-xs font-black text-sky-200">{achievement.isOnline ? "✓ Online" : "Online"}</button>
                        <button type="button" title="Secreta: no modo sem spoiler, o nome não aparece no alerta." disabled={saving} onClick={() => void toggleFlag(achievement.id, "isSecret")} className="disabled:opacity-50 rounded-xl border border-fuchsia-400/25 bg-fuchsia-500/[0.06] px-3 py-2 text-xs font-black text-fuchsia-200">{achievement.isSecret ? "✓ Secreta" : "Secreta"}</button>
                        <button type="button" title="Perdível: some se você avançar sem fazê-la. Aparece no aviso “faça antes de avançar”." disabled={saving} onClick={() => void toggleFlag(achievement.id, "isMissable")} className="disabled:opacity-50 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-3 py-2 text-xs font-black text-amber-200">{achievement.isMissable ? "✓ Perdível" : "Perdível"}</button>
                        <button type="button" onClick={() => void removeAchievement(achievement.id)} className="rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-xs font-black text-red-200">Remover</button>
                      </div>
                    </div>

                    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                      <label className="xl:col-span-2">
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Título</span>
                        <input value={achievement.title} onChange={(event) => updateAchievement(achievement.id, { title: event.target.value })} onBlur={(event) => updateAchievement(achievement.id, { title: formatAchievementTitle(event.currentTarget.value) })} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40" />
                      </label>
                      <label>
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Rank</span>
                        <select value={achievement.difficulty} disabled={saving} onChange={(event) => { void changeAchievementRank(achievement.id, event.target.value as AchievementRank); }} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40 disabled:opacity-50">
                          {(["Bronze", "Prata", "Ouro"] as const).map((rank) => <option key={rank} value={rank}>{rankLabel(rank)}</option>)}
                        </select>
                      </label>
                      <label>
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Status</span>
                        <select value={isJourneyAchievement ? "completed" : achievement.status} disabled={isJourneyAchievement || saving} title={isJourneyAchievement ? "Esta conquista é considerada concluída pela Jornada de Estreia." : "Salva sozinho ao trocar."} onChange={(event) => { void changeAchievementStatus(achievement.id, event.target.value as AchievementStatus); }} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40 disabled:opacity-60">
                          <option value="locked">Bloqueada</option>
                          <option value="progress">Em progresso</option>
                          <option value="completed">Concluída</option>
                        </select>
                      </label>
                      <label className="md:col-span-2 xl:col-span-4">
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Descrição</span>
                        <input value={achievement.description} onChange={(event) => updateAchievement(achievement.id, { description: event.target.value })} onBlur={(event) => updateAchievement(achievement.id, { description: formatAchievementDescription(event.currentTarget.value) })} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40" />
                      </label>
                      <label className="xl:col-span-1">
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">DLC (vazio = jogo base)</span>
                        <input value={achievement.dlc} maxLength={60} onChange={(event) => updateAchievement(achievement.id, { dlc: event.target.value })} placeholder="Jogo base" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none placeholder:text-white/25 focus:border-red-500/40" />
                      </label>
                      <label className="md:col-span-1 xl:col-span-3">
                        <span className="text-[9px] font-black uppercase tracking-[0.16em] text-white/25">Imagem da conquista</span>
                        <input value={achievement.image} onChange={(event) => updateAchievement(achievement.id, { image: event.target.value })} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-red-500/40" />
                      </label>
                    </div>

                    <div className="mt-4 flex justify-end">
                      <button type="button" onClick={() => useAutomaticImage(achievement.id, achievement.title)} className="rounded-xl border border-cyan-400/25 bg-cyan-500/[0.06] px-4 py-2 text-xs font-black text-cyan-200">
                        Usar caminho automático da imagem
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        }) : (
          <div className="rounded-2xl border border-white/10 bg-black/20 p-6 text-sm text-white/40">
            {achievements.length === 0
              ? "Nenhuma conquista cadastrada ainda."
              : `Nenhuma conquista encontrada para os filtros atuais.`}
          </div>
        )}
      </div>

      {achievements.length > 0 && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => void saveAchievements()}
            disabled={saving}
            className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-5 py-3 text-xs font-black uppercase tracking-[0.14em] text-emerald-200 disabled:opacity-50"
          >
            {saving ? "Salvando..." : "Salvar conquistas"}
          </button>
        </div>
      )}
        </>
      )}
    </section>
  );
}
