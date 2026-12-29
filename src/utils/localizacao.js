import { Capacitor } from '@capacitor/core';

/**
 * Pega a posição do aparelho. Uma função só, usada por todo mundo.
 *
 * ── POR QUE DAVA ERRO NO IPHONE MESMO COM A LOCALIZAÇÃO LIGADA ──────────────
 *
 * O código antigo fazia isto, em toda tela que pedia localização:
 *
 *     const { Geolocation } = await import('@capacitor/geolocation');
 *     try { await Geolocation.requestPermissions(); } catch {}
 *     await Geolocation.getCurrentPosition(...)      // e só no catch caía
 *     ...                                            // no navigator.geolocation
 *
 * São TRÊS `await` antes de o navegador ver o pedido de localização. E o
 * Safari do iOS exige que `getCurrentPosition` seja chamado DENTRO do gesto
 * do usuário — o toque no botão. Depois de um import dinâmico (que vai buscar
 * um arquivo na rede) o gesto já expirou: o Safari não mostra o pedido de
 * permissão e recusa a chamada. Do lado de fora isso aparece como "erro" num
 * aparelho onde a localização está claramente ligada, que foi exatamente o
 * relato do Diego em 29/08/2026.
 *
 * No Android não doía porque o WebView do Chrome não é rígido com o gesto.
 *
 * A CORREÇÃO: decidir a plataforma com `Capacitor.isNativePlatform()`, que é
 * SÍNCRONO, e no navegador chamar `navigator.geolocation` sem NENHUM await
 * antes. O gesto chega inteiro.
 *
 * ⚠️ Quem chamar esta função a partir de um clique NÃO pode colocar `await`
 * antes dela. `await fetch(...)` antes de `obterCoordenadas()` recria o mesmo
 * bug, e ele só aparece no iPhone.
 *
 * ── SEGUNDA ARMADILHA DO IOS: PRECISÃO ALTA QUE NUNCA RESPONDE ─────────────
 *
 * Com `enableHighAccuracy: true` dentro de prédio, o iOS espera o GPS de
 * satélite e frequentemente estoura o tempo sem devolver nada — mesmo com o
 * Wi-Fi sabendo perfeitamente onde a pessoa está. Por isso aqui são DUAS
 * tentativas: precisão alta e curta primeiro, depois precisão de rede com
 * prazo maior. Para entregar comida, o ponto do Wi-Fi serve.
 */

const ALTA = { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 };
// Segunda tentativa: posicionamento por rede (Wi-Fi e antena). Responde quase
// sempre, mas erra MUITO — no iPhone, centenas de metros são comuns.
// maximumAge baixo: posição guardada de um minuto atrás pode ser de outro
// bairro se a pessoa estava no carro.
const REDE = { enableHighAccuracy: false, timeout: 20000, maximumAge: 15000 };

// ── MARGEM DE ERRO: O CAMPO QUE EU ESTAVA JOGANDO FORA ─────────────────────
//
// O navegador devolve `coords.accuracy` — o raio, em metros, dentro do qual
// ele acredita que a pessoa está. GPS bom dá 5 a 20 m; Wi-Fi dá 20 a 100 m;
// antena de celular dá de 500 m a vários quilômetros.
//
// Eu ignorava esse número e tratava toda posição como se fosse igual. No teste
// de 29/08/2026 o Diego pôs um Android e um iPhone LADO A LADO: o Android
// acertou, o iPhone devolveu um ponto 600 m rua abaixo. Como endereço de
// entrega, isso manda o entregador tocar a campainha errada — "opa, não pedi
// nada" — enquanto o cliente de verdade espera a seiscentos metros dali.
//
// Endereço errado é PIOR que endereço nenhum: sem endereço a pessoa digita;
// com endereço errado ela confia e espera.
export const PRECISAO_BOA = 50;      // dá pra usar direto
export const PRECISAO_DUVIDOSA = 200; // dá pra usar, mas tem que conferir
                                      // acima disso, não serve pra entrega

function ehIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    // iPad moderno se apresenta como Mac; o toque é o que o denuncia.
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * Navegador embutido de outro aplicativo (link aberto dentro do WhatsApp, do
 * Instagram, do Facebook). Lá a permissão de localização é do APLICATIVO, não
 * do Safari/Chrome — mandar a pessoa mexer no navegador não resolve nada.
 *
 * No iOS o Safari de verdade escreve "Safari/" no fim do User-Agent; o
 * WKWebView embutido não escreve.
 */
function ehNavegadorDeApp() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|GSA\//.test(ua)) return true;
  return ehIOS() && /AppleWebKit/.test(ua) && !/Safari\//.test(ua);
}

/** Mensagem que diz O QUE FAZER, não só o que falhou. */
function mensagemDeErro(code) {
  if (code === 1) {
    // ⚠️ NEGADA NÃO É O MESMO QUE DESLIGADA, e o caminho é outro.
    //
    // 28/12/2026: o Diego recebeu esta mensagem num iPhone, foi em Ajustes →
    // Privacidade e Segurança como ela mandava, e encontrou TUDO LIGADO E
    // VERDE. A mensagem estava certa sobre o interruptor do sistema e errada
    // sobre o problema: quem negou foi o SITE, não o aparelho. São duas
    // camadas, e a de cima estava ligada o tempo todo.
    //
    // A recusa por site não aparece em lugar nenhum dos Ajustes do iPhone —
    // só no próprio Safari, no menu "aA" da barra de endereço. É para lá que
    // a pessoa precisa ir, e é isso que esta mensagem passa a dizer.
    if (ehNavegadorDeApp()) {
      return 'Este link abriu dentro de outro aplicativo, e aí a localização não '
        + 'funciona. Toque no menu (⋯) e escolha "Abrir no navegador" — ou use um '
        + 'endereço salvo.';
    }
    return ehIOS()
      ? 'Este site está sem permissão de localização. No Safari, toque no "aA" '
        + 'ao lado do endereço → Ajustes do Site → Localização → Perguntar. '
        + '(Se já estiver assim, veja também Ajustes → Privacidade e Segurança '
        + '→ Serviços de Localização → Safari.)'
      : 'Este site está sem permissão de localização. Toque no cadeado ao lado '
        + 'do endereço e libere a localização, depois recarregue a página.';
  }
  if (code === 2) return 'Não foi possível obter sua localização. Verifique se o GPS está ligado.';
  if (code === 3) return 'O GPS demorou demais para responder. Tente de novo, de preferência perto de uma janela.';
  return 'Não foi possível obter sua localização.';
}

function pedirAoNavegador(opcoes) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Este aparelho não suporta localização.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        // Em metros. Quem chama decide o que fazer com isso — ver as
        // constantes PRECISAO_* acima.
        precisao: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null,
      }),
      (err) => reject(Object.assign(new Error(mensagemDeErro(err?.code)), { code: err?.code })),
      opcoes,
    );
  });
}

/**
 * @returns {Promise<{lat:number, lng:number}>}
 * @throws {Error} com mensagem pronta pra mostrar na tela.
 */
export async function obterCoordenadas() {
  // NATIVO (APK): o plugin cuida da permissão do sistema operacional.
  if (Capacitor.isNativePlatform()) {
    const { Geolocation } = await import('@capacitor/geolocation');
    try { await Geolocation.requestPermissions(); } catch { /* já concedida */ }
    try {
      const p = await Geolocation.getCurrentPosition(ALTA);
      return { lat: p.coords.latitude, lng: p.coords.longitude,
               precisao: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null };
    } catch {
      const p = await Geolocation.getCurrentPosition(REDE);
      return { lat: p.coords.latitude, lng: p.coords.longitude,
               precisao: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null };
    }
  }

  // NAVEGADOR: sem nenhum await antes daqui — é o que preserva o gesto no iOS.
  try {
    return await pedirAoNavegador(ALTA);
  } catch (e) {
    // Permissão negada não melhora tentando de novo: repetir só gasta o tempo
    // da pessoa e, no iOS, nem mostra o pedido outra vez.
    if (e?.code === 1) throw e;
    return pedirAoNavegador(REDE);
  }
}

/** Rótulo curto do quanto dá pra confiar na posição. */
export function qualidade(precisao) {
  if (precisao == null) return 'desconhecida';
  if (precisao <= PRECISAO_BOA) return 'boa';
  if (precisao <= PRECISAO_DUVIDOSA) return 'duvidosa';
  return 'ruim';
}
