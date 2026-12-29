// Local: src/pages/RestaurantDetailsPage.jsx

import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Star, Loader2, MapPin, Clock, Phone, AlertCircle, Plus, Minus, Flame, Store, Heart } from "lucide-react";
import { useCart, montarItemComOpcoes } from '../context/CartContext';
import RestaurantService from '../services/restaurantService';
import StoreCoupons from '../components/StoreCoupons';
import EscolherOpcoes from '../components/EscolherOpcoes';
import { DescricaoExpandivel } from '../components/DescricaoExpandivel';
import BarraLocalizacao from '../components/BarraLocalizacao';
import FotoAmpliada from '../components/FotoAmpliada';
// ⚠️ Import na MESMA edição do uso — este projeto já teve duas telas
// brancas por símbolo usado sem importar.
import ContagemRelampago from '../components/ContagemRelampago';
import { brl } from '../utils/dinheiro';
import { mensagemDeErro } from '../utils/mensagemDeErro.js';
import { ehFavorito, alternarFavorito } from '../utils/favoritos';
import { iniciais, corDoNome } from '../utils/inicial';

export function RestaurantDetailsPage() {
  const { id } = useParams();
  const { addItemToCart, totalItemsInCart, subTotal } = useCart();

  const [restaurant, setRestaurant] = useState(null);
  const [menuItems, setMenuItems] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [fotoAberta, setFotoAberta] = useState(null); // {url, nome}
  const [ordem, setOrdem] = useState('padrao');
  // Item que o banner de oferta relâmpago mandou abrir (?item=<id>).
  const [searchParams] = useSearchParams();
  const itemDestacado = searchParams.get('item');
  const [ranking, setRanking] = useState({ itens_com_venda: 0, janela_dias: 0 });

  // ─── LOJA FECHADA: DÁ PRA VER, NÃO DÁ PRA PEDIR ─────────────────────
  //
  // Desde 04/12/2026 o cartão de loja fechada na vitrine abre esta tela.
  // Antes não abria, e o motivo era bom: deixar montar carrinho numa loja
  // que não vai receber o pedido é empurrar a pessoa pra uma recusa no
  // checkout. Mas o preço de não abrir era maior — na noite de 03/12 só 1
  // das 11 lojas estava aberta, e as outras 10 não podiam ser nem olhadas.
  //
  // Então a trava veio pra cá, item por item: preço, foto e descrição
  // ficam à vista (é o que a pessoa veio ver) e o que sai é só o caminho
  // de COMPRAR. Mesmo desenho já usado pra loja sem entregador.
  //
  // ⚠️ `=== false`, nunca `!restaurant.is_open`: se o campo não vier, o
  // `!undefined` é true e TODA loja viraria fechada. Foi exatamente assim
  // que o filtro de promoção esvaziou a vitrine inteira uma vez.
  const lojaFechada = restaurant?.is_open === false;

  // Favoritar é a única ação útil numa loja fechada: a pessoa marca e a home
  // avisa quando essa loja abrir. Não promete aviso por push — não existe.
  const [favoritada, setFavoritada] = useState(false);
  useEffect(() => { if (id) setFavoritada(ehFavorito(id)); }, [id]);

  // Disponíveis x esgotados — ver o comentário no contador do cardápio.
  const disponiveis = menuItems.filter((m) => m.available !== false).length;
  const esgotados = menuItems.length - disponiveis;

  // "MAIS PEDIDOS" SÓ APARECE SE HOUVER O QUE RANQUEAR.
  //
  // Loja sem venda na janela mostraria um botão que não muda nada na tela —
  // e controle que não faz nada é pior que controle ausente: a pessoa toca,
  // não vê diferença e conclui que o app está quebrado. O servidor manda
  // quantos itens já venderam justamente para esta decisão.
  const temRanking = (ranking?.itens_com_venda || 0) > 0;

  const ORDENACOES = [
    { id: 'padrao', rotulo: 'Padrão' },
    ...(temRanking ? [{ id: 'mais_pedidos', rotulo: 'Mais pedidos', icone: Flame }] : []),
    { id: 'menor_preco', rotulo: 'Menor preço' },
    { id: 'maior_preco', rotulo: 'Maior preço' },
  ];

  const itensOrdenados = useMemo(() => {
    // 'padrao' devolve EXATAMENTE o que o servidor mandou (categoria,
    // disponível primeiro, nome). Não reordenar nada aqui é o que garante que
    // quem nunca toca no filtro vê o cardápio como sempre viu.
    if (ordem === 'padrao') return menuItems;

    const preco = (x) => Number(x.price ?? 0);
    const comparadores = {
      // `vendas` vem do servidor contando por menu_item_id na janela.
      mais_pedidos: (a, b) => Number(b.vendas ?? 0) - Number(a.vendas ?? 0),
      // Ordena pelo preço VIGENTE, que é o mesmo número escrito na tela.
      // Usar o cheio faria um item de R$ 20 em promoção por R$ 9 aparecer
      // entre os de R$ 20 — a lista pareceria embaralhada. Ver utils/precos.py.
      menor_preco: (a, b) => preco(a) - preco(b),
      maior_preco: (a, b) => preco(b) - preco(a),
    };
    const comparar = comparadores[ordem] || (() => 0);

    return menuItems
      .map((m, i) => ({ m, i }))   // índice guarda a ordem original
      .sort((a, b) => {
        // Esgotado sempre por último, em qualquer ordenação: não faz sentido
        // o "mais pedido" da loja ser algo que ninguém pode comprar agora.
        const ea = a.m.available === false ? 1 : 0;
        const eb = b.m.available === false ? 1 : 0;
        if (ea !== eb) return ea - eb;
        const r = comparar(a.m, b.m);
        // Empate (inclusive todo mundo com 0 venda) mantém a ordem do servidor
        // em vez de embaralhar — sort do JS não garante estabilidade sozinho
        // em todos os motores.
        return r !== 0 ? r : a.i - b.i;
      })
      .map((x) => x.m);
  }, [menuItems, ordem]);

  // Rola até o item da oferta, depois que o cardápio existe na tela.
  //
  // Depende de `menuItems` de propósito: rolar antes de os cards existirem não
  // acha nada, e o cliente ficaria no topo da loja sem entender por que o
  // banner prometeu um lanche específico.
  useEffect(() => {
    if (!itemDestacado || !menuItems.length) return undefined;
    // Um quadro depois: dá tempo do React pintar os cards.
    const t = setTimeout(() => {
      const el = document.getElementById(`item-${itemDestacado}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => clearTimeout(t);
  }, [itemDestacado, menuItems.length]);

  useEffect(() => {
    const fetchDetails = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await RestaurantService.getRestaurantDetails(id);
        setRestaurant(data);
        const items = data.menu_items || data.menuItems || data.items || [];
        setMenuItems(items);
        setRanking(data.ranking || { itens_com_venda: 0, janela_dias: 0 });
      } catch (err) {
        setError(mensagemDeErro(err, 'Não consegui carregar a loja.',
        'Sem conexão. A loja carrega assim que o sinal voltar.'));
      } finally {
        setIsLoading(false);
      }
    };
    
    if (id) {
      fetchDetails();
    }
  }, [id]);

  const handleQuantityChange = (itemId, change) => {
    setQuantities(prev => ({
      ...prev,
      [itemId]: Math.max(0, (prev[itemId] || 0) + change)
    }));
  };

  // Item com grupos de opção abre a tela de escolha antes de cair no carrinho.
  // Descobrir se TEM opção custa uma consulta; fazer isso pra cada item ao
  // desenhar o cardápio seria uma consulta por linha. Então pergunta só quando
  // a pessoa aperta adicionar — e se não houver grupo nenhum, a tela devolve
  // na hora e o item entra direto, sem passo a mais pra quem não usa opções.
  const [itemEscolhendo, setItemEscolhendo] = useState(null);

  const colocarNoCarrinho = (item, quantity, opcoes) => {
    const base = { ...item, restaurant_id: restaurant.id, quantity };
    const comOpcoes = opcoes?.length ? montarItemComOpcoes(base, opcoes) : base;
    for (let i = 0; i < quantity; i++) addItemToCart(comOpcoes);
    setQuantities(prev => ({ ...prev, [item.id]: 0 }));
  };

  const handleAddToCart = (item) => {
    // A tela não oferece o botão com a loja fechada; esta linha é pro caso
    // de algum caminho novo esquecer disso. A barreira de verdade continua
    // sendo o servidor, nos dois caminhos de criação de pedido.
    if (lojaFechada) return;
    const quantity = quantities[item.id] || 1;
    setItemEscolhendo({ item, quantity });
  };

  if (isLoading) {
    return (
      <div className="flex flex-col justify-center items-center h-screen space-y-4">
        <Loader2 className="h-12 w-12 animate-spin text-orange-500" />
        <p className="text-gray-600">Carregando loja...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-20">
        <div className="bg-red-50 p-8 rounded-xl max-w-md mx-auto">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h1 className="text-2xl font-bold mb-4 text-red-800">Erro ao Carregar</h1>
          <p className="text-red-600 mb-6">{error}</p>
          <Link to="/" className="bg-red-500 text-white px-6 py-3 rounded-lg hover:bg-red-600 transition-colors">
            Voltar à página inicial
          </Link>
        </div>
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="text-center py-20">
        <div className="bg-gray-50 p-8 rounded-xl max-w-md mx-auto">
          <h1 className="text-2xl font-bold text-gray-800 mb-4">Loja não encontrada</h1>
          <p className="text-gray-600 mb-6">A loja que você procura não existe ou foi removida.</p>
          <Link to="/" className="bg-orange-500 text-white px-6 py-3 rounded-lg hover:bg-orange-600 transition-colors">
            Voltar à página inicial
          </Link>
        </div>
      </div>
    );
  }

  // SEM QUEM ENTREGUE, NÃO DEIXA MONTAR CARRINHO.
  //
  // O servidor decide (ele conhece a posição da loja, o raio e quem deu sinal
  // de vida) e manda pronto. A tela não recalcula nada — se recalculasse, a
  // regra existiria em dois lugares e um dia divergiriam.
  //
  // Isto é aviso, não a trava: a barreira de verdade está na criação do
  // pedido, nos três caminhos do servidor. Aqui é só para a pessoa não
  // escolher meia dúzia de itens e descobrir no fim.
  const entregadores = restaurant.entregadores || {};
  const semEntregador = entregadores.bloqueado === true;

  const ratingValue = restaurant.rating ?? 0;
  const deliveryFee = restaurant.delivery_fee ?? 0;
  // Loja de entrega PRÓPRIA cobra a taxa fixa dela; loja da plataforma tem
  // frete por distância e peso, que só existe depois do endereço. Mostrar o
  // delivery_fee estático nesse caso era anunciar R$ 1,00 e cobrar R$ 30 no
  // carrinho — o card da lista já tratava isso, esta tela não.
  const entregaDaLoja = (restaurant.delivery_type ?? 'platform') !== 'platform';
  // Loja que cobra POR FAIXA de distância cai no mesmo caso da plataforma: o
  // número do cadastro não é o que o cliente vai pagar, então não se anuncia.
  const fretePorFaixa = restaurant.frete_por_faixa === true;
  const temTaxaPropria = entregaDaLoja && !fretePorFaixa && Number(deliveryFee) > 0;
  const deliveryTime = restaurant.delivery_time;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header com botão voltar */}
      <div className="bg-white shadow-sm sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" asChild className="hover:bg-gray-100">
              <Link to="/">
                <ChevronLeft className="h-6 w-6" />
              </Link>
            </Button>
            <h1 className="text-xl font-bold text-gray-800 truncate">
              {restaurant.restaurant_name}
            </h1>
          </div>
        </div>
      </div>

      {/* O FRETE ANTES DO CARRINHO. Fica no topo, acima do banner, porque
          descobrir a entrega depois de montar o pedido é o jeito mais caro de
          perder alguém — em especial quem chegou pelo link do Instagram e
          ainda não conhece a Inksa. Dispensável de propósito. */}
      <div className="max-w-4xl mx-auto">
        {lojaFechada ? (
          /* NO LUGAR da barra de frete, não acima dela: cotar entrega de uma
             loja que não vai receber o pedido é oferecer o que não existe.
             Mesma decisão já tomada pra loja sem entregador.
             Não diz a que horas abre — a API desta tela não manda horário
             nenhum, e inventar "abre às 18h" é pior que não dizer. */
          <div className="mx-4 mt-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex items-start gap-2.5">
              <Clock className="h-5 w-5 shrink-0 text-gray-400 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-gray-900">Fechada agora</p>
                <p className="mt-1 text-sm text-gray-600">
                  Dá pra ver o cardápio e os preços. Pedir só quando ela abrir.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFavoritada(alternarFavorito(id))}
                    aria-pressed={favoritada}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors ${
                      favoritada
                        ? 'bg-red-50 text-red-600'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${favoritada ? 'fill-red-500 text-red-500' : ''}`} aria-hidden="true" />
                    {favoritada ? 'Nos seus favoritos' : 'Salvar nos favoritos'}
                  </button>
                  <Link
                    to="/"
                    className="inline-flex min-h-[40px] items-center rounded-xl px-3 text-sm font-semibold text-orange-600 hover:bg-orange-50"
                  >
                    Ver lojas abertas
                  </Link>
                </div>
                {favoritada && (
                  <p className="mt-2 text-xs text-gray-500">
                    Ela aparece em “Seus Favoritos”, na home, marcada como aberta
                    assim que abrir.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : semEntregador ? (
          /* Fica NO LUGAR da barra de frete, não acima dela: cotar entrega
             que ninguém pode fazer é oferecer o que não existe, e duas
             mensagens juntas competindo pela atenção não ajudam ninguém. */
          <div className="mx-4 mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-amber-900">
                  {entregadores.titulo || 'Sem entregadores ativos na sua região'}
                </p>
                {entregadores.detalhe && (
                  <p className="text-sm text-amber-800 mt-1">{entregadores.detalhe}</p>
                )}
                <Link to="/" className="mt-2 inline-block text-sm font-semibold text-amber-900 underline">
                  Ver outras lojas
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <BarraLocalizacao
            restaurantId={restaurant.id ?? id}
            deliveryType={restaurant.delivery_type ?? 'platform'}
          />
        )}
        {/* Grudada no topo: o cliente rola o cardápio inteiro procurando o
            item, e um relógio que sai de vista deixa de ser relógio. */}
        <ContagemRelampago className="sticky top-0 z-30 -mx-4 mt-2" />
      </div>

      <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Banner do Restaurante */}
        <div className="bg-white rounded-2xl overflow-hidden shadow-sm">
          <div className="relative h-44 sm:h-64 overflow-hidden">
            {restaurant.logo_url ? (
              /* FUNDO BORRADO + ARTE INTEIRA, em vez de object-cover.
                 O que o parceiro sobe aqui quase nunca é um banner largo: é a
                 arte QUADRADA do Instagram dele. Num quadro de 375×176 o
                 object-cover cortava a metade de cima e a de baixo — na Me
                 Mimei sobrava o meio do bolo e o @ dela aparecia fatiado ao
                 meio na borda inferior.
                 Agora a mesma imagem preenche o fundo borrada e ampliada, e a
                 arte aparece INTEIRA por cima, centrada. Funciona dos dois
                 jeitos: arte quadrada ganha laterais borradas da própria cor
                 dela, e banner largo de verdade continua preenchendo tudo. */
              <>
                <img
                  src={restaurant.logo_url}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover scale-125 blur-xl"
                />
                <img
                  src={restaurant.logo_url}
                  alt={restaurant.restaurant_name}
                  className="relative mx-auto h-full w-auto max-w-full object-contain"
                />
              </>
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-orange-400 to-orange-600 flex items-center justify-center">
                <span className="text-6xl select-none" aria-hidden>🍽️</span>
              </div>
            )}
            {/* Escurecido do banner. Era from-black/60 via-transparent: com o
                `via` no meio, o preto sumia na metade da altura e sobrava
                pouco embaixo, bem onde mora o nome em BRANCO. Numa foto clara
                e cheia de texto — que é o caso comum, porque o parceiro sobe
                a arte do Instagram dele — o nome ficava ilegível por cima do
                texto da própria foto. Visto na Me Mimei em 04/12/2026.
                Agora o preto só desaparece no topo: embaixo é sólido o
                bastante pra garantir leitura sobre qualquer imagem. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
            <div className="absolute bottom-3 left-4 right-4 text-white">
              <h2 className="text-lg sm:text-2xl font-bold mb-1 truncate">{restaurant.restaurant_name}</h2>
              <div className="flex items-center gap-4 text-sm">
                {restaurant.category && (
                  <span className="bg-white/20 backdrop-blur-sm px-3 py-1 rounded-full">
                    {restaurant.category}
                  </span>
                )}
                {/* A nota é o atalho pras avaliações: toca aqui e abre a página
                    cheia. Antes o bloco de avaliações ficava no meio da página
                    e poluía o cardápio. */}
                <Link
                  to={`/restaurantes/${id}/avaliacoes`}
                  className="flex items-center gap-1 bg-white/20 backdrop-blur-sm px-3 py-1 rounded-full hover:bg-white/30 transition-colors"
                  aria-label="Ver avaliações da loja"
                >
                  <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                  {/* Loja sem nenhuma avaliação mostrava "0.0" com a estrela
                      amarela do lado — que lê como loja PÉSSIMA, não como
                      loja nova. Toda loja que entra no Inksa começa assim, e
                      a vitrine já marca essas como "Novo"; aqui também. */}
                  <span className="font-medium">
                    {Number(ratingValue) > 0 ? parseFloat(ratingValue).toFixed(1) : 'Novo'}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 opacity-80" />
                </Link>
              </div>
            </div>
          </div>

          {/* Informações do Restaurante */}
          <div className="p-4 sm:p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {restaurant.distance_km ? (
                <div className="flex items-center gap-2 text-gray-600">
                  <MapPin className="w-5 h-5 text-orange-500" />
                  <span className="text-sm">{restaurant.distance_km} km</span>
                </div>
              ) : null}
              
              {deliveryTime && (
                <div className="flex items-center gap-2 text-gray-600">
                  <Clock className="w-5 h-5 text-orange-500" />
                  <span className="text-sm">{deliveryTime}</span>
                </div>
              )}
              
              {/* Mesma informação do card da vitrine, no lugar onde o cliente
                  decide: além de QUANTO custa a entrega, QUEM vai fazê-la.
                  Numa loja de entrega própria não há entregador da Inksa no
                  caminho — logo não há rastreio no mapa nem código de retirada,
                  e é a loja que fecha o pedido. */}
              <div className="flex items-center gap-2 text-gray-600">
                {entregaDaLoja && <Store className="w-5 h-5 text-orange-500" />}
                <span className="text-sm font-medium">
                  {temTaxaPropria ? (
                    `Entrega: ${brl(parseFloat(deliveryFee))}`
                  ) : fretePorFaixa ? (
                    'Entrega a calcular'
                  ) : entregaDaLoja ? (
                    'Entrega'
                  ) : (
                    <span className="font-medium">Frete calculado no seu endereço</span>
                  )}
                  {entregaDaLoja && (
                    <span className="font-normal text-gray-500"> · feita pela loja</span>
                  )}
                </span>
              </div>
            </div>

            {restaurant.description && (
              <div className="pt-4 border-t border-gray-100">
                <p className="text-gray-700 leading-relaxed">{restaurant.description}</p>
              </div>
            )}
          </div>
        </div>

        {/* Cupons da loja — antes do cardápio, pra decidir o pedido já sabendo
            que tem desconto. */}
        <StoreCoupons coupons={restaurant.coupons} />

        {/* Cardápio */}
        <div className="bg-white rounded-2xl shadow-sm p-4 sm:p-6">
          <h2 className="text-xl sm:text-2xl font-bold mb-4 sm:mb-6 text-gray-800 flex items-center gap-2">
            🍽️ Cardápio
            {/* Conta só o que dá pra comprar, e diz quantos estão esgotados
                em vez de escondê-los na soma. Com o esgotado visível, um
                "(12 itens)" que inclui 5 indisponíveis promete mais do que a
                loja entrega. */}
            <span className="text-sm font-normal text-gray-500">
              ({disponiveis} {disponiveis === 1 ? 'item' : 'itens'}
              {esgotados > 0 ? ` · ${esgotados} esgotado${esgotados > 1 ? 's' : ''}` : ''})
            </span>
          </h2>

          {/* ORDENAÇÃO — só aparece com cardápio suficiente para valer a pena.
              Abaixo de 4 itens a lista inteira cabe na tela e o filtro seria
              enfeite ocupando altura útil no celular. */}
          {menuItems.length >= 4 && (
            <div
              role="group"
              aria-label="Ordenar o cardápio"
              className="flex gap-2 overflow-x-auto scrollbar-hide pb-3 mb-2 -mx-1 px-1"
            >
              {ORDENACOES.map(({ id, rotulo, icone: Icone }) => {
                const ativo = ordem === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setOrdem(id)}
                    aria-pressed={ativo}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium border transition-colors min-h-[36px] ${
                      ativo
                        ? 'bg-orange-500 border-orange-500 text-white'
                        : 'bg-white border-gray-200 text-gray-700 hover:border-orange-300'
                    }`}
                  >
                    {Icone && <Icone className="h-4 w-4" aria-hidden="true" />}
                    {rotulo}
                  </button>
                );
              })}
            </div>
          )}

          {menuItems.length > 0 ? (
            <div className="grid grid-cols-1 gap-4">
              {itensOrdenados.map(item => {
                const quantity = quantities[item.id] || 0;
                // ESGOTADO APARECE, APAGADO. Antes o servidor nem mandava o
                // item: sumia do cardápio, e junto sumia a informação de que a
                // loja TEM aquilo. `available` vem como false; só o texto e o
                // preço continuam legíveis, o resto perde cor e o botão sai.
                const esgotado = item.available === false;
                return (
                  <div
                    key={item.id}
                    // Âncora da oferta relâmpago: o banner manda pra cá com
                    // ?item=<id> e a página rola até este card.
                    id={`item-${item.id}`}
                    aria-disabled={esgotado || undefined}
                    className={`relative border rounded-xl p-3 sm:p-4 transition-shadow ${
                      esgotado
                        ? 'border-gray-150 bg-gray-50/60'
                        : 'border-gray-200 hover:shadow-sm'
                    } ${itemDestacado === item.id ? 'ring-2 ring-orange-500 ring-offset-2' : ''}`}
                  >
                    {itemDestacado === item.id && (
                      <span className="absolute -top-2 left-3 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-extrabold uppercase text-white shadow">
                        ⚡ sua oferta
                      </span>
                    )}
                    <div className={`flex gap-3 ${esgotado ? 'opacity-55' : ''}`}>
                      {item.image_url ? (
                        /* A miniatura abre a foto grande. É botão e não uma
                           <img> com onClick: assim funciona no teclado e o
                           leitor de tela anuncia que dá pra tocar. O aria-label
                           diz o que acontece, não o que é. */
                        <button
                          type="button"
                          onClick={() => setFotoAberta({ url: item.image_url, nome: item.name })}
                          aria-label={`Ver a foto de ${item.name} em tamanho maior`}
                          /* self-start: sem isto o <button> estica pra altura
                             inteira do card (250px num card de 276) e o Chrome
                             CENTRALIZA a imagem de 80px dentro dele. A foto
                             flutuava no meio da coluna esquerda enquanto o
                             nome começava lá em cima, deixando um vazio em L.
                             Medido em 04/12/2026: imagem em t=98 dentro de um
                             botão que começa em t=13. */
                          className="flex-shrink-0 self-start rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                        >
                          <img
                            src={item.image_url}
                            alt={item.name}
                            className="w-20 h-20 sm:w-24 sm:h-24 object-cover rounded-lg"
                          />
                        </button>
                      ) : (
                        <div
                          className="w-20 h-20 sm:w-24 sm:h-24 rounded-lg flex-shrink-0 self-start flex items-center justify-center"
                          style={{ backgroundColor: corDoNome(item.name).fundo }}
                        >
                          <span
                            className="text-2xl font-extrabold select-none"
                            style={{ color: corDoNome(item.name).texto }}
                            aria-hidden
                          >
                            {iniciais(item.name)}
                          </span>
                        </div>
                      )}

                      <div className="flex-grow min-w-0">
                        <h3 className="text-base sm:text-lg font-semibold text-gray-800 mb-1 leading-tight">{item.name}</h3>
                        <DescricaoExpandivel texto={item.description} />
                        {/* PROMOÇÃO — `item.price` JÁ vem com o desconto
                            aplicado do servidor; `original_price` só existe
                            quando a promoção está valendo. Por isso aqui não
                            se calcula nada: se o campo veio, desenha o
                            riscado. Ver utils/precos.py no backend. */}
                        <div className="flex items-baseline gap-2 flex-wrap mb-2">
                          <p className="text-lg sm:text-xl font-bold text-orange-600">
                            {brl(parseFloat(item.price ?? 0))}
                          </p>
                          {item.original_price ? (
                            <>
                              <span className="text-sm text-gray-400 line-through">
                                {brl(parseFloat(item.original_price))}
                              </span>
                              <span className="text-[11px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded">
                                {item.discount_percent}% OFF
                              </span>
                            </>
                          ) : null}
                        </div>

                        {/* Sem controles quando esgotado: um botão desativado
                            ainda convida ao toque e frustra. O selo diz o que
                            está acontecendo, que é o que a pessoa precisa. */}
                        {esgotado ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600">
                            Indisponível no momento
                          </span>
                        ) : lojaFechada ? (
                          /* O selo vem ANTES do de entregador: loja fechada não
                             recebe pedido nem com dez entregadores na porta.
                             Fica no lugar exato do botão, então a pessoa
                             descobre no momento em que ia comprar — e não
                             depois de escolher meia dúzia de itens.
                             Sem pílula, ao contrário dos outros dois: este é
                             fato da PÁGINA repetido em toda linha (31 vezes no
                             cardápio da Me Mimei) e o aviso do topo já deu a
                             notícia. "Indisponível" é fato DAQUELE item e por
                             isso continua com fundo. */
                          <span className="inline-flex items-center gap-1.5 py-1 text-xs font-semibold text-gray-400">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            Loja fechada
                          </span>
                        ) : semEntregador ? (
                          /* O item continua legível — a loja TEM isto, e some
                             a informação junto com o botão seria esconder o
                             cardápio. O que sai é só o caminho de comprar. */
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">
                            Sem entrega no momento
                          </span>
                        ) : (
                        /* UM controle enquanto o item ainda não foi escolhido.
                           Antes apareciam DOIS lado a lado — um contador em 0 e
                           um botão "Adicionar" DESATIVADO — pra fazer um
                           trabalho só. O estado normal de todo item do cardápio
                           é zero, então o que o cliente via nos 31 itens da Me
                           Mimei eram 31 botões laranja desbotados com cara de
                           quebrado, e comprar exigia dois toques (+ e depois
                           Adicionar).
                           O `handleAddToCart` JÁ estava escrito pra isso:
                           `quantities[item.id] || 1`. Só o `disabled` impedia.
                           Agora: zero → um botão "Adicionar" aceso que põe 1;
                           com item escolhido → o contador aparece. */
                        <div className="flex items-center gap-2 flex-wrap">
                          {quantity > 0 && (
                            <div className="flex items-center gap-1 bg-gray-100 rounded-lg">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleQuantityChange(item.id, -1)}
                                className="h-9 w-9 min-h-[36px] p-0 hover:bg-gray-200"
                                aria-label={`Tirar uma unidade de ${item.name}`}
                              >
                                <Minus className="h-4 w-4" />
                              </Button>
                              <span className="w-7 text-center font-medium text-sm tabular-nums">{quantity}</span>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleQuantityChange(item.id, 1)}
                                className="h-9 w-9 min-h-[36px] p-0 hover:bg-gray-200"
                                aria-label={`Somar uma unidade de ${item.name}`}
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            </div>
                          )}

                          <Button
                            onClick={() => handleAddToCart(item)}
                            className="bg-orange-500 hover:bg-orange-600 text-white min-h-[36px] text-sm px-3"
                          >
                            {quantity === 0 ? 'Adicionar' : `Adicionar ${quantity}`}
                          </Button>
                        </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-12">
              <div className="bg-gray-50 rounded-xl p-8">
                <div className="text-gray-400 text-6xl mb-4">🍽️</div>
                <h3 className="text-lg font-semibold text-gray-800 mb-2">Cardápio em preparação</h3>
                <p className="text-gray-600 mb-4">
                  Este restaurante ainda não cadastrou itens no cardápio.
                </p>
                <p className="text-sm text-gray-500">
                  Entre em contato para verificar as opções disponíveis.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* espaçador: evita o último item ficar atrás da barra "Ver carrinho" */}
        {totalItemsInCart > 0 && <div className="h-20" aria-hidden />}
      </div>

      {/* Barra flutuante "Ver carrinho" — aparece quando há itens no carrinho */}
      {totalItemsInCart > 0 && (
        <div
          className="fixed left-0 right-0 z-40 px-4 sm:px-6"
          style={{ bottom: 'calc(64px + env(safe-area-inset-bottom))' }}
        >
          <div className="max-w-4xl mx-auto">
            <Link
              to="/carrinho"
              className="flex items-center justify-between gap-3 bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white font-semibold rounded-2xl shadow-lg shadow-orange-500/30 px-5 py-3.5 transition-colors"
            >
              <span className="flex items-center gap-2">
                <span className="bg-white/25 text-sm font-bold rounded-full min-w-[24px] h-6 px-2 flex items-center justify-center">
                  {totalItemsInCart}
                </span>
                Ver carrinho
              </span>
              <span className="font-bold">{brl(Number(subTotal || 0))}</span>
            </Link>
          </div>
        </div>
      )}

      {fotoAberta && (
        <FotoAmpliada
          url={fotoAberta.url}
          alt={fotoAberta.nome}
          onFechar={() => setFotoAberta(null)}
        />
      )}

      {itemEscolhendo && (
        <EscolherOpcoes
          item={itemEscolhendo.item}
          quantidade={itemEscolhendo.quantity}
          onConfirmar={(opcoes) => {
            colocarNoCarrinho(itemEscolhendo.item, itemEscolhendo.quantity, opcoes);
            setItemEscolhendo(null);
          }}
          onFechar={() => setItemEscolhendo(null)}
        />
      )}
    </div>
  );
}
