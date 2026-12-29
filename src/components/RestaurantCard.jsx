// Local: src/components/RestaurantCard.jsx

import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Star, MapPin, Clock, Heart, Info, Ticket, Store, ChevronRight } from "lucide-react";
import { segmentLabel } from "../utils/segments";
import { brl } from '../utils/dinheiro';
import { ehFavorito, alternarFavorito as gravarFavorito } from '../utils/favoritos';
import { iniciais, corDoNome } from '../utils/inicial';

export function RestaurantCard({ restaurant }) {
  const [isFavorited, setIsFavorited] = useState(() => ehFavorito(restaurant.id));
  const [imgFailed, setImgFailed] = useState(false);
  // --- LÓGICA DE DADOS ---
  const deliveryFee = restaurant.delivery_fee ?? 0;
  const fretePorFaixa = restaurant.frete_por_faixa === true;
  const ratingValue = restaurant.rating ?? 0;
  const deliveryTime = restaurant.delivery_time;
  // Rótulo do card: o TIPO escolhido pela loja (cozinha/categoria do segmento) e,
  // se ela não tiver tipo, o nome do SEGMENTO. Antes era `category` (campo antigo
  // de texto livre, hoje quase sempre vazio) com "Restaurante" fixo no fallback —
  // então farmácia, pet e mercado apareciam todos como "Restaurante".
  const primeiroTipo = (restaurant.cuisine_type || '')
    .split(',').map((s) => s.trim()).filter(Boolean)[0];
  const category = primeiroTipo || segmentLabel(restaurant.segment);
  const isOpen = restaurant.is_open;
  const deliveryType = restaurant.delivery_type;
  // Quem leva o pedido: a própria loja ou um entregador da Inksa. O padrão é
  // 'platform' quando o campo vem vazio — errar para o lado da plataforma é o
  // lado seguro, porque anunciar "entrega da loja" onde não é seria mandar o
  // cliente esperar alguém que não vem.
  const entregaDaLoja = (deliveryType ?? 'platform') !== 'platform';
  const aceitaRetirada = !!restaurant.accepts_pickup;
  const distance = restaurant.distance_km;
  // A cidade vem de `address_city` e a API já a envia (ver public_restaurants.py).
  // Serve de aviso no cartão quando não há distância calculada — ver o
  // comentário longo no bloco que a renderiza.
  const cidadeLoja = (restaurant.address_city || '').trim();
  const totalReviews = restaurant.total_reviews ?? 0;

  // --- COMPONENTE INTERNO PARA O TEXTO DA ENTREGA ---
  const DeliveryInfo = () => {
    // ENTREGA PRÓPRIA. O cliente via só "R$ 9,00" e não tinha como saber que
    // quem bate na porta é a loja, não um entregador da Inksa. Isso muda o que
    // ele espera: não vai existir rastreio do entregador no mapa e ninguém vai
    // pedir o código de 4 dígitos — é a loja que fecha o pedido.
    //
    // O valor só aparece quando a loja cobra taxa FIXA — aí é o que ele vai
    // pagar de verdade, em qualquer endereço.
    //
    // Desde 12/2026 a loja pode cobrar POR FAIXA DE DISTÂNCIA. Aí o número do
    // cadastro não é o que ele vai pagar, e mostrá-lo é pior que não mostrar
    // nada: quem vê "R$ 10" e encontra R$ 15 no carrinho sente que foi
    // enganado. Vale a mesma regra da loja de plataforma logo abaixo —
    // "a calcular" é o honesto.
    //
    // Fica DENTRO do chip do frete em vez de virar um selo novo porque esta
    // linha já carrega frete + "Retira aqui" + distância; um quarto chip
    // quebraria em duas linhas no celular.
    if (entregaDaLoja) {
      return (
        <span className="flex items-center gap-1 font-medium text-gray-700 bg-gray-50 px-2 py-1 rounded-full text-xs whitespace-nowrap">
          <Store className="w-3 h-3 text-gray-500" />
          {fretePorFaixa ? (
            <>
              <span className="font-normal text-gray-600">Entrega da loja</span>
              <span className="font-normal text-gray-500">· a calcular</span>
            </>
          ) : deliveryFee > 0 ? (
            <>
              {brl(parseFloat(deliveryFee))}
              <span className="font-normal text-gray-500">· entrega da loja</span>
            </>
          ) : (
            <span className="font-normal text-gray-600">Entrega da loja</span>
          )}
        </span>
      );
    }
    // Loja da plataforma: o frete é calculado por distância no checkout. O
    // delivery_fee estático (0/nulo) NÃO significa grátis, então nunca é
    // mostrado aqui — "a calcular" é o honesto.
    return (
      <span className="flex items-center gap-1 font-medium text-blue-600 bg-blue-50 px-2 py-1 rounded-full text-xs">
        <Info className="w-3 h-3" />
        Entrega a calcular
      </span>
    );
  };

  // --- COMPONENTE WRAPPER ---
  const CardWrapper = ({ children }) => {
    if (isOpen) {
      return (
        <Link 
          to={`/restaurantes/${restaurant.id}`}
          className="block transform transition-all duration-200 hover:scale-[1.02] hover:shadow-lg"
        >
          {children}
        </Link>
      );
    }
    return (
      <div className="cursor-not-allowed transform transition-all duration-200">
        {children}
      </div>
    );
  };

  // Botão de favoritar, compartilhado entre o cartão cheio e o compacto.
  const alternarFavorito = (e) => {
    // preventDefault porque o cartao inteiro e um <Link>: sem isso, favoritar
    // tambem navegava pra loja.
    e.preventDefault();
    e.stopPropagation();
    setIsFavorited(gravarFavorito(restaurant.id));
  };

  // ─── LOJA FECHADA: CARTÃO COMPACTO ──────────────────────────────
  //
  // MEDIDO na vitrine em 03/12/2026, 22h40 de uma quinta: **11 lojas, 1
  // aberta**. As 10 fechadas ocupavam 3.792px de uma página de 5.542 — ou
  // seja, **68% da vitrine era loja onde não dá pra pedir**, em cartões de
  // 382px cada, cinza e sem clique. O cliente que abre o app à noite rola
  // quase quatro mil pixels de vitrine morta pra achar a única que atende.
  //
  // Elas continuam na lista de propósito — a vitrine não filtra por
  // `is_open`, porque o parceiro precisa se ver no app e o cliente precisa
  // saber o que existe na cidade. Mas elas não precisam do mesmo tamanho de
  // quem está vendendo agora. Aqui a mesma loja ocupa ~96px em vez de 382.
  //
  // O coração FICA: numa loja fechada, favoritar pra voltar depois é
  // exatamente a ação que faz sentido.
  //
  // 🔑 04/12/2026 — AGORA ABRE O CARDÁPIO. Antes o cartão fechado não tinha
  // clique nenhum, pelo medo de deixar montar carrinho que o checkout vai
  // recusar. Mas o preço disso era pior: na noite de 03/12 **dez das onze
  // lojas estavam fechadas** e nenhuma delas podia ser nem olhada. Quem abre
  // o app às 22h não consegue descobrir o que existe na cidade nem a que
  // preço — e é exatamente essa pessoa que a gente precisa que volte amanhã.
  //
  // A trava mudou de lugar: a tela da loja agora reconhece `is_open === false`
  // e tira o caminho de COMPRAR, item por item, mantendo preço e foto à
  // vista. Ver o comentário de `lojaFechada` em RestaurantDetailsPage.jsx.
  if (!isOpen) {
    return (
      <Link
        to={`/restaurantes/${restaurant.id}`}
        className="block rounded-2xl transition-colors hover:bg-gray-50 active:bg-gray-100"
        aria-label={`${restaurant.restaurant_name} — fechada agora, ver cardápio`}
      >
        <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-2.5 shadow-sm">
          {(!imgFailed && restaurant.logo_url) ? (
            <img
              src={restaurant.logo_url}
              alt={restaurant.restaurant_name}
              className="h-16 w-16 shrink-0 rounded-xl object-cover"
              loading="lazy"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl text-xl font-extrabold"
              style={{ backgroundColor: corDoNome(restaurant.restaurant_name).fundo, color: corDoNome(restaurant.restaurant_name).texto }}
              aria-hidden="true"
            >
              {iniciais(restaurant.restaurant_name)}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <p className="truncate font-bold leading-tight text-gray-700" title={restaurant.restaurant_name}>
              {restaurant.restaurant_name}
            </p>
            <p className="mt-0.5 truncate text-xs text-gray-500">
              {category}{cidadeLoja ? ` · ${cidadeLoja}` : ''}
            </p>
            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold tracking-wide text-gray-500">
              FECHADA · VER CARDÁPIO
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </span>
          </div>

          <button
            onClick={alternarFavorito}
            aria-label={isFavorited ? 'Remover dos favoritos' : 'Favoritar para voltar depois'}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white"
          >
            <Heart className={`h-5 w-5 transition-colors ${isFavorited ? 'fill-red-500 text-red-500' : 'text-gray-400 hover:text-red-500'}`} />
          </button>
        </div>
      </Link>
    );
  }

  return (
    <CardWrapper>
      <Card 
        className={`
          w-full border border-gray-100 bg-white
          ${isOpen 
            ? 'hover:border-orange-200 hover:shadow-md' 
            : ''
          } 
          transition-all duration-300 overflow-hidden rounded-2xl shadow-sm
          relative group
        `}
      >
        {/* Container da Imagem */}
        <div className="relative overflow-hidden">
          {(!imgFailed && restaurant.logo_url) ? (
            <img
              src={restaurant.logo_url}
              alt={restaurant.restaurant_name}
              className={`w-full h-48 object-cover transition-transform duration-500 ${isOpen ? 'group-hover:scale-110' : ''}`}
              loading="lazy"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div
              className="w-full h-48 flex flex-col items-center justify-center gap-1"
              style={{ backgroundColor: corDoNome(restaurant.restaurant_name).fundo }}
            >
              <span className="text-5xl font-extrabold" style={{ color: corDoNome(restaurant.restaurant_name).texto }} aria-hidden="true">
                {iniciais(restaurant.restaurant_name)}
              </span>
              <span className="font-semibold text-sm" style={{ color: corDoNome(restaurant.restaurant_name).texto }}>{category}</span>
            </div>
          )}
          
          {/* Overlay gradiente sutil */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-transparent" />
          
          {/* Badge de Status */}
          <Badge 
            className={`
              absolute top-3 right-3 text-xs font-bold tracking-wider shadow-lg
              ${isOpen 
                ? 'bg-green-500 text-white border-green-600' 
                : 'bg-red-500 text-white border-red-600'
              }
            `}
          >
            {isOpen ? 'ABERTO' : 'FECHADO'}
          </Badge>

          {/* Badge da Categoria */}
          <Badge className="absolute top-3 left-3 bg-white/95 backdrop-blur-sm text-orange-600 font-semibold border border-orange-200 px-3 py-1 text-xs rounded-full shadow-md">
            {category}
          </Badge>

          {/* Selo de promoção: o cupom do parceiro só traz pedido se o cliente
              souber que existe antes de abrir a loja. */}
          {restaurant.promo_label && (
            <Badge className="absolute bottom-3 left-3 bg-orange-500 text-white font-bold border-orange-600 px-3 py-1 text-xs rounded-full shadow-lg flex items-center gap-1">
              <Ticket className="w-3 h-3" />
              {restaurant.promo_label}
            </Badge>
          )}

          {/* Botão de Favorito */}
          <button
            className="absolute bottom-3 right-3 bg-white/90 backdrop-blur-sm p-2 rounded-full shadow-lg hover:bg-white transition-all duration-200 hover:scale-110"
            onClick={alternarFavorito}
          >
            <Heart className={`w-4 h-4 transition-colors ${isFavorited ? 'fill-red-500 text-red-500' : 'text-gray-600 hover:text-red-500'}`} />
          </button>
        </div>

        {/* Conteúdo do Card */}
        <CardContent className="p-4 space-y-3">
          {/* Header com Nome e Rating */}
          <div className="flex justify-between items-start gap-3">
            <div className="flex-1 min-w-0">
              <h3 className="text-lg font-bold text-gray-900 truncate leading-tight" title={restaurant.restaurant_name}>
                {restaurant.restaurant_name}
              </h3>
            </div>
            
            {/* Rating */}
            <div className="flex items-center gap-1 bg-orange-50 px-2 py-1 rounded-full shrink-0">
              <Star className="w-4 h-4 fill-orange-400 text-orange-400" />
              <span className="font-bold text-sm text-orange-600">
                {Number(ratingValue) > 0 ? parseFloat(ratingValue).toFixed(1) : 'Novo'}
              </span>
              {totalReviews > 0 && (
                <span className="text-xs text-gray-500 ml-1">
                  ({totalReviews})
                </span>
              )}
            </div>
          </div>

          {/* Informações de Entrega e Distância */}
          <div className="space-y-2">
            {/* Primeira linha: Taxa de entrega e Distância */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                <DeliveryInfo />
                {/* RETIRADA NO LOCAL na vitrine, ao lado do frete. O cliente
                    precisa saber que existem DUAS opções antes de entrar na
                    loja — e hoje isso é o que salva a venda: quando não há
                    entregador online a entrega trava, e a retirada não. */}
                {aceitaRetirada && (
                  <span className="flex items-center gap-1 font-semibold text-amber-800 bg-amber-100 px-2 py-1 rounded-full text-xs whitespace-nowrap">
                    🛍️ Retira aqui
                  </span>
                )}
              </div>

              {/* Distância ou informação sobre localização */}
              <div className="flex gap-2 flex-wrap">
                {/* 🔴 A CIDADE DA LOJA, QUANDO NÃO SE SABE A DISTÂNCIA.
                    Até 21/10/2026 este cartão não dizia de onde a loja é. Com
                    a plataforma em UMA cidade isso era inofensivo; no dia em
                    que a Oishii entrou, em Fraiburgo, um cliente de Lages
                    passou a ver "Oishii Sushi · R$ 10,00 · entrega da loja" e
                    só descobriria os ~130 km no fim do carrinho, quando o
                    `verificar_area` recusasse o pedido (raio da plataforma:
                    15 km).

                    Foi a pergunta certa do Diego quando tiramos o portão de
                    cidade da vitrine. A resposta não é trazer o portão de
                    volta — é pôr a informação no cartão, antes do clique.

                    Só aparece sem distância: com o km na tela, a distância já
                    responde melhor que o nome da cidade. */}
                {cidadeLoja && !(distance > 0) && (
                  <span className="flex items-center gap-1 text-xs font-medium text-gray-700 bg-gray-100 px-2 py-1 rounded-full whitespace-nowrap">
                    <MapPin className="w-3 h-3 text-gray-500" />
                    {cidadeLoja}
                  </span>
                )}
                {/* 🔴 AQUI HAVIA UM BOTÃO "Ativar localização" — removido em
                    03/12/2026. Ele aparecia em TODO cartão sem distância: com
                    dez lojas na vitrine, a mesma ação dez vezes na tela,
                    vestida de informação. E, pior, ele não funcionava:

                    1) O LocationContext JÁ pede o GPS sozinho ao montar. Quando
                       o cartão desenha, o navegador já perguntou. Se a pessoa
                       negou, a permissão fica lembrada e um segundo
                       `getCurrentPosition` não abre diálogo nenhum — o botão
                       simplesmente não fazia nada.
                    2) Chamava `navigator.geolocation` CRU, por fora de
                       `utils/localizacao.js`, que é a fonte única. Perdia a
                       dupla tentativa do iPhone (alta precisão curta, depois
                       rede) e o plugin do Capacitor, que é quem abre o pedido
                       nativo no APK. Dentro de prédio e no app instalado, falha.
                    3) No sucesso dava `window.location.reload()`: a vitrine
                       inteira recarregava e a pessoa voltava pro topo da lista.
                    4) Avisava o erro por `console.error`, que o build de
                       produção apaga.

                    Quem não tem localização continua atendido, uma vez só, pelo
                    aviso no topo da lista e pelo seletor de cidade da barra de
                    busca. Sem distância, o cartão mostra a CIDADE da loja —
                    que é a informação de que ele precisa antes de clicar. */}
                {distance !== undefined && distance !== null && distance !== "" && distance > 0 && (
                  <span className="flex items-center gap-1 text-sm font-medium text-blue-600 bg-blue-50 px-2 py-1 rounded-full">
                    <MapPin className="w-3 h-3" />
                    {distance} km
                  </span>
                )}
              </div>
            </div>
            
            {/* Segunda linha: Tempo de entrega */}
            {deliveryTime && (
              <div className="flex items-center gap-1 text-sm text-gray-600">
                <Clock className="w-4 h-4" />
                <span>{deliveryTime}</span>
              </div>
            )}
          </div>

          {/* Indicador de Hover (apenas para lojas abertas) */}
          {isOpen && (
            <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-300 text-center">
              <div className="text-xs text-orange-600 font-medium bg-orange-50 py-2 rounded-lg">
                Clique para ver o cardápio →
              </div>
            </div>
          )}
        </CardContent>

        {/* Overlay para lojas fechadas */}
        {!isOpen && (
          <div className="absolute inset-0 bg-gray-900/20 flex items-center justify-center rounded-2xl">
            <div className="bg-white/95 backdrop-blur-sm px-4 py-2 rounded-full shadow-lg">
              <span className="text-sm font-medium text-gray-700">
                Fechado no momento
              </span>
            </div>
          </div>
        )}
      </Card>
    </CardWrapper>
  );
}
