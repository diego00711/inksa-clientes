// src/pages/HomePage.jsx — Redesign iFood/Rappi style
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  MapPin, Search, ChevronRight, History,
  ChevronLeft, Star, Clock, Bike,
  LayoutGrid, Store, ChevronDown,
} from "lucide-react";
import RestaurantService, { supabase } from "../services/restaurantService";
import BannerService from "../services/bannerService";
import { RestaurantCard } from "../components/RestaurantCard";
import { useLocation } from "../context/LocationContext";
import { useAuth } from "../context/AuthContext";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import { RestaurantSkeleton as RestaurantSkeletonGrid } from "../components/skeletons/RestaurantSkeleton";
import SocialDayBanner from "../components/SocialDayBanner";
import RifaBanner from "../components/RifaBanner";
import { SEGMENTS } from "../utils/segments";
import { lerFavoritos } from "../utils/favoritos";
import SugerirRestaurante from '../components/SugerirRestaurante';
// ⚠️ Import na MESMA edição em que o uso entrou — este projeto já teve DUAS
// telas brancas por símbolo usado sem importar (o ícone Lightbulb e a
// PrecificacaoPage). O build passa, o deploy passa, e o app morre em produção.
import { reservarOferta } from '../services/ofertaRelampago.js';

// ─── Constants ─────────────────────────────────────────────────────────────

// ⚠️ AQUI HAVIA `FALLBACK_BANNERS`: quatro banners inventados ("Fome de quê?",
// "Entrega Rápida", "Novidades do Dia", "Peça com Facilidade") que entravam
// sempre que a lista voltava vazia. Quando o Diego desligou dois dos três
// banners reais, ficou a um clique de o cliente ver só propaganda de mentira.
// Banner é conteúdo comercial: quem decide o que aparece é o admin. Sem banner
// cadastrado, o carrossel não aparece — e a home começa direto nas categorias.

// Só entram filtros com dado real por trás. 'Entrega rápida' e 'Promoção'
// foram removidos: liam colunas que não existem (estimated_delivery_time,
// delivery_time_min, has_promotion, discount). O primeiro não filtrava nada; o
// segundo descartava TODO restaurante (!undefined é true), deixando o cliente
// com a tela vazia. Quando existir promoção de verdade no banco, o 🔥 volta.
const QUICK_FILTERS = [
  // O 🔥 voltou: agora existe promoção de verdade no banco. A listagem devolve
  // has_coupon/promo_label (melhor cupom ativo da loja), então dá pra filtrar
  // sem inventar coluna — foi o que derrubou a versão antiga deste filtro.
  { key: 'promo',        label: 'Com promoção',   emoji: '🔥' },
  { key: 'top_rated',    label: 'Mais avaliados', emoji: '🏆' },
  { key: 'nearest',      label: 'Mais próximos',   emoji: '📍' },
  { key: 'new',          label: 'Novidades',        emoji: '⭐' },
];

function QuickFiltersBar({ selected, onToggle }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide -mx-4 px-4">
      {QUICK_FILTERS.map((f) => {
        const active = selected.includes(f.key);
        return (
          <button
            key={f.key}
            onClick={() => onToggle(f.key)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-200 border ${
              active
                ? 'bg-orange-500 text-white border-orange-500 shadow-sm'
                : 'bg-white text-gray-600 border-gray-200 hover:border-orange-300 hover:text-orange-600'
            }`}
          >
            <span>{f.emoji}</span>
            {f.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── Sub-components ─────────────────────────────────────────────────────────

function BannerCarousel({ banners }) {
  const DEFAULT_SECS = 5; // tempo padrão quando o banner não define duração
  const [current, setCurrent] = useState(0);
  const [ativando, setAtivando] = useState(false);
  const touchStartX = useRef(null);
  const navigate = useNavigate();

  // Toque num banner de OFERTA RELÂMPAGO: reserva a oferta pra este cliente e
  // já abre a loja com o cupom armado.
  //
  // O código do cupom NÃO vem no banner — ele nasce da reserva. Por isso é uma
  // chamada, e não um link direto.
  //
  // ⚠️ Uma reserva por cliente, sem renovar: tocar de novo depois de expirar
  // não devolve tempo novo. Quem garante é o banco, não esta tela.
  const tocarNoBanner = useCallback(async (b) => {
    if (!b?.tem_relampago) return;      // banner comum segue pelo link normal
    if (ativando) return;               // dedo duplo não dispara duas reservas
    setAtivando(true);
    try {
      const r = await reservarOferta(b.id);
      if (r.ok) {
        // Com item, leva DIRETO ao produto (?item=<id>): a oferta é daquele
        // lanche, e largar o cliente na loja pra ele procurar é perder metade
        // da urgência que o relógio acabou de criar.
        const destino = r.slug ? `/${r.slug}` : "/";
        navigate(r.itemId ? `${destino}?item=${r.itemId}` : destino);
        return;
      }
      if (r.erro === "sem_login") {
        // Guarda pra onde ele queria ir: depois do login, cai direto na oferta.
        try { sessionStorage.setItem("inksa.apos_login", `/banner/${b.id}`); } catch { /* modo privado */ }
        navigate("/login");
        return;
      }
      window.alert(r.erro || "Não foi possível ativar a oferta agora.");
    } finally {
      setAtivando(false);
    }
  }, [ativando, navigate]);

  // Cada banner fica o SEU próprio tempo na tela (duration_seconds) antes de
  // girar. Assim quem paga mais pode ficar 30s enquanto os outros ficam 15s.
  // Reagenda a cada troca de slide (o efeito depende de `current`).
  useEffect(() => {
    if (banners.length <= 1) return;
    const secs = Number(banners[current]?.duration_seconds) > 0
      ? Number(banners[current].duration_seconds)
      : DEFAULT_SECS;
    const t = setTimeout(() => {
      setCurrent((prev) => (prev + 1) % banners.length);
    }, secs * 1000);
    return () => clearTimeout(t);
  }, [current, banners]);

  // Se a lista encolher, mantém o índice válido.
  useEffect(() => {
    setCurrent((c) => (c >= banners.length ? 0 : c));
  }, [banners.length]);

  const go = useCallback((idx) => setCurrent(idx), []);

  const prev = useCallback(() => go((current - 1 + banners.length) % banners.length), [current, banners.length, go]);
  const next = useCallback(() => go((current + 1) % banners.length), [current, banners.length, go]);

  if (!banners.length) return null;

  const slide = banners[current];
  const hasImage = Boolean(slide.image_url);

  return (
    <div
      className="relative w-full rounded-2xl overflow-hidden shadow-lg select-none bg-gray-100"
      style={{ aspectRatio: "16/7" }}
      onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return;
        const diff = touchStartX.current - e.changedTouches[0].clientX;
        if (Math.abs(diff) > 40) diff > 0 ? next() : prev();
        touchStartX.current = null;
      }}
    >
      {/* Slides */}
      {banners.map((b, i) => (
        <div
          key={b.id}
          className={`absolute inset-0 transition-opacity duration-700${b.tem_relampago ? " cursor-pointer" : ""}`}
          style={{ opacity: i === current ? 1 : 0, pointerEvents: i === current ? "auto" : "none" }}
          // Só banner de oferta vira botão. Banner comum continua sendo imagem:
          // transformar tudo em clicável faria o cliente tocar sem querer no
          // carrossel e ser jogado pra algum lugar.
          role={b.tem_relampago ? "button" : undefined}
          tabIndex={b.tem_relampago ? 0 : undefined}
          onClick={b.tem_relampago ? () => tocarNoBanner(b) : undefined}
          onKeyDown={b.tem_relampago ? (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tocarNoBanner(b); }
          } : undefined}
        >
          {/* Selo da oferta. Sem contador — decisão do Diego: o cliente não vê
              relógio, só descobre que expirou se tentar usar depois. A recusa
              no carrinho é que explica ("Sua oferta relâmpago expirou"). */}
          {b.tem_relampago && (
            <span className="absolute top-3 left-3 z-10 rounded-full bg-orange-500 px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-white shadow-lg">
              {ativando ? "Ativando…" : "⚡ Relâmpago"}
            </span>
          )}
          {b.image_url ? (
            <img src={b.image_url} alt={b.title || ""} className="w-full h-full object-contain" />
          ) : (
            <div className={`w-full h-full bg-gradient-to-br ${b.gradient || "from-orange-500 to-red-500"} flex items-center px-5 sm:px-12`}>
              <div className="flex-1">
                <p className="text-white/80 text-sm font-medium mb-1 tracking-wide uppercase">Inksa Delivery</p>
                <h2 className="text-white text-2xl sm:text-3xl font-extrabold leading-tight mb-2 drop-shadow-sm">
                  {b.title}
                </h2>
                {b.subtitle && (
                  <p className="text-white/90 text-sm sm:text-base font-medium">{b.subtitle}</p>
                )}
                {b.link_url && b.link_url !== "/" && (
                  <button className="mt-4 bg-white text-orange-600 font-bold text-sm px-5 py-2 rounded-full shadow hover:shadow-md transition-all">
                    Ver oferta →
                  </button>
                )}
              </div>
              {b.emoji && (
                <span className="text-6xl sm:text-8xl opacity-90 hidden sm:block animate-bounce" style={{ animationDuration: "3s" }}>
                  {b.emoji}
                </span>
              )}
            </div>
          )}
          {/* Dark gradient overlay on images */}
          {hasImage && (
            <div className="absolute inset-0 bg-gradient-to-r from-black/50 via-black/20 to-transparent flex items-center px-5 sm:px-8">
              <div>
                {b.title && <h2 className="text-white text-2xl sm:text-3xl font-extrabold drop-shadow-md mb-1">{b.title}</h2>}
                {b.subtitle && <p className="text-white/90 text-sm sm:text-base drop-shadow">{b.subtitle}</p>}
              </div>
            </div>
          )}
        </div>
      ))}

      {/* Nav arrows */}
      {banners.length > 1 && (
        <>
          <button
            onClick={prev}
            className="absolute left-3 top-1/2 -translate-y-1/2 bg-black/30 hover:bg-black/50 text-white rounded-full p-1.5 transition-all backdrop-blur-sm"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={next}
            className="absolute right-3 top-1/2 -translate-y-1/2 bg-black/30 hover:bg-black/50 text-white rounded-full p-1.5 transition-all backdrop-blur-sm"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </>
      )}

      {/* Dots */}
      {banners.length > 1 && (
        <div className="absolute bottom-3 left-0 right-0 flex justify-center gap-1.5">
          {banners.map((_, i) => (
            <button
              key={i}
              onClick={() => go(i)}
              className={`transition-all duration-300 rounded-full ${
                i === current ? "w-5 h-2 bg-white" : "w-2 h-2 bg-white/50"
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Segmentos (verticais) — eixo de expansão. Só aparecem no topo quando houver
// 2+ segmentos com parceiro. A lista vive em utils/segments.js porque o card da
// loja precisa do MESMO rótulo (senão os dois divergem).

function SegmentChips({ segments, selected, onSelect }) {
  // "Todos" ganha uma GRADE, não uma casinha: o chip significa "todas as
  // categorias", e casinha significa "início" — que é outra coisa e já é onde
  // a pessoa está.
  const opts = [{ value: "Todos", icone: LayoutGrid, label: "Todos" }, ...segments];
  return (
    <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide -mx-4 px-4">
      {opts.map((s) => {
        const isActive = selected === s.value;
        const Icone = s.icone || Store;
        return (
          <button
            key={s.value}
            type="button"
            onClick={() => onSelect(s.value)}
            aria-pressed={isActive}
            className="group flex flex-col items-center gap-1.5 shrink-0 outline-none"
          >
            {/* O ativo SOBE (-translate-y) em vez de crescer. Escalar o quadrado
                escalava a sombra junto e o chip "inchava"; subir 2px com sombra
                mais funda lê como botão apertado, que é o que ele é. */}
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center ring-1
                transition-all duration-200 ease-out group-active:scale-95
                group-focus-visible:ring-2 group-focus-visible:ring-orange-400
                group-focus-visible:ring-offset-2 ${
                isActive
                  ? "bg-orange-500 ring-orange-500 text-white shadow-lg shadow-orange-500/30 -translate-y-0.5"
                  : "bg-orange-50 ring-orange-100 text-orange-500 shadow-sm group-hover:bg-orange-100 group-hover:-translate-y-0.5"
              }`}
            >
              {/* strokeWidth igual em todos: é o que faz a fila ler como
                  conjunto. Se um ícone vier mais grosso, a barra inteira
                  desmonta. */}
              <Icone size={24} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span
              className={`text-[11px] whitespace-nowrap transition-colors duration-200 ${
                isActive ? "text-orange-600 font-bold" : "text-gray-500 font-medium"
              }`}
            >
              {s.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function CuisineDropdown({ label, options, selected, onSelect }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm font-semibold text-gray-700 shrink-0">{label}:</span>
      <div className="relative flex-1 min-w-0">
        <select
          value={selected}
          onChange={(e) => onSelect(e.target.value)}
          className="w-full appearance-none cursor-pointer pl-4 pr-9 py-2 text-sm font-medium text-gray-700 border border-gray-200 rounded-full bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-300"
        >
          <option value="Todos">Todos</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

function RestaurantSkeleton() {
  return (
    <div className="rounded-2xl bg-white border border-gray-100 overflow-hidden shadow-sm animate-pulse">
      <div className="h-48 bg-gradient-to-r from-gray-200 via-gray-100 to-gray-200" />
      <div className="p-4 space-y-3">
        <div className="h-5 bg-gray-200 rounded-lg w-3/4" />
        <div className="h-3 bg-gray-100 rounded w-1/2" />
        <div className="flex gap-2">
          <div className="h-6 bg-gray-100 rounded-full w-20" />
          <div className="h-6 bg-gray-100 rounded-full w-16" />
        </div>
      </div>
    </div>
  );
}

function SectionHeader({ title, subtitle, linkTo, linkLabel }) {
  return (
    <div className="flex items-end justify-between mb-4">
      <div>
        <h2 className="text-xl font-extrabold text-gray-900 leading-tight">{title}</h2>
        {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {linkTo && (
        <Link to={linkTo} className="flex items-center gap-1 text-sm font-semibold text-orange-500 hover:text-orange-600 transition-colors shrink-0">
          {linkLabel || "Ver tudo"} <ChevronRight className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
}

function FavoriteCard({ restaurant }) {
  const name = restaurant.restaurant_name || restaurant.name || "Loja";
  const initial = name[0]?.toUpperCase() || "R";
  const imageUrl = restaurant.logo_url;
  const nota = Number(restaurant.rating ?? 0);
  const time = restaurant.delivery_time;
  // Esta linha existe pra quem favoritou uma loja FECHADA pra voltar depois.
  // Sem dizer quais abriram, a pessoa tem que entrar em cada uma pra
  // descobrir — e o favorito deixa de servir pro que foi feito.
  // `=== false` e não `!is_open`: campo ausente viria como undefined e `!undefined`
  // é true, o que marcaria TODA loja como fechada (o mesmo tropeço que já
  // apagou a vitrine inteira no filtro de promoção).
  const fechada = restaurant.is_open === false;

  return (
    <Link
      to={`/restaurantes/${restaurant.id}`}
      className="flex items-center gap-3 p-3 bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md hover:border-orange-200 transition-all duration-200 group"
    >
      <div className="w-14 h-14 rounded-xl overflow-hidden shrink-0 bg-orange-100 flex items-center justify-center">
        {imageUrl ? (
          <img src={imageUrl} alt={name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        ) : (
          <span className="text-2xl font-black text-orange-500">{initial}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-gray-900 text-sm truncate">{name}</p>
        <div className="flex items-center gap-2 mt-1">
          {fechada ? (
            <span className="text-xs font-bold text-gray-500">Fechada agora</span>
          ) : (
            <span className="text-xs font-bold text-green-600">Aberta</span>
          )}
          {/* "0.0" com estrela amarela lê como loja PÉSSIMA, não como loja
              nova — e toda loja entra no Inksa com zero avaliação. */}
          {nota > 0 && (
            <span className="flex items-center gap-0.5 text-xs text-amber-600 font-semibold">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              {nota.toFixed(1)}
            </span>
          )}
          {time && !fechada && (
            <span className="flex items-center gap-0.5 text-xs text-gray-500">
              <Clock className="h-3 w-3" />
              {time}
            </span>
          )}
        </div>
      </div>
      <ChevronRight className="h-4 w-4 text-gray-300 shrink-0 group-hover:text-orange-400 transition-colors" />
    </Link>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export function HomePage() {
  const [allRestaurants, setAllRestaurants] = useState([]);
  const [banners, setBanners] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedSegment, setSelectedSegment] = useState("Todos");
  const [selectedCuisine, setSelectedCuisine] = useState("Todos");
  const [mounted, setMounted] = useState(false);
  const [quickFilters, setQuickFilters] = useState([]);

  const { location, loading: locationLoading, error: locationError, refreshFromAddress } = useLocation();
  const { user } = useAuth();

  // Animate-in on mount
  useEffect(() => { setMounted(true); }, []);

  // Garante que o endereço cadastrado seja usado para calcular o frete
  // (caso o LocationProvider tenha montado antes do login concluir)
  useEffect(() => {
    if (!location && typeof refreshFromAddress === 'function') {
      refreshFromAddress();
    }
  }, [location, refreshFromAddress]);

  // Fetch banners — refaz quando a localização do cliente muda, porque o
  // backend filtra banner por alcance geográfico (banner de Lages não aparece
  // pra quem está em São Paulo).
  //
  // ⚠️ `latitude`/`longitude`, NÃO `lat`/`lng`. O LocationContext entrega
  // `{ latitude, longitude }` (é o que restaurantService.js já lia certo), e
  // aqui estava `location?.lat` — `undefined` sempre. Dois estragos de uma vez,
  // os dois silenciosos:
  //
  //   1. a chamada saía SEM coordenada, então banner com alcance geográfico
  //      nunca apareceu pra ninguém, nem pra quem está na porta da loja;
  //   2. o backend só carimba a posição do cliente (client_profiles.latitude)
  //      quando ESTA chamada traz lat/lng — e é dessa coluna que sai o público
  //      "no raio" das campanhas de oferta relâmpago. Medido em 17/09/2026:
  //      0 de 36 clientes com coordenada.
  //
  // E a lista de dependências tinha o mesmo erro, então nem quando o GPS
  // resolvia o efeito rodava de novo: `[undefined, undefined]` nunca muda.
  //
  // Nada disso dava erro. Disparar campanha "no raio" ia pra ninguém e o log
  // registrava sucesso.
  useEffect(() => {
    BannerService.getBanners({ lat: location?.latitude, lng: location?.longitude })
      .then((data) => setBanners(Array.isArray(data) ? data : []))
      .catch(() => setBanners([]));
  }, [location?.latitude, location?.longitude]);

  const toggleQuickFilter = useCallback((key) => {
    setQuickFilters(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  }, []);

  // Fetch restaurants (paginado, com scroll infinito)
  // Seletor de lugar: o cliente pode trocar pra ver lojas de OUTRA cidade,
  // sem ficar preso ao raio da localização atual.
  //
  // DOIS DEGRAUS (Estado → Cidade), pelo mesmo motivo do filtro de segmento:
  // quando abrir a segunda praça, uma lista única de cidades vira rolagem sem
  // fim e o cliente de Lages tem que caçar Lages no meio de tudo.
  //
  // Com UM estado só o degrau some — cai direto nas cidades. Obrigar a clicar
  // em "SC" pra depois clicar em "Lages" seria atrito puro enquanto só existe
  // um estado, que é a situação de hoje e a de mais tempo.
  const [states, setStates] = useState([]);
  const [cities, setCities] = useState([]);
  const [selectedState, setSelectedState] = useState('');
  const [selectedCity, setSelectedCity] = useState('');
  // Ligado pelo backend quando não há como saber a cidade do cliente e a
  // plataforma tem duas ou mais. Ver o comentário em public_restaurants.py.
  const [precisaCidade, setPrecisaCidade] = useState(false);
  const [showCityMenu, setShowCityMenu] = useState(false);
  // Em qual degrau o menu está. Só importa quando há 2+ estados.
  const [menuNivel, setMenuNivel] = useState('estado');

  useEffect(() => {
    RestaurantService.getStates()
      .then((us) => {
        const lista = Array.isArray(us) ? us : [];
        setStates(lista);
        // Um estado só: já carrega as cidades dele e pula o degrau.
        setMenuNivel(lista.length > 1 ? 'estado' : 'cidade');
        return RestaurantService.getCities(lista.length === 1 ? lista[0].uf : '');
      })
      .then((cs) => setCities(Array.isArray(cs) ? cs : []))
      .catch(() => {});
  }, []);

  const escolherEstado = useCallback(async (uf) => {
    setSelectedState(uf);
    setSelectedCity('');
    setMenuNivel('cidade');
    setCities(await RestaurantService.getCities(uf));
  }, []);

  const voltarPraEstados = useCallback(() => {
    setMenuNivel('estado');
    setSelectedState('');
  }, []);

  const limparLugar = useCallback(async () => {
    setSelectedCity('');
    setSelectedState('');
    setShowCityMenu(false);
    setMenuNivel(states.length > 1 ? 'estado' : 'cidade');
    if (states.length === 1) setCities(await RestaurantService.getCities(states[0].uf));
  }, [states]);

  const PAGE_SIZE = 20;
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const loadingRef = useRef(false);
  const sentinelRef = useRef(null);

  const loadPage = useCallback(async (reset) => {
    if (!location && !locationError && !selectedCity && !selectedState) return;
    if (loadingRef.current) return;
    loadingRef.current = true;
    const offset = reset ? 0 : offsetRef.current;
    if (reset) setIsLoading(true); else setLoadingMore(true);
    try {
      const { items, hasMore: more, precisaEscolherCidade } =
        await RestaurantService.getAllRestaurants(
          location, { limit: PAGE_SIZE, offset, city: selectedCity, state: selectedState }
        );
      // Backend não sabe onde o cliente está e a plataforma tem mais de uma
      // cidade: ele devolve vazio de propósito. Sem esta flag a tela diria
      // "nenhuma loja encontrada", que é mentira — tem loja, só não dá pra
      // saber quais servem esta pessoa.
      setPrecisaCidade(!!precisaEscolherCidade);
      setAllRestaurants((prev) => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map((r) => r.id));
        const merged = [...base, ...items.filter((r) => !seen.has(r.id))];
        return merged;
      });
      offsetRef.current = offset + items.length;
      setHasMore(more);
    } catch {
      /* keep current */
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
      setLoadingMore(false);
    }
  }, [location, locationError, selectedCity, selectedState]);

  const loadRestaurants = useCallback(() => loadPage(true), [loadPage]);

  useEffect(() => {
    loadRestaurants();
  }, [loadRestaurants]);

  // Scroll infinito: carrega a próxima página ao chegar perto do fim
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMore && !loadingRef.current) {
        loadPage(false);
      }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadPage]);

  const { pulling, refreshing } = usePullToRefresh(loadRestaurants);

  // Supabase realtime
  useEffect(() => {
    if (!supabase) return;
    const channel = supabase
      .channel("restaurant-updates")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "restaurant_profiles" }, (payload) => {
        setAllRestaurants((prev) => prev.map((r) => (r.id === payload.new.id ? { ...r, ...payload.new } : r)));
      })
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, []);

  // Segmentos presentes nos restaurantes carregados (barra só aparece se 2+).
  const segmentsPresent = useMemo(() => {
    const found = new Set(allRestaurants.map((r) => r.segment || 'restaurante'));
    return SEGMENTS.filter((s) => found.has(s.value));
  }, [allRestaurants]);

  // Tipos (cozinha etc.) disponíveis dentro do segmento selecionado.
  const cuisineOptions = useMemo(() => {
    const set = new Set();
    allRestaurants.forEach((r) => {
      if (selectedSegment !== 'Todos' && (r.segment || 'restaurante') !== selectedSegment) return;
      (r.cuisine_type || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((t) => set.add(t));
    });
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [allRestaurants, selectedSegment]);

  // Ao trocar de segmento, o tipo volta pra "Todos" (as opções mudam).
  useEffect(() => { setSelectedCuisine('Todos'); }, [selectedSegment]);

  // Rótulo do dropdown: "Tipo de cozinha" para restaurante, "Tipo" pros demais.
  const cuisineLabel = (selectedSegment === 'restaurante' || selectedSegment === 'Todos')
    ? 'Tipo de cozinha' : 'Tipo';

  // Título da lista: genérico ("Lojas próximas") ou o nome do segmento escolhido.
  const listTitle = selectedSegment === 'Todos'
    ? 'Lojas próximas'
    : (SEGMENTS.find((s) => s.value === selectedSegment)?.label || 'Lojas próximas');

  // Filters + Quick filters
  const filteredRestaurants = useMemo(() => {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    let list = allRestaurants.filter((r) => {
      const name = (r.restaurant_name || r.name || '').toLowerCase();
      const matchSearch = name.includes(searchTerm.toLowerCase());
      const matchSegment = selectedSegment === 'Todos' || (r.segment || 'restaurante') === selectedSegment;
      // "contém": um parceiro com "Pizza, Lanches" cai nos dois filtros.
      const cuisineTokens = (r.cuisine_type || '').split(',').map((s) => s.trim());
      const matchCuisine = selectedCuisine === 'Todos' || cuisineTokens.includes(selectedCuisine);
      if (!matchSearch || !matchSegment || !matchCuisine) return false;

      if (quickFilters.includes('new')) {
        const created = r.created_at ? new Date(r.created_at) : null;
        if (!created || created < thirtyDaysAgo) return false;
      }
      // Só lojas com cupom ativo agora (o mesmo que gera o selo no card).
      if (quickFilters.includes('promo') && !r.has_coupon) return false;
      return true;
    });

    // ─── ORDENAÇÃO: ABERTA SEMPRE PRIMEIRO ─────────────────────────
    //
    // ⚠ Isto era TRÊS `sort` em sequência, e o segundo apagava o primeiro.
    // Ordenava por `is_open` e logo depois reordenava a MESMA lista por
    // distância ou por nota — `Array.sort` não preserva o critério anterior.
    // Resultado: bastava o cliente tocar em "Mais próximas" (ou em "Melhor
    // avaliadas") pra loja FECHADA a 200 m subir acima da única loja aberta
    // da cidade. Justamente no toque em que ele está procurando onde pedir.
    //
    // Agora é UM comparador com `is_open` como chave primária e o critério
    // escolhido como desempate. Aberto nunca cai abaixo de fechado.
    const porDistancia = quickFilters.includes('nearest') && !quickFilters.includes('top_rated');
    const porNota = quickFilters.includes('top_rated');

    list = list.slice().sort((a, b) => {
      const abertura = (b.is_open ? 1 : 0) - (a.is_open ? 1 : 0);
      if (abertura !== 0) return abertura;
      // distance_km (nao 'distance'): e o nome que o backend devolve. Com
      // 'distance' todos caiam no 999 e a ordenacao nao fazia nada.
      if (porDistancia) return (a.distance_km ?? 999) - (b.distance_km ?? 999);
      if (porNota) return (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0);
      return 0;
    });

    return list;
  }, [allRestaurants, searchTerm, selectedSegment, selectedCuisine, quickFilters]);

  // Favorites
  const favoriteIds = lerFavoritos();
  const favoriteRestaurants = allRestaurants.filter((r) => favoriteIds.has(r.id));

  // City from profile or fallback
  const city = user?.city || user?.address_city || "Lages, SC";

  const userFirstName = user?.first_name || user?.name || "Usuário";
  const userInitials = userFirstName[0]?.toUpperCase() || "U";

  return (
    <div
      className={`min-h-screen bg-gray-50 pb-10 transition-all duration-500 ${
        mounted ? "opacity-100" : "opacity-0"
      }`}
    >
      {(pulling || refreshing) && (
        <div className="flex justify-center py-3">
          <div className="w-6 h-6 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      {/* ── 1. Sticky Location + Search Bar ─────────────────────────── */}
      {/* Gruda logo abaixo do cabeçalho. A altura vem MEDIDA do próprio
          cabeçalho (`--altura-cabecalho`, publicada em components/Header.jsx),
          não cravada aqui — ver o comentário de lá. O 73px que estava neste
          lugar não batia em largura nenhuma: 60px no celular, 68px no desktop,
          e o vão deixava o conteúdo passar por trás enquanto rolava.
          O 60px do fallback é o valor do celular, que é onde está o cliente. */}
      <div className="bg-white sticky z-40 border-b border-gray-100 shadow-sm"
           style={{ top: 'var(--altura-cabecalho, 60px)' }}>
        <div className="max-w-7xl mx-auto px-4 py-3">
          <div className="flex items-center gap-3">
            {/* Location / seletor de cidade */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowCityMenu((v) => !v)}
                className="flex items-center gap-1.5 group"
              >
                <MapPin className="h-4 w-4 text-orange-500 shrink-0" />
                <span className="text-sm font-bold text-gray-900 max-w-[120px] truncate">{selectedCity || (selectedState ? `${selectedState} (todo)` : city)}</span>
                <svg className={`h-3 w-3 text-gray-400 group-hover:text-orange-500 transition-transform ${showCityMenu ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showCityMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowCityMenu(false)} />
                  <div className="absolute left-0 top-full mt-2 z-50 w-56 max-h-72 overflow-y-auto bg-white rounded-xl shadow-xl border border-gray-100 py-1">
                    <button
                      type="button"
                      onClick={limparLugar}
                      className={`w-full text-left px-3 py-2 text-sm hover:bg-orange-50 flex items-center gap-2 ${!selectedCity && !selectedState ? 'text-orange-600 font-semibold' : 'text-gray-700'}`}
                    >
                      <MapPin className="h-3.5 w-3.5 shrink-0" /> Perto de mim {!selectedCity && !selectedState && '✓'}
                    </button>

                    <div className="my-1 border-t border-gray-100" />

                    {menuNivel === 'estado' ? (
                      <>
                        <p className="px-3 py-1.5 text-[11px] font-bold text-gray-400 uppercase tracking-wide">Escolha o estado</p>
                        {states.map((e) => (
                          <button
                            key={e.uf}
                            type="button"
                            onClick={() => escolherEstado(e.uf)}
                            className="w-full text-left px-3 py-2 text-sm hover:bg-orange-50 flex items-center justify-between gap-2 text-gray-700"
                          >
                            <span className="truncate">{e.uf}</span>
                            <span className="shrink-0 text-xs text-gray-400">
                              {e.cidades} {e.cidades === 1 ? 'cidade' : 'cidades'}
                            </span>
                          </button>
                        ))}
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-1 px-3 py-1.5">
                          {states.length > 1 && (
                            <button
                              type="button"
                              onClick={voltarPraEstados}
                              className="text-[11px] font-bold text-orange-600 hover:underline"
                            >
                              ‹ Estados
                            </button>
                          )}
                          <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide truncate">
                            {states.length > 1 ? selectedState : 'Escolha a cidade'}
                          </p>
                        </div>

                        {/* Ver o estado inteiro só faz sentido quando ele tem
                            mais de uma cidade — senão é a mesma lista com
                            outro nome. */}
                        {selectedState && (states.find((e) => e.uf === selectedState)?.cidades ?? 0) > 1 && (
                          <button
                            type="button"
                            onClick={() => { setSelectedCity(''); setShowCityMenu(false); }}
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-orange-50 ${!selectedCity ? 'text-orange-600 font-semibold' : 'text-gray-700'}`}
                          >
                            Todo o {selectedState} {!selectedCity && '✓'}
                          </button>
                        )}

                        {cities.length === 0 && (
                          <p className="px-3 py-2 text-xs text-gray-400">Nenhuma cidade cadastrada ainda.</p>
                        )}
                        {cities.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => { setSelectedCity(c); setShowCityMenu(false); }}
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-orange-50 truncate ${selectedCity === c ? 'text-orange-600 font-semibold' : 'text-gray-700'}`}
                          >
                            {c} {selectedCity === c && '✓'}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Search */}
            <div className="flex-1 relative">
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar loja ou item"
                aria-label="Buscar lojas ou produtos"
                className="w-full pl-9 pr-3 py-2.5 text-sm bg-gray-100 hover:bg-gray-50 focus:bg-white border border-transparent focus:border-orange-300 focus:ring-2 focus:ring-orange-100 rounded-xl outline-none transition-all placeholder-gray-500"
              />
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
            </div>

            {/* Avatar */}
            <Link to="/perfil" className="shrink-0">
              <Avatar className="h-9 w-9 border-2 border-orange-200 ring-2 ring-orange-50 hover:ring-orange-200 transition-all">
                <AvatarImage src={user?.avatar_url} alt={userFirstName} />
                <AvatarFallback className="bg-gradient-to-br from-orange-400 to-red-400 text-white text-xs font-bold">
                  {userInitials}
                </AvatarFallback>
              </Avatar>
            </Link>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4">
        {/* Campanha de números. Fica ANTES do Dia I e dos banners porque é a
            única coisa na tela que fala com quem ainda não tem conta — e
            quem não tem conta é, hoje, praticamente todo mundo que chega. */}
        <RifaBanner />

        {/* Dia I — Inksa Social (só aparece quando habilitado no admin) */}
        <SocialDayBanner />

        {/* ── 2. Hero Banner ──────────────────────────────────────────── */}
        {/* O `banners.length > 0` está no PAI de propósito: o BannerCarousel já
            devolve null quando a lista é vazia, mas esta <div> tem `mt-5`, e
            div vazia com margem deixa um vão de 20px sem nada dentro. */}
        {banners.length > 0 && (
          <div
            className={`mt-5 transition-all duration-700 delay-100 ${
              mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
            }`}
          >
            <BannerCarousel banners={banners} />
          </div>
        )}

        {/* ── 3. Categories ───────────────────────────────────────────── */}
        <div
          className={`mt-7 transition-all duration-700 delay-150 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
          }`}
        >
          {segmentsPresent.length >= 2 && (
            <SegmentChips segments={segmentsPresent} selected={selectedSegment} onSelect={setSelectedSegment} />
          )}
          {cuisineOptions.length > 0 && (
            <div className={segmentsPresent.length >= 2 ? "mt-3" : ""}>
              <CuisineDropdown
                label={cuisineLabel}
                options={cuisineOptions}
                selected={selectedCuisine}
                onSelect={setSelectedCuisine}
              />
            </div>
          )}
        </div>

        {/* ── 3b. Quick Filters ───────────────────────────────────────────── */}
        <div
          className={`mt-4 transition-all duration-700 delay-175 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
          }`}
        >
          <QuickFiltersBar selected={quickFilters} onToggle={toggleQuickFilter} />
        </div>

        {/* ── 4. Restaurantes Próximos ────────────────────────────────── */}
        <div
          className={`mt-8 transition-all duration-700 delay-200 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
          }`}
        >
          <SectionHeader
            title={listTitle}
            subtitle={
              locationLoading
                ? "Obtendo sua localização..."
                : locationError
                ? "Exibindo todas as lojas disponíveis"
                // NAO prometer prazo aqui: nao existe estimativa de entrega no
                // sistema, e o texto fixo "Entrega em ate 30 min" era so uma
                // frase escrita a mao. Este subtitulo descreve o que a tela de
                // fato faz — backend ordena por distancia, front poe os abertos
                // na frente.
                : "Abertos primeiro, mais perto de você"
            }
          />

          {/* 🔴 ESTA FAIXA ERA UM PORTÃO — corrigido em 21/10/2026.
              Antes ela substituía a LISTA INTEIRA quando a cidade era
              desconhecida: o visitante novo chegava do Instagram e não via uma
              única loja, com cinco abertas atrás da tela. Agora é aviso, e a
              lista aparece embaixo. Ver o comentário em public_restaurants.py.

              Só aparece quando HÁ loja pra mostrar — sem loja, quem fala é o
              estado vazio logo abaixo, que já explica melhor. */}
          {precisaCidade && !isLoading && !locationLoading && filteredRestaurants.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3">
              <span className="text-xl leading-none">📍</span>
              <p className="flex-1 min-w-[12rem] text-sm text-orange-900">
                Estas são as lojas de <strong>todas as cidades</strong> que o
                Inksa atende. Diga a sua para ver só quem entrega até você.
              </p>
              <button
                onClick={() => setShowCityMenu(true)}
                className="px-4 py-2 min-h-[44px] bg-orange-500 text-white text-sm font-bold rounded-full hover:bg-orange-600 transition-colors"
              >
                Escolher cidade
              </button>
            </div>
          )}

          {isLoading || locationLoading ? (
            <RestaurantSkeletonGrid count={6} />
          ) : filteredRestaurants.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-2xl border border-gray-100 shadow-sm">
              <div className="text-5xl mb-4">🍽️</div>
              <p className="text-gray-700 font-semibold text-lg">Nenhuma loja encontrada</p>
              <p className="text-gray-400 text-sm mt-1">
                {searchTerm ? `Sem resultados para "${searchTerm}"` : "Tente mudar o filtro ou a localização."}
              </p>
              {searchTerm && (
                <button
                  onClick={() => { setSearchTerm(""); setSelectedSegment("Todos"); setSelectedCuisine("Todos"); }}
                  className="mt-4 px-5 py-2 min-h-[44px] bg-orange-500 text-white text-sm font-semibold rounded-full hover:bg-orange-600 transition-colors"
                >
                  Limpar filtros
                </button>
              )}
              {/* Aqui é onde a pessoa está a um toque de desinstalar: procurou e
                  não achou. Em vez de deixá-la ir embora calada, pergunta o que
                  ela queria — vira lead pro Diego e motivo pra ela voltar. */}
              <div className="mt-6 mx-auto max-w-lg text-left">
                <SugerirRestaurante />
              </div>
            </div>
          ) : (
            <>
              {/* Open restaurants first */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredRestaurants
                  .map((restaurant, i) => (
                    <div
                      key={restaurant.id}
                      className="transition-all duration-500"
                      style={{ animationDelay: `${i * 60}ms` }}
                    >
                      <RestaurantCard restaurant={restaurant} />
                    </div>
                  ))}
              </div>
              <p className="text-center text-xs text-gray-400 mt-6">
                {/* "loja", não "restaurante": a mesma lista já pode trazer pet
                    shop e padaria, e contar tudo como restaurante mente. */}
                {filteredRestaurants.length} loja{filteredRestaurants.length !== 1 ? "s" : ""} encontrada{filteredRestaurants.length !== 1 ? "s" : ""}
              </p>
              {/* Sentinela do scroll infinito */}
              {hasMore && (
                <div ref={sentinelRef} className="py-6 flex justify-center">
                  {loadingMore && (
                    <div className="w-6 h-6 border-2 border-orange-200 border-t-orange-500 rounded-full animate-spin" />
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* ── 5. Favoritos ────────────────────────────────────────────── */}
        {!isLoading && favoriteRestaurants.length > 0 && (
          <div
            className={`mt-10 transition-all duration-700 delay-300 ${
              mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
            }`}
          >
            <SectionHeader
              title="Seus Favoritos"
              subtitle="Lojas que você curtiu"
              linkTo="/"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {favoriteRestaurants.slice(0, 6).map((r) => (
                <FavoriteCard key={r.id} restaurant={r} />
              ))}
            </div>
          </div>
        )}

        {/* Com a vitrine curta, quem chegou ao fim da lista viu tudo o que
            existe — e é aí que ele percebe que falta a loja dele.
            Aparece só até 8 lojas: com catálogo cheio isso vira ruído. */}
        {!isLoading && filteredRestaurants.length > 0 && filteredRestaurants.length <= 8 && (
          <div className="mt-10 mx-auto max-w-lg">
            <SugerirRestaurante compacto />
          </div>
        )}

        {/* ── Footer hint ─────────────────────────────────────────────── */}
        {!isLoading && filteredRestaurants.length > 0 && (
          <div className="mt-10 flex items-center justify-center gap-3 text-gray-300">
            <div className="flex-1 h-px bg-gray-100" />
            <span className="text-xs font-medium">Inksa Delivery</span>
            <div className="flex-1 h-px bg-gray-100" />
          </div>
        )}
      </div>
    </div>
  );
}
