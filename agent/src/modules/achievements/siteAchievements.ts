import type { Logger } from "../../logger.ts";
import { USER_AGENT } from "../../version.ts";
import { normalizeTitle } from "../games/titles.ts";

/** Conquista como o site a publica (catálogo público, só leitura). */
export type SiteAchievement = {
  /** Identificador canônico usado pelo site (legacy_id, ou o id). */
  id: string;
  title: string;
  description: string | null;
  image: string | null;
  rank: string | null;
  isCustom: boolean;
  completed: boolean;
  /** Vínculo com a fonte oficial (ex.: source "steam" + external_id = nome da API da Steam). */
  source?: string | null;
  externalId?: string | null;
  /** Exige jogo online: na versão não oficial, fica fora da Maestria e das sugestões. */
  isOnline?: boolean;
  /** Conquista secreta: no modo sem spoiler, o nome não aparece no alerta. */
  isSecret?: boolean;
  /** Perdível: some se o jogador avançar sem fazê-la (marcada no Admin). */
  isMissable?: boolean;
};

/** Versão em que o jogo é jogado (Parte D). */
export type AchievementVersion = "official" | "unofficial";

/** A conquista conta nesta versão? A mesma regra do site (lib/achievements/version.ts). */
export function countsInVersion(achievement: { isOnline?: boolean }, version: AchievementVersion | undefined) {
  return !(version === "unofficial" && achievement.isOnline === true);
}

/** Dados do jogo publicados pelo site que entram no critério de progresso (Maestria). */
export type SiteGameMeta = {
  title: string;
  /** Jornada de Estreia concluída: os ids escolhidos contam como concluídos no site. */
  journeyIds: string[];
  finalBadge: { title: string | null; image: string | null } | null;
  /** Versão efetiva: a escolhida no aplicativo (mesmo antes de o site confirmar) ou a do site. */
  achievementVersion?: AchievementVersion;
  /** Situação do jogo no site (mesma regra do site): em progresso, na fila ou finalizado. */
  status?: GameStatus;
  /** Posição na fila, quando o site a informa. */
  backlogOrder?: number | null;
  /** Jornada de Estreia no site (null = o jogo não tem Jornada). */
  journeyStatus?: "not_started" | "in_progress" | "completed" | null;
};

export type GameStatus = "progress" | "planned" | "completed";

/** Normaliza o status do jogo como o site faz (lib/useSiteGames.ts). */
export function normalizeGameStatus(value: unknown): GameStatus {
  const s = typeof value === "string" ? value.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase() : "";
  if (["completed", "finalizado", "concluido", "concluida"].includes(s)) return "completed";
  if (["planned", "planejado", "backlog", "futuro", "future"].includes(s)) return "planned";
  return "progress";
}

/** Versão escolhida no aplicativo; synced = o site já confirmou. */
export type LocalVersion = { version: AchievementVersion; synced: boolean; at: number };

type Snapshot = { fetchedAt: number | null; bySlug: Record<string, SiteAchievement[]>; games?: Record<string, SiteGameMeta> };
type StateLike = { get<T>(key: string): T | undefined; set(key: string, value: unknown): void };

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Cópia local das conquistas publicadas pelo site (GET /api/games/catalog?achievements=1).
 * Serve à escolha manual de conquistas CUSTOM e dá nome/descrição/imagem reais ao alerta.
 */
export class SiteAchievementsCache {
  private readonly siteUrl: string;
  private readonly state: StateLike;
  private readonly log: Logger;
  private readonly fetchImpl: typeof fetch;
  private readonly ttlMs: number;
  private readonly token: () => string;
  private snapshot: Snapshot;
  private versions: Record<string, LocalVersion>;

  constructor(options: { siteUrl: string; state: StateLike; log: Logger; fetchImpl?: typeof fetch; ttlMs?: number; token?: () => string }) {
    this.siteUrl = options.siteUrl;
    this.state = options.state;
    this.log = options.log;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.ttlMs = options.ttlMs ?? 10 * 60_000;
    this.token = options.token ?? (() => "");
    this.snapshot = this.state.get<Snapshot>("siteAchievements") ?? { fetchedAt: null, bySlug: {} };
    this.versions = this.state.get<Record<string, LocalVersion>>("gameVersions") ?? {};
  }

  /** Versão efetiva do jogo: a local (aplicativo) vence; sem ela, a publicada pelo site. */
  version(slug: string): AchievementVersion {
    return this.versions[slug]?.version ?? this.snapshot.games?.[slug]?.achievementVersion ?? "official";
  }

  localVersion(slug: string): LocalVersion | null {
    return this.versions[slug] ?? null;
  }

  /** Versões escolhidas no aplicativo que o site ainda não confirmou. */
  pendingVersions(): Array<{ slug: string } & LocalVersion> {
    return Object.entries(this.versions)
      .filter(([, v]) => !v.synced)
      .map(([slug, v]) => ({ slug, ...v }));
  }

  setLocalVersion(slug: string, version: AchievementVersion, synced: boolean, at = Date.now()) {
    this.versions = { ...this.versions, [slug]: { version, synced, at } };
    this.state.set("gameVersions", this.versions);
  }

  /**
   * O site confirmou o envio de `version`. Só marca como confirmada se a escolha local ainda for
   * essa (uma resposta atrasada não sobrescreve uma escolha mais nova). Retorna se confirmou.
   */
  confirmLocalVersion(slug: string, version: AchievementVersion, at = Date.now()) {
    const local = this.versions[slug];
    if (!local || local.version !== version) return false;
    this.setLocalVersion(slug, version, true, at);
    return true;
  }

  /** O site recusou `version` de vez: descarta a escolha local (volta a valer a do site). */
  dropLocalVersion(slug: string, version: AchievementVersion) {
    const local = this.versions[slug];
    if (!local || local.version !== version) return false;
    const { [slug]: _dropped, ...rest } = this.versions;
    void _dropped;
    this.versions = rest;
    this.state.set("gameVersions", this.versions);
    return true;
  }

  /** Conquistas que contam na versão efetiva do jogo. */
  counted(slug: string): SiteAchievement[] {
    const version = this.version(slug);
    return this.forGame(slug).filter((a) => countsInVersion(a, version));
  }

  info() {
    return { fetchedAt: this.snapshot.fetchedAt, games: Object.keys(this.snapshot.bySlug).length };
  }

  /** Atualiza se a cópia estiver velha; sem internet, segue com a cópia local. */
  async ensureFresh(force = false) {
    if (!force && this.snapshot.fetchedAt && Date.now() - this.snapshot.fetchedAt < this.ttlMs) return true;
    try {
      const response = await this.fetchImpl(`${this.siteUrl}/api/games/catalog?achievements=1`, {
        // Com o token, o site entrega também os desbloqueios da Jornada em andamento,
        // que o público não vê: a Maestria precisa deles.
        headers: {
          "user-agent": USER_AGENT,
          accept: "application/json",
          ...(this.token() ? { authorization: `Bearer ${this.token()}` } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as {
        achievementsBySlug?: Record<string, Array<Record<string, unknown>>>;
        games?: Array<Record<string, unknown>>;
      };
      if (!body.achievementsBySlug || typeof body.achievementsBySlug !== "object") throw new Error("resposta sem conquistas");
      const bySlug: Record<string, SiteAchievement[]> = {};
      for (const [slug, rows] of Object.entries(body.achievementsBySlug)) {
        if (!Array.isArray(rows)) continue;
        bySlug[slug] = rows
          .filter((row) => text(row.legacy_id) ?? text(row.id))
          .filter((row) => row.is_hidden !== true)
          .map((row) => {
            const progress = Array.isArray(row.achievement_progress) ? (row.achievement_progress[0] as Record<string, unknown> | undefined) : undefined;
            const image = text(progress?.image_override) ?? text(row.image);
            return {
              id: (text(row.legacy_id) ?? text(row.id))!,
              title: text(row.title) ?? "",
              description: text(row.description),
              image: image && /^https:\/\//.test(image) ? image : null,
              rank: text(progress?.rank_override) ?? text(row.rank),
              isCustom: row.is_custom === true,
              completed: progress?.status === "completed",
              source: text(row.source),
              externalId: text(row.external_id),
              isOnline: row.is_online === true,
              isSecret: row.is_secret === true,
              isMissable: row.is_missable === true,
            };
          })
          .filter((a) => a.title);
      }
      const games: Record<string, SiteGameMeta> = {};
      for (const game of Array.isArray(body.games) ? body.games : []) {
        const slug = text(game.slug);
        if (!slug) continue;
        const journey = (game.firstJourney ?? null) as { status?: unknown; achievementIds?: unknown } | null;
        const journeyIds =
          journey?.status === "completed" && Array.isArray(journey.achievementIds)
            ? journey.achievementIds.map((id) => String(id).trim()).filter(Boolean)
            : [];
        const badge = (game.finalBadge ?? null) as Record<string, unknown> | null;
        const badgeImage = text(badge?.image);
        games[slug] = {
          title: text(game.title) ?? slug,
          journeyIds,
          finalBadge: badge && typeof badge === "object" ? { title: text(badge.title), image: badgeImage && /^https:\/\//.test(badgeImage) ? badgeImage : null } : null,
          achievementVersion: game.achievementVersion === "unofficial" ? "unofficial" : "official",
          status: normalizeGameStatus(game.status),
          backlogOrder: typeof game.backlogOrder === "number" && Number.isFinite(game.backlogOrder) ? game.backlogOrder : null,
          journeyStatus:
            journey?.status === "not_started" || journey?.status === "in_progress" || journey?.status === "completed" ? journey.status : null,
        };
      }
      this.snapshot = { fetchedAt: Date.now(), bySlug, games };
      this.state.set("siteAchievements", this.snapshot);
      return true;
    } catch (error) {
      this.log.warn("Não foi possível atualizar as conquistas do site; usando a cópia local", { error: (error as Error).message });
      return false;
    }
  }

  /** Jogo publicado no catálogo (null = fora do catálogo ou cópia antiga sem dados de jogos). */
  game(slug: string): SiteGameMeta | null {
    const game = this.snapshot.games?.[slug];
    return game ? { ...game, achievementVersion: this.version(slug) } : null;
  }

  forGame(slug: string): SiteAchievement[] {
    return this.snapshot.bySlug[slug] ?? [];
  }

  /** Conquista do jogo vinculada a um identificador oficial (ex.: nome da API da Steam). */
  byExternal(slug: string, externalId: string, source = "steam") {
    return this.forGame(slug).find((a) => a.externalId === externalId && (a.source ?? "steam") === source) ?? null;
  }

  byId(slug: string, id: string) {
    return this.forGame(slug).find((a) => a.id === id) ?? null;
  }

  customByTitle(slug: string, title: string) {
    const target = normalizeTitle(title);
    const matches = this.forGame(slug).filter((a) => a.isCustom && normalizeTitle(a.title) === target);
    return matches.length === 1 ? matches[0] : null;
  }
}
