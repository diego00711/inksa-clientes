import { lazy, Suspense, useState, useEffect, useRef } from "react";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { Layout } from "./components/Layout";
import { AuthProvider } from "./context/AuthContext";
import { useAuth } from "./context/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { CartProvider } from "./context/CartContext";
import { LocationProvider } from "./context/LocationContext";
import { ToastProvider, useToast } from "./context/ToastContext";
import { useNotificationSound } from "./hooks/useNotificationSound";
import OnboardingSlides from "./components/onboarding/OnboardingSlides";
import GuidedTour from "./components/onboarding/GuidedTour";
import FirstOrderCelebration from "./components/onboarding/FirstOrderCelebration";
import GlobalError from "./components/GlobalError";
import WakingUpScreen from "./components/WakingUpScreen";
import SupportButton from "./components/SupportButton";
import { configurarAcoesDePush } from "./services/notificationService";
import { CLIENT_API_URL, createAuthHeaders } from "./services/api";
import {
  capturarDaUrl as capturarIndicacaoDaUrl,
  pendente as indicacaoPendente,
  limpar as limparIndicacao,
} from "./utils/indicacao";
import { useIndicacaoLigada } from "./hooks/useIndicacao";
// Import na MESMA edição em que o uso entra — a regra que este repositório
// aprendeu com o ícone Lightbulb, e que vale igual pra componente de JSX.
import {
  capturarDaUrl as capturarCampanhaDaUrl,
  pendente as campanhaPendente,
  limpar as limparCampanha,
} from "./utils/campanha";

// --- Lazy-loaded pages ---
const HomePage = lazy(() => import("./pages/HomePage").then(m => ({ default: m.HomePage })));
const RestaurantDetailsPage = lazy(() => import("./pages/RestaurantDetailsPage").then(m => ({ default: m.RestaurantDetailsPage })));
// Link curto do parceiro (o que vai na bio do Instagram): /<apelido>
const LojaPorApelidoPage = lazy(() => import('./pages/LojaPorApelidoPage'));
const StoreReviewsPage = lazy(() => import("./pages/StoreReviewsPage"));
const LoginPage = lazy(() => import("./pages/LoginPage").then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const CartPage = lazy(() => import("./pages/CartPage").then(m => ({ default: m.CartPage })));
const ProfilePage = lazy(() => import("./pages/ProfilePage").then(m => ({ default: m.ProfilePage })));
const MyOrdersPage = lazy(() => import("./pages/MyOrdersPage"));
const ClientEvaluationsCenter = lazy(() => import("./pages/ClientEvaluationsCenter"));
const GamificationPage = lazy(() => import("./pages/GamificationPage"));
const IndiqueGanhePage = lazy(() => import("./pages/IndiqueGanhePage"));
const RifaPage = lazy(() => import("./pages/RifaPage"));
const OrderTrackingPage = lazy(() => import("./pages/OrderTrackingPage").then(m => ({ default: m.OrderTrackingPage })));
const PaymentSuccessPage = lazy(() => import("./pages/PaymentSuccessPage"));
const PaymentFailurePage = lazy(() => import("./pages/PaymentFailurePage"));
const PaymentPendingPage = lazy(() => import("./pages/PaymentPendingPage"));
const SuportePage = lazy(() => import("./pages/SuportePage"));

const PageLoader = () => (
  <div className="flex h-screen items-center justify-center">
    <div className="w-8 h-8 border-4 border-orange-200 border-t-orange-500 rounded-full animate-spin" />
  </div>
);

function AuthUnauthorizedHandler() {
  const { addToast } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    const handleUnauthorized = () => {
      addToast('error', 'Sessão expirada, faça login novamente');
      navigate('/login');
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, [addToast, navigate]);

  return null;
}

/**
 * Liga o toque na notificação ao roteador (só no app instalado).
 *
 * No navegador quem faz isso é o `notificationclick` do
 * firebase-messaging-sw.js; no APK é um listener do plugin, e sem ele o push
 * abre a home e a pessoa procura sozinha o pedido que gerou o aviso.
 */
function PushAcoesHandler() {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const tocarSom = useNotificationSound();
  useEffect(() => { configurarAcoesDePush(navigate); }, [navigate]);

  // PUSH QUE CHEGA COM O APP ABERTO.
  //
  // Nem o Android nem o navegador desenham a notificação nesse caso — ela é
  // entregue ao app e cabe a ele fazer algo. Sem isto a mensagem some: o
  // servidor registra "enviado", o token está bom, e a pessoa jura que não
  // recebeu nada. Foi o que aconteceu no teste da oferta relâmpago em 13/09.
  //
  // Um aviso na tela é melhor que uma notificação do sistema aqui: quem já
  // está no app não precisa ser chamado pra fora dele.
  useEffect(() => {
    const aoReceber = (e) => {
      const { titulo, corpo, dados } = e.detail || {};
      addToast('info', [titulo, corpo].filter(Boolean).join(' — '));
      // Jingle + voz da marca, igual ao "Novo pedido no Incasa!" do parceiro.
      //
      // ⚠️ Só toca com o app ABERTO — é o app produzindo o som, não o sistema.
      // Com o app fechado quem avisa é o iOS/Android e o som é o deles.
      try { tocarSom(dados?.type === 'relampago' ? 'relampago' : 'new_order'); } catch { /* áudio bloqueado */ }
      if (dados?.url && dados.url !== '/') {
        // Oferta relâmpago manda o destino; leva junto pra pessoa não ter que
        // procurar o que o aviso prometeu.
        setTimeout(() => navigate(dados.url), 1200);
      }
    };
    window.addEventListener('inksa:push-em-primeiro-plano', aoReceber);
    return () => window.removeEventListener('inksa:push-em-primeiro-plano', aoReceber);
  }, [addToast, navigate, tocarSom]);

  return null;
}

function OnlineStatusHandler() {
  const { addToast } = useToast();
  const isOnline = useOnlineStatus();
  const prevRef = useRef(null);

  useEffect(() => {
    if (prevRef.current === null) { prevRef.current = isOnline; return; }
    if (isOnline && !prevRef.current) addToast('success', 'Conexão restaurada');
    if (!isOnline && prevRef.current) addToast('error', 'Você está offline');
    prevRef.current = isOnline;
  }, [isOnline, addToast]);

  return null;
}

// Rede de segurança pós-pagamento: ao mandar o cliente pro checkout hospedado
// do Asaas, o CartPage grava a flag 'payment_redirect'. Quando ele volta pro
// app (mesmo que o Asaas NÃO tenha redirecionado — típico no PIX, que confirma
// no app do banco), levamos direto pra tela de acompanhamento do pedido.
function PaymentReturnHandler() {
  const navigate = useNavigate();
  useEffect(() => {
    let raw = null;
    try { raw = localStorage.getItem('payment_redirect'); } catch {}
    if (!raw) return;
    try { localStorage.removeItem('payment_redirect'); } catch {}
    let data = null;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data?.id) return;
    // só honra se voltou há pouco; e não atropela as páginas que já se viram
    // sozinhas (/pagamento/* e /pedido/*)
    const recente = Date.now() - (data.ts || 0) < 30 * 60 * 1000;
    const path = window.location.pathname || '';
    const jaTratada = path.startsWith('/pagamento/') || path.startsWith('/pedido/');
    if (recente && !jaTratada) {
      navigate(`/pedido/${data.id}/acompanhar`, { replace: true });
    }
  }, [navigate]);
  return null;
}

// Indicação que chegou por link (?ref=INKABC123).
//
// Captura assim que o app abre — ANTES do login, porque quem clica no convite
// ainda não tem conta. Aplica no primeiro acesso já autenticado, que pode ser
// muitos minutos e um cadastro depois.
//
// Resposta do servidor com status 200 encerra o assunto, tenha dado certo ou
// não: "você já usou um código" é resposta definitiva, e insistir a cada
// abertura do app viraria um pedido inútil pra sempre. Só erro de rede mantém
// o código guardado pra tentar de novo.
function IndicacaoHandler() {
  const { isAuthenticated } = useAuth();
  const { addToast } = useToast();
  const tentado = useRef(false);
  // Com o programa desligado NEM TENTA. Tentar devolveria "o programa de
  // indicação está pausado" — um aviso sobre uma promessa que esta pessoa
  // nunca viu, já que a faixa e o campo também somem. E o código fica
  // guardado: se a campanha voltar, o convite ainda vale.
  const indicacaoLigada = useIndicacaoLigada();

  useEffect(() => { capturarIndicacaoDaUrl(); }, []);

  useEffect(() => {
    if (!isAuthenticated || tentado.current || !indicacaoLigada) return;
    const codigo = indicacaoPendente();
    if (!codigo) return;
    tentado.current = true;
    (async () => {
      try {
        const r = await fetch(`${CLIENT_API_URL}/api/referrals/aplicar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...createAuthHeaders() },
          body: JSON.stringify({ code: codigo }),
        });
        // SÓ APAGA O CÓDIGO DIANTE DE UMA RESPOSTA DE NEGÓCIO.
        //
        // Antes bastava não ser 5xx pra apagar, e isso destruía o convite em
        // estados que são NORMAIS no primeiro acesso — justamente quando o
        // convite acabou de ser usado:
        //   404  o client_profile ainda não existe. O próprio AuthContext
        //        documenta essa janela ("conta recém-criada"): ele deixa a
        //        pessoa entrar antes de o perfil aparecer.
        //   401  token gravado meio passo depois do isAuthenticated.
        //   429  limitador de taxa.
        // Nenhum desses é resposta sobre a indicação — são "pergunte de novo".
        // Como `tentado` também volta a false, a próxima abertura do app tenta
        // outra vez em vez de perder a promessa feita no WhatsApp.
        const RETENTAR = [401, 403, 404, 408, 425, 429];
        if (!r.ok && (r.status >= 500 || RETENTAR.includes(r.status))) {
          tentado.current = false;
          return;
        }
        const j = await r.json().catch(() => ({}));
        limparIndicacao();
        if (j?.ok) {
          addToast('success',
            `Frete grátis no seu primeiro pedido! Use o código ${j.cupom} no checkout.`);
        }
      } catch {
        tentado.current = false;   // sem rede: deixa guardado e tenta depois
      }
    })();
  }, [isAuthenticated, addToast, indicacaoLigada]);

  return null;
}

/** DE ONDE VEIO ESTA PESSOA (?de=guga). Irmão do handler acima, e separado
 *  dele de propósito: indicação PAGA R$5 e por isso fala com o usuário
 *  (toast, cupom); campanha é medição e é MUDA — quem chegou pela publi não
 *  tem nada a ver com a nossa contabilidade.
 *
 *  ⚠️ Não juntar os dois num handler só. A indicação tem regra de negócio e
 *  volta com mensagem; a campanha não pode nem atrasar a tela. Um `await`
 *  compartilhado faria a campanha herdar a lentidão da indicação.
 */
function CampanhaHandler() {
  const { isAuthenticated } = useAuth();
  const tentado = useRef(false);

  useEffect(() => { capturarCampanhaDaUrl(CLIENT_API_URL); }, []);

  useEffect(() => {
    if (!isAuthenticated || tentado.current) return;
    const codigo = campanhaPendente();
    if (!codigo) return;
    tentado.current = true;
    (async () => {
      try {
        const r = await fetch(`${CLIENT_API_URL}/api/campanha/atribuir`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...createAuthHeaders() },
          body: JSON.stringify({ codigo }),
        });
        // Mesma cicatriz do handler de indicação: 404 aqui é NORMAL no
        // primeiro acesso (a conta entra antes de o perfil existir), e 401 é
        // o token gravado meio passo depois. Apagar o código nesses estados
        // perderia a atribuição justamente de quem acabou de chegar pela
        // campanha — que é a única pessoa que esta função existe pra medir.
        const RETENTAR = [401, 403, 404, 408, 425, 429];
        if (!r.ok && (r.status >= 500 || RETENTAR.includes(r.status))) {
          tentado.current = false;
          return;
        }
        limparCampanha();
      } catch {
        tentado.current = false;   // sem rede: tenta na próxima abertura
      }
    })();
  }, [isAuthenticated]);

  return null;
}

function OnboardingManager() {
  const { isAuthenticated } = useAuth();

  // ⚠️ QUEM CHEGA POR LINK DE CAMPANHA (?de=) NÃO VÊ AS TELAS DE BOAS-VINDAS.
  //
  // Medido em 03/11/2026, nas primeiras horas do anúncio da scooter: 743
  // pessoas alcançadas, 39 cliques registrados em `campanha_cliques`, e
  // ZERO cadastros. O que essas 39 encontraram ao chegar não foi a scooter —
  // foi "Peça de tudo, aqui da sua cidade", três telas apresentando o app.
  // O anúncio prometia um prêmio e a chegada entregava um carrossel sobre
  // pet shop e padaria.
  //
  // O RifaBanner existe e está no TOPO da home (HomePage.jsx), exatamente
  // para falar com quem ainda não tem conta. Só que este overlay fica na
  // frente dele, então ninguém que veio pelo anúncio chegou a vê-lo.
  //
  // É a mesma forma do bug de 09/10 (ver inksa-rifa-scooter): a promoção
  // feita pra TRAZER cadastro só aparecia depois do cadastro. Errar para o
  // lado de esconder é o padrão certo numa promoção encerrada e o errado
  // num funil de aquisição.
  //
  // Quem vem de campanha veio por um motivo específico. A apresentação do
  // app pode esperar — ela volta na próxima visita, porque a flag
  // `inksa_onboarding_done` continua sem ser marcada.
  const [showOnboarding, setShowOnboarding] = useState(() => {
    if (localStorage.getItem('inksa_onboarding_done') === 'true') return false;
    // Olha a URL E o que já foi guardado: capturarDaUrl() limpa a barra de
    // endereço, e dependendo da ordem de montagem o `?de=` já pode ter sumido
    // daqui. Checar os dois torna isso independente da ordem.
    try {
      if (new URLSearchParams(window.location.search).get('de')) return false;
      if (campanhaPendente()) return false;

      // ⚠ E QUEM CHEGA DIRETO NUMA LOJA TAMBÉM NÃO VÊ (04/12/2026).
      //
      // Vale o mesmo argumento de três parágrafos acima, e ele é ainda mais
      // caro aqui: o link do parceiro na bio do Instagram é COMO o Inksa
      // traz cliente. Abri /restaurantes/<id> de uma loja e o que apareceu
      // foi "Peça de tudo, aqui da sua cidade" — um carrossel de três telas
      // na frente do cardápio que a pessoa clicou pra ver.
      //
      // A regra agora é simples: a APRESENTAÇÃO DO APP É DA HOME. Quem cai
      // em qualquer caminho mais fundo — uma loja (/restaurantes/<id> ou o
      // link curto /<apelido>), o carrinho, o acompanhamento de um pedido,
      // a rifa — chegou ali por um motivo e recebe aquilo. O tour volta na
      // próxima visita à home, porque a flag `inksa_onboarding_done`
      // continua sem ser marcada.
      if (window.location.pathname !== '/') return false;
    } catch {
      /* URL ou storage indisponível: cai no comportamento antigo, que é mostrar */
    }
    return true;
  });
  const [showTour, setShowTour] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);

  useEffect(() => {
    if (
      isAuthenticated &&
      localStorage.getItem('inksa_onboarding_done') === 'true' &&
      localStorage.getItem('inksa_tour_done') !== 'true'
    ) {
      setShowTour(true);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    const handleFirstOrder = () => {
      if (localStorage.getItem('inksa_first_order_done') !== 'true') {
        setShowCelebration(true);
      }
    };
    window.addEventListener('order:first_confirmed', handleFirstOrder);
    return () => window.removeEventListener('order:first_confirmed', handleFirstOrder);
  }, []);

  return (
    <>
      {showOnboarding && (
        <OnboardingSlides
          onComplete={() => {
            setShowOnboarding(false);
            if (isAuthenticated && localStorage.getItem('inksa_tour_done') !== 'true') {
              setShowTour(true);
            }
          }}
        />
      )}
      {showTour && <GuidedTour onComplete={() => setShowTour(false)} />}
      {showCelebration && <FirstOrderCelebration onComplete={() => setShowCelebration(false)} />}
    </>
  );
}

function AppContent() {
  const [serverReady, setServerReady] = useState(false);

  return (
    <>
      <WakingUpScreen onReady={() => setServerReady(true)} />
      {serverReady && (
        <>
          <AuthUnauthorizedHandler />
          <PushAcoesHandler />
          <OnlineStatusHandler />
          <PaymentReturnHandler />
          <IndicacaoHandler />
          <CampanhaHandler />
          <GlobalError />
          <OnboardingManager />
          <SupportButton />
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/pagamento/sucesso" element={<PaymentSuccessPage />} />
              <Route path="/pagamento/falha" element={<PaymentFailurePage />} />
              <Route path="/pagamento/pendente" element={<PaymentPendingPage />} />

              {/* VITRINE — sem conta.
                  O app inteiro ficava atrás do login: abria e tomava tela de
                  senha, sem poder ver uma loja sequer. Pedir cadastro antes de
                  mostrar qualquer valor é pedir compromisso antes de dar
                  motivo — e foi a primeira coisa que um parceiro reclamou.
                  Os endpoints de loja, cardápio e opções já eram públicos; o
                  bloqueio era só este roteador.
                  O carrinho também entra: deixar montar o pedido cria o
                  compromisso que faz a pessoa criar conta pra não perder o que
                  escolheu. A conta é exigida no FINALIZAR. */}
              {/* ⚠️ UM <Layout /> SÓ, e as protegidas ANINHADAS dentro dele.
                  Não separe em duas árvores de rota (era assim antes):

                    <Route element={<Layout />}>            ...públicas
                    <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>

                  Pro React Router aqueles são elementos DIFERENTES. Ir de "/"
                  para "/perfil" desmontava o Layout inteiro e montava outro —
                  Header, heartbeat, CompleteCadastro e NotificationPrompt,
                  todos do zero, a cada travessia. Dava dois sintomas que não
                  pareciam ter relação: o app ficou lento depois da vitrine
                  livre, e a permissão de notificação "caía" (o efeito do
                  NotificationPrompt reexecutava e regravava o token toda vez).
                  Aninhado, o Layout monta UMA vez e só o miolo troca. */}
              <Route element={<Layout />}>
                <Route path="/" element={<HomePage />} />
                <Route path="restaurantes/:id" element={<RestaurantDetailsPage />} />
                {/* Avaliações da loja — pública, o cliente lê antes de pedir. */}
                <Route path="restaurantes/:id/avaliacoes" element={<StoreReviewsPage />} />
                <Route path="carrinho" element={<CartPage />} />

                {/* Daqui pra baixo é coisa de quem já tem conta: dados pessoais,
                    histórico, prêmios e o acompanhamento do próprio pedido.
                    ProtectedRoute sem children devolve <Outlet />, então ele
                    funciona como rota "pathless" e só guarda o que vem abaixo. */}
                <Route element={<ProtectedRoute />}>
                  <Route path="perfil" element={<ProfilePage />} />
                  <Route path="meus-pedidos" element={<MyOrdersPage />} />
                  <Route path="avaliacoes" element={<ClientEvaluationsCenter />} />
                  {/* Clube Inksa unificado (absorveu a antiga Gamificação/Minha Pontuação) */}
                  <Route path="clube" element={<GamificationPage />} />
                  {/* O push do prêmio manda pra cá (data.url = /indique). */}
                  <Route path="indique" element={<IndiqueGanhePage />} />
                  <Route path="numeros" element={<RifaPage />} />
                  <Route path="gamificacao" element={<Navigate to="/clube" replace />} />
                  <Route path="suporte" element={<SuportePage />} />
                  <Route path="pedido/:orderId/acompanhar" element={<OrderTrackingPage />} />
                </Route>

                {/* LINK CURTO DO PARCEIRO — precisa ser a ÚLTIMA rota.
                    clientes.inksadelivery.com.br/gelae abre a Gelaê.
                    O React Router prioriza segmento fixo sobre parâmetro, então
                    /carrinho e /perfil continuam ganhando desta. E o banco não
                    deixa loja usar apelido reservado, então o conflito não
                    nasce nem do outro lado. */}
                <Route path=":apelido" element={<LojaPorApelidoPage />} />
              </Route>
            </Routes>
          </Suspense>
        </>
      )}
    </>
  );
}

function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <LocationProvider>
          <ToastProvider>
            <AppContent />
          </ToastProvider>
        </LocationProvider>
      </CartProvider>
    </AuthProvider>
  );
}

export default App;
