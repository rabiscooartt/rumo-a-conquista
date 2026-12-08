// Lista colada de um guia (ex.: resposta do ChatGPT com as conquistas perdíveis de um jogo).
// O Admin cola o texto; aqui cada linha vira um nome e é procurada entre as conquistas do jogo.
// Nada é marcado sozinho: o resultado volta para o Admin conferir antes de salvar.

export type GuideMatch<T> = {
  /** Linha do guia, já limpa (sem numeração, marcadores e explicação). */
  line: string;
  achievement: T;
  /** exact = mesmo nome; partial = um nome contém o outro (conferir com atenção). */
  kind: "exact" | "partial";
};

export type GuideMatchResult<T> = {
  matches: GuideMatch<T>[];
  /** Linhas que não correspondem a nenhuma conquista do jogo. */
  unmatched: string[];
};

/** Mesma comparação de nomes do editor de conquistas: sem acento, caixa, pontuação nem espaços. */
export function normalizeGuideName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Extrai os nomes de um texto colado. Aceita "1. Nome", "- Nome", "• Nome", "**Nome**",
 * "Nome – explicação", "Nome: explicação" e "Nome (explicação)". Ignora linhas vazias e
 * títulos terminados em ":" (ex.: "Conquistas perdíveis:").
 */
export function parseGuideList(text: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || /:\s*$/.test(line)) continue;
    line = line
      .replace(/^(?:[-*•·▪◦‣>]+|\d+\s*[.)-]|\(\d+\))\s*/, "")
      .replace(/\*\*|__|`/g, "")
      .replace(/^["“”'‘’]+|["“”'‘’]+$/g, "")
      .trim();
    // Corta a explicação depois do nome ("Nome – some se...", "Nome: faça antes...", "Nome (cap. 3)").
    line = line.split(/\s+[–—-]\s+|:\s+|\s+\(/)[0].replace(/["“”'‘’]+$/g, "").trim();
    const key = normalizeGuideName(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(line);
  }
  return names;
}

/**
 * Procura cada nome do guia entre as conquistas. Primeiro o nome exato; depois, se só uma
 * conquista contém o nome do guia (ou está contida nele, com pelo menos 5 letras), ela vira
 * uma sugestão "partial". Nome que bate com mais de uma conquista fica em "unmatched".
 */
export function matchGuideList<T extends { title: string }>(
  names: string[],
  achievements: T[]
): GuideMatchResult<T> {
  const byName = new Map<string, T>();
  for (const achievement of achievements) {
    const key = normalizeGuideName(achievement.title);
    if (key && !byName.has(key)) byName.set(key, achievement);
  }

  const matches: GuideMatch<T>[] = [];
  const unmatched: string[] = [];
  const used = new Set<T>();

  for (const line of names) {
    const key = normalizeGuideName(line);
    const exact = byName.get(key);
    if (exact && !used.has(exact)) {
      used.add(exact);
      matches.push({ line, achievement: exact, kind: "exact" });
      continue;
    }
    if (key.length >= 5) {
      const candidates = achievements.filter((achievement) => {
        if (used.has(achievement)) return false;
        const title = normalizeGuideName(achievement.title);
        return title.length >= 5 && (title.includes(key) || key.includes(title));
      });
      if (candidates.length === 1) {
        used.add(candidates[0]);
        matches.push({ line, achievement: candidates[0], kind: "partial" });
        continue;
      }
    }
    unmatched.push(line);
  }

  return { matches, unmatched };
}
