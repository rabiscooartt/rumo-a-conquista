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
  "PADRÃO VISUAL DO RUMO À CONQUISTA (vale para todas as imagens):",
  "1. 1 conquista = 1 imagem = 1 arquivo. PNG quadrado 1:1, 1024 × 1024 px. Nunca juntar conquistas: proibido grade, mosaico, colagem ou sprite sheet.",
  "2. É um ÍCONE DE CONQUISTA, não uma ilustração nem um pôster. Estilo ícone chapado: formas simples, silhueta forte, contorno limpo, sombreamento mínimo (no máximo 2 tons por cor).",
  "3. Proibido estilo realista, pintura digital detalhada, 3D renderizado, texturas de material (metal arranhado, couro, pedra), brilhos mágicos, partículas e efeitos de luz.",
  "4. Um símbolo só: 1 objeto, criatura ou ação, centralizado, ocupando cerca de 60–70% da imagem, com folga de uns 15% até as bordas (o site coloca a moldura por cima). Nunca dois objetos cruzados, combinados ou lado a lado.",
  "4b. O símbolo é sempre do universo do jogo: um monstro, arma, item, lugar ou ação dele. Proibido símbolo genérico: estrela, check, troféu, medalha ou seta.",
  "5. Cores: no máximo 2 cores de destaque da ficha + 1 tom claro ou escuro para contraste. Símbolo claro sobre fundo escuro (ou o contrário), com contraste forte.",
  "6. Fundo: cor sólida ou degradê leve, de borda a borda. Proibido paisagem, cenário, céu, chão, vários planos de profundidade, moldura, borda, aro, medalhão ou escudo (a moldura é do site).",
  "7. Sem texto: nenhuma letra, número, nome ou logotipo.",
  "8. Originalidade: proibido usar o brasão, emblema, logotipo ou símbolo oficial do jogo, mesmo redesenhado ou parcial. Não copiar personagens, poses, ícones oficiais ou artes reconhecíveis; use o significado da conquista e elementos do universo do jogo (armas, criaturas, itens, lugares) desenhados do seu jeito.",
  "9. Coleção coerente: todas seguem a mesma ficha (cores, fundo, contorno), cada uma com seu símbolo. Teste mental: precisa ser reconhecida em 64 px.",
];

const METHOD = [
  "COMO CRIAR CADA UMA:",
  "FASE 1 — SÍMBOLO: a partir do nome e da descrição, escolha UM símbolo do universo do jogo que comunica a conquista à primeira vista (o monstro, a arma, o item, o lugar ou a ação principal). Um objeto só; nada de estrela, check, troféu, medalha ou seta.",
  "FASE 2 — ESTILO: desenhe esse símbolo como ícone chapado, nas cores e no fundo da ficha. A ficha decide cores e acabamento; ela não decide o símbolo.",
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
      ""
    );
  } else {
    lines.push(
      "ANTES DE GERAR — FICHA DE ESTILO:",
      `Estude o visual de ${gameTitle} (interface, ícones e clima) e escreva uma FICHA DE ESTILO curta para a coleção de ícones chapados: 2 cores de destaque (com código hex), cor do fundo (sólida ou degradê leve), tom de contraste, espessura do contorno e que tipo de símbolos do universo do jogo usar. Nada de textura, realismo ou efeitos.`,
      "Entregue a ficha num único bloco de texto copiável, com no máximo 8 linhas, e PARE: espere eu responder \"aprovado\" ou pedir ajustes. Não gere imagem antes disso.",
      "Depois da aprovação, use essa ficha em todas as imagens.",
      ""
    );
  }

  lines.push(
    `PLANO DE SÍMBOLOS (antes de qualquer imagem${style ? "" : ", depois da ficha aprovada"}):`,
    "Liste uma linha por conquista desta parte, no formato \"#número — nome → símbolo\" (um objeto só, do universo do jogo, seguindo a regra 4b).",
    "Entregue o plano e PARE: espere eu responder \"aprovado\". Se eu pedir ajuste em alguma linha, refaça o plano. Não gere imagem antes da aprovação.",
    "",
    "MENSAGENS DE GERAÇÃO (logo depois do plano aprovado):",
    "Não gere imagem nessa resposta. Entregue UM bloco de código por conquista, na ordem, cada um com exatamente este texto, trocando só o que está entre < >:",
    "#<número> — <nome da conquista>. Crie DO ZERO, sem usar nenhuma imagem anterior como base. Símbolo: <símbolo aprovado, descrito em uma frase curta>. Siga só a ficha de estilo.",
    "Eu vou colar essas mensagens uma de cada vez. A cada mensagem colada, gere só a imagem daquela conquista.",
    "",
    ...MATRIX,
    "",
    ...METHOD,
    "",
    "ORDEM DE TRABALHO:",
    "- Em cada resposta, escreva primeiro no texto \"#número — nome da conquista\" e depois gere a imagem dessa conquista.",
    "- Antes de gerar, confira: é ícone chapado (não realista)? O símbolo é o do plano aprovado, do universo do jogo e um objeto só? O fundo é liso e sem moldura? Usa só as cores da ficha? Não usa o brasão ou logo do jogo? Dá para reconhecer em 64 px? Se algo falhar, simplifique.",
    "- Gere só UMA imagem por resposta, e só quando eu colar a mensagem daquela conquista.",
    "- Cada imagem começa do zero: nunca use a imagem anterior como base e nunca repita o monstro ou o símbolo de outra conquista. Siga o símbolo da mensagem colada, mesmo que seja bem diferente do anterior.",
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

/** Lista curta dos nomes da parte, para colar junto com as imagens na revisão. */
export function buildArtNamesList(input: { gameTitle: string; part: ArtPart; totalParts: number }): string {
  const { gameTitle, part, totalParts } = input;
  const end = part.start + part.items.length - 1;
  return [
    `${gameTitle} — artes das conquistas — parte ${part.index} de ${totalParts} (#${part.start} a #${end})`,
    "",
    ...part.items.map((item, offset) => {
      const description = item.description.trim();
      return `#${part.start + offset} — ${item.title}${description ? ` — ${description}` : ""}`;
    }),
  ].join("\n");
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
