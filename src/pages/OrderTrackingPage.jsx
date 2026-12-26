import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  ArrowLeft, Phone, Star, Clock, CheckCircle, ChefHat, Bike, MapPin, Package, MessageCircle, Check,
} from "lucide-react";
import { supabase } from "../services/restaurantService";
import { CLIENT_API_URL, createAuthHeaders } from "../services/api";
import ChatModal from "../components/ChatModal";
import LiveTrackingMap, { etaMinutes } from "../components/LiveTrackingMap";
import { numeroPedido } from '../utils/pedidoNumero';
import { brl } from '../utils/dinheiro';
import { useToast } from '../context/ToastContext.jsx';
import { useConfirm } from '../components/ConfirmProvider.jsx';
import { cancelOrderByClient } from '../services/orderService';
import { mensagemDeErro } from '../utils/mensagemDeErro.js';

// Extrai {lat,lng} de varias formas possiveis (objeto JSON ou campos soltos)
function parseCoord(...candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const lat = c.lat ?? c.latitude ?? c.client_latitude;
    const lng = c.lng ?? c.lon ?? c.longitude ?? c.client_longitude;
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (Number.isFinite(nLat) && Number.isFinite(nLng) && (nLat !== 0 || nLng !== 0)) {
      return { lat: nLat, lng: nLng };
    }
  }
  return null;
}

// ─── Stage definitions ───────────────────────────────────────────────────────
const STAGES = [
  // O texto deste primeiro passo MUDA conforme a loja aceita ou não — ver
  // estagiosPara() logo abaixo. O rótulo fixo dizia "Pedido recebido / A loja
  // recebeu seu pedido" já em `pending`, e `pending` é justamente o estado em
  // que a loja AINDA NÃO aceitou. O cliente lia aquilo como confirmação, e se
  // a loja recusasse depois parecia que a Inksa tinha voltado atrás.
  { key: "pending",   label: "Pedido enviado",        emoji: "✅", icon: CheckCircle, msg: "Aguardando a loja confirmar." },
  { key: "preparing", label: "Loja preparando", emoji: "🍳", icon: ChefHat,     msg: "A cozinha está no trabalho!" },
  { key: "ready",     label: "Pedido pronto",          emoji: "📦", icon: Package,     msg: "Pronto! Aguardando um entregador retirar." },
  { key: "delivering",label: "Saiu para entrega",      emoji: "🛵", icon: Bike,        msg: "Seu pedido está a caminho de você!" },
  { key: "delivered", label: "Entregue!",              emoji: "🎉", icon: MapPin,      msg: "Aproveite sua refeição! 😊" },
];

// 'ready' = restaurante marcou pronto, mas AINDA NÃO há entregador → estágio
// "Pedido pronto" (não "Saiu para entrega", que só vale quando o entregador
// realmente retirou e está indo, status 'delivering'/'picked_up'/'on_the_way').
const STATUS_TO_STAGE = {
  pending: 0, accepted: 1, preparing: 1,
  ready: 2, accepted_by_delivery: 2,
  delivering: 3, picked_up: 3, on_the_way: 3, delivered: 4,
};

/**
 * Os passos com o primeiro escrito de acordo com a realidade.
 *
 * Enquanto o pedido está `pending`, a loja recebeu mas NÃO aceitou — e o
 * cliente precisa saber que ainda depende de alguém do outro lado. Depois que
 * aceita, o mesmo passo vira confirmação de verdade.
 *
 * Prometer confirmação antes da hora é o tipo de mentira que só aparece
 * quando dá errado: a loja recusa, e quem cancelou o pedido, aos olhos do
 * cliente, foi a Inksa.
 */
function estagiosPara(status, retirada = false, entregaPropria = false) {
  const aindaEsperando = String(status || '').toLowerCase() === 'pending';
  const primeiro = aindaEsperando
    ? STAGES[0]
    : { ...STAGES[0], label: "Pedido aceito", msg: "A loja confirmou seu pedido." };

  // RETIRADA NO LOCAL: não existe "Saiu para entrega" — ninguém sai com o
  // pedido. Deixar o passo cinza na linha do tempo promete uma etapa que nunca
  // vai acontecer, e o cliente fica esperando um entregador que não existe.
  // Os textos dos outros passos também mudam: "aguardando um entregador
  // retirar" é exatamente o oposto do que acontece aqui.
  if (retirada) {
    return [
      primeiro,
      STAGES[1],
      { ...STAGES[2], label: "Pronto para retirada",
        msg: "Pode vir buscar! Mostre o código no balcão." },
      { ...STAGES[4], label: "Retirado!", msg: "Obrigado pela preferência! 😊" },
    ];
  }

  // ENTREGA PRÓPRIA: a loja leva com a equipe dela, não há entregador Inksa.
  // "Aguardando um entregador retirar" é literalmente o oposto do que
  // acontece — o cliente fica olhando o mapa esperando uma moto que nunca vai
  // ser despachada, enquanto o pedido já saiu pela porta da loja.
  //
  // Mesmos cinco passos, só a fala muda: aqui existe sim um "saiu para
  // entrega", diferente da retirada no local.
  if (entregaPropria) {
    return [
      primeiro,
      STAGES[1],
      { ...STAGES[2], msg: "Pronto! A loja já vai sair para entregar." },
      { ...STAGES[3], msg: "A loja saiu para entregar o seu pedido!" },
      STAGES[4],
    ];
  }

  return [primeiro, ...STAGES.slice(1)];
}

// Na retirada a linha do tempo tem 4 passos em vez de 5: 'delivered' é o
// QUARTO (índice 3), não o quinto. Sem este mapa próprio o pedido entregue
// apontaria para um passo que não existe e a linha ficaria sem o último aceso.
const STATUS_TO_STAGE_RETIRADA = {
  pending: 0, accepted: 1, preparing: 1,
  ready: 2, accepted_by_delivery: 2,
  delivered: 3,
};

// ─── Countdown ───────────────────────────────────────────────────────────────
// Sem default para estimatedMinutes: o antigo "= 30" fazia a tela inventar um
// prazo quando nao havia estimativa nenhuma. Prazo ou e real ou nao aparece.
function CountdownTimer({
  estimatedMinutes,
  startedAt,
  label = "Chega em aproximadamente",
  doneLabel = "Chegou!",
  doneText = "🎉 Aqui está!",
  // Só quem SABE que chegou pode dizer que chegou. Ver `chegou` abaixo.
  entregue = false,
}) {
  const [remaining, setRemaining] = useState(null);

  // ── O PRAZO É ANCORADO, NÃO RECALCULADO ───────────────────────────────────
  //
  // O relógio andava pra trás: 1:59, 1:58, 1:57… e voltava pra 2:00.
  //
  // Duas causas somadas:
  //   1. a tela passava `startedAt={Date.now()}` — valor NOVO a cada
  //      renderização, e a página repinta a cada 6s por causa do polling.
  //      Toda repintura reiniciava a contagem.
  //   2. a estimativa vem do GPS do entregador e muda quando ele anda. Sem
  //      âncora, cada recálculo empurrava o fim pra frente de novo.
  //
  // Agora existe UM instante-alvo, guardado. Ele só é substituído quando a
  // nova estimativa discorda dele em mais de um minuto — aí é mudança real
  // (trânsito, caminho errado) e vale corrigir. Diferença menor é ruído de
  // GPS, e ruído de GPS não pode fazer o relógio do cliente andar pra trás.
  const prazoRef = useRef(null);

  useEffect(() => {
    const mins = Number(estimatedMinutes);
    if (!Number.isFinite(mins)) { prazoRef.current = null; return; }
    // Com base estável (hora que a loja aceitou), o prazo sai dela. Sem base,
    // conta a partir de agora — mas só na primeira vez.
    const base = startedAt ? new Date(startedAt).getTime() : Date.now();
    const alvo = (Number.isNaN(base) ? Date.now() : base) + mins * 60000;
    const atual = prazoRef.current;
    // Prazo já vencido volta a aceitar QUALQUER estimativa nova, sem o filtro
    // de um minuto. O filtro existe pra o relógio não tremer enquanto conta;
    // depois que ele zerou, não há mais o que proteger — e sem esta linha ele
    // ficaria preso em "chegando a qualquer momento" mesmo com o GPS dizendo
    // que ainda faltam três minutos.
    const venceu = atual != null && atual <= Date.now();
    if (atual == null || venceu || Math.abs(alvo - atual) > 60000) prazoRef.current = alvo;
  }, [estimatedMinutes, startedAt]);

  useEffect(() => {
    const tick = () => {
      const prazo = prazoRef.current;
      if (prazo == null) { setRemaining(null); return; }
      setRemaining(Math.max(0, (prazo - Date.now()) / 60000));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [estimatedMinutes, startedAt]);

  // sem estimativa real -> nao desenha nada (melhor vazio que inventado)
  if (remaining === null || !Number.isFinite(Number(estimatedMinutes))) return null;
  const mins = Math.floor(remaining);
  const secs = Math.floor((remaining - mins) * 60);

  // ⚠️ ESTIMATIVA ZERADA NÃO É CHEGADA.
  //
  // Antes, `remaining === 0` disparava "Chegou! / 🎉 Aqui está!". Mas o zero
  // só diz que a ESTIMATIVA acabou — e estimativa acaba antes da pessoa
  // quando o entregador pega um farol, sobe uma ladeira ou erra a rua. No
  // pedido #1002 a tela anunciou a chegada com o entregador ainda pedalando.
  //
  // Anunciar chegada que não houve é a pior mentira que esta tela pode contar:
  // o cliente desce, abre a porta, e não tem ninguém. Agora quem autoriza esse
  // texto é o STATUS do pedido, que é fato, não previsão.
  const arrived = entregue;
  const estourou = remaining === 0 && !entregue;

  return (
    <div className="bg-gradient-to-r from-orange-500 to-red-500 rounded-2xl p-6 text-white text-center mb-5 shadow-lg shadow-orange-200">
      <p className="text-sm font-medium opacity-90 mb-1">
        {arrived ? doneLabel : estourou ? "O entregador está bem perto" : label}
      </p>
      {arrived ? (
        <p className="text-3xl sm:text-4xl font-black">{doneText}</p>
      ) : estourou ? (
        // Passou da estimativa e ainda não chegou: diz isso, sem número.
        // Um "0 min 00s" parado na tela parece app travado.
        <p className="text-2xl sm:text-3xl font-black">Chegando a qualquer momento</p>
      ) : (
        <div className="flex items-end justify-center gap-1">
          <span className="text-5xl sm:text-6xl font-black leading-none">{mins}</span>
          <span className="text-xl sm:text-2xl mb-1">min</span>
          <span className="text-xl sm:text-2xl mb-1 ml-2 opacity-70">{String(secs).padStart(2, "0")}s</span>
        </div>
      )}
    </div>
  );
}

// ─── Timeline ────────────────────────────────────────────────────────────────
function Timeline({ currentStage, status, retirada = false, entregaPropria = false }) {
  const STAGES = estagiosPara(status, retirada, entregaPropria);
  return (
    <div>
      {STAGES.map((stage, idx) => {
        const done = idx < currentStage;
        const active = idx === currentStage;
        return (
          <div key={stage.key} className="flex gap-4">
            <div className="flex flex-col items-center">
              <div
                className={`w-11 h-11 rounded-full flex items-center justify-center text-lg flex-shrink-0 transition-all duration-500
                  ${done ? "bg-green-500 shadow-md shadow-green-200 text-white"
                    : active ? "bg-orange-500 shadow-lg shadow-orange-300 animate-pulse text-white"
                    : "bg-gray-100 text-gray-400"}`}
              >
                {/* O EMOJI IGNORAVA A COR DA BOLINHA. A bolinha ja define
                    `text-white` quando ativa e `text-gray-400` quando o
                    estagio ainda nao chegou -- mas emoji tem cor propria e
                    nao obedece. Resultado: o estagio FUTURO, que o
                    `opacity-40` tenta apagar, aparecia colorido e chamando
                    atencao igual ao atual, desmanchando a unica coisa que
                    esta tela precisa comunicar: onde o pedido esta agora.
                    O icone lucide ja estava definido em cada estagio
                    (`icon:`), so nao era usado. */}
                {done
                  ? <Check className="h-5 w-5" aria-hidden="true" />
                  : <stage.icon className="h-5 w-5" aria-hidden="true" />}
              </div>
              {idx < STAGES.length - 1 && (
                <div className={`w-0.5 my-1 flex-1 min-h-[2rem] transition-all duration-700
                  ${done ? "bg-green-400" : "bg-gray-200"}`} />
              )}
            </div>

            <div className={`pb-5 pt-2 flex-1 min-h-[3rem] transition-opacity duration-300 ${!done && !active ? "opacity-40" : ""}`}>
              <p className={`font-bold text-sm ${active ? "text-orange-600" : done ? "text-green-700" : "text-gray-500"}`}>
                {stage.label}
              </p>
              {active && <p className="text-xs text-gray-500 mt-0.5">{stage.msg}</p>}
              {done && <p className="text-xs text-green-600 mt-0.5">Concluído ✓</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Animated track "map" ─────────────────────────────────────────────────────
function TrackMap({ stage }) {
  const positions = [5, 28, 52, 76, 95];
  const pct = positions[Math.min(stage, 4)];

  return (
    <div className="bg-gradient-to-b from-green-100 to-blue-50 h-40 relative overflow-hidden rounded-2xl">
      {/* Road */}
      <div className="absolute bottom-10 left-4 right-4 h-8 bg-gray-600 rounded-full shadow-inner flex items-center px-3 gap-2">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="flex-1 h-1 bg-white/40 rounded-full" />
        ))}
      </div>

      {/* Restaurant marker */}
      <div className="absolute bottom-8 left-5 text-2xl" title="Loja">🏪</div>

      {/* Driver emoji animating */}
      <div
        className="absolute bottom-9 text-2xl transition-all duration-1000 ease-in-out"
        style={{ left: `calc(${pct}% - 14px)` }}
      >
        🛵
      </div>

      {/* You marker */}
      <div className="absolute bottom-8 right-5 text-2xl" title="Você">📍</div>

      {/* Labels */}
      <div className="absolute top-3 left-5 text-xs font-bold text-gray-600 bg-white/80 px-2 py-0.5 rounded-full">Loja</div>
      <div className="absolute top-3 right-5 text-xs font-bold text-gray-600 bg-white/80 px-2 py-0.5 rounded-full">Você</div>
    </div>
  );
}

// ─── Driver card ──────────────────────────────────────────────────────────────
function DriverCard({ driver }) {
  if (!driver) return null;
  const initials = ((driver.first_name || driver.name || "?")[0]).toUpperCase();

  return (
    <div className="bg-white rounded-2xl shadow-md p-4 mb-5 border border-gray-100">
      <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Seu Entregador</p>
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-gradient-to-br from-orange-400 to-red-500 flex items-center justify-center text-white text-xl font-bold flex-shrink-0 overflow-hidden">
          {driver.avatar_url
            ? <img src={driver.avatar_url} alt="" className="w-full h-full object-cover" />
            : initials}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-gray-800 truncate">
            {driver.first_name || driver.name || "Entregador"} {driver.last_name || ""}
          </p>
          {/* NOTA SÓ QUANDO EXISTE.
              Estava `(+driver.rating || 5).toFixed(1)`: entregador sem
              avaliação nenhuma aparecia com 5,0 ★. Hoje TODOS os seis estão
              com rating 0, então todo cliente veria uma nota máxima que
              ninguém ganhou — e a primeira avaliação real só poderia piorar
              esse número. Inventar reputação é pior que não ter. */}
          {Number(driver.rating) > 0 ? (
            <div className="flex items-center gap-1 text-yellow-500">
              <Star className="w-3.5 h-3.5 fill-current" />
              <span className="text-sm font-semibold text-gray-700">
                {Number(driver.rating).toFixed(1)}
              </span>
            </div>
          ) : (
            <p className="text-xs text-gray-400">Novo por aqui</p>
          )}
          {driver.vehicle_plate && (
            <p className="text-xs text-gray-500 mt-0.5">🛵 {driver.vehicle_plate}</p>
          )}
        </div>
        {driver.phone && (
          <a
            href={`tel:${driver.phone}`}
            className="w-11 h-11 bg-green-500 rounded-full flex items-center justify-center text-white hover:bg-green-600 transition-colors flex-shrink-0 shadow-md"
          >
            <Phone className="w-5 h-5" />
          </a>
        )}
      </div>
    </div>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
function Skeleton() {
  return (
    <div className="p-4 max-w-md mx-auto animate-pulse">
      <div className="h-32 bg-orange-200 rounded-2xl mb-5" />
      <div className="h-40 bg-gray-200 rounded-2xl mb-5" />
      <div className="h-20 bg-gray-200 rounded-2xl mb-5" />
      <div className="h-64 bg-gray-100 rounded-2xl" />
    </div>
  );
}

// Status que encerram um pedido. Usado para escolher QUAL pedido abrir quando
// o id da URL não serve: quem abre o acompanhamento quer ver o que está
// acontecendo agora, não o que já terminou.
// A PARTIR DE QUANTOS MINUTOS a espera deixa de ser normal.
//
// A loja que está com alguém no painel aceita rapido: medido nos pedidos desde
// 01/10/2026, a Burguer recanto leva 4,6 min de média e o Yo!Frango 1,9. Oito
// minutos não acusa quem está só ocupado, e pega quem não está lá.
//
// O número NÃO controla o botão de cancelar — esse aparece desde o primeiro
// segundo, porque o direito de desistir é de quem pagou, não nosso. O que o
// limite muda é o TOM: antes dele a tela acalma, depois dela ela conta a
// verdade.
const MIN_ESPERA_ESTRANHA = 8;

const STATUS_FINAIS = ['delivered', 'cancelled', 'canceled', 'delivery_failed', 'refused', 'rejected'];

// Último pedido REAL desta pessoa. Só é chamada quando o backend responde 404,
// e por isso ela nunca pode lançar: se também falhar, devolve null e quem
// chamou cai no caminho manso (a lista de pedidos).
async function pedidoMaisRecente() {
  try {
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), 8000);
    let r;
    try {
      r = await fetch(`${CLIENT_API_URL}/api/orders`, {
        headers: { ...createAuthHeaders(), Accept: "application/json" },
        signal: ctrl.signal,
      });
    } finally { clearTimeout(id); }
    if (!r?.ok) return null;
    const j = await r.json();
    // O backend já devolve ordenado por created_at DESC.
    const lista = Array.isArray(j) ? j : (j.data || []);
    if (!lista.length) return null;
    const vivo = lista.find(
      (o) => o?.id && !STATUS_FINAIS.includes(String(o.status || '').toLowerCase()));
    return (vivo || lista[0])?.id || null;
  } catch {
    return null;
  }
}

// ─── Main page ────────────────────────────────────────────────────────────────
export function OrderTrackingPage() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const confirm = useConfirm();

  const [order, setOrder] = useState(null);
  const [driver, setDriver] = useState(null);
  // Espelho do driver pra decidir, DENTRO do fetch, se já temos o perfil —
  // sem pôr `driver` nas dependências do callback (o que recriaria o
  // polling a cada resposta e ligaria dois temporizadores).
  const driverRef = useRef(null);
  // Desvio de 404: guarda o ID DE ONDE saímos, não um booleano.
  // Precisa ser o id porque chegam respostas ATRASADAS: o polling de 6s
  // dispara várias buscas do id velho, e elas voltam DEPOIS do desvio já
  // ter acontecido. Com booleano, a segunda resposta via a trava marcada e
  // mostrava erro numa tela que tinha dado certo — foi o que o teste local
  // pegou: URL correta e tela de erro ao mesmo tempo.
  const redirecionado404 = useRef(null);
  const [currentStage, setCurrentStage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [delivererLocation, setDelivererLocation] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [cancelando, setCancelando] = useState(false);

  // O mapa muda na retirada porque a linha do tempo tem um passo a menos.
  // Recebe o pedido inteiro em vez de só o status: o índice depende dos dois.
  const applyStatus = useCallback((status, ehRetirada = false) => {
    const mapa = ehRetirada ? STATUS_TO_STAGE_RETIRADA : STATUS_TO_STAGE;
    setCurrentStage(mapa[status] ?? 0);
  }, []);

  // Corta qualquer busca acessória em 8s. Sem isto, uma requisição pendurada
  // fica presa até o navegador desistir (o que pode levar minutos) e cada
  // ciclo do polling empilha mais uma.
  const comPrazo = (url) => {
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), 8000);
    return fetch(url, { headers: createAuthHeaders(), signal: ctrl.signal })
      .catch(() => null)
      .finally(() => clearTimeout(id));
  };

  const fetchOrder = useCallback(async () => {
    // Ligada quando a tela decide sair de cena por 404. Serve pra NÃO
    // desligar o esqueleto no finally: sem isto a tela pisca um render com
    // `order` nulo entre o desvio e a saída.
    let saindoDaTela = false;
    try {
      // ⚠️ PRAZO NA BUSCA PRINCIPAL TAMBÉM.
      //
      // Sem isto, uma requisição que fica pendurada (rede oscilando, celular
      // trocando de Wi-Fi pra 4G) segura a tela no esqueleto cinza ATÉ O
      // NAVEGADOR DESISTIR — o que no iPhone pode levar minutos. De fora, o
      // acompanhamento simplesmente "não abre", sem erro e sem explicação.
      //
      // Uma tela nunca deveria poder esperar pra sempre. 12s é bem mais que o
      // normal (a rota responde em ~0,3s) e bem menos que a paciência de
      // alguém esperando comida.
      const ctrlPrincipal = new AbortController();
      const prazoPrincipal = setTimeout(() => ctrlPrincipal.abort(), 12000);
      let res;
      try {
        res = await fetch(`${CLIENT_API_URL}/api/orders/${orderId}`, {
          headers: { ...createAuthHeaders(), Accept: "application/json" },
          signal: ctrlPrincipal.signal,
        });
      } finally {
        clearTimeout(prazoPrincipal);
      }
      if (!res.ok) {
        // ⚠️ Esta linha dizia "Pedido não encontrado" pra QUALQUER resposta
        // ruim — sessão expirada, backend reiniciando, rate limit. O cliente
        // mais fiel da plataforma levou esse susto em 12/12/2026 com o pedido
        // #1044 ACEITO e intacto no banco: ele achou que o pedido tinha sumido
        // e foi pro WhatsApp. O pedido estava perfeito; quem mentiu foi a tela.
        //
        // Dizer "não encontrado" sobre dinheiro que a pessoa já gastou é o
        // pior erro possível: ela não sabe se perdeu o pedido ou o dinheiro.
        // Mesma família de utils/mensagemDeErro.js — mensagem que não
        // distingue os casos não ajuda em nenhum deles.
        if (res.status === 401 || res.status === 403) {
          throw new Error("Sua sessão expirou. Entre de novo para ver o pedido.");
        }
        if (res.status === 404) {
          // ⚠️ 404 AQUI QUASE NUNCA SIGNIFICA "O PEDIDO SUMIU".
          //
          // A rota é /api/orders/<uuid> escopada ao dono: ela só responde 404
          // se o id não for UUID, não existir, ou não ser desta pessoa. Nos
          // três casos o defeito está no ID QUE CHEGOU NA URL, e não no pedido.
          //
          // E esse id vem do localStorage (`last_order_id`), gravado ANTES de
          // sair pro checkout do Asaas. Quem paga no cartão sai do app e volta
          // — e o localStorage do APK, do navegador e do WhatsApp são três
          // lugares diferentes. O id pode voltar vazio ou de um pedido velho.
          //
          // 12 e 13/12/2026, os dois pedidos do Rodrigo: a tela afirmou que o
          // pedido não existia com o dinheiro JÁ DEBITADO no cartão. Não há
          // mensagem pior, e ela estava errada as duas vezes.
          //
          // Então: em vez de acusar sumiço, vai buscar o pedido de verdade.
          if (!redirecionado404.current) {
            redirecionado404.current = orderId;      // de ONDE saímos
            saindoDaTela = true;
            const alvo = await pedidoMaisRecente();
            if (alvo && alvo !== orderId) {
              navigate(`/pedido/${alvo}/acompanhar`, { replace: true });
            } else {
              navigate('/meus-pedidos', { replace: true });
            }
            return;   // sai sem setError: a tela está saindo de cena
          }
          if (redirecionado404.current === orderId) {
            // Resposta atrasada da busca do id VELHO, disparada antes do desvio.
            // A tela já está indo embora: calar é o certo.
            saindoDaTela = true;
            return;
          }
          // 404 no DESTINO do desvio — aí é erro de verdade, e não há segunda
          // tentativa: desviar de novo seria o laço que a trava existe pra evitar.
          throw new Error("Não consegui abrir este pedido. Ele está na sua lista em Meus Pedidos.");
        }
        if (res.status === 429) {
          throw new Error("Muitas tentativas seguidas. Espere alguns segundos e toque em Tentar de novo.");
        }
        // 5xx, 502 de deploy, proxy caído: o pedido NÃO está em risco, e é
        // isso que a pessoa precisa ler antes de qualquer outra coisa.
        throw new Error("Não consegui carregar agora, mas seu pedido continua valendo. Toque em Tentar de novo.");
      }
      const json = await res.json();
      const ord = json.data ?? json;
      setOrder(ord);
      applyStatus(ord.status, !!ord.is_pickup);
      // ⚠️ A TELA JÁ PODE APARECER AQUI.
      //
      // `setLoading(false)` ficava lá embaixo, no finally — ou seja, só depois
      // das buscas do PERFIL e da POSIÇÃO do entregador. Quando eu acrescentei
      // a terceira busca, virou isto: qualquer uma delas lenta (ou pendurada)
      // segurava a tela inteira no esqueleto cinza, mesmo com o pedido já em
      // mãos. Foi o que o Diego viu — acompanhamento que não abre.
      //
      // Perfil e posição são ENFEITE do pedido, não pré-requisito: entram
      // quando chegarem. O que a pessoa abriu a tela pra ver é o status.
      setLoading(false);

      if (ord.delivery_id) {
        // ⚠️ PERFIL DO ENTREGADOR: UMA VEZ SÓ, NÃO A CADA 6 SEGUNDOS.
        //
        // Nome, foto e placa não mudam durante a entrega. Buscar isso a cada
        // ciclo do polling triplicou as requisições da tela — e o Diego sentiu
        // como "as telas estão demorando mais pra carregar". Agora só busca
        // quando ainda não tem, ou quando trocou o entregador.
        if (!driverRef.current || driverRef.current.__id !== ord.delivery_id) {
          const dr = await comPrazo(`${CLIENT_API_URL}/api/delivery/public-profile/${ord.delivery_id}`);
          if (dr?.ok) {
            const dj = await dr.json();
            const d = { ...(dj.data ?? dj), __id: ord.delivery_id };
            driverRef.current = d;
            setDriver(d);
          }
        }

        // POSIÇÃO AO VIVO — vem de /api/deliveries/<pedido>/location, que é
        // onde o app do entregador grava (PATCH). Antes esta tela não pedia
        // isso a ninguém: `setDelivererLocation` estava declarado e NUNCA era
        // chamado, então `delivererLocation` era null pra sempre e o
        // entregador jamais apareceu no mapa de nenhum cliente. Descoberto no
        // primeiro pedido real, 29/08/2026.
        //
        // 404 é normal e não é erro: significa "o entregador ainda não mandou
        // posição neste pedido". Nesse caso o marcador simplesmente não
        // aparece, que é melhor do que mostrar uma posição velha.
        const loc = await comPrazo(`${CLIENT_API_URL}/api/deliveries/${orderId}/location`);
        if (loc?.ok) {
          const lj = await loc.json();
          const p = lj.data ?? lj;
          if (p?.latitude != null && p?.longitude != null) setDelivererLocation(p);
        }
      }
    } catch (e) {
      // AbortError = estourou o prazo. Mensagem diferente porque a ação
      // também é diferente: aqui não adianta voltar, adianta tentar de novo.
      setError(e?.name === 'AbortError'
        ? "A conexão demorou demais. Toque em Tentar de novo."
        : (e.message || "Erro ao carregar pedido."));
    } finally {
      if (!saindoDaTela) setLoading(false);
    }
  }, [orderId, applyStatus, navigate]);

  useEffect(() => { fetchOrder(); }, [fetchOrder]);

  // Atualização periódica (polling) do status. O realtime abaixo depende de RLS
  // e de o cliente estar autenticado no supabase-js; como aqui a auth é via
  // backend (o supabase-js roda anônimo), os eventos de `orders` podem não
  // chegar — e o cliente ficava tendo que sair e voltar pra ver o status mudar.
  // O polling garante o avanço sozinho. Para quando entregue/falhou.
  useEffect(() => {
    if (currentStage >= 4 || order?.status === 'delivery_failed'
        || ['cancelled', 'canceled'].includes(order?.status)) return;
    const id = setInterval(fetchOrder, 6000);
    const onVis = () => { if (document.visibilityState === 'visible') fetchOrder(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [fetchOrder, currentStage, order?.status]);

  // Aviso de nova mensagem do entregador (estilo WhatsApp) mesmo com o chat
  // fechado: checa as mensagens a cada 8s; se chegou uma nova do entregador,
  // acende o badge do botão "Falar com entregador". Usa o endpoint autenticado
  // (o realtime do Supabase não entrega o chat aqui).
  const lastChatIdRef = useRef(null);
  // Marca que a linha de base já foi definida. Antes usávamos só o id da última
  // mensagem: com a conversa VAZIA saíamos antes de definir a base, então a
  // PRIMEIRA mensagem do entregador era tratada como "base" e não acendia o
  // aviso — só a segunda acendia. Com esta flag a base é definida na primeira
  // resposta mesmo sem mensagem nenhuma, e a 1ª mensagem já avisa.
  const baselineDoneRef = useRef(false);
  useEffect(() => {
    lastChatIdRef.current = null;
    baselineDoneRef.current = false;
    if (!orderId || !order?.delivery_id) return;
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch(`${CLIENT_API_URL}/api/chat/${orderId}/messages`, { headers: createAuthHeaders() });
        if (!alive || !res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : (data?.messages || data?.data || []);
        const last = list.length ? list[list.length - 1] : null;
        if (!baselineDoneRef.current) {
          baselineDoneRef.current = true;
          lastChatIdRef.current = last?.id ?? null;
          return;
        }
        if (!last) return;
        if (last.id !== lastChatIdRef.current) {
          lastChatIdRef.current = last.id;
          const fromDriver = (last.sender_type || last.sender) === 'delivery';
          if (fromDriver && !chatOpen) {
            setChatUnread((n) => n + 1);
            try {
              const ctx = new (window.AudioContext || window.webkitAudioContext)();
              const o = ctx.createOscillator(); const g = ctx.createGain();
              o.connect(g); g.connect(ctx.destination);
              o.frequency.value = 880; o.type = 'sine';
              g.gain.setValueAtTime(0.2, ctx.currentTime);
              g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
              o.start(); o.stop(ctx.currentTime + 0.25);
            } catch { /* sem som se o browser bloquear */ }
          }
        }
      } catch { /* silencioso */ }
    };
    check();
    const id = setInterval(check, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [orderId, order?.delivery_id, chatOpen]);

  // Realtime: order status
  // ── Realtime do Supabase REMOVIDO (auditoria de 18/08/2026) ────────────────
  //
  // Havia aqui uma inscrição em postgres_changes que NUNCA entregou um evento
  // sequer. A política de RLS resolve o dono comparando auth.uid() com colunas
  // que apontam pro PERFIL, não pro usuário do auth — medido no banco:
  // client_profiles.id = user_id em 0 de 24, delivery_profiles em 0 de 6 (só
  // restaurant_profiles casa, 17 de 17). E nenhum app chama
  // supabase.auth.setSession: todos conectam como anon puro, então auth.uid()
  // é NULL e nenhuma política casa.
  //
  // Provado com a chave anon do pacote publicado:
  //   GET /rest/v1/orders  ->  0 linhas
  //   GET /rest/v1/chat_messages  ->  0 linhas
  //   GET /rest/v1/delivery_tracking  ->  0 linhas
  // Sem leitura não há evento: o canal conectava e ficava mudo.
  //
  // Isso está CERTO em segurança (nenhum anônimo lê pedido ou conversa alheia).
  // O problema era o canal existir e PARECER que funcionava — em 18/08 essa
  // aparência me levou a afrouxar o polling de 6s pra 20s "porque o realtime
  // cobre". Não cobria.
  //
  // O que ele prometia já vem por dois caminhos que funcionam: o POLLING desta
  // mesma tela (app aberto) e o PUSH do FCM (app em segundo plano).
  //
  // PRA RESSUSCITAR seriam DUAS coisas, nesta ordem: (1) os apps abrirem sessão
  // no Supabase com setSession e (2) reescrever as políticas pra resolver o
  // perfil (client_id IN (SELECT id FROM client_profiles WHERE user_id =
  // auth.uid())). Mexer só numa das duas não liga nada.


  // Realtime: driver location
  // ── Realtime REMOVIDO (auditoria de 18/08/2026) ────────────────────────────
  // Canal que nunca entregou evento: a RLS compara auth.uid() com colunas que
  // apontam pro PERFIL, e os apps conectam como anon puro (sem setSession),
  // então auth.uid() é NULL. Testado com a chave anon publicada: leitura de
  // orders / delivery_profiles / delivery_tracking devolve 0 linhas — e sem
  // leitura não há evento. Quem entrega isso é o polling desta mesma tela.
  // Detalhes completos e o caminho pra ressuscitar: ver a nota no ChatModal.


  // Realtime: localização do entregador via delivery_tracking
  // ── Realtime REMOVIDO (auditoria de 18/08/2026) ────────────────────────────
  // Canal que nunca entregou evento: a RLS compara auth.uid() com colunas que
  // apontam pro PERFIL, e os apps conectam como anon puro (sem setSession),
  // então auth.uid() é NULL. Testado com a chave anon publicada: leitura de
  // orders / delivery_profiles / delivery_tracking devolve 0 linhas — e sem
  // leitura não há evento. Quem entrega isso é o polling desta mesma tela.
  // Detalhes completos e o caminho pra ressuscitar: ver a nota no ChatModal.


  // ── Coordenadas para o mapa ao vivo ─────────────────────────────────────────
  const driverPos = useMemo(
    () => parseCoord(
      delivererLocation,
      driver ? { lat: driver.current_lat, lng: driver.current_lng } : null,
    ),
    [delivererLocation, driver],
  );
  const destPos = useMemo(
    () => parseCoord(order?.delivery_address, order),
    [order],
  );
  const restaurantPos = useMemo(
    () => parseCoord(
      order ? { lat: order.restaurant_latitude, lng: order.restaurant_longitude } : null,
      order?.restaurant_address,
    ),
    [order],
  );
  const hasLiveMap = !!(driverPos || destPos || restaurantPos);
  // ETA dinamico real (entregador -> destino) quando ambos conhecidos
  const liveEta = useMemo(
    () => (driverPos && destPos ? etaMinutes(driverPos, destPos) : null),
    [driverPos, destPos],
  );

  // ⚠️ ESTE useMemo TEM QUE FICAR ACIMA DO `if (loading) return`.
  //
  // Eu o coloquei DEPOIS, junto de onde ele é usado — e isso derrubou a tela.
  // React exige que os ganchos sejam chamados na MESMA ORDEM em toda pintura:
  // na primeira, `loading` é true, a função retorna antes e este gancho nunca
  // roda; quando o pedido chega e `loading` vira false, ele aparece do nada e
  // o React derruba o componente ("Rendered more hooks than during the
  // previous render"). De fora: esqueleto cinza e depois "algo deu errado".
  //
  // Regra pra este arquivo: TODO gancho vai acima do primeiro `return`.
  //
  // Quantos segundos tem a última posição recebida. null quando não há
  // carimbo — aí a tela não afirma nada sobre atraso.
  const idadePosicao = useMemo(() => {
    const q = delivererLocation?.recorded_at;
    if (!q) return null;
    const ms = Date.now() - new Date(q).getTime();
    return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : null;
  }, [delivererLocation]);
  const posicaoAtrasada = idadePosicao != null && idadePosicao >= 45;

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="sticky top-0 z-10 bg-white shadow-sm px-4 py-4 flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 rounded-full hover:bg-gray-100">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="h-5 w-32 bg-gray-200 rounded-full animate-pulse" />
        </div>
        <Skeleton />
      </div>
    );
  }

  // ESPERANDO A LOJA ACEITAR. `pending` quer dizer: chegou na loja e ninguém
  // confirmou ainda. Até 14/12/2026 a tela não dizia nada sobre isso e não
  // oferecia saída — o cliente ficava olhando a linha do tempo parada no
  // primeiro passo com o dinheiro já debitado. O do pedido #1045 esperou 29
  // minutos assim e foi reclamar no WhatsApp, que é o único lugar onde alguém
  // responde.
  const estaPendente = String(order?.status || '').toLowerCase() === 'pending';
  const minEsperando = order?.created_at
    ? Math.max(0, Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000))
    : 0;
  const esperaEstranha = estaPendente && minEsperando >= MIN_ESPERA_ESTRANHA;
  // Dinheiro já fora da conta muda o que a pessoa precisa ouvir: ela não
  // pergunta só "cadê a comida", pergunta "e o meu dinheiro".
  const pagouOnline = !!order && String(order.payment_method || '').toLowerCase() !== 'cash';

  const cancelarPedido = async () => {
    const ok = await confirm({
      title: 'Cancelar pedido',
      message: pagouOnline
        ? 'Deseja mesmo cancelar? O estorno é solicitado automaticamente.'
        : 'Deseja mesmo cancelar este pedido?',
      confirmText: 'Cancelar pedido',
      cancelText: 'Continuar esperando',
      danger: true,
    });
    if (!ok) return;
    setCancelando(true);
    try {
      await cancelOrderByClient(orderId);
      addToast('success', 'Pedido cancelado.');
      await fetchOrder();   // a tela vira a de cancelado sozinha
    } catch (err) {
      addToast('error', mensagemDeErro(err, 'Não foi possível cancelar o pedido.'));
    } finally {
      setCancelando(false);
    }
  };

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center">
          <div className="text-6xl mb-4">😕</div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">{error}</h2>
          <div className="mt-4 flex flex-col gap-2 items-center">
            <button
              onClick={() => { setError(null); setLoading(true); fetchOrder(); }}
              className="px-6 py-2 bg-orange-500 text-white rounded-full font-semibold"
            >
              Tentar de novo
            </button>
            <button
              onClick={() => navigate(-1)}
              className="px-6 py-2 text-gray-600 font-semibold"
            >
              Voltar
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Estados TERMINAIS negativos: recusado/cancelado (restaurante não aceitou,
  // pagamento não confirmou, cliente cancelou) OU entrega não realizada
  // (delivery_failed). Tela dedicada em vez de deixar a linha do tempo travada
  // em "Pedido recebido" com o banner por cima (confuso), ou quebrar e ficar
  // branca.
  const isCancelled = ['cancelled', 'canceled'].includes(order?.status);
  const isDeliveryFailed = order?.status === 'delivery_failed';
  if (isCancelled || isDeliveryFailed) {
    const reason = String(order?.cancellation_reason || '');
    const isPaymentIssue = isCancelled && /payment|pagamento|expired|overdue|rejeit|reject/i.test(reason);
    const wasPaidOnline = order?.status_pagamento === 'approved';
    const headline = isDeliveryFailed
      ? 'Entrega não realizada'
      : isPaymentIssue ? 'Pedido não confirmado' : 'Pedido recusado';
    const message = isDeliveryFailed
      ? 'Tivemos um problema ao entregar seu pedido. Nossa equipe está cuidando do caso.'
      : isPaymentIssue
        ? 'O pagamento não foi confirmado, então o pedido foi cancelado.'
        : 'A loja não pôde aceitar seu pedido no momento. Sentimos muito pelo transtorno.';
    const emoji = isDeliveryFailed ? '⚠️' : '🚫';
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="sticky top-0 z-10 bg-white shadow-sm px-4 py-4 flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 rounded-full hover:bg-gray-100 min-h-[44px] min-w-[44px] flex items-center justify-center">
            <ArrowLeft className="w-5 h-5 text-gray-700" />
          </button>
          <div>
            <h1 className="font-bold text-gray-800 text-base">Acompanhar Pedido</h1>
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {numeroPedido(order)}
            </p>
          </div>
        </div>

        <div className="p-4 max-w-md mx-auto">
          <div className="bg-gradient-to-r from-red-500 to-rose-600 rounded-2xl p-6 text-white text-center mb-5 shadow-lg">
            <div className="text-5xl mb-2">{emoji}</div>
            <p className="text-xl sm:text-2xl font-black">{headline}</p>
            <p className="text-sm opacity-90 mt-2">{message}</p>
            {wasPaidOnline && (
              <p className="text-sm opacity-90 mt-2">
                Como o pagamento já havia sido feito, o reembolso será processado automaticamente.
              </p>
            )}
          </div>

          <button
            onClick={() => navigate('/')}
            className="w-full py-3 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold transition-colors"
          >
            Voltar ao início
          </button>
          <button
            onClick={() => navigate('/meus-pedidos')}
            className="w-full mt-3 py-3 border border-gray-300 text-gray-700 rounded-xl font-semibold hover:bg-gray-50 transition-colors"
          >
            Ver meus pedidos
          </button>
        </div>
      </div>
    );
  }

  const isDelivered = currentStage >= 4;
  const isFailed = order?.status === 'delivery_failed';

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-white shadow-sm px-4 py-4 flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="p-2 rounded-full hover:bg-gray-100 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center">
          <ArrowLeft className="w-5 h-5 text-gray-700" />
        </button>
        <div>
          <h1 className="font-bold text-gray-800 text-base">Acompanhar Pedido</h1>
          <p className="text-xs text-gray-500 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {numeroPedido(order)}
          </p>
        </div>
        {!isDelivered && !isFailed && (
          <div className="ml-auto flex items-center gap-1.5 bg-orange-50 px-3 py-1.5 rounded-full border border-orange-200">
            <div className="w-2 h-2 bg-orange-500 rounded-full animate-pulse" />
            <span className="text-xs font-semibold text-orange-600">Ao vivo</span>
          </div>
        )}
      </div>

      {/* O NÚMERO DO PEDIDO, GRANDE. É o que a pessoa fala no balcão e o que o
          suporte pede no telefone — e estava só em letra miúda no cabeçalho,
          do lado de um ícone de relógio. Número que ninguém acha na tela vira
          "não sei qual é o meu pedido" na hora de retirar. */}
      <div className="mx-4 mt-4 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">
          Seu pedido é o
        </p>
        <p className="text-3xl font-black text-orange-600 leading-tight">
          {numeroPedido(order)}
        </p>
      </div>

      <div className="p-4 max-w-md mx-auto">
        {/* AGUARDANDO A LOJA — com saída.
            Fica em primeiro porque é a única coisa que importa enquanto nada
            andou, e porque o botão de cancelar precisa estar ONDE a pessoa
            está olhando. Ele existia só em Meus Pedidos, uma tela que quem
            acabou de pedir não tem motivo nenhum pra abrir. */}
        {estaPendente && (
          <div className={`rounded-2xl border p-4 mb-5 ${
            esperaEstranha ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'
          }`}>
            <p className={`font-bold ${esperaEstranha ? 'text-amber-900' : 'text-gray-800'}`}>
              {esperaEstranha
                ? 'A loja ainda não confirmou seu pedido'
                : 'Esperando a loja confirmar'}
            </p>
            <p className="mt-1 text-sm text-gray-600">
              {esperaEstranha ? (
                <>
                  Já são <b>{minEsperando} minutos</b>. Costuma significar que não
                  tem ninguém no painel da loja agora.
                  {pagouOnline && ' Se preferir não esperar, pode cancelar: o estorno é automático.'}
                </>
              ) : (
                <>
                  Seu pedido chegou na loja e alguém de lá precisa aceitar. Em
                  geral leva poucos minutos.
                </>
              )}
            </p>
            <button
              onClick={cancelarPedido}
              disabled={cancelando}
              className={`mt-3 w-full rounded-full py-3 font-semibold disabled:opacity-60 ${
                esperaEstranha
                  ? 'bg-white text-amber-800 border border-amber-300'
                  : 'text-gray-500'
              }`}
            >
              {cancelando ? 'Cancelando…' : 'Cancelar pedido'}
            </button>
          </div>
        )}

        {/* Entrega não realizada */}
        {isFailed && (
          <div className="bg-gradient-to-r from-red-500 to-rose-600 rounded-2xl p-6 text-white text-center mb-5 shadow-lg">
            <div className="text-5xl mb-2">⚠️</div>
            <p className="text-xl sm:text-2xl font-black">Entrega não realizada</p>
            <p className="text-sm opacity-90 mt-1">
              Tivemos um problema ao entregar seu pedido. Nossa equipe está cuidando do caso e, se houver reembolso, ele será processado automaticamente.
            </p>
          </div>
        )}

        {/* Countdown — so aparece com numero REAL, nunca inventado.
            1) entregador a caminho: ETA calculado do GPS dele ate o destino
            2) sem entregador ainda: o tempo de PREPARO que o restaurante
               informou ao aceitar (orders.estimated_prep_time) — rotulado como
               preparo, nao como chegada, porque nao inclui o trajeto
            3) restaurante ainda nao aceitou/nao informou: nada.
            Antes daqui o fallback era "estimated_delivery_minutes || 30" — e a
            coluna nao existe, entao TODO pedido mostrava 30 min inventados. */}
        {!isDelivered && !isFailed && (
          // SEM startedAt: a estimativa do GPS já é "faltam N minutos a partir
          // de agora". Passar Date.now() aqui criava um valor novo a cada
          // renderização e reiniciava a contagem.
          liveEta != null ? (
            <CountdownTimer estimatedMinutes={liveEta} />
          ) : order?.estimated_prep_time ? (
            <CountdownTimer
              estimatedMinutes={order.estimated_prep_time}
              startedAt={order.accepted_at || order.created_at}
              label="Fica pronto em aproximadamente"
              doneLabel="Preparo concluído"
              doneText="👨‍🍳 Saindo da cozinha!"
            />
          ) : null
        )}

        {isDelivered && (
          <div className="bg-gradient-to-r from-green-500 to-emerald-600 rounded-2xl p-6 text-white text-center mb-5 shadow-lg">
            <div className="text-5xl mb-2">🎉</div>
            <p className="text-xl sm:text-2xl font-black">Pedido Entregue!</p>
            <p className="text-sm opacity-90 mt-1">Aproveite sua refeição!</p>
          </div>
        )}

        {/* Track visual — mapa real ao vivo quando ha coordenadas, senao animacao */}
        {!isFailed && (
          <div className="mb-5">
            {hasLiveMap && !isDelivered ? (
              /* RETIRADA: a rota é do CLIENTE até a LOJA — é ele quem se
                 desloca. Por isso a origem passa a ser a posição dele
                 (destPos) e o destino, a loja. Com os papéis originais o mapa
                 desenharia uma rota da loja até a casa dele, que é justamente
                 o caminho que ninguém vai fazer. */
              <LiveTrackingMap
                driver={order.is_pickup ? destPos : driverPos}
                restaurant={restaurantPos}
                destination={order.is_pickup ? restaurantPos : destPos}
                retirada={!!order.is_pickup}
              />
            ) : (
              <TrackMap stage={currentStage} />
            )}
          </div>
        )}

        {/* Driver card */}
        <DriverCard driver={driver} />

        {/* Código de entrega — o cliente mostra ao entregador na hora da entrega
            pra confirmar o recebimento. Fica aqui na própria tela de
            acompanhamento pra não precisar sair pra outra tela. Só aparece
            enquanto o pedido está em andamento (some depois de entregue/falhado)
            e quando o backend devolve o código (só pro dono do pedido). */}
        {order?.delivery_code && !isDelivered && !isFailed && (
          <div className="bg-gradient-to-br from-orange-500 to-red-500 rounded-2xl p-5 mb-5 text-white text-center shadow-lg shadow-orange-200">
            <p className="text-xs font-bold uppercase tracking-widest opacity-90 mb-1">
              {order?.is_pickup ? '🔑 Código de retirada' : '🔑 Código de entrega'}
            </p>
            <p className="text-4xl font-black tracking-[0.35em] pl-[0.35em] my-1">
              {String(order.delivery_code).toUpperCase()}
            </p>
            <p className="text-xs opacity-90 mt-1">
              {/* Pode ser entregador Inksa ou o motoboy da própria loja — o
                  código confirma o recebimento nos dois casos. Na RETIRADA
                  ninguém entrega: quem digita é o balcão, quando o cliente
                  chega. Mandar "mostre a quem entregar" ali seria mandar a
                  pessoa esperar alguém que nunca vai aparecer. */}
              {order?.is_pickup
                ? 'Mostre este código no balcão da loja ao retirar seu pedido.'
                : 'Mostre este código a quem entregar o pedido para confirmar o recebimento.'}
            </p>
          </div>
        )}

        {/* Localização do entregador — card informativo quando em rota */}
        {delivererLocation?.latitude && delivererLocation?.longitude && (
          <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 mb-5 flex items-center gap-3">
            <span className="text-2xl">📍</span>
            {/* A IDADE DA POSIÇÃO, EM VEZ DE UMA PROMESSA.
                Dizia "atualizando a cada 10 segundos" sempre — mesmo quando a
                última posição tinha minutos. No teste do #1002 o celular do
                cliente mostrava o entregador 600 m atrás de onde ele estava, e
                a tela seguia afirmando que estava ao vivo.
                O app do entregador não consegue enviar posição com a tela
                desligada ou com outro app por cima (o sistema congela a
                página), então atraso VAI acontecer. O que não pode é a tela
                esconder isso: melhor dizer "há 2 minutos" do que fingir. */}
            <div>
              <p className="font-semibold text-orange-700 text-sm">
                {posicaoAtrasada ? 'Última posição conhecida' : 'Entregador localizado'}
              </p>
              <p className="text-xs text-orange-600 mt-0.5">
                {idadePosicao == null
                  ? 'Acompanhando em tempo real...'
                  : idadePosicao < 45
                  ? 'Atualizando em tempo real'
                  : `Registrada há ${idadePosicao < 120
                      ? 'cerca de 1 minuto'
                      : `${Math.round(idadePosicao / 60)} minutos`} — ele pode estar mais adiante`}
              </p>
            </div>
          </div>
        )}

        {/* Botão de chat com entregador — aparece assim que há um entregador
            atribuído (delivery_id) e o pedido ainda está em andamento. Antes só
            aparecia em 'delivering', então o cliente não via o chat enquanto o
            entregador estava indo buscar no restaurante (accepted_by_delivery),
            mesmo o entregador já podendo mandar mensagem. */}
        {order?.delivery_id && !isDelivered && !isFailed && (
          <button
            onClick={() => { setChatOpen(true); setChatUnread(0); }}
            className="w-full flex items-center justify-center gap-2 bg-white border-2 border-orange-500 text-orange-500 font-bold py-3 min-h-[44px] rounded-2xl mb-5 hover:bg-orange-50 transition-colors shadow-sm relative"
          >
            <MessageCircle className="w-5 h-5" />
            Falar com entregador
            {chatUnread > 0 && (
              <span className="absolute -top-2 -right-2 bg-red-500 text-white text-xs font-bold rounded-full min-w-[20px] h-5 flex items-center justify-center px-1">
                {chatUnread > 9 ? '9+' : chatUnread}
              </span>
            )}
          </button>
        )}

        {/* Chat modal */}
        <ChatModal
          orderId={orderId}
          isOpen={chatOpen}
          onClose={() => setChatOpen(false)}
          senderType="client"
          onUnreadChange={(n) => { if (!chatOpen) setChatUnread(n); }}
        />

        {/* Timeline */}
        <div className="bg-white rounded-2xl shadow-md p-5 mb-5 border border-gray-100">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-5">Histórico do pedido</p>
          <Timeline currentStage={currentStage} status={order.status}
                    retirada={!!order.is_pickup}
                    entregaPropria={order.delivery_type === 'own'} />
        </div>

        {/* Order summary — separa os produtos da taxa de entrega (padrão iFood):
            mais claro e igualmente transparente. A taxa aparece rotulada, não
            como um item "1× Taxa de Entrega" (que confundia). Os itens são
            gravados como {title, unit_price, quantity}. */}
        {order?.items?.length > 0 && (() => {
          const isFee = (it) =>
            !it.menu_item_id && /taxa|entrega|frete/i.test(it.title || it.name || '');
          const lineTotal = (it) =>
            (Number(it.unit_price ?? it.price ?? 0) || 0) * (Number(it.quantity ?? 1) || 1);
          const produtos = order.items.filter((it) => !isFee(it));
          const subtotal = produtos.reduce((s, it) => s + lineTotal(it), 0);
          const feeFromItems = order.items.filter(isFee).reduce((s, it) => s + lineTotal(it), 0);
          const deliveryFee = Number.isFinite(+order.delivery_fee) && +order.delivery_fee > 0
            ? +order.delivery_fee
            : feeFromItems;
          const total = +order.total_amount || (subtotal + deliveryFee);
          return (
            <div className="bg-white rounded-2xl shadow-md p-5 mb-5 border border-gray-100">
              <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Seu pedido</p>
              <div className="space-y-2">
                {produtos.map((item, i) => {
                  const nome = item.title || item.name || item.product_name || 'Item';
                  const qtd = Number(item.quantity ?? 1) || 1;
                  return (
                    <div key={i} className="flex justify-between gap-2 text-sm text-gray-700">
                      <span className="min-w-0 break-words">{qtd}× {nome}</span>
                      <span className="font-semibold whitespace-nowrap">{brl(lineTotal(item))}</span>
                    </div>
                  );
                })}

                <div className="border-t pt-2 flex justify-between text-sm text-gray-600">
                  <span>Subtotal</span>
                  <span>{brl(subtotal)}</span>
                </div>
                {deliveryFee > 0 && (
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Taxa de entrega</span>
                    <span>{brl(deliveryFee)}</span>
                  </div>
                )}
                <div className="border-t pt-2 flex justify-between font-bold text-gray-800">
                  <span>Total</span>
                  <span>{brl(total)}</span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Rate button */}
        {isDelivered && (
          <Link
            to="/avaliacoes"
            className="block w-full text-center bg-gradient-to-r from-orange-500 to-red-500 text-white font-bold py-4 min-h-[44px] rounded-2xl shadow-lg shadow-orange-200 hover:shadow-xl transition-all duration-300 text-base sm:text-lg"
          >
            ⭐ Avaliar Pedido
          </Link>
        )}
      </div>
    </div>
  );
}
