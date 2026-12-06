import { createHash } from "node:crypto";
import type { SqlDatabase } from "../../store/database.ts";
import { transaction } from "../../store/database.ts";

/*
 * Caderno local da Jornada de Estreia. Só registros de uso (episódios e conquistas anotadas);
 * o catálogo e a curadoria continuam no site. Nada aqui fala com a rede.
 */

/** Opções preparadas para etapas futuras (ainda sem efeito). */
export type JourneyPrefs = {
  /** Etapa futura: captura automática de clips por jogo durante a Jornada. */
  autoCapture?: boolean;
  /** Etapa futura: descobrir o EP pelo título da live. */
  episodeFromLiveTitle?: boolean;
  /** Etapa futura: versão oficial / não oficial escolhida para a Jornada. */
  version?: "official" | "unofficial";
  /** Etapa futura: esconder conquistas Online da busca. */
  hideOnline?: boolean;
  /** Etapa futura: conquistas marcadas como Perdíveis (ids do site). */
  missable?: string[];
};

export type JourneyEpisode = {
  id: number;
  number: number;
  date: string;
  title: string;
  notes: string;
  liveUrl: string;
  achievementIds: string[];
};

export type Journey = {
  id: number;
  gameSlug: string;
  gameTitle: string;
  status: "active" | "completed";
  startedAt: number;
  completedAt: number | null;
  notes: string;
  prefs: JourneyPrefs;
  episodes: JourneyEpisode[];
  /** Conquistas anotadas sem episódio (ex.: episódio apagado). */
  looseAchievementIds: string[];
  changedAt: number;
  sentAt: number | null;
  /** Há mudanças locais que ainda não foram enviadas ao site. */
  pendingSend: boolean;
  lastSendError: string | null;
};

/** Formato da Jornada de Estreia no site (games.review.__firstJourney). */
export type SiteFirstJourney = {
  status: "in_progress" | "completed";
  completedAt?: string;
  achievementIds: string[];
  achievementMeta: Record<string, { episode?: string; date?: string; liveUrl?: string }>;
};

export class JourneyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isoDay = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function parsePrefs(raw: unknown): JourneyPrefs {
  try {
    const value = JSON.parse(String(raw ?? "{}"));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as JourneyPrefs) : {};
  } catch {
    return {};
  }
}

/** Texto para comparar nomes digitados à mão: sem acento, sem pontuação, minúsculo. */
export function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Ordena conquistas do catálogo pela proximidade com o que foi digitado (nome anotado no papel). */
export function searchAchievements<T extends { id: string; title: string; description?: string | null }>(list: T[], query: string, limit = 8): T[] {
  const q = normalizeName(query);
  if (!q) return [];
  const words = q.split(" ");
  const scored: { item: T; score: number }[] = [];
  for (const item of list) {
    const title = normalizeName(item.title);
    const desc = normalizeName(item.description ?? "");
    let score = 0;
    if (title === q) score = 100;
    else if (title.startsWith(q)) score = 80;
    else if (title.includes(q)) score = 60;
    else if (words.every((w) => title.includes(w))) score = 45;
    else if (words.every((w) => title.includes(w) || desc.includes(w))) score = 25;
    else if (words.filter((w) => w.length > 2 && title.includes(w)).length) score = 10;
    if (score) scored.push({ item, score });
  }
  // Palavra solta só aparece quando não há nada melhor.
  const strong = scored.some((s) => s.score >= 25);
  return scored
    .filter((s) => !strong || s.score >= 25)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, limit)
    .map((s) => s.item);
}

export class JourneyStore {
  private readonly db: SqlDatabase;
  private readonly now: () => number;
  constructor(db: SqlDatabase, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  list(): Journey[] {
    return this.db
      .prepare("SELECT id FROM journeys ORDER BY (status = 'active') DESC, changed_at DESC")
      .all()
      .map((r) => this.get(Number(r.id))!);
  }

  get(id: number): Journey | null {
    const row = this.db.prepare("SELECT * FROM journeys WHERE id = ?").get(id);
    if (!row) return null;
    const episodes = this.db
      .prepare("SELECT * FROM journey_episodes WHERE journey_id = ? ORDER BY number")
      .all(id)
      .map((e) => ({
        id: Number(e.id),
        number: Number(e.number),
        date: String(e.date),
        title: String(e.title),
        notes: String(e.notes),
        liveUrl: String(e.live_url),
        achievementIds: [] as string[],
      }));
    const byId = new Map(episodes.map((e) => [e.id, e]));
    const loose: string[] = [];
    for (const a of this.db.prepare("SELECT achievement_id, episode_id FROM journey_achievements WHERE journey_id = ? ORDER BY added_at, achievement_id").all(id)) {
      const ep = a.episode_id === null ? undefined : byId.get(Number(a.episode_id));
      if (ep) ep.achievementIds.push(String(a.achievement_id));
      else loose.push(String(a.achievement_id));
    }
    const journey: Journey = {
      id,
      gameSlug: String(row.game_slug),
      gameTitle: String(row.game_title),
      status: row.status === "completed" ? "completed" : "active",
      startedAt: Number(row.started_at),
      completedAt: row.completed_at === null ? null : Number(row.completed_at),
      notes: String(row.notes),
      prefs: parsePrefs(row.prefs),
      episodes,
      looseAchievementIds: loose,
      changedAt: Number(row.changed_at),
      sentAt: row.sent_at === null ? null : Number(row.sent_at),
      pendingSend: false,
      lastSendError: row.last_send_error === null ? null : String(row.last_send_error),
    };
    journey.pendingSend = row.sent_hash !== payloadHash(toSitePayload(journey));
    return journey;
  }

  private require(id: number) {
    const journey = this.get(id);
    if (!journey) throw new JourneyError(404, "Jornada não encontrada");
    return journey;
  }

  private touch(id: number) {
    this.db.prepare("UPDATE journeys SET changed_at = ? WHERE id = ?").run(this.now(), id);
  }

  start(gameSlug: string, gameTitle: string): Journey {
    const active = this.db.prepare("SELECT id FROM journeys WHERE game_slug = ? AND status = 'active'").get(gameSlug);
    if (active) throw new JourneyError(409, "Já existe uma Jornada em andamento para este jogo");
    const t = this.now();
    const r = this.db
      .prepare("INSERT INTO journeys (game_slug, game_title, status, started_at, changed_at) VALUES (?, ?, 'active', ?, ?)")
      .run(gameSlug, gameTitle, t, t);
    return this.get(Number(r.lastInsertRowid))!;
  }

  updateNotes(id: number, notes: unknown): Journey {
    this.require(id);
    this.db.prepare("UPDATE journeys SET notes = ?, changed_at = ? WHERE id = ?").run(clean(notes, 4000), this.now(), id);
    return this.get(id)!;
  }

  addEpisode(id: number, input: { number?: unknown; date?: unknown; title?: unknown; notes?: unknown; liveUrl?: unknown }): Journey {
    const journey = this.require(id);
    const next = journey.episodes.reduce((m, e) => Math.max(m, e.number), 0) + 1;
    const number = input.number === undefined || input.number === null || input.number === "" ? next : Number(input.number);
    if (!Number.isInteger(number) || number < 1 || number > 9999) throw new JourneyError(400, "Número do episódio inválido");
    if (journey.episodes.some((e) => e.number === number)) throw new JourneyError(409, `O EP ${number} já existe nesta Jornada`);
    const date = clean(input.date, 10) || isoDay(this.now());
    if (!DATE_RE.test(date)) throw new JourneyError(400, "Data inválida (use AAAA-MM-DD)");
    const t = this.now();
    this.db
      .prepare("INSERT INTO journey_episodes (journey_id, number, date, title, notes, live_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, number, date, clean(input.title, 200), clean(input.notes, 8000), cleanUrl(input.liveUrl), t, t);
    this.touch(id);
    return this.get(id)!;
  }

  updateEpisode(episodeId: number, input: { number?: unknown; date?: unknown; title?: unknown; notes?: unknown; liveUrl?: unknown }): Journey {
    const row = this.db.prepare("SELECT * FROM journey_episodes WHERE id = ?").get(episodeId);
    if (!row) throw new JourneyError(404, "Episódio não encontrado");
    const id = Number(row.journey_id);
    const number = input.number === undefined ? Number(row.number) : Number(input.number);
    if (!Number.isInteger(number) || number < 1 || number > 9999) throw new JourneyError(400, "Número do episódio inválido");
    const clash = this.db.prepare("SELECT id FROM journey_episodes WHERE journey_id = ? AND number = ? AND id <> ?").get(id, number, episodeId);
    if (clash) throw new JourneyError(409, `O EP ${number} já existe nesta Jornada`);
    const date = input.date === undefined ? String(row.date) : clean(input.date, 10);
    if (!DATE_RE.test(date)) throw new JourneyError(400, "Data inválida (use AAAA-MM-DD)");
    this.db
      .prepare("UPDATE journey_episodes SET number = ?, date = ?, title = ?, notes = ?, live_url = ?, updated_at = ? WHERE id = ?")
      .run(
        number,
        date,
        input.title === undefined ? String(row.title) : clean(input.title, 200),
        input.notes === undefined ? String(row.notes) : clean(input.notes, 8000),
        input.liveUrl === undefined ? String(row.live_url) : cleanUrl(input.liveUrl),
        this.now(),
        episodeId,
      );
    this.touch(id);
    return this.get(id)!;
  }

  /** Apaga o episódio; as conquistas dele continuam anotadas, "sem episódio". */
  deleteEpisode(episodeId: number): Journey {
    const row = this.db.prepare("SELECT journey_id FROM journey_episodes WHERE id = ?").get(episodeId);
    if (!row) throw new JourneyError(404, "Episódio não encontrado");
    this.db.prepare("DELETE FROM journey_episodes WHERE id = ?").run(episodeId);
    this.touch(Number(row.journey_id));
    return this.get(Number(row.journey_id))!;
  }

  /** Anota conquistas num episódio. Uma conquista já anotada em outro episódio passa para este. */
  addAchievements(id: number, episodeId: number | null, achievementIds: string[]): { journey: Journey; moved: string[] } {
    const journey = this.require(id);
    if (episodeId !== null && !journey.episodes.some((e) => e.id === episodeId)) throw new JourneyError(404, "Episódio não encontrado nesta Jornada");
    const ids = [...new Set(achievementIds.map((a) => String(a).trim()).filter(Boolean))];
    if (!ids.length) throw new JourneyError(400, "Nenhuma conquista informada");
    const moved: string[] = [];
    const t = this.now();
    transaction(this.db, () => {
      for (const achievementId of ids) {
        const prev = this.db.prepare("SELECT episode_id FROM journey_achievements WHERE journey_id = ? AND achievement_id = ?").get(id, achievementId);
        if (prev) {
          if (prev.episode_id !== episodeId) moved.push(achievementId);
          this.db.prepare("UPDATE journey_achievements SET episode_id = ? WHERE journey_id = ? AND achievement_id = ?").run(episodeId, id, achievementId);
        } else {
          this.db.prepare("INSERT INTO journey_achievements (journey_id, achievement_id, episode_id, added_at) VALUES (?, ?, ?, ?)").run(id, achievementId, episodeId, t);
        }
      }
      this.touch(id);
    });
    return { journey: this.get(id)!, moved };
  }

  removeAchievement(id: number, achievementId: string): Journey {
    this.require(id);
    this.db.prepare("DELETE FROM journey_achievements WHERE journey_id = ? AND achievement_id = ?").run(id, achievementId);
    this.touch(id);
    return this.get(id)!;
  }

  /** "Zerei o jogo": encerra a Jornada, mesmo com conquistas opcionais sobrando. */
  complete(id: number): Journey {
    const journey = this.require(id);
    if (journey.status === "completed") return journey;
    const t = this.now();
    this.db.prepare("UPDATE journeys SET status = 'completed', completed_at = ?, changed_at = ? WHERE id = ?").run(t, t, id);
    return this.get(id)!;
  }

  reopen(id: number): Journey {
    const journey = this.require(id);
    if (journey.status === "active") return journey;
    const other = this.db.prepare("SELECT id FROM journeys WHERE game_slug = ? AND status = 'active' AND id <> ?").get(journey.gameSlug, id);
    if (other) throw new JourneyError(409, "Já existe outra Jornada em andamento para este jogo");
    this.db.prepare("UPDATE journeys SET status = 'active', completed_at = NULL, changed_at = ? WHERE id = ?").run(this.now(), id);
    return this.get(id)!;
  }

  /** Registra o resultado de um envio ao site (só depois da confirmação do usuário). */
  markSent(id: number, payload: SiteFirstJourney) {
    this.db.prepare("UPDATE journeys SET sent_at = ?, sent_hash = ?, last_send_error = NULL WHERE id = ?").run(this.now(), payloadHash(payload), id);
  }

  markSendError(id: number, message: string) {
    this.db.prepare("UPDATE journeys SET last_send_error = ? WHERE id = ?").run(message.slice(0, 500), id);
  }
}

function cleanUrl(value: unknown) {
  const url = clean(value, 500);
  if (!url) return "";
  if (!/^https:\/\//i.test(url)) throw new JourneyError(400, "O link da live precisa começar com https://");
  return url;
}

/** Monta exatamente o que iria para o site (prévia mostrada antes da confirmação). */
export function toSitePayload(journey: Journey): SiteFirstJourney {
  const achievementIds: string[] = [];
  const achievementMeta: SiteFirstJourney["achievementMeta"] = {};
  for (const ep of journey.episodes) {
    for (const id of ep.achievementIds) {
      achievementIds.push(id);
      achievementMeta[id] = { episode: `EP ${ep.number}`, date: ep.date, ...(ep.liveUrl ? { liveUrl: ep.liveUrl } : {}) };
    }
  }
  for (const id of journey.looseAchievementIds) achievementIds.push(id);
  return {
    status: journey.status === "completed" ? "completed" : "in_progress",
    ...(journey.completedAt ? { completedAt: new Date(journey.completedAt).toISOString() } : {}),
    achievementIds,
    achievementMeta,
  };
}

export const payloadHash = (payload: SiteFirstJourney) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");
