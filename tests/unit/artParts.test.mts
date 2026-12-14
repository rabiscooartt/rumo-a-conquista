import { test } from "node:test";
import assert from "node:assert/strict";
import { artUploadFilename, buildArtNamesList, buildArtParts, buildArtPrompt, nextArtPart, orderDownloadedFiles } from "../../lib/achievements/artParts.ts";

const items = (n: number, withArt: number[] = []) =>
  Array.from({ length: n }, (_, i) => ({ id: `a${i + 1}`, title: `Conquista ${i + 1}`, description: `Faça a coisa ${i + 1}`, hasArt: withArt.includes(i + 1) }));

test("divide em partes de 10 conforme o tamanho do jogo", () => {
  assert.equal(buildArtParts(items(25)).length, 3);
  assert.equal(buildArtParts(items(100)).length, 10);
  assert.equal(buildArtParts(items(7)).length, 1);
  assert.equal(buildArtParts([]).length, 0);
  const parts = buildArtParts(items(25));
  assert.deepEqual(parts.map((p) => [p.index, p.start, p.items.length]), [[1, 1, 10], [2, 11, 10], [3, 21, 5]]);
});

test("a próxima parte é a primeira com conquista sem arte", () => {
  const all1 = Array.from({ length: 10 }, (_, i) => i + 1);
  const parts = buildArtParts(items(25, [...all1, 11]));
  assert.equal(parts[0].done, 10);
  assert.equal(parts[1].done, 1);
  assert.equal(nextArtPart(parts)?.index, 2);
  assert.equal(nextArtPart(buildArtParts(items(3, [1, 2, 3]))), null);
});

test("prompt da parte 1 sem ficha pede a ficha e espera aprovação", () => {
  const parts = buildArtParts(items(25));
  const text = buildArtPrompt({ gameTitle: "Jogo X", platform: "PC", part: parts[0], totalParts: parts.length });
  assert.match(text, /PARTE 1 DE 3/);
  assert.match(text, /FICHA DE ESTILO/);
  assert.match(text, /espere eu responder "aprovado"/);
  assert.match(text, /UMA imagem por resposta/);
  assert.doesNotMatch(text, /"próxima"/);
  assert.match(text, /#1 — Conquista 1 — Faça a coisa 1/);
  assert.match(text, /#10 — Conquista 10/);
  assert.doesNotMatch(text, /#11 —/);
  assert.match(text, /1024 × 1024/);
  assert.match(text, /Sem texto/);
});

test("prompt com ficha aprovada usa a ficha e não pede outra", () => {
  const parts = buildArtParts(items(25));
  const text = buildArtPrompt({ gameTitle: "Jogo X", part: parts[2], totalParts: 3, styleSheet: "Paleta: verde musgo e ocre." });
  assert.match(text, /PARTE 3 DE 3/);
  assert.match(text, /FICHA DE ESTILO APROVADA/);
  assert.match(text, /Paleta: verde musgo e ocre\./);
  assert.doesNotMatch(text, /ANTES DE GERAR — FICHA DE ESTILO/);
  assert.match(text, /#21 — Conquista 21/);
  assert.match(text, /#25 — Conquista 25/);
});

test("imagens na ordem em que foram baixadas", () => {
  const files = [
    { name: "ChatGPT Image b.png", lastModified: 300 },
    { name: "ChatGPT Image a.png", lastModified: 100 },
    { name: "ChatGPT Image (2).png", lastModified: 200 },
    { name: "ChatGPT Image (10).png", lastModified: 200 },
  ];
  assert.deepEqual(orderDownloadedFiles(files).map((f) => f.name), ["ChatGPT Image a.png", "ChatGPT Image (2).png", "ChatGPT Image (10).png", "ChatGPT Image b.png"]);
});

test("nome do arquivo enviado é o título da conquista", () => {
  assert.equal(artUploadFilename("Olá, Novo Mundo!", "ChatGPT Image 12.PNG"), "Olá, Novo Mundo!.png");
  assert.equal(artUploadFilename("A/B: C?", "x.webp"), "A B C.webp");
  assert.equal(artUploadFilename("", "x"), "conquista.png");
});

test("prompt segue o padrão de ícone chapado com fundo liso e sem moldura", () => {
  const parts = buildArtParts(items(3));
  const text = buildArtPrompt({ gameTitle: "Jogo X", part: parts[0], totalParts: 1 });
  assert.match(text, /ÍCONE DE CONQUISTA, não uma ilustração/);
  assert.match(text, /Proibido estilo realista/);
  assert.match(text, /Um símbolo só/);
  assert.match(text, /no máximo 2 cores de destaque/);
  assert.match(text, /moldura, borda, aro, medalhão ou escudo \(a moldura é do site\)/);
  assert.match(text, /proibido usar o brasão, emblema, logotipo ou símbolo oficial do jogo/);
  assert.match(text, /2 cores de destaque \(com código hex\)/);
  assert.match(text, /Dá para reconhecer em 64 px/);
});

test("plano de símbolos vem antes das imagens e espera aprovação", () => {
  const parts = buildArtParts(items(25));
  const withStyle = buildArtPrompt({ gameTitle: "Jogo X", part: parts[0], totalParts: 3, styleSheet: "Paleta: azul." });
  assert.match(withStyle, /PLANO DE SÍMBOLOS \(antes de qualquer imagem\)/);
  assert.match(withStyle, /"#número — nome → símbolo"/);
  assert.match(withStyle, /espere eu responder "aprovado"/);
  assert.match(withStyle, /Não gere imagem antes da aprovação/);
  assert.doesNotMatch(withStyle, /Comece direto pela primeira conquista/);
  assert.ok(withStyle.indexOf("PLANO DE SÍMBOLOS") < withStyle.indexOf("ORDEM DE TRABALHO"));
  const noStyle = buildArtPrompt({ gameTitle: "Jogo X", part: parts[0], totalParts: 3 });
  assert.match(noStyle, /PLANO DE SÍMBOLOS \(antes de qualquer imagem, depois da ficha aprovada\)/);
  assert.ok(noStyle.indexOf("FICHA DE ESTILO") < noStyle.indexOf("PLANO DE SÍMBOLOS"));
});

test("regra de símbolo: do universo do jogo, sem genéricos, um objeto só", () => {
  const text = buildArtPrompt({ gameTitle: "Jogo X", part: buildArtParts(items(3))[0], totalParts: 1 });
  assert.match(text, /sempre do universo do jogo/);
  assert.match(text, /estrela, check, troféu, medalha ou seta/);
  assert.match(text, /Nunca dois objetos cruzados/);
  assert.doesNotMatch(text, /elemento de apoio/);
  assert.match(text, /símbolo é o do plano aprovado/);
});

test("copiar nomes traz só a lista da parte para a revisão", () => {
  const list = [...items(12)];
  list[10] = { ...list[10], description: "" };
  const parts = buildArtParts(list);
  const text = buildArtNamesList({ gameTitle: "Jogo X", part: parts[1], totalParts: parts.length });
  assert.match(text, /^Jogo X — artes das conquistas — parte 2 de 2 \(#11 a #12\)/);
  assert.match(text, /\n#11 — Conquista 11\n/);
  assert.match(text, /\n#12 — Conquista 12 — Faça a coisa 12$/);
  assert.doesNotMatch(text, /#10 —/);
  assert.doesNotMatch(text, /FICHA DE ESTILO|PADRÃO VISUAL/);
});

test("depois do plano, entrega uma mensagem pronta por conquista e cada imagem começa do zero", () => {
  const parts = buildArtParts(items(12));
  const text = buildArtPrompt({ gameTitle: "Jogo X", part: parts[0], totalParts: 2, styleSheet: "Paleta: azul." });
  assert.match(text, /MENSAGENS DE GERAÇÃO \(logo depois do plano aprovado\)/);
  assert.match(text, /UM bloco de código por conquista/);
  assert.match(text, /#<número> — <nome da conquista>\. Crie DO ZERO, sem usar nenhuma imagem anterior como base\. Símbolo: /);
  assert.match(text, /só quando eu colar a mensagem daquela conquista/);
  assert.match(text, /nunca repita o monstro ou o símbolo de outra conquista/);
  assert.ok(text.indexOf("PLANO DE SÍMBOLOS") < text.indexOf("MENSAGENS DE GERAÇÃO"));
});
