import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AddressService from '../services/addressService';
import { lerLocal } from '../utils/localCliente';

const LocationContext = createContext();

const AUTH_TOKEN_KEY = 'clientAuthToken';

/**
 * Estratégia de localização (resolve "Entrega a calcular" e a demora):
 *  1. Usa IMEDIATAMENTE o endereço cadastrado (padrão) do cliente — instantâneo,
 *     sem prompt de GPS. Isso já libera o cálculo do frete por distância.
 *  2. Senão, usa a última posição que a pessoa JÁ autorizou (botão do carrinho
 *     ou da barra da loja), guardada em localStorage.
 *  3. Se não houver nenhum dos dois, fica sem localização e a barra da loja
 *     oferece o botão. NÃO marca erro: não há nada de errado em ainda não ter.
 *
 * ── POR QUE ESTE ARQUIVO NÃO PEDE GPS (28/12/2026) ─────────────────────────
 *
 * Aqui havia um `navigator.geolocation.getCurrentPosition` dentro deste
 * useEffect — ou seja, disparado AO ABRIR O SITE, sem ninguém ter tocado em
 * nada. Parecia inofensivo ("tenta em paralelo, se der certo melhora").
 *
 * Não é. O prompt de localização caía na cara da pessoa na entrada, antes de
 * ela ter qualquer motivo para entender o pedido — e muita gente recusa um
 * pedido que chega sem contexto. O navegador GUARDA essa recusa PARA O SITE
 * INTEIRO. Dali em diante, o botão "Usar minha localização atual" do carrinho
 * recebe `code 1` (negada) e NEM MOSTRA o pedido de novo: o navegador já
 * decidiu. No iPhone é pior, porque o Safari do iOS recusa por conta própria
 * um pedido fora do gesto do usuário.
 *
 * O resultado é o relato do Diego em 28/12/2026: o app diz "permissão negada"
 * num iPhone onde os Serviços de Localização estão ligados e verdes. Estavam
 * mesmo — a camada do sistema nunca foi o problema; quem tinha negado era o
 * site, por causa de um pedido que ESTE arquivo fez sozinho.
 *
 * ⚠️ Pedir localização é um tiro só: quem gasta o pedido sem contexto estraga
 * o pedido que vinha depois, com contexto. Só peça dentro de um clique, e só
 * quando a pessoa já sabe para quê — é o que `utils/localizacao.js` faz.
 */
export function LocationProvider({ children }) {
  const [location, setLocation] = useState(null);
  const [source, setSource] = useState(null); // 'address' | 'gps'
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  // null = ainda não sabemos (não perguntamos ou não deu tempo).
  // Quem lê isto para COBRAR endereço precisa saber a diferença entre
  // "não tem" e "ainda não sei" — senão cobra de quem já cadastrou.
  const [temEnderecoSalvo, setTemEnderecoSalvo] = useState(null);

  // Fallback: endereço padrão salvo do cliente
  const loadDefaultAddress = useCallback(async () => {
    // Só tenta se estiver logado (evita 401 desnecessário)
    if (!localStorage.getItem(AUTH_TOKEN_KEY)) return null;
    try {
      const list = await AddressService.list();
      setTemEnderecoSalvo(Array.isArray(list) && list.length > 0);
      if (!Array.isArray(list) || list.length === 0) return null;
      // A API já ordena is_default primeiro
      const def = list.find((a) => a.is_default) || list[0];
      const lat = Number(def?.latitude);
      const lng = Number(def?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { latitude: lat, longitude: lng };
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let settledFromAddress = false;

    // 1) Endereço cadastrado — resposta rápida
    loadDefaultAddress().then((coords) => {
      if (!alive || !coords) return;
      settledFromAddress = true;
      setLocation(coords);
      setSource('address');
      setError(null);
      setLoading(false);
    });

    // 2) Última posição que a pessoa JÁ autorizou, num clique, em outra tela.
    //    Sem prompt nenhum: isto é leitura de localStorage. Ver o comentário
    //    no topo do arquivo para saber por que aqui NÃO se pede GPS.
    const guardado = lerLocal();
    const gLat = Number(guardado?.lat);
    const gLng = Number(guardado?.lng);
    if (Number.isFinite(gLat) && Number.isFinite(gLng)) {
      // O endereço cadastrado vem antes: é o que a pessoa escolheu de
      // propósito. Só preenche se ele ainda não respondeu.
      setTimeout(() => {
        if (!alive || settledFromAddress) return;
        setLocation({ latitude: gLat, longitude: gLng });
        setSource('gps');
        setError(null);
        setLoading(false);
      }, 0);
    }

    // 3) Sem endereço e sem posição guardada: para de carregar e fica quieto.
    //    A barra da loja mostra o botão de localizar, que pede com gesto.
    setTimeout(() => {
      if (alive && !settledFromAddress) setLoading(false);
    }, 1500);

    return () => { alive = false; };
  }, [loadDefaultAddress]);

  // Permite forçar re-carregar (ex: após o cliente salvar um novo endereço)
  const refreshFromAddress = useCallback(async () => {
    const coords = await loadDefaultAddress();
    if (coords) {
      setLocation(coords);
      setSource('address');
      setError(null);
    }
    return coords;
  }, [loadDefaultAddress]);

  const value = { location, source, error, loading, temEnderecoSalvo, refreshFromAddress };

  return (
    <LocationContext.Provider value={value}>
      {children}
    </LocationContext.Provider>
  );
}

export function useLocation() {
  const context = useContext(LocationContext);
  if (!context) {
    throw new Error('useLocation deve ser usado dentro de um LocationProvider');
  }
  return context;
}
