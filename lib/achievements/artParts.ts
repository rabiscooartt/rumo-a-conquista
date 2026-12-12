// Artes das conquistas em partes: cada parte é uma conversa nova do ChatGPT,
// com uma imagem por conquista. Funções puras, sem estado de tela.

export const ART_PART_SIZE = 10;

export type ArtItem = { id: string; title: string; description: string; hasArt: boolean };

export type ArtPart = {
  /** Começa em 1. */
  index: number;
  /** Número global da primeira conquista da parte (começa em 1). */
  start: number;
  items: ArtItem[];
  done: number;
};

/** Divide na ordem da lista: a parte de cada conquista não muda conforme você envia as artes. */
export function buildArtParts(items: ArtItem[], size = ART_PART_SIZE): ArtPart[] {
  const parts: ArtPart[] = [];
  for (let i = 0; i < items.length; i += size) {
    const slice = items.slice(i, i + size);
    parts.push({ index: parts.length + 1, start: i + 1, items: slice, done: slice.filter((item) => item.hasArt).length });
  }
  return parts;
}

/** A próxima parte com alguma conquista ainda sem arte. */
export function nextArtPart(parts: ArtPart[]): ArtPart | null {
  return parts.find((part) => part.done < part.items.length) ?? null;
}

const MATRIX = [
  "MATRIZ VISUAL OFICIAL DO RUMO À CONQUISTA (vale para todas as imagens):",
  "1. 1 conquista = 1 imagem = 1 arquivo. PNG quadrado 1:1, 1024 × 1024 px.",
  "2. Nunca juntar conquistas: proibido grade, mosaico, colagem, painel, contact sheet ou sprite sheet.",
  "3. Edge-to-edge: a arte ocupa 100% do canvas e toca as quatro bordas. Sem margem, faixa ou fundo preto em volta.",
  "4. Legibilidade é prioridade absoluta: é um ÍCONE, não um pôster. 1 símbolo central dominante (ocupando cerca de 60–70% da imagem) e no máximo 1 ou 2 elementos de apoio pequenos. Silhueta clara e bom contraste. Precisa ser entendida em 150–200 px.",
  "5. Fundo simples: cor, degradê ou textura leve da paleta. Proibido paisagem, cenário, céu, montanhas, árvores ou vários planos de profundidade atrás do símbolo.",
  "6. Sem texto: nenhuma letra, número, nome ou logotipo dentro da imagem.",
  "7. Originalidade: composição nova. Proibido usar o brasão, emblema, logotipo ou símbolo oficial do jogo, mesmo redesenhado, estilizado ou parcial. Também não copiar personagens, poses, ícones oficiais ou artes reconhecíveis; use só o significado da conquista e o estilo amplo do jogo.",
  "8. Coleção coerente: todas seguem a mesma ficha de estilo (paleta, traço, contorno, textura, fundo e acabamento), mas cada uma com símbolo próprio.",
  "9. Nada de fórmula fixa de vermelho, dourado, metal, medalha, troféu ou 3D se o estilo do jogo não pedir.",
];

const METHOD = [
  "COMO CRIAR CADA UMA:",
  "FASE 1 — BASE: a partir do nome e da descrição, defina o símbolo, objeto ou ação que comunica a conquista à primeira vista.",
  "FASE 2 — ESTILO: aplique por cima a ficha de estilo do jogo. A ficha decide paleta, traço e acabamento; ela não decide o símbolo.",
  "Se a geração for bloqueada, refaça a mesma conquista com um símbolo mais simples e abstrato. Nunca pule nem troque de conquista.",
];

export function buildArtPrompt(input: {
  gameTitle: string;
  platform?: string;
  part: ArtPart;
  totalParts: number;
  styleSheet?: string;
}): string {
  const { gameTitle, platform, part, totalParts } = input;
  const style = input.styleSheet?.trim() ?? "";
  const end = part.start + part.items.length - 1;
  const lines = [
    `RUMO À CONQUISTA — ARTES DAS CONQUISTAS — PARTE ${part.index} DE ${totalParts}`,
    "",
    `Você vai criar as artes das conquistas de ${gameTitle}${platform?.trim() ? ` (${platform.trim()})` : ""} para o site Rumo à Conquista.`,
    `Esta parte tem ${part.items.length} conquistas (#${part.start} a #${end}). Gere UMA imagem por resposta, na ordem da lista.`,
    "",
  ];

  if (style) {
    lines.push(
      "FICHA DE ESTILO APROVADA (siga à risca em todas as imagens desta parte):",
      style,
      "",
      "Comece direto pela primeira conquista da lista.",
      ""
    );
  } else {
    lines.push(
      "ANTES DE GERAR — FICHA DE ESTILO:",
      `Estude o visual de ${gameTitle} (arte do jogo, interface, ícones e clima) e escreva uma FICHA DE ESTILO curta para a coleção: paleta (com tons principais), contraste, traço e contorno, textura, fundo (sempre simples: cor, degradê ou textura, nunca paisagem), iluminação, acabamento e densidade de detalhes.`,
      "Entregue a ficha num único bloco de texto copiável, com no máximo 12 linhas, e PARE: espere eu responder \"aprovado\" ou pedir ajustes. Não gere imagem antes disso.",
      "Depois da aprovação, use essa ficha em todas as imagens.",
      ""
    );
  }

  lines.push(
    ...MATRIX,
    "",
    ...METHOD,
    "",
    "ORDEM DE TRABALHO:",
    "- Em cada resposta, escreva primeiro no texto \"#número — nome da conquista\" e depois gere a imagem dessa conquista.",
    "- Antes de gerar, confira: tem um símbolo só dominando? O fundo é simples? Não usa o brasão ou logo do jogo? Se algo falhar, simplifique.",
    "- Gere só UMA imagem por resposta e espere eu mandar \"próxima\" para seguir para a seguinte.",
    "- Se eu mandar \"refazer\", gere de novo a mesma conquista, mais simples ou como eu pedir.",
    "- Quando terminar a última da lista, escreva \"PARTE CONCLUÍDA\".",
    "",
    "CONQUISTAS DESTA PARTE:"
  );

  part.items.forEach((item, offset) => {
    const description = item.description.trim() || "Sem descrição: use o nome e o universo do jogo.";
    lines.push(`#${part.start + offset} — ${item.title} — ${description}`);
  });

  return lines.join("\n");
}

/** Ordem em que as imagens foram baixadas (e, no empate, pelo nome). */
export function orderDownloadedFiles<T extends { name: string; lastModified: number }>(files: T[]): T[] {
  return [...files].sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name, "pt-BR", { numeric: true }));
}

/** Nome do arquivo enviado: o servidor liga a imagem à conquista pelo título. */
export function artUploadFilename(title: string, originalName: string): string {
  const ext = (originalName.match(/\.(png|jpe?g|webp)$/i)?.[1] ?? "png").toLowerCase();
  const safe = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "conquista";
  return `${safe}.${ext}`;
}
