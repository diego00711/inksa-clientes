// Local: src/utils/favoritos.js
//
// Fonte única dos favoritos do cliente. A chave e a leitura estavam copiadas
// em HomePage.jsx e em RestaurantCard.jsx, e a tela da loja passou a precisar
// de uma terceira cópia quando loja fechada ganhou clique — três lugares
// escrevendo a mesma chave de localStorage é como ela acaba divergindo num
// dos três.
//
// Mora no navegador de propósito: favoritar não exige conta, e é a única coisa
// útil que dá pra fazer com uma loja fechada. Em aparelho com dados do site
// bloqueados (aba privada, storage negado) a leitura estoura, então toda
// chamada é protegida e o pior caso é "nenhum favorito" — nunca tela branca.
//
// ⚠️ Navegador, APK e WhatsApp são três armazenamentos separados: o favorito
// NÃO acompanha a pessoa de um pro outro.

export const CHAVE_FAVORITOS = 'inksa.favorites';

export function lerFavoritos() {
  try { return new Set(JSON.parse(localStorage.getItem(CHAVE_FAVORITOS) || '[]')); }
  catch { return new Set(); }
}

export function ehFavorito(id) {
  return lerFavoritos().has(id);
}

/** Inverte e grava. Devolve o estado NOVO (true = agora é favorito). */
export function alternarFavorito(id) {
  const favoritos = lerFavoritos();
  const vaiFavoritar = !favoritos.has(id);
  if (vaiFavoritar) favoritos.add(id);
  else favoritos.delete(id);
  try {
    localStorage.setItem(CHAVE_FAVORITOS, JSON.stringify([...favoritos]));
  } catch {
    // Cota cheia ou storage bloqueado. O coração já mudou na tela e volta ao
    // estado real no próximo carregamento — preferível a derrubar a página
    // por causa de um favorito.
  }
  return vaiFavoritar;
}
