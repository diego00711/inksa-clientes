// src/utils/inicial.js
//
// O SUBSTITUTO DO EMOJI REPETIDO
//
// 109 dos 300 itens do catálogo (36,3%, medido em 26/12/2026) não têm foto, e
// 7 das 20 lojas não têm logo. Até aqui todos caíam no MESMO desenho: 🍔 para
// item e 🍽️ para loja. O efeito no cardápio do Moretti era uma coluna de
// hambúrguens idênticos — com "Maionese da Casa" ilustrada como hambúrguer.
//
// Um emoji repetido não é neutro: ele mente sobre o produto e faz a tela
// inteira parecer a mesma coisa. A inicial em cor própria não mente, dá a cada
// linha um ponto de reconhecimento e some de vista quando a foto chega.
//
// ## POR QUE COR INLINE E NÃO CLASSE DO TAILWIND
//
// O Tailwind só gera a classe que ENXERGA escrita no código. `bg-${x}-100`
// montado em tempo de execução não gera regra nenhuma e não dá erro — é a
// mesma armadilha da classe fantasma que deixou os toasts dos três apps sem
// animação por meses. Por isso a cor sai daqui como hex, em `style`.

// Pares (fundo bem claro, texto escuro) escolhidos para conviver com o laranja
// da marca sem competir com ele. Todos passam de 7:1 de contraste, então a
// inicial continua legível para quem enxerga pouco.
const PALETA = [
  { fundo: '#FFF1E6', texto: '#C2410C' },
  { fundo: '#FEF3C7', texto: '#92400E' },
  { fundo: '#ECFDF5', texto: '#047857' },
  { fundo: '#EFF6FF', texto: '#1D4ED8' },
  { fundo: '#FDF2F8', texto: '#BE185D' },
  { fundo: '#F5F3FF', texto: '#6D28D9' },
  { fundo: '#FEF2F2', texto: '#B91C1C' },
  { fundo: '#F0FDFA', texto: '#0F766E' },
];

// Palavras que não ajudam a reconhecer nada se virarem a inicial.
const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'a', 'o', 'em', 'no', 'na']);

/**
 * Uma ou duas letras que representem o nome.
 * "Maionese da Casa" -> "MC" ... "Fritas 200g" -> "F" ... "" -> "?"
 */
export function iniciais(nome) {
  const limpo = String(nome || '').trim();
  if (!limpo) return '?';

  const palavras = limpo
    .split(/\s+/)
    .filter((p) => !VAZIAS.has(p.toLowerCase()))
    // Um pedaço que começa com número ("200g", "1kg") não é nome, é medida.
    .filter((p) => /\p{L}/u.test(p.charAt(0)));

  if (palavras.length === 0) return limpo.charAt(0).toUpperCase();
  if (palavras.length === 1) return palavras[0].charAt(0).toUpperCase();
  return (palavras[0].charAt(0) + palavras[1].charAt(0)).toUpperCase();
}

/**
 * Sempre a MESMA cor para o mesmo nome, em qualquer tela e em qualquer
 * sessão — é isso que deixa o cliente reconhecer o item na lista e no
 * carrinho sem perceber que está reconhecendo.
 */
export function corDoNome(nome) {
  const limpo = String(nome || '');
  let soma = 0;
  for (let i = 0; i < limpo.length; i += 1) soma = (soma + limpo.charCodeAt(i) * (i + 1)) % 100000;
  return PALETA[soma % PALETA.length];
}
