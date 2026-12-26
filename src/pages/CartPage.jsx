// src/pages/CartPage.jsx
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from "@/components/ui/button";
import { ChevronLeft, ShoppingCart, PlusCircle, MinusCircle, Trash2, Loader2, MapPin, ChevronDown, LocateFixed, X, Lock } from "lucide-react";
import { useCart, chaveDaLinha } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import CheckoutRapido from '../components/CheckoutRapido';
import { createPaymentPreference, calculateDeliveryFee } from '../services/orderService';
import { useToast } from '../context/ToastContext.jsx';
import { useConfirm } from '../components/ConfirmProvider.jsx';
import ClientService from '../services/clientService';
import AddressService, { formatAddress } from '../services/addressService';
import { PaymentMethodSelector } from '../components/PaymentMethodSelector';
import CardPaymentModal from '../components/CardPaymentModal';
import PixPaymentModal from '../components/PixPaymentModal';
import { obterCoordenadas, PRECISAO_DUVIDOSA, qualidade } from '../utils/localizacao';
import { lerLocal, salvarLocal } from '../utils/localCliente';
import { CLIENT_API_URL, createAuthHeaders } from '../services/api';
import { PENDING_COUPON_KEY } from '../components/StoreCoupons';
import { brl } from '../utils/dinheiro';
import { iniciais, corDoNome } from '../utils/inicial';
import { mensagemDeErro } from '../utils/mensagemDeErro.js';
import ContagemRelampago from '../components/ContagemRelampago';

const MP_PUBLIC_KEY = import.meta.env.VITE_MERCADOPAGO_PUBLIC_KEY;

export function CartPage() {
  const { cartItems, addItemToCart, removeItemFromCart, clearCart, subTotal } = useCart();
  const temItemRestrito = useMemo(
    () => cartItems.some(i => i?.age_restricted), [cartItems]);
  const { isAuthenticated, user, refreshUser, entrarComSessao } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const confirm = useConfirm();

  const [isProcessingOrder, setIsProcessingOrder] = useState(false);
  /* ── ITEM PARA MAIORES DE 18 ───────────────────────────────────────────
     A marca vem do catálogo (menu_items.age_restricted) e viaja no item do
     carrinho. Aqui ela só decide se a declaração aparece — quem congela a
     restrição no pedido é o servidor, lendo o catálogo de novo. Se isto
     aqui fosse a fonte da verdade, bastaria mexer no payload pra sumir com
     o aviso e com a instrução ao entregador. */
  const [maioridadeOk, setMaioridadeOk] = useState(false);
  /* Checkout rápido: só aparece quando a pessoa clica em finalizar sem ter
     conta. Mostrar o formulário antes disso encheria a tela de campos pra
     quem ainda está decidindo se pede. */
  const [pedindoDados, setPedindoDados] = useState(false);
  const [deliveryFee, setDeliveryFee] = useState(null);
  const [isCalculatingFee, setIsCalculatingFee] = useState(false);
  const [feeError, setFeeError] = useState(null);
  // Quem pode levar ESTE peso. Vem junto do frete (mesma chamada, mesmo peso).
  //   capazes = existem cadastrados com veículo suficiente, no raio. Zero aqui
  //             é ESTRUTURAL: esperar não resolve, ninguém vai poder pegar.
  //   online  = quantos desses estão disponíveis agora. Zero aqui é temporário.
  // A diferença separa "não dá" de "pode demorar" — e só a primeira bloqueia.
  const [capazes, setCapazes] = useState(null);
  const [capazesOnline, setCapazesOnline] = useState(null);
  const [deliveryDistance, setDeliveryDistance] = useState(null);
  const [clientProfile, setClientProfile] = useState(null);
  const [restaurantInfo, setRestaurantInfo] = useState(null);
  // RETIRADA NO LOCAL. Só existe se a loja tiver ligado; começa sempre em
  // entrega, porque é o que a pessoa espera de um app de delivery.
  const [retirada, setRetirada] = useState(false);
  // Trava do salto automático pra retirada: só acontece UMA vez. Sem isto, se a
  // pessoa voltasse pra Entrega de propósito, o efeito a jogaria de volta e ela
  // brigaria com a tela sem entender por quê.
  const jaPulouPraRetirada = useRef(false);

  // Endereços salvos
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState(null);
  const [showAddressList, setShowAddressList] = useState(false);
  // Localização atual (GPS): pro cliente pedir de onde está, mesmo sem endereço
  // salvo ali (ex.: está em outra cidade). Quando setada, tem prioridade.
  // Começa com o que a pessoa já informou na página da loja (BarraLocalizacao).
  // É a outra metade do ganho: ela diz onde está UMA vez, antes de escolher, e
  // o carrinho abre com a distância pronta em vez de perguntar de novo.
  //
  // Só herda quando veio do GPS. Endereço salvo tem dono na lista de endereços
  // — entrar por aqui faria a tela cobrar complemento de um endereço que já
  // tem número, e ainda apareceria duplicado.
  const [currentLoc, setCurrentLoc] = useState(() => {
    const l = lerLocal();
    return l && l.origem === 'gps' ? { lat: l.lat, lng: l.lng, address: l.endereco || '' } : null;
  }); // {lat, lng, address}
  // Número e complemento de quem entrega na localização atual. O GPS marca a
  // RUA; a porta quem diz é a pessoa. Sem isso o entregador chega na calçada
  // certa sem saber em qual casa tocar — e entrega que não acontece custa o
  // frete, o tempo dele e o pedido do cliente.
  const [complementoGps, setComplementoGps] = useState('');
  const [locatingNow, setLocatingNow] = useState(false);

  // Payment method state
  const [paymentMethod, setPaymentMethod] = useState('pix');
  const [needsChange, setNeedsChange] = useState(false);
  const [changeFor, setChangeFor] = useState('');

  // Coupon state — se o cliente clicou "Usar" num cupom na página da loja, o
  // código já vem preenchido aqui (ele não precisa decorar nem voltar lá).
  const [couponCode, setCouponCode] = useState(() => {
    try {
      return localStorage.getItem(PENDING_COUPON_KEY) || '';
    } catch {
      return '';
    }
  });
  const [couponData, setCouponData] = useState(null); // {valid, discount_amount, message}
  const [couponLoading, setCouponLoading] = useState(false);
  const [cuponsDisponiveis, setCuponsDisponiveis] = useState([]);

  // Observação do cliente pro pedido (ex: "sem cebola"). Chega no restaurante
  // (modal de detalhes + comanda impressa). O backend já grava em orders.notes.
  const [notes, setNotes] = useState('');

  // Cupom e observações nascem FECHADOS. Ver o comentário no JSX.
  const [mostrarCupom, setMostrarCupom] = useState(false);
  const [mostrarObs, setMostrarObs] = useState(false);

  // CPF pro pagamento online (exigência do PIX). Só entra em cena se o perfil
  // ainda não tem — o backend salva no primeiro uso e nunca mais pergunta.
  const [pedindoCpf, setPedindoCpf] = useState(false);
  const [cpfInput, setCpfInput] = useState('');
  const cpfDigitos = cpfInput.replace(/\D/g, '');
  const cpfSalvo = !!(clientProfile?.cpf || '').replace(/\D/g, '');

  // Cash order confirmation state
  const [cashOrderConfirmed, setCashOrderConfirmed] = useState(false);
  const [confirmedTotal, setConfirmedTotal] = useState(0);
  const [confirmedOrderId, setConfirmedOrderId] = useState(null);

  // Card-in-app (MP Bricks) state
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [pixModal, setPixModal] = useState(null); // {pix, orderId, amount, checkoutLink}
  const [cardPayload, setCardPayload] = useState(null);

  // Provider de pagamento ativo no backend ('mercadopago' | 'asaas').
  // O cartão in-app (MP Bricks) só funciona no MP; com Asaas tudo online vai
  // pelo checkout hospedado (checkout_link), que aceita PIX e cartão.
  const [payProvider, setPayProvider] = useState('mercadopago');

  useEffect(() => {
    fetch(`${CLIENT_API_URL}/api/pagamentos/config`)
      .then((r) => r.json())
      .then((d) => { if (d?.provider) setPayProvider(d.provider); })
      .catch(() => {});
    ClientService.getProfile().then(setClientProfile).catch(() => {});
    AddressService.list()
      .then((list) => {
        setAddresses(list);
        const def = list.find((a) => a.is_default) || list[0];
        if (def) setSelectedAddressId(def.id);
      })
      .catch(() => {});
  }, []);

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId) || null;

  // Coordenadas e endereço de entrega: LOCALIZAÇÃO ATUAL (GPS) tem prioridade;
  // senão, endereço salvo selecionado; senão, endereço principal do perfil.
  // NULL quando não há coordenada, nunca 0. `client_profiles` NÃO tem coluna de
  // latitude/longitude (só `client_addresses`), então o fallback pro perfil era
  // sempre undefined e o valor final virava 0 — que o backend lê como falsy e
  // responde 400 "coordenadas obrigatórias". Com o antigo fallback de R$ 5 isso
  // passava batido; agora vira erro visível, então precisa ser um erro que
  // explica o que fazer.
  const deliveryLat = currentLoc?.lat ?? selectedAddress?.latitude ?? null;
  const deliveryLng = currentLoc?.lng ?? selectedAddress?.longitude ?? null;
  const semCoordenada = deliveryLat == null || deliveryLng == null
    || Number(deliveryLat) === 0 || Number(deliveryLng) === 0;
  // Usando a localização atual, o complemento é OBRIGATÓRIO e entra no
  // endereço que o entregador recebe. Endereço salvo já tem número próprio.

  // ⚠️ O GPS NÃO DEVOLVE NÚMERO DE CASA — e sem número o Waze do entregador cai
  // na coordenada de nível de RUA.
  //
  // Achado no teste de 16/09/2026: o pedido foi gravado como
  //   "Rua Maria Floriani Flores - Ponte Grande - Lages — Casa"
  // enquanto o endereço CADASTRADO da mesma pessoa, na mesma rua, dizia 307.
  // O número existia no banco e se perdia aqui.
  //
  // Se o reverso do GPS caiu na MESMA RUA de um endereço salvo, o número
  // daquele cadastro é quase certamente o certo — a pessoa está em casa. Só
  // empresta quando a rua bate; em rua diferente ela está noutro lugar, e
  // carimbar o número de casa seria mandar o entregador pro endereço errado.
  // ⚠️ SE A PESSOA JÁ DIGITOU O NÚMERO, NÃO EMPRESTA OUTRO.
  //
  // O campo ao lado se chama "Número e complemento" e o exemplo dele é
  // literalmente "Ex: 307, casa dos fundos" — ou seja, o número digitado é o
  // caminho esperado. Sem esta trava o endereço saía com ele DUAS vezes:
  //   "Rua Maria Floriani Flores, 307 - Ponte Grande - Lages — 307, casa dos fundos"
  // E o que a pessoa digita vale mais que o cadastro: ela pode estar na casa
  // do vizinho, no fundo do lote, num número que o cadastro não tem.
  // ⚠️ E a checagem é pelo MESMO número, não por "tem algum número".
  //
  // "apto 42" tem número e NÃO é número de casa — com a regra grosseira, esse
  // pedido perdia o 307 e o entregador ficava sem a porta de novo. Comparar o
  // valor exato pega a duplicata real e deixa apartamento, lote e quadra em paz.
  const complementoJaTemNumero = (numero) => {
    if (!numero) return false;
    return new RegExp(`(?:^|[^0-9])${numero}(?:[^0-9]|$)`).test(complementoGps);
  };

  const numeroDoCadastro = (() => {
    if (!currentLoc?.address) return '';
    const soLetras = (t) => String(t || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '');
    const doGps = soLetras(currentLoc.address);
    if (!doGps) return '';
    const casa = addresses.find((a) => {
      const rua = soLetras(a.street);
      return rua.length > 6 && a.number && doGps.includes(rua);
    });
    if (!casa) return '';
    const numero = String(casa.number).trim();
    // Já digitado no complemento? Então é dele que a pessoa quer — não repete.
    return complementoJaTemNumero(numero) ? '' : numero;
  })();

  // O número entra logo DEPOIS DA RUA, não no fim da string. Grudado no fim
  // sairia "... - Lages, 307", que lê torto e dá ao geocodificador do Waze um
  // número colado na cidade. O reverso vem como "Rua X - Bairro - Cidade",
  // então basta costurar no primeiro pedaço: "Rua X, 307 - Bairro - Cidade".
  // ⚠️ SÓ É OBRIGATÓRIO QUANDO NÃO TEMOS NÚMERO.
  //
  // Era sempre, e a razão era boa: o reverso do GPS dá a rua, não a porta.
  // Mas desde 16/09/2026 o número vem emprestado do endereço salvo quando o
  // GPS cai na mesma rua, e o app do entregador navega pela coordenada do
  // aparelho, que é precisa. Exigir mesmo assim só produz "Casa" digitado por
  // obrigação — foi exatamente o que apareceu no primeiro pedido de teste.
  //
  // Quem NÃO tem endereço salvo naquela rua continua sem número nenhum. Aí a
  // exigência vale: é a única coisa que diz em qual porta tocar.
  const faltaComplemento = !!currentLoc && !numeroDoCadastro
    && complementoGps.trim().length < 2;

  const enderecoGpsComNumero = (() => {
    const base = currentLoc?.address || '';
    if (!numeroDoCadastro || !base) return base;
    const pedacos = base.split(' - ');
    pedacos[0] = `${pedacos[0]}, ${numeroDoCadastro}`;
    return pedacos.join(' - ');
  })();

  const deliveryAddressStr = currentLoc
    ? [enderecoGpsComNumero, complementoGps.trim()].filter(Boolean).join(' — ')
    : (selectedAddress
      ? formatAddress(selectedAddress)
      : (clientProfile?.address || clientProfile?.full_address || ''));

  // Pega a localização atual do aparelho (Capacitor no app, navegador no web) e
  // faz reverse-geocode pra um endereço legível. Vira o destino da entrega.
  const useCurrentLocation = async () => {
    setLocatingNow(true);
    try {
      const coords = await obterCoordenadas();

      // ⚠️ POSIÇÃO IMPRECISA NÃO VIRA ENDEREÇO DE ENTREGA.
      //
      // O navegador informa a margem de erro em metros. Num teste com um
      // Android e um iPhone LADO A LADO, o iPhone devolveu um ponto 600 m rua
      // abaixo — porque caiu no posicionamento por antena. Aceitar isso manda
      // o entregador tocar a campainha errada ("opa, não pedi nada") enquanto
      // o cliente espera a seiscentos metros dali.
      //
      // Endereço errado é PIOR que endereço nenhum: sem endereço a pessoa
      // digita; com endereço errado ela confia e espera.
      const q = qualidade(coords.precisao);
      if (q === 'ruim') {
        addToast('error',
          `Seu aparelho só conseguiu localizar você com ${coords.precisao} m de margem — `
          + 'longe demais pra entregar no lugar certo. Escolha um endereço salvo ou '
          + 'tente de novo perto de uma janela.');
        return;
      }
      // Endereço para o ENTREGADOR ler, não para o banco de dados guardar.
      //
      // Antes vinha o `display_name` cru do Nominatim — "123, Rua X, Bairro,
      // Lages, Região Geográfica Imediata de Lages, Santa Catarina, Região
      // Sul, 88523-480, Brasil". Quem está de moto na chuva não lê isso. E
      // quando o serviço falhava, o entregador recebia literalmente um par de
      // coordenadas como endereço.
      // A geocodificação reversa passa pelo NOSSO backend, não direto no
      // Nominatim. O serviço deles exige User-Agent identificando quem chama
      // — coisa que o navegador não deixa definir num fetch —, então a
      // chamada direta era uso não identificado de um serviço comunitário,
      // sujeito a bloqueio silencioso. No backend também tem cache, e no dia
      // em que virar provedor pago a chave não vai no bundle do app.
      let address = `Minha localização (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
      try {
        const r = await fetch(
          `${CLIENT_API_URL}/api/public/reverse-geocode?lat=${coords.lat}&lng=${coords.lng}`,
        );
        if (r.ok) {
          const j = await r.json();
          if (j?.data?.endereco) address = j.data.endereco;
        }
      } catch { /* sem reverse-geocode -> usa as coords */ }
      setCurrentLoc({ ...coords, address });
      // Guarda também: a viagem é de mão dupla. Quem localizou pelo carrinho
      // e depois volta para a loja (ou abre outra) já encontra o frete pronto.
      salvarLocal({ lat: coords.lat, lng: coords.lng, precisao: coords.precisao,
                    endereco: address || '', origem: 'gps' });
      setShowAddressList(false);
      // Margem entre 50 e 200 m: dá pra usar, mas a pessoa precisa saber que
      // pode ter caído no vizinho — e o complemento já é obrigatório neste
      // fluxo, então ela tem onde corrigir.
      if (q === 'duvidosa') {
        addToast('warning',
          `Localização com ${coords.precisao} m de margem. Confira o número e o `
          + 'complemento antes de finalizar.');
      } else {
        addToast('success', 'Usando sua localização atual para a entrega.');
      }
    } catch (e) {
      addToast('error', e?.message || 'Não foi possível obter sua localização.');
    } finally {
      setLocatingNow(false);
    }
  };

  // Fetch restaurant info to check accepts_cash
  useEffect(() => {
    const restaurantId = cartItems[0]?.restaurant_id;
    if (!restaurantId) return;
    fetch(`${CLIENT_API_URL}/api/restaurants/${restaurantId}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => setRestaurantInfo(data?.data || null))
      .catch(() => {});
  }, [cartItems]);

  useEffect(() => {
    // ⚠️ CANCELAMENTO. Sem isto acontecia o seguinte, e aconteceu de verdade em
    // 06/09/2026: a busca do frete de ENTREGA saía, a tela pulava pra retirada,
    // o ramo da retirada zerava o frete — e aí a resposta atrasada chegava e
    // gravava R$ 7,11 por cima do zero. O cliente via "Retirar no local" e
    // "Total R$ 27,11", cobrando frete de quem ia buscar na loja.
    let vivo = true;
    const fetchDeliveryFee = async () => {
      if (cartItems.length === 0) { if (vivo) setDeliveryFee(0); return; }
      // RETIRADA NO LOCAL: não existe frete a calcular, e não existe endereço a
      // exigir. Sai antes de tudo — inclusive antes da checagem de coordenada,
      // que senão barraria com "escolha um endereço" quem nem vai receber nada.
      if (retirada) {
        setDeliveryFee(0);
        setDeliveryDistance(0);
        setFeeError(null);
        setIsCalculatingFee(false);
        return;
      }
      // Sem coordenada nem adianta chamar: o backend responde 400 e o cliente
      // lê um "erro" genérico sem saber o que fazer. Melhor dizer a ele.
      if (semCoordenada) {
        setFeeError('Escolha um endereço de entrega para calcular o frete.');
        setDeliveryFee(null);
        setDeliveryDistance(0);
        setIsCalculatingFee(false);
        return;
      }
      setIsCalculatingFee(true);
      setFeeError(null);
      try {
        const restaurantId = cartItems[0]?.restaurant_id;
        if (!restaurantId) { setFeeError("ID da loja não encontrado."); setDeliveryFee(null); return; }
        const feeData = await calculateDeliveryFee({
          restaurant_id: restaurantId,
          client_latitude: deliveryLat,
          client_longitude: deliveryLng,
          // Só id e quantidade: o servidor busca o PESO no catálogo. Mandar o
          // peso daqui seria deixar o cliente escolher o próprio frete.
          // Sem isso, pedido de 60kg de ração seria cotado como se coubesse
          // numa moto.
          items: cartItems.map((i) => ({
            menu_item_id: i.id ?? i.menu_item_id,
            quantity: i.quantity ?? 1,
          })),
        });
        // Loja de entrega própria que não alcança este endereço: para aqui.
        // deliveryFee fica null, e o botão de finalizar já é bloqueado por isso.
        // A tela pode ter mudado enquanto a resposta vinha (troca pra retirada,
        // outro endereço, carrinho alterado). Resposta velha não manda em tela
        // nova: daqui pra baixo, nada é aplicado se o efeito já foi substituído.
        if (!vivo) return;
        if (feeData?.error === 'fora_da_area') {
          setFeeError(feeData.message || 'Esta loja não entrega no seu endereço.');
          setDeliveryFee(null);
          setDeliveryDistance(0);
          return;
        }
        // Qualquer coisa que não seja um cálculo bom bloqueia o checkout. Antes
        // o serviço devolvia "sucesso" com R$ 5 fixo em cima de falha, e o
        // pedido fechava com o frete errado sem ninguém perceber.
        if (feeData?.status !== 'success' || !feeData?.data) {
          setFeeError(feeData?.message || 'Não foi possível calcular o frete.');
          setDeliveryFee(null);
          setDeliveryDistance(0);
          return;
        }
        setDeliveryFee(Number(feeData.data.delivery_fee) || 0);
        setDeliveryDistance(Number(feeData.data.delivery_distance_km) || 0);
        // null = loja de entrega própria (não depende de entregador nosso) ou
        // a checagem falhou. Nos dois casos não mostra nada: aviso que a gente
        // não tem certeza é pior que aviso nenhum.
        setCapazes(feeData.data.entregadores_capazes ?? null);
        setCapazesOnline(feeData.data.entregadores_online ?? null);
      } catch {
        if (!vivo) return;
        addToast('error', "Não foi possível calcular o frete.");
        setFeeError("Não foi possível calcular o frete.");
        setDeliveryFee(null);
      } finally {
        if (vivo) setIsCalculatingFee(false);
      }
    };
    fetchDeliveryFee();
    // Ao trocar de opção/endereço, a busca anterior deixa de valer.
    return () => { vivo = false; };
    // `retirada` PRECISA estar aqui: sem ela, trocar entrega↔retirada não
    // recalcularia nada e o cliente ficaria vendo o frete da opção anterior.
  }, [cartItems, addToast, deliveryLat, deliveryLng, semCoordenada, retirada]);

  // SEM ENTREGADOR ONLINE, ENTREGA NÃO É OPÇÃO — é promessa que a gente não
  // cumpre. Quando a loja aceita retirada, a tela já pula pra ela em vez de
  // deixar a pessoa escolher um caminho que vai ser recusado no fim.
  // DUAS FONTES, DE PROPÓSITO. `capazesOnline` só é preenchido pelo cálculo do
  // frete — e esse cálculo nem roda antes de a pessoa ter endereço escolhido.
  // Era por isso que a opção Entrega continuava clicável: sem endereço,
  // capazesOnline ficava null e a trava nunca ligava.
  // A contagem da LOJA (/api/restaurants/:id) chega assim que o carrinho abre,
  // sem depender de endereço nenhum. Loja de entrega própria devolve null aqui,
  // e null não é zero — ela segue com a entrega liberada, como tem que ser.
  const onlineDaLoja = restaurantInfo?.entregadores?.online_agora;
  const entregaIndisponivel = capazesOnline === 0 || onlineDaLoja === 0;
  useEffect(() => {
    if (jaPulouPraRetirada.current) return;
    if (entregaIndisponivel && restaurantInfo?.accepts_pickup && !retirada) {
      jaPulouPraRetirada.current = true;
      setRetirada(true);
    }
  }, [entregaIndisponivel, restaurantInfo, retirada]);

  const safeFee = Number(deliveryFee) || 0;
  const couponDiscount = (couponData?.valid && Number(couponData?.discount_amount) > 0)
    ? Number(couponData.discount_amount)
    : 0;

  // ⚠️ ABERTO = o toque OU já ter conteúdo. Derivar em vez de só usar o
  // estado evita o caso que estraga tudo: cupom aplicado (ou observação
  // digitada) sumindo atrás de um bloco fechado — a pessoa não vê, acha que
  // perdeu, e digita de novo.
  //
  // Ter cupom na mão também abre — mas via `mostrarCupom` (ver o efeito
  // abaixo), não aqui. Se entrasse nesta linha o bloco ficaria IMPOSSÍVEL de
  // fechar enquanto houvesse cupom, e o botão de abrir/fechar viraria um
  // botão que não responde.
  const cupomAberto = mostrarCupom || !!couponData?.valid || !!couponCode.trim();
  const obsAberto = mostrarObs || !!notes.trim();

  const finalTotal = Math.max(0, subTotal + safeFee - couponDiscount);
  // ⚠️ `?? false`, não `?? true`. Se a informação não chegar, o checkout
  // NÃO oferece dinheiro. Errar pro lado de oferecer criaria um pedido em
  // dinheiro numa loja que não aceita — e aí alguém sai com a comida sem
  // ter como receber. Errar pro lado de esconder só tira uma opção de
  // pagamento que o cliente pode escolher de novo recarregando.
  const acceptsCash = restaurantInfo?.accepts_cash ?? false;
  // Só bloqueia quando o backend confirma que está fechado (is_open === false).
  // Se o campo vier ausente, trata como aberto pra não travar o checkout à toa —
  // o servidor tem a trava autoritativa de qualquer forma.
  const restauranteFechado = restaurantInfo?.is_open === false;

  // PEDIDO MÍNIMO DA LOJA. O parceiro digita o valor no painel dele; até
  // 03/12/2026 o número era guardado, devolvido por esta mesma API e ignorado
  // por todo mundo — três lojas tinham mínimo configurado e o checkout passava
  // qualquer carrinho. Vale sobre os PRODUTOS, sem o frete, que é o que entra
  // pra loja. Ausente/0 = sem mínimo, e enquanto `restaurantInfo` não chegou o
  // valor é 0: erra pro lado de deixar passar, igual à trava de loja fechada —
  // o servidor tem a recusa autoritativa de qualquer jeito.
  const pedidoMinimo = Number(restaurantInfo?.minimum_order) || 0;
  const faltaParaMinimo = pedidoMinimo > 0 ? Math.max(0, pedidoMinimo - subTotal) : 0;
  const abaixoDoMinimo = faltaParaMinimo > 0;

  const handlePaymentMethodChange = (method) => {
    setPaymentMethod(method);
    setNeedsChange(false);
    setChangeFor('');
  };

  // Cupons que ESTE cliente pode usar NESTE carrinho, já com o valor de cada um.
  //
  // Entra um cupom por pedido, e antes disto o cliente não tinha como saber
  // nem disso nem do que tinha na mão: o convidado ganhava frete grátis, chegava
  // numa loja em promoção e escolhia às cegas — quando sabia que havia escolha.
  useEffect(() => {
    const restaurantId = cartItems[0]?.restaurant_id;
    // Sem conta não há cupom pessoal nem como saber quem é: pular a chamada
    // evita um 401 inútil a cada mudança do carrinho.
    if (!isAuthenticated || !restaurantId || subTotal <= 0) { setCuponsDisponiveis([]); return; }
    let vivo = true;
    const q = new URLSearchParams({
      restaurant_id: restaurantId,
      subtotal: String(subTotal),
      delivery_fee: String(safeFee),
    });
    fetch(`${CLIENT_API_URL}/api/coupons/disponiveis?${q}`, { headers: createAuthHeaders() })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => { if (vivo) setCuponsDisponiveis(j?.data || []); })
      .catch(() => { if (vivo) setCuponsDisponiveis([]); });
    return () => { vivo = false; };
  }, [cartItems, subTotal, safeFee, isAuthenticated]);

  const applyCoupon = async (codigo) => {
    // typeof string, e não `codigo ?? couponCode`.
    //
    // Isto quebrou em produção (Sentry, 03/09/2026, cliente real num iPhone):
    // o botão "Aplicar" estava ligado como onClick={applyCoupon}, e o React
    // passa o OBJETO DO EVENTO como primeiro argumento. Evento não é null,
    // então o `??` não caía no padrão — e .trim() num evento estoura, com a
    // tela do carrinho junto.
    //
    // O call site foi corrigido, mas a checagem fica: é a única coisa que
    // impede a mesma armadilha de voltar na próxima vez que alguém religar
    // esta função direto num onClick.
    const alvo = (typeof codigo === 'string' ? codigo : couponCode).trim();
    if (!alvo) return;
    if (typeof codigo === 'string' && codigo) setCouponCode(codigo);
    setCouponLoading(true);
    try {
      const res = await fetch(`${CLIENT_API_URL}/api/coupons/validate`, {
        method: 'POST',
        // ⚠️ O TOKEN VAI JUNTO. Esta chamada nasceu sem ele e a rota não tinha
        // como saber QUEM estava pedindo — o que deixava três coisas quebradas
        // de um jeito que não aparecia como erro:
        //
        //   • oferta relâmpago: sem `client_id` o servidor respondia "Entre na
        //     sua conta para usar esta oferta relâmpago" pra quem ESTAVA logado
        //     (13/09/2026, no teste do Diego)
        //   • a reserva do cliente nunca era lida, então o relógio de 5 min não
        //     valia nada aqui
        //   • "você já usou este cupom" só aparecia no fechamento: o preview
        //     contava 0 usos pra todo mundo e dizia que valia
        //
        // O header é opcional na rota de propósito (cupom comum funciona
        // deslogado), e é por isso que a falta dele não dava 401 — só fazia o
        // preview mentir.
        headers: { 'Content-Type': 'application/json', ...createAuthHeaders() },
        // A loja do carrinho vai junto: cupom criado por um parceiro só vale na
        // loja dele. Sem isso o cliente veria "válido" aqui e levaria a recusa
        // só no fechamento do pedido.
        body: JSON.stringify({
          code: alvo,
          order_total: subTotal,
          delivery_fee: safeFee,
          restaurant_id: cartItems[0]?.restaurant_id || null,
          // Oferta relâmpago presa a um item precisa saber O QUE está no
          // carrinho. Só os ids: o PREÇO o servidor busca no banco, porque
          // cupom que confia no preço mandado pelo app é cupom em que o
          // cliente escolhe o próprio desconto.
          //
          // Sem isto aqui, o carrinho diria "cupom inválido" e o fechamento
          // aceitaria — o cliente desistiria antes de descobrir que valia.
          itens: cartItems.map((i) => ({ menu_item_id: i.id ?? i.menu_item_id })),
        }),
      });
      const data = await res.json();
      setCouponData(data);
    } catch (e) {
      setCouponData({ valid: false, message: 'Erro ao validar cupom' });
    } finally {
      setCouponLoading(false);
    }
  };

  // ⚠️ O FURO MAIS CARO DA INDICAÇÃO MORAVA AQUI.
  //
  // O convidado recebe no WhatsApp "é só entrar por este link, que já vem com
  // o cupom", chega no carrinho com o frete grátis dele esperando — e o bloco
  // do cupom estava FECHADO, com o nome genérico "Cupom de desconto". Promessa
  // feita lá fora e desmentida na única tela onde ela precisava valer.
  //
  // Agora, quando há cupom disponível:
  //
  //   • UM cupom e nada aplicado → entra SOZINHO. Não há escolha a fazer, e
  //     deixar o único cupom esperando um toque é cobrar pedágio pra entregar
  //     o que já foi prometido.
  //   • DOIS OU MAIS → o bloco ABRE, mas nenhum é aplicado. A escolha é da
  //     pessoa (é pra isso que a lista mostra quanto cada um economiza);
  //     escolher por ela gastaria o cupom melhor no pedido errado.
  //
  // ⚠️ SÓ UMA VEZ, pela trava do ref. Sem ela, quem aplicasse e depois
  // apagasse o campo veria o cupom voltar sozinho, e quem fechasse o bloco o
  // veria reabrir — o app decidindo contra a pessoa nos dois casos.
  const jaOfereceuCupom = useRef(false);
  useEffect(() => {
    if (jaOfereceuCupom.current) return;
    if (cuponsDisponiveis.length === 0) return;
    if (couponData?.valid || couponCode.trim()) return;
    jaOfereceuCupom.current = true;
    setMostrarCupom(true);
    if (cuponsDisponiveis.length === 1) applyCoupon(cuponsDisponiveis[0].codigo);
    // `applyCoupon` é recriada a cada render e fica fora das dependências de
    // propósito: com ela aqui o efeito rodaria a cada tecla digitada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuponsDisponiveis, couponData, couponCode]);

  const handleFinalizarPedido = async () => {
    // ⚠️ ANTES do ramo de quem não tem conta, de propósito. Se ficasse depois,
    // a pessoa sem conta preencheria nome, telefone e e-mail pra só então
    // descobrir que o carrinho não alcança o mínimo da loja — pedir cadastro
    // e recusar em seguida é o jeito mais rápido de perder o cliente.
    // Diferente do frete, o mínimo não depende de endereço nenhum: dá pra
    // dizer na hora.
    if (abaixoDoMinimo) {
      addToast('warning', `${restaurantInfo?.restaurant_name || 'Esta loja'} atende a partir de ${brl(pedidoMinimo)} em produtos. Faltam ${brl(faltaParaMinimo)}.`);
      return;
    }
    if (!isAuthenticated) {
      // Antes isto mandava pra tela de login, e era ali que a pessoa vinda do
      // link do Instagram desistia — logo depois de a gente ter feito o
      // trabalho de trazê-la até o carrinho cheio.
      // Agora abre três campos aqui mesmo (ver CheckoutRapido): nome, telefone
      // e e-mail, que ela teria que dar de qualquer jeito pra receber comida.
      if (cartItems.length === 0) { addToast('warning', 'Seu carrinho está vazio!'); return; }
      setPedindoDados(true);
      return;
    }
    if (cartItems.length === 0) { addToast('warning', 'Seu carrinho está vazio!'); return; }
    if (restauranteFechado) {
      addToast('warning', 'Esta loja está fechada e não está aceitando pedidos no momento.');
      return;
    }
    const restaurantIds = [...new Set(cartItems.map(item => item.restaurant_id))];
    if (restaurantIds.length > 1) { addToast('warning', 'Apenas uma loja por pedido.'); return; }
    if (deliveryFee === null || isCalculatingFee || feeError) {
      addToast('error', 'Aguarde o cálculo do frete antes de finalizar.'); return;
    }
    // NENHUM entregador com veículo pra esta carga. Deixar pagar aqui seria o
    // pior desfecho: dinheiro presa num pedido que ninguém pode buscar, e a
    // pessoa descobrindo pela demora. Bloqueia só o caso estrutural (capazes
    // === 0); "tem capaz mas ninguém online" é aviso, não trava.
    if (capazes === 0) {
      addToast('error', 'Ainda não temos veículo para uma carga deste peso nesta região.');
      return;
    }
    if (!user?.email || !user?.id) {
      addToast('error', 'Erro: dados do usuário não encontrados. Faça login novamente.'); return;
    }
    if (paymentMethod === 'cash' && needsChange) {
      const changeVal = parseFloat(changeFor);
      if (!changeVal || changeVal <= finalTotal) {
        addToast('warning', `O valor do troco deve ser maior que ${brl(finalTotal)}.`); return;
      }
    }

    // CPF só é exigido no pagamento ONLINE (regra do PIX/cartão). Quem paga em
    // dinheiro nunca vê esse campo — por isso a pergunta fica aqui no checkout
    // e não no cadastro, que é a porta de entrada e não pode ganhar fricção.
    if (paymentMethod !== 'cash' && !cpfSalvo && !cpfDigitos) {
      setPedindoCpf(true);
      return;
    }

    setIsProcessingOrder(true);
    try {
      const restaurantId = restaurantIds[0];
      const itens = [
        ...cartItems.map(item => ({
          title: item.name,
          quantity: item.quantity,
          unit_price: parseFloat(item.price ?? 0),
          menu_item_id: item.id,
          // Só os IDs importam: o servidor busca nome e preço de cada opção no
          // banco e recalcula. Mandar preço daqui seria deixar o cliente
          // escolher quanto paga pelo adicional.
          opcoes: (item.opcoes || []).map((o) => ({ id: o.id, qtd: o.qtd || 1 })),
        })),
        { title: 'Taxa de Entrega', quantity: 1, unit_price: safeFee },
      ];
      const basePayload = {
        client_id: user.id,
        restaurant_id: restaurantId,
        itens,
        total_amount_items: subTotal,
        delivery_fee: safeFee,
        total_amount: finalTotal,
        // RETIRADA: o servidor confere se a loja aceita antes de valer — esta
        // flag é um pedido, não uma ordem (ver _eh_retirada no backend).
        is_pickup: retirada,
        delivery_address: retirada ? '' : deliveryAddressStr,
        client_latitude: deliveryLat,
        client_longitude: deliveryLng,
        // DE ONDE veio essa coordenada. Só o carrinho sabe, e sem mandar junto
        // o app do entregador tem que adivinhar — foi o que estava acontecendo.
        //
        // `currentLoc` é o GPS do aparelho: precisão de metros. O endereço
        // salvo é geocodificado: precisão de RUA (a mesma rua devolve a mesma
        // coordenada para o nº 284 e para o nº 307 — medido).
        //
        // ⚠️ A ordem importa e é a mesma de `deliveryLat`: currentLoc tem
        // precedência lá, então tem que ter aqui. Divergir faria o pedido
        // dizer "gps" carregando coordenada de endereço, ou o contrário —
        // e aí o entregador navegaria pelo pior dos dois achando que é o melhor.
        client_coord_origem: currentLoc ? 'gps' : (selectedAddress ? 'endereco' : null),
        delivery_distance_km: deliveryDistance || 0,
        notes: notes.trim(),
        cliente_email: user.email,
        // Vai só quando o cliente acabou de digitar; o backend guarda no perfil
        // e nas próximas compras nem pergunta.
        ...(cpfDigitos ? { cpf: cpfDigitos } : {}),
        ...(couponData?.valid && couponCode.trim() ? { coupon_code: couponCode.trim() } : {}),
      };

      // Cartão DENTRO do app (sem redirecionar) — só no MP (Bricks). Com outro
      // provider, cartão segue pelo checkout hospedado como o PIX.
      if (['credit', 'debit'].includes(paymentMethod) && MP_PUBLIC_KEY && payProvider === 'mercadopago') {
        setCardPayload(basePayload);
        setCardModalOpen(true);
        setIsProcessingOrder(false);
        return;
      }

      if (paymentMethod === 'cash') {
        const response = await createPaymentPreference({
          ...basePayload,
          payment_method: 'cash',
          change_for: needsChange ? parseFloat(changeFor) || 0 : 0,
        });
        if (response.pedido_id) {
          localStorage.setItem('last_order_id', response.pedido_id);
          clearCart();
          setConfirmedTotal(finalTotal);
          setConfirmedOrderId(response.pedido_id);
          setCashOrderConfirmed(true);
        } else {
          throw new Error("Erro ao criar pedido em dinheiro.");
        }
        return;
      }

      // Online MP flow
      const paymentResponse = await createPaymentPreference({
        ...basePayload,
        payment_method: paymentMethod,
        urls_retorno: {
          sucesso: `${window.location.origin}/pagamento/sucesso`,
          falha: `${window.location.origin}/pagamento/falha`,
          pendente: `${window.location.origin}/pagamento/pendente`,
        },
      });
      // PIX inline: se o backend mandou o QR/copia-e-cola, mostra a tela de PIX
      // DENTRO do app em vez de redirecionar pro checkout do Asaas. O pedido já
      // existe (awaiting_payment); o modal detecta a confirmação e leva pro
      // acompanhamento. checkout_link fica como rede de segurança no próprio modal.
      if (paymentResponse.pix?.payload && paymentResponse.pedido_id) {
        localStorage.setItem('last_order_id', paymentResponse.pedido_id);
        clearCart();
        setPixModal({
          pix: paymentResponse.pix,
          orderId: paymentResponse.pedido_id,
          amount: finalTotal,
          checkoutLink: paymentResponse.checkout_link,
        });
        return;
      }
      if (paymentResponse.checkout_link) {
        if (paymentResponse.pedido_id) {
          localStorage.setItem('last_order_id', paymentResponse.pedido_id);
          // rede de segurança: ao voltar do checkout do Asaas (mesmo sem
          // redirect — típico no PIX), o app leva pra tela do pedido.
          try {
            localStorage.setItem('payment_redirect', JSON.stringify({ id: paymentResponse.pedido_id, ts: Date.now() }));
          } catch {}
        }
        clearCart();
        window.location.href = paymentResponse.checkout_link;
      } else {
        throw new Error("Link de checkout não gerado pelo servidor.");
      }
    } catch (error) {
      // O servidor recusou por falta de veículo pra esta carga. Se ele recusou,
      // é porque o que esta tela sabia estava velho (frete calculado antes de
      // alguém sair, ou JS antigo em memória). Corrige o estado na hora: o
      // bloco vermelho aparece e o botão trava, em vez de a pessoa tentar de
      // novo e levar o mesmo toast.
      if (error.code === 'SEM_ENTREGADOR') setCapazes(0);
      // Frete mudou entre o carrinho e o fechamento: recalcula sozinho, senão
      // ela fica presa num erro que só sai saindo e voltando da tela.
      if (error.code === 'FRETE_DIVERGENTE' && error.data?.delivery_fee_correto != null) {
        setDeliveryFee(Number(error.data.delivery_fee_correto));
      }
      addToast('error', mensagemDeErro(error, 'Erro ao finalizar pedido.'));
    } finally {
      setIsProcessingOrder(false);
    }
  };

  const handleRemoveItem = async (itemId) => {
    if (await confirm({ title: 'Remover item', message: 'Remover este item do carrinho?', confirmText: 'Remover', danger: true })) {
      removeItemFromCart(itemId);
    }
  };

  // ── Cash confirmation screen ───────────────────────────────────────────────
  if (cashOrderConfirmed) {
    return (
      <div className="container mx-auto px-4 py-16 max-w-md text-center">
        <div className="text-7xl mb-6">✅</div>
        <h2 className="text-xl sm:text-2xl font-bold text-gray-800 mb-3">Pedido Confirmado!</h2>
        <div className="bg-yellow-50 border border-yellow-200 rounded-2xl p-4 sm:p-6 mb-6">
          <p className="text-gray-700 mb-2">
            Pague <span className="font-black text-xl sm:text-2xl text-yellow-700">{brl(confirmedTotal)}</span>
          </p>
          <p className="text-gray-600 text-sm">em dinheiro ao entregador na entrega</p>
          {needsChange && changeFor && (
            <p className="text-xs text-gray-500 mt-3">
              O entregador levará troco para {brl(parseFloat(changeFor))}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3">
          {confirmedOrderId && (
            <Button
              className="w-full"
              onClick={() => navigate(`/pedido/${confirmedOrderId}/acompanhar`)}
            >
              Acompanhar Pedido
            </Button>
          )}
          <Button variant="outline" className="w-full" onClick={() => navigate('/')}>
            Voltar ao Início
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex items-center mb-6">
        <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
          <ChevronLeft className="h-6 w-6" />
        </Button>
        <h1 className="text-xl sm:text-3xl font-bold ml-4">Meu Carrinho</h1>
      </div>

      {/* O relógio da oferta acompanha até o fim. É aqui que ele mais importa:
          o cliente está preenchendo endereço e escolhendo pagamento, e é o
          trecho onde o tempo escorre sem ele perceber. */}
      <ContagemRelampago className="-mx-4 mb-4 rounded-none sm:mx-0 sm:rounded-lg" />

      {cartItems.length === 0 ? (
        <div className="text-center py-20">
          <ShoppingCart className="mx-auto h-24 w-24 text-gray-300" />
          <h2 className="mt-6 text-xl font-semibold">Seu carrinho está vazio</h2>
          <p className="mt-2 text-gray-500">Adicione itens para continuar.</p>
          <Button asChild className="mt-6"><Link to="/">Ver lojas</Link></Button>
        </div>
      ) : (
        <div className="bg-white p-4 sm:p-8 rounded-lg shadow-md">
          {/* Cart items */}
          <div className="space-y-6 mb-8">
            {cartItems.map(item => (
              <div key={chaveDaLinha(item)} className="flex items-start gap-3">
                {/* ITEM SEM FOTO NAO USA MAIS A LOGO DA INKSA. Ela e
                    horizontal e caia num quadrado com `object-cover`, entao
                    chegava CORTADA -- e punha a nossa marca no lugar do
                    produto do parceiro, como se o item fosse nosso. Agora e a
                    inicial do item, igual ao cardapio. */}
                {item.image_url ? (
                  <img src={item.image_url} alt={item.name}
                    className="w-16 h-16 sm:w-20 sm:h-20 rounded-md object-cover shrink-0" />
                ) : (
                  <div
                    className="w-16 h-16 sm:w-20 sm:h-20 rounded-md shrink-0 flex items-center justify-center text-xl font-extrabold"
                    style={{ backgroundColor: corDoNome(item.name).fundo, color: corDoNome(item.name).texto }}
                    aria-hidden="true"
                  >
                    {iniciais(item.name)}
                  </div>
                )}
                <div className="flex-grow min-w-0">
                  <h3 className="font-semibold text-sm sm:text-base truncate">{item.name}</h3>
                  {/* As escolhas precisam aparecer AQUI. Sem isso o cliente vê
                      duas linhas iguais do mesmo prato e não entende por que
                      uma custa mais — e não tem como conferir se pediu certo. */}
                  {item.opcoes?.length > 0 && (
                    <p className="text-xs text-gray-500 leading-snug">
                      {item.opcoes.map((o) => (o.qtd > 1 ? `${o.qtd}x ${o.nome}` : o.nome)).join(' · ')}
                    </p>
                  )}
                  {/* Preço unitário só quando ele diz algo novo. Com
                      quantidade 1 esta linha repetia, em cinza, exatamente o
                      mesmo número que já está em negrito no canto direito —
                      "R$ 38,90" duas vezes na mesma linha do carrinho, com
                      cara de defeito. E quantidade 1 é o caso comum. */}
                  {item.quantity > 1 && (
                    <p className="text-sm text-gray-600 tabular-nums">
                      {item.quantity} × {brl(parseFloat(item.price ?? 0))}
                    </p>
                  )}
                  <div className="flex items-center gap-1 mt-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8 min-h-[32px]" onClick={() => removeItemFromCart(chaveDaLinha(item))}>
                      <MinusCircle className="h-4 w-4" />
                    </Button>
                    <span className="font-bold w-6 text-center text-sm">{item.quantity}</span>
                    <Button variant="ghost" size="icon" className="h-8 w-8 min-h-[32px]" onClick={() => addItemToCart(item)}>
                      <PlusCircle className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="font-bold text-sm tabular-nums">
                    {brl(parseFloat(item.price ?? 0) * item.quantity)}
                  </span>
                  <Button variant="ghost" size="icon" className="h-8 w-8 min-h-[32px]"
                    onClick={() => handleRemoveItem(item.id)}>
                    <Trash2 className="h-4 w-4 text-gray-400 hover:text-red-500" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {/* Totals */}
          <div className="border-t pt-6 space-y-2">
            <div className="flex justify-between items-center text-gray-600">
              <span>Subtotal dos produtos</span>
              <span>{brl(subTotal)}</span>
            </div>
            <div className="flex justify-between items-center text-gray-600">
              <span>Frete</span>
              <span>
                {/* Quem não entrou não tem endereço, então não há frete a
                    calcular. Mostrar erro vermelho aqui seria acusar o cliente
                    de um problema que ele não tem — e nenhum valor inventado,
                    porque frete que muda depois de escolhido é o tipo de
                    surpresa que faz a pessoa desistir no checkout. */}
                {/* Na retirada não há frete a mostrar — e escrever "R$ 0,00"
                    deixa a dúvida de se é grátis ou se ainda vai calcular. */}
                {retirada ? (
                  <span className="text-green-700 font-semibold">Grátis (você retira)</span>
                ) : !isAuthenticated ? (
                  <span className="text-sm text-gray-500">calculado ao entrar</span>
                ) : (
                  <>
                    {isCalculatingFee && <Loader2 className="h-4 w-4 animate-spin inline-block" />}
                    {feeError && <span className="text-red-500">{feeError}</span>}
                    {deliveryFee !== null && !isCalculatingFee && !feeError && brl(safeFee)}
                  </>
                )}
              </span>
            </div>
            {/* Distância só existe pra quem vai receber. Na retirada, quem se
                desloca é o cliente — e ele já sabe onde fica a loja. */}
            {!retirada && deliveryDistance > 0 && (
              <div className="flex justify-between items-center text-sm text-gray-500">
                <span>Distância</span>
                <span>{deliveryDistance.toFixed(1)} km</span>
              </div>
            )}

            {capazes === 0 && (
            <div className="mx-1 mb-3 rounded-xl border border-red-200 bg-red-50 p-3">
              <p className="text-sm font-bold text-red-800">
                Não temos veículo para esta carga
              </p>
              <p className="mt-0.5 text-xs text-red-700">
                O peso deste pedido exige um veículo maior do que os disponíveis na
                sua região. Tire alguns itens ou divida em dois pedidos.
              </p>
            </div>
          )}
            {capazes > 0 && capazesOnline === 0 && (
            <div className="mx-1 mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-bold text-amber-800">
                Pode demorar mais que o normal
              </p>
              <p className="mt-0.5 text-xs text-amber-700">
                No momento não há entregador online com veículo para este peso. Você
                pode pedir — assim que alguém entrar, o pedido é enviado.
              </p>
            </div>
          )}

            {/* ── O TOTAL VEM LOGO DEPOIS DAS PARCELAS QUE O FORMAM ────────
                Antes a ordem era subtotal → frete → distância → CUPOM →
                OBSERVAÇÕES → total: duas caixas de digitação no meio da conta.
                Quem confere preço tinha que pular por cima delas. */}
            {couponDiscount > 0 && (
              <div className="flex justify-between items-center text-green-600 text-sm">
                <span>Desconto do cupom</span>
                <span>- {brl(couponDiscount)}</span>
              </div>
            )}

            <div className="flex justify-between items-center text-lg font-bold mt-2">
              <span>Total</span>
              <span>{brl(finalTotal)}</span>
            </div>

            {/* ── Cupom e observações: FECHADOS por padrão ─────────────────
                Os dois viviam abertos, com rótulo e campo, comendo quase um
                terço da primeira tela — para coisas que a maioria dos pedidos
                não usa. Abrem no toque.
                ⚠️ Abrem SOZINHOS quando já têm conteúdo: cupom aplicado ou
                observação digitada não pode sumir atrás de um toque, senão a
                pessoa acha que perdeu. */}
            <div className="border-t pt-3 mt-3 space-y-1">
              <button
                type="button"
                onClick={() => setMostrarCupom((v) => !v)}
                className="w-full flex items-center justify-between py-2 text-left"
              >
                <span className="text-sm font-medium text-gray-700">
                  Cupom de desconto
                  {couponData?.valid ? (
                    <span className="ml-2 text-xs font-bold text-green-700">aplicado</span>
                  ) : cuponsDisponiveis.length > 0 && (
                    /* Quem fechar o bloco continua vendo que tem algo ali. Um
                       rótulo genérico sobre um cupom que a pessoa JÁ TEM é o
                       mesmo que não ter cupom. */
                    <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
                      {cuponsDisponiveis.length === 1
                        ? (cuponsDisponiveis[0].tipo === 'free_delivery'
                            ? 'FRETE GRÁTIS SEU'
                            : 'VOCÊ TEM 1')
                        : `VOCÊ TEM ${cuponsDisponiveis.length}`}
                    </span>
                  )}
                </span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${cupomAberto ? "rotate-180" : ""}`} />
              </button>
              {cupomAberto && (
                /* O título saiu daqui: quem nomeia agora é o botão que abre. */
                <div className="pb-3">

                {/* A ESCOLHA APARECE em vez de ficar escondida. Só um cupom entra
                    por pedido — mostrar os dois lado a lado com quanto cada um
                    economiza transforma um conflito silencioso numa decisão. */}
                {cuponsDisponiveis.length > 0 && (
                  <div className="mb-3 space-y-1.5">
                    {cuponsDisponiveis.map((c, i) => {
                      const escolhido = couponData?.valid && couponCode.trim().toUpperCase() === c.codigo;
                      return (
                        <button
                          key={c.codigo}
                          onClick={() => applyCoupon(c.codigo)}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                            escolhido ? 'border-orange-500 bg-orange-50' : 'border-gray-200 hover:border-orange-300'}`}
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-bold text-gray-800">
                              {c.codigo}
                              {c.meu && <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700">SEU</span>}
                              {/* Só marca o melhor quando há mais de um: com um
                                  cupom só, "melhor" não informa nada. */}
                              {i === 0 && cuponsDisponiveis.length > 1 && (
                                <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-700">MELHOR</span>
                              )}
                            </span>
                            <span className="block truncate text-xs text-gray-500">
                              {c.tipo === 'free_delivery' ? 'Frete grátis' : c.descricao || 'Desconto'}
                            </span>
                          </span>
                          <span className="shrink-0 text-sm font-bold text-green-700">
                            − {brl(Number(c.desconto))}
                          </span>
                        </button>
                      );
                    })}
                    {cuponsDisponiveis.length > 1 && (
                      <p className="pt-0.5 text-xs text-gray-500">
                        Vale <strong>um cupom por pedido</strong>. Os outros continuam
                        valendo até vencer — use no próximo.
                      </p>
                    )}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    value={couponCode}
                    onChange={e => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="Digite o código"
                    className="flex-1 border rounded-lg px-3 py-2 text-base text-sm uppercase"
                  />
                  <button
                    onClick={() => applyCoupon()}
                    disabled={couponLoading}
                    className="bg-orange-500 text-white px-4 rounded-lg min-h-[44px] text-sm font-medium disabled:opacity-50"
                  >
                    {couponLoading ? '...' : 'Aplicar'}
                  </button>
                </div>
                {couponData && (
                  <p className={`text-sm mt-1 ${couponData.valid ? 'text-green-600' : 'text-red-500'}`}>
                    {couponData.valid
                      ? `✓ Desconto de ${brl(Number(couponData.discount_amount))} aplicado!`
                      : couponData.message}
                  </p>
                )}
              </div>
              )}
              <button
                type="button"
                onClick={() => setMostrarObs((v) => !v)}
                className="w-full flex items-center justify-between py-2 text-left border-t"
              >
                <span className="text-sm font-medium text-gray-700">
                  Observações do pedido
                  {notes.trim() && (
                    <span className="ml-2 text-xs font-bold text-orange-700">1</span>
                  )}
                </span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${obsAberto ? "rotate-180" : ""}`} />
              </button>
              {obsAberto && (
                /* Vão pro restaurante (modal + comanda). O título está no botão. */
                <div className="pb-3">
                <textarea
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  maxLength={300}
                  rows={2}
                  placeholder="Ex: sem cebola, ponto da carne, tocar a campainha…"
                  className="w-full border rounded-lg px-3 py-2 text-sm resize-none"
                />
                <p className="text-xs text-gray-400 mt-0.5 text-right">{notes.length}/300</p>
              </div>
              )}
            </div>
          </div>

          {/* Entrega ou retirada. Só aparece quando a loja aceita retirada —
              oferecer uma opção que a loja não faz é prometer o que não temos. */}
          {restaurantInfo?.accepts_pickup && (
            <div className="border-t pt-5 mt-5">
              <p className="text-sm font-semibold text-gray-700 mb-2">Como você quer receber?</p>
              <div className="grid grid-cols-2 gap-2">
                {/* Entrega fica DESABILITADA sem entregador online. Deixar
                    clicável seria deixar a pessoa escolher um caminho que o
                    servidor vai recusar no fim do checkout — e ela só
                    descobriria depois de preencher tudo. */}
                <button
                  type="button"
                  onClick={() => setRetirada(false)}
                  disabled={entregaIndisponivel}
                  aria-disabled={entregaIndisponivel}
                  className={`rounded-xl border-2 px-3 py-3 text-left transition-colors ${
                    entregaIndisponivel
                      ? 'border-gray-200 bg-gray-100 opacity-60 cursor-not-allowed'
                      : (!retirada ? 'border-orange-500 bg-orange-50' : 'border-gray-200 bg-white')}`}
                >
                  <span className={`block text-sm font-bold ${entregaIndisponivel ? 'text-gray-500' : 'text-gray-800'}`}>
                    🛵 Entrega
                  </span>
                  {/* "Sem entregador agora" lia como "esta loja não entrega".
                      Dizer ONLINE deixa claro que a loja está de pé e o que
                      falta é gente na rua — que muda sozinho em minutos. */}
                  {entregaIndisponivel ? (
                    <span className="block text-xs text-red-600 font-semibold mt-0.5">
                      Nenhum entregador online
                    </span>
                  ) : (
                    <span className="block text-xs text-gray-500 mt-0.5">Levamos até você</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setRetirada(true)}
                  className={`rounded-xl border-2 px-3 py-3 text-left transition-colors ${
                    retirada ? 'border-orange-500 bg-orange-50' : 'border-gray-200 bg-white'}`}
                >
                  <span className="block text-sm font-bold text-gray-800">🛍️ Retirar no local</span>
                  <span className="block text-xs text-green-700 font-semibold mt-0.5">Sem taxa de entrega</span>
                </button>
              </div>

              {/* A explicação vive AQUI e não dentro do botão: ali só cabe um
                  rótulo, e duas linhas num card e uma no outro deixariam a
                  dupla torta. Aqui tem largura pra dizer que é temporário E
                  apontar a saída — que é o ponto: sem entregador o pedido não
                  se perde, só muda de caminho. */}
              {entregaIndisponivel && (
                <p className="mt-2 text-xs text-gray-600 leading-relaxed">
                  Nenhum entregador está online agora. Isso costuma mudar em
                  poucos minutos — ou você retira no local e ainda economiza a
                  taxa de entrega.
                </p>
              )}
              {retirada && (
                <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3">
                  <p className="text-xs font-bold text-amber-900 mb-1">Você retira em:</p>
                  <p className="text-sm text-amber-900">
                    {restaurantInfo?.restaurant_name}
                  </p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    {restaurantInfo?.full_address || restaurantInfo?.address || 'Endereço na tela da loja'}
                  </p>
                  {/* SEM dizer quantos dígitos, de propósito. Aqui dizia "código
                      de 6 números" e em 13/09/2026 o código virou 4 — esta tela
                      ficou de fora da troca e passou a mentir pro cliente.
                      Pior: pedido que já estava na rua na hora da troca continua
                      com 6, então nem "4 números" seria verdade pra todo mundo.
                      Número que muda não deve morar no texto. */}
                  <p className="text-xs text-amber-800 mt-2">
                    Ao chegar, mostre o <strong>código</strong> que aparece no
                    acompanhamento do pedido.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* LOJA QUE NÃO ACEITA RETIRADA, E SEM ENTREGADOR ONLINE.
              Este caso não tinha aviso nenhum: o bloco "Como você quer receber?"
              acima só existe quando a loja aceita retirada, então quem cai aqui
              preenchia endereço, escolhia pagamento, clicava em pagar — e só
              então o servidor recusava com "Sem entregadores ativos na sua
              região" (payment.py, _MSG_SEM_ENTREGADOR).
              É exatamente o que o comentário do bloco acima diz que se quis
              evitar; a proteção só tinha sido escrita dentro do ramo da
              retirada. O botão de finalizar também passou a travar. */}
          {/* ⚠ `!restauranteFechado` NAO E DETALHE. Sem ele, loja fechada E
              sem entregador mostrava OS DOIS avisos na mesma tela: este, que
              afirma "esta loja esta aberta", e logo abaixo o de loja fechada.
              Medido no carrinho do Moretti em 26/12/2026 -- os dois juntos,
              um contradizendo o outro, e o cliente sem saber em qual acreditar.
              Com a loja fechada, o aviso que vale e o de fechada: o entregador
              nao e o problema dela agora. */}
          {entregaIndisponivel && !restauranteFechado && !restaurantInfo?.accepts_pickup && (
            <div className="border-t pt-5 mt-5">
              <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                <p className="text-sm font-bold text-red-800">
                  Nenhum entregador online agora
                </p>
                <p className="text-xs text-red-700 mt-1 leading-relaxed">
                  Esta loja está aberta, mas não há entregador em serviço para
                  levar seu pedido — e ela não faz retirada no local. Costuma
                  liberar em poucos minutos: deixe o carrinho montado e tente
                  de novo em instantes.
                </p>
              </div>
            </div>
          )}

          {/* Endereço de entrega — não faz sentido na retirada: ninguém vai
              até você. Esconder evita a pessoa cadastrar endereço à toa e
              evita o "escolha um endereço" travar quem só vai buscar. */}
          {!retirada && (
          <div className="border-t pt-5 mt-5">
            <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-orange-500" /> Endereço de entrega
            </p>
            {/* ⚠️ UM ENDEREÇO DE CADA VEZ NA TELA.
            
                Até 16/09/2026 o cartão do endereço SALVO continuava aparecendo com
                o GPS ligado. No print do Diego os dois mostravam quase o mesmo
                texto ("Rua Maria Floriani Flores - Ponte Grande - Lages"), um em
                cima do outro, e não havia como saber qual valia.
            
                Num checkout, dúvida sobre PARA ONDE VAI é o pior lugar possível pra
                pessoa estar. Quem manda de verdade é o `currentLoc` (ele tem
                precedência em deliveryLat/Lng e em deliveryAddressStr), então a tela
                passa a dizer a mesma coisa que o código faz.
            
                Volta pro endereço salvo pelo X da caixa verde — por isso o botão de
                GPS pode sair junto: manter os dois seria oferecer de novo o que já
                está ligado. */}
            {!currentLoc && (
              <>
              {addresses.length === 0 ? (
                <button
                  onClick={() => navigate('/perfil')}
                  className="w-full text-left border border-dashed border-orange-300 rounded-xl p-3 text-sm text-orange-600 hover:bg-orange-50"
                >
                  + Cadastrar endereço de entrega
                </button>
              ) : (
                <div className="border rounded-xl">
                  <button
                    onClick={() => setShowAddressList((v) => !v)}
                    className="w-full flex items-center justify-between p-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="font-semibold text-sm text-gray-800">{selectedAddress?.label || 'Selecione'}</span>
                      <span className="block text-xs text-gray-500 truncate">{deliveryAddressStr || 'Toque para escolher'}</span>
                    </span>
                    <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showAddressList ? 'rotate-180' : ''}`} />
                  </button>
                  {showAddressList && (
                    <div className="border-t divide-y">
                      {addresses.map((a) => (
                        <button
                          key={a.id}
                          onClick={() => { setSelectedAddressId(a.id); setShowAddressList(false); }}
                          className={`w-full text-left p-3 text-sm hover:bg-gray-50 ${a.id === selectedAddressId ? 'bg-orange-50' : ''}`}
                        >
                          <span className="font-semibold text-gray-800">{a.label}</span>
                          {a.is_default && <span className="ml-2 text-[10px] font-bold text-green-700">PADRÃO</span>}
                          <span className="block text-xs text-gray-500 truncate">{formatAddress(a)}</span>
                        </button>
                      ))}
                      <button onClick={() => navigate('/perfil')} className="w-full text-left p-3 text-sm text-orange-600 hover:bg-orange-50">
                        + Gerenciar endereços
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Usar localização atual (GPS) — pra pedir de onde está, mesmo sem
                  endereço salvo aqui (ex.: está em outra cidade). */}
              <button
                type="button"
                onClick={useCurrentLocation}
                disabled={locatingNow}
                className="mt-2 w-full flex items-center justify-center gap-2 rounded-xl border border-orange-300 bg-orange-50 text-orange-700 text-sm font-semibold py-2.5 hover:bg-orange-100 disabled:opacity-60"
              >
                {locatingNow ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />}
                {locatingNow ? 'Buscando GPS...' : 'Usar minha localização atual'}
              </button>
              </>
            )}
            {currentLoc && (
              <div className="mt-2 flex items-start gap-2 rounded-xl bg-green-50 border border-green-200 p-3">
                <MapPin className="w-4 h-4 text-green-600 mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-green-800">Entregar na minha localização atual</p>
                  <p className="text-xs text-green-700 break-words">{currentLoc.address}</p>
                </div>
                <button
                  type="button"
                  onClick={() => { setCurrentLoc(null); setComplementoGps(''); }}
                  className="text-green-700 hover:text-green-900 shrink-0"
                  aria-label="Voltar a usar endereço salvo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            {/* ⚠️ O TEXTO AQUI MUDA CONFORME O QUE A GENTE JÁ SABE.
                Até 16/09/2026 dizia sempre "o GPS mostra a rua certa, mas não
                diz qual é a sua porta" — e o Diego apontou que isso virou
                mentira: com o número emprestado do cadastro e a navegação pela
                coordenada do aparelho, o Waze leva certo. Aviso que assusta sem
                motivo gasta a confiança que o aviso de verdade vai precisar.
                Tendo número, o campo é AJUDA (referência, prédio, apartamento).
                Sem número, ele continua sendo a única pista da porta. */}
            {currentLoc && (
              <div className="mt-2">
                <label htmlFor="complementoGps" className="block text-xs font-semibold text-gray-700">
                  {numeroDoCadastro ? (
                    <>Complemento <span className="font-normal text-gray-400">(opcional)</span></>
                  ) : (
                    <>Número e complemento <span className="text-red-500">*</span></>
                  )}
                </label>
                <input
                  id="complementoGps"
                  type="text"
                  value={complementoGps}
                  onChange={(e) => setComplementoGps(e.target.value)}
                  maxLength={120}
                  placeholder={numeroDoCadastro
                    ? 'Ex: edifício rosa, ap 402, portão azul'
                    : 'Ex: 307, casa dos fundos, portão azul'}
                  className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
                />
                <p className="mt-1 text-xs text-gray-500">
                  {numeroDoCadastro
                    ? 'Ajude o entregador a chegar mais rápido: prédio, apartamento, cor do portão.'
                    : 'O GPS mostra a rua certa, mas não diz qual é a sua porta.'}
                </p>
                {faltaComplemento && (
                  <p className="mt-1 text-xs font-medium text-red-600">
                    Preencha para o entregador conseguir te achar.
                  </p>
                )}
              </div>
            )}
          </div>
          )}

          {/* Payment method selector */}
          <PaymentMethodSelector
            selected={paymentMethod}
            onChange={handlePaymentMethodChange}
            acceptsCash={acceptsCash}
            total={finalTotal}
            needsChange={needsChange}
            onNeedsChangeToggle={setNeedsChange}
            changeFor={changeFor}
            onChangeForChange={setChangeFor}
          />

          {/* Pedido mínimo da loja. Fica ACIMA do aviso de loja fechada porque
              é o único dos dois que a pessoa resolve agora: falta item no
              carrinho, e o caminho é voltar ao cardápio. */}
          {abaixoDoMinimo && (
            <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-start gap-2">
              <span className="text-lg leading-none">🧺</span>
              <span>
                Esta loja atende pedidos a partir de <strong>{brl(pedidoMinimo)}</strong> em
                produtos (sem o frete). Faltam <strong>{brl(faltaParaMinimo)}</strong> — adicione
                mais um item pra finalizar.
              </span>
            </div>
          )}

          {/* Aviso de restaurante fechado */}
          {restauranteFechado && (
            <div className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center gap-2">
              <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Esta loja está <strong>fechada</strong> agora e não está aceitando pedidos. Você pode montar o carrinho e finalizar quando ela reabrir.</span>
            </div>
          )}

          {/* DECLARAÇÃO DE MAIORIDADE — vem ANTES do botão de propósito.
              Vender bebida alcoólica a menor de 18 é crime (ECA, art. 243), e
              responde tanto a loja quanto a plataforma. O software não tem como
              saber a idade de quem abre a porta; o que ele pode fazer é obrigar
              a declaração antes do pagamento e mandar a instrução pro entregador
              conferir documento na entrega. */}
          {temItemRestrito && (
            <label className="mt-6 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 cursor-pointer">
              <input
                type="checkbox"
                checked={maioridadeOk}
                onChange={(e) => setMaioridadeOk(e.target.checked)}
                className="mt-1 h-5 w-5 accent-amber-600 shrink-0"
              />
              <span className="text-sm text-amber-900">
                <strong>Este pedido tem item proibido para menores de 18 anos.</strong>
                <span className="block mt-1">
                  Declaro ser maior de idade e concordo em <strong>apresentar documento
                  com foto</strong> ao entregador. Sem documento, a entrega não é feita.
                </span>
              </span>
            </label>
          )}

          {/* CHECKOUT RÁPIDO — substitui a tela de login para quem ainda não
              tem conta. Quando termina, a sessão é gravada no mesmo lugar do
              login normal e o fluxo do pedido segue sem sair da página. */}
          {!isAuthenticated && pedindoDados && (
            <CheckoutRapido
              addToast={addToast}
              onPronto={async (dados) => {
                // entrarComSessao e não guardarSessao+refreshUser na mão: o
                // login normal também registra o push, e montar isso aqui
                // deixava o cliente novo sem "pedido aceito"/"saiu p/ entrega".
                await entrarComSessao(dados);
                setPedindoDados(false);
                addToast('success', `Bem-vindo, ${dados?.user?.name || ''}! Agora é só confirmar o endereço.`);
              }}
            />
          )}

          {/* ⚠️ O "LIMPAR CARRINHO" PERDEU PESO, DE PROPÓSITO.
              Era um botão de largura cheia, borda vermelha, encostado no
              "Finalizar Pedido e Pagar" — ação destrutiva com o mesmo peso
              visual da ação principal, e do lado dela. Duas coisas erradas ao
              mesmo tempo: disputa atenção com o que a pessoa veio fazer, e
              convida ao toque errado no dedão.
              Virou texto discreto ABAIXO do botão principal. Continua a um
              toque de quem procura; deixou de competir com quem vai pagar. */}
          <div className="mt-8">
            <Button
              className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={handleFinalizarPedido}
              // Sem conta o frete NUNCA é calculado (não há endereço), e as
              // travas abaixo dependem dele — o botão ficaria morto pra sempre
              // e a pessoa nem chegaria na tela de login. Por isso o anônimo
              // passa direto: o clique dele é "entrar", não "pedir".
              // O mínimo fica FORA do `isAuthenticated`: ele não depende de
              // endereço nem de frete, então vale pra quem ainda não tem conta
              // também — e travar aqui evita mandar a pessoa se cadastrar pra
              // ser recusada na linha seguinte.
              disabled={abaixoDoMinimo || (isAuthenticated && (
                isProcessingOrder || isCalculatingFee || !!feeError
                || deliveryFee === null || restauranteFechado
                // O complemento do endereço só trava quem vai RECEBER. Na
                // retirada não há endereço nenhum, e exigir complemento deixaria
                // o botão morto sem explicação.
                || (!retirada && faltaComplemento)
                // Sem entregador online, ENTREGA não fecha — o servidor recusa
                // (_MSG_SEM_ENTREGADOR). Travar aqui é o mesmo princípio do
                // botão "Entrega" desabilitado: não deixar a pessoa percorrer
                // um caminho que já sabemos que termina em recusa.
                // `!retirada` é essencial: quem escolheu retirar não depende
                // de entregador nenhum e não pode ser travado por isso.
                || (!retirada && entregaIndisponivel)
                || (temItemRestrito && !maioridadeOk)))}
            >
              {abaixoDoMinimo ? (
                // Botão travado precisa DIZER por quê, e aqui dá pra dizer
                // exatamente quanto falta.
                `Faltam ${brl(faltaParaMinimo)} pro mínimo`
              ) : !isAuthenticated ? (
                'Finalizar Pedido'
              ) : isProcessingOrder ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Processando...</>
              ) : restauranteFechado ? (
                'Loja fechada'
              ) : (!retirada && entregaIndisponivel) ? (
                // Botão travado precisa DIZER por quê. Travar sem explicar é
                // pior que deixar clicável: a pessoa fica olhando um botão
                // morto e conclui que o app quebrou.
                'Sem entregador online'
              ) : paymentMethod === 'cash' ? (
                'Confirmar Pedido'
              ) : (
                'Finalizar Pedido e Pagar'
              )}
            </Button>

            <button
              type="button"
              onClick={clearCart}
              disabled={isProcessingOrder}
              className="mt-3 w-full text-center text-xs text-gray-400 hover:text-red-500 disabled:opacity-50"
            >
              Limpar carrinho
            </button>
          </div>
        </div>
      )}

      {/* CPF pro pagamento online. Aparece UMA vez: o backend salva no perfil
          e nas próximas compras nem pergunta. Quem paga em dinheiro nunca vê. */}
      {pedindoCpf && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-bold text-gray-800">Falta só o seu CPF</h3>
            <p className="mt-1 text-sm text-gray-600">
              O banco exige o CPF para gerar o PIX e a cobrança no cartão.
              Pedimos uma vez só.
            </p>
            <input
              type="tel"
              inputMode="numeric"
              autoFocus
              value={cpfInput}
              onChange={(e) => setCpfInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
              placeholder="Somente números"
              className="mt-4 w-full rounded-xl border border-gray-300 px-4 py-3 text-lg tracking-wider focus:border-orange-500 focus:outline-none"
            />
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => { setPedindoCpf(false); setCpfInput(''); }}
                className="flex-1 rounded-xl border border-gray-300 py-3 font-semibold text-gray-700"
              >
                Cancelar
              </button>
              <button
                disabled={cpfDigitos.length !== 11}
                onClick={() => { setPedindoCpf(false); handleFinalizarPedido(); }}
                className="flex-1 rounded-xl bg-orange-500 py-3 font-semibold text-white disabled:opacity-50"
              >
                Continuar
              </button>
            </div>
            <button
              onClick={() => { setPedindoCpf(false); setCpfInput(''); setPaymentMethod('cash'); }}
              className="mt-3 w-full text-sm font-medium text-gray-500 underline"
            >
              Prefiro pagar em dinheiro na entrega
            </button>
          </div>
        </div>
      )}

      <CardPaymentModal
        isOpen={cardModalOpen}
        amount={finalTotal}
        orderPayload={cardPayload || {}}
        onApproved={(orderId, state) => {
          setCardModalOpen(false);
          clearCart();
          if (state === 'pending') {
            addToast('info', 'Pagamento em análise. Avisaremos quando aprovado.');
          } else {
            addToast('success', '✅ Pagamento aprovado!');
          }
          if (orderId) {
            localStorage.setItem('last_order_id', orderId);
            navigate(`/pedido/${orderId}/acompanhar`);
          } else {
            navigate('/');
          }
        }}
        onError={(m) => addToast('error', m || 'Pagamento não concluído.')}
        onClose={() => setCardModalOpen(false)}
      />

      {pixModal && (
        <PixPaymentModal
          pix={pixModal.pix}
          orderId={pixModal.orderId}
          amount={pixModal.amount}
          checkoutLink={pixModal.checkoutLink}
          onPaid={() => {
            addToast('success', '✅ Pagamento confirmado!');
            const id = pixModal.orderId;
            setPixModal(null);
            navigate(`/pedido/${id}/acompanhar`);
          }}
          onClose={() => {
            // Fechou sem pagar: o pedido fica em "Aguardando pagamento" e ele
            // pode retomar por "Meus pedidos".
            setPixModal(null);
            navigate('/meus-pedidos');
          }}
        />
      )}
    </div>
  );
}
