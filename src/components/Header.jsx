import { useState, useEffect, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
// ⚠️ `Ticket` entrou JUNTO com o link "Meus números" abaixo. Ícone usado sem
// constar NESTE import passa no build e apaga a tela de todo mundo logado.
import { ShoppingCart, LogOut, Receipt, Star, Medal, Menu, X, LifeBuoy, Gift, MessageCircle , Lightbulb, Ticket } from "lucide-react";
import { useRifa } from "../hooks/useRifa";
import { Button } from "./ui/button";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { Badge } from "./ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export function Header() {
  // ⚠️ O cabeçalho PUBLICA a própria altura em `--altura-cabecalho`.
  //
  // A barra de busca da home gruda logo abaixo dele, e até 03/12/2026 ela
  // usava o número cravado `73px`. O cabeçalho nunca teve 73: são **60px no
  // celular** (py-2) e **68px no desktop** (sm:py-3). Resultado: um vão de 13px
  // no celular e 5px no desktop, por onde o conteúdo da página passava
  // enquanto rolava — dá pra ver uma fatia de chip laranja entre as duas
  // barras grudadas.
  //
  // Medir em vez de cravar resolve de uma vez: muda o padding, muda a fonte,
  // entra uma faixa nova aqui dentro — a busca acompanha sozinha. E o
  // `getBoundingClientRect` já inclui o `env(safe-area-inset-top)` do notch,
  // que era a outra metade da conta que a home tentava fazer à mão.
  const refCabecalho = useRef(null);
  useEffect(() => {
    const el = refCabecalho.current;
    if (!el) return undefined;
    const medir = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) document.documentElement.style.setProperty('--altura-cabecalho', h + 'px');
    };
    medir();
    // ResizeObserver não existe em navegador muito velho; sem ele fica o
    // valor da primeira medida, que já é melhor que o número cravado.
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { isAuthenticated, logout, user } = useAuth();
  const { totalItemsInCart } = useCart();
  // Campanha de números: o item do menu só existe quando há campanha valendo.
  // Visitante toma 401 nessa busca e o hook devolve "desligada" em silêncio.
  const { ligada: rifaLigada } = useRifa();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('touchstart', onClick);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('touchstart', onClick);
    };
  }, [menuOpen]);

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const userFirstName = user?.first_name || 'Usuário';
  const userInitials = userFirstName ? userFirstName[0].toUpperCase() : "U";

  return (
    <header ref={refCabecalho} className="bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow-md sticky top-0 z-50" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="container mx-auto flex justify-between items-center px-2 sm:px-3 py-2 sm:py-3 gap-2">
        {/* Menu hambúrguer — mobile apenas, fixo à esquerda */}
        {isAuthenticated && user && (
          <div className="relative md:hidden" ref={menuRef}>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Abrir menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(v => !v)}
              className="min-h-[44px] min-w-[44px] text-white hover:bg-white/15 hover:text-white"
            >
              {/* Usa size-* (não h-/w-): o Button força [&_svg:not([class*='size-'])]:size-4,
                  então h-7 w-7 era ignorado e o ícone renderizava com 16px */}
              {menuOpen ? <X className="size-8" /> : <Menu className="size-8" />}
            </Button>

            {menuOpen && (
              <div className="absolute left-0 top-full mt-2 w-56 bg-white rounded-xl shadow-xl border border-gray-100 py-2 z-50 animate-in fade-in slide-in-from-top-2">
                <Link to="/avaliacoes" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                  <Star className="h-5 w-5 text-gray-500" />
                  <span>Avaliações</span>
                </Link>
                <Link to="/clube" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                  <Medal className="h-5 w-5 text-orange-400" />
                  <span>Clube Inksa</span>
                </Link>
                <Link to="/indique" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                  <Gift className="h-5 w-5 text-orange-500" />
                  <span>Indique e ganhe</span>
                </Link>
                {/* Só aparece quando há campanha valendo — quem decide é o
                    servidor. Item de menu para promoção encerrada é pior que
                    não ter item nenhum. */}
                {rifaLigada && (
                  <Link to="/numeros" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                    <Ticket className="h-5 w-5 text-orange-500" />
                    <span>Meus números</span>
                  </Link>
                )}
                {/* Dois destinos diferentes, então dois nomes que dizem o
                    destino. "Falar no WhatsApp" é literal: abre o WhatsApp.
                    "Suporte" continua sendo a central de chamados, com o nome
                    que o pessoal já conhece — renomeá-la para "Meus chamados"
                    fez parecer que a página tinha sumido. */}
                <button
                  type="button"
                  onClick={() => { setMenuOpen(false); window.dispatchEvent(new CustomEvent('inksa:abrir-suporte')); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700"
                >
                  <MessageCircle className="h-5 w-5 text-green-600" />
                  <span>Falar no WhatsApp</span>
                </button>
                <Link to="/suporte" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                  <LifeBuoy className="h-5 w-5 text-blue-500" />
                  <span>Suporte</span>
                </Link>
                {/* Porta separada da do suporte de propósito. Quem tem uma
                    ideia não se vê "abrindo um chamado" — chamado é coisa de
                    quem tem problema. Mesmo destino, convite diferente. */}
                <Link to="/suporte?sugestao=1" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700">
                  <Lightbulb className="h-5 w-5 text-amber-500" />
                  <span>Sugestões</span>
                </Link>
                <div className="h-px bg-gray-100 my-1" />
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-600 hover:bg-red-50"
                >
                  <LogOut className="h-5 w-5" />
                  <span>Sair</span>
                </button>
              </div>
            )}
          </div>
        )}

        <Link to="/" className="flex items-center gap-2 min-h-[44px]">
          {/* ⚠️ VERSÃO BRANCA. O <header> lá em cima (linha ~40) é
              `bg-gradient-to-r from-orange-500 to-orange-600` — marca laranja
              sobre barra laranja não se lê. O Diego marcou no print em
              10/09/2026, depois de eu já ter corrigido o Parceiro e o
              Entregador e deixar este passar: procurei o fundo olhando as
              linhas vizinhas do <img>, e aqui o <header> está 70 linhas acima.
              Em fundo claro (login, cadastro, carrinho) a laranja continua. */}
          <img src="/inksa-marca-branca.png" alt="Inksa Delivery" className="h-9 w-auto" />
          {/* Some no celular, aparece do tablet pra cima. Duas razões:
              1. o logo AGORA é legível (antes vinha cortado num quadrado de
                 36px, e aí o texto era o que identificava a marca) — repetir
                 "Inksa" ao lado dele é dizer a mesma coisa duas vezes;
              2. com o logo no tamanho certo, o texto passou a quebrar em duas
                 linhas na barra e a engordar o cabeçalho. */}
          <span className="hidden sm:inline text-lg font-bold text-white whitespace-nowrap">
            Inksa Delivery
          </span>
        </Link>

        <nav className="flex items-center gap-1 sm:gap-3">
          {/* SUPORTE — fora do bloco autenticado DE PROPÓSITO.
              /suporte é a central de chamados e exige login; este botão abre o
              contato direto (WhatsApp, e-mail, telefone) e precisa alcançar
              justamente quem AINDA não tem conta — o visitante que chegou pelo
              link do Instagram ou pela rádio. Antes isso morava num círculo
              flutuante que cobria o cardápio; agora mora aqui, onde não
              atrapalha a navegação. */}
          <Button
            variant="ghost"
            size="icon"
            aria-label={isAuthenticated ? 'Suporte' : 'Falar com o suporte'}
            title={isAuthenticated ? 'Suporte' : 'Falar com o suporte'}
            onClick={() => {
              // MESMO BOTÃO, MELHOR CANAL PARA CADA UM.
              //
              // Quem tem conta vai para /suporte, a central de chamados: lá o
              // histórico fica registrado, com número e resposta escrita. É o
              // que o dono do app espera ao tocar em "suporte", e foi o que
              // gerou o susto quando este ícone abria só o WhatsApp.
              //
              // Quem NÃO tem conta não consegue entrar na central (rota
              // protegida), então recebe o contato direto — que para essa
              // pessoa é o único canal existente. Mandá-la para a tela de
              // login seria transformar "preciso de ajuda" em "crie uma conta".
              if (isAuthenticated) navigate('/suporte');
              else window.dispatchEvent(new CustomEvent('inksa:abrir-suporte'));
            }}
            className={`min-h-[44px] min-w-[44px] text-white hover:bg-white/15 hover:text-white ${
              // LOGADO NO CELULAR ESCONDE: ali o menu hambúrguer já tem
              // "Suporte", e dois caminhos para a mesma tela lado a lado só
              // ocupam espaço na barra.
              //
              // No COMPUTADOR continua, mesmo logado: o hambúrguer é md:hidden,
              // e o cabeçalho de desktop não tem nenhum outro link para o
              // suporte — esconder ali deixaria a pessoa sem caminho nenhum.
              //
              // Deslogado aparece em tudo: sem menu e sem acesso à central de
              // chamados, este botão é o único canal que existe.
              isAuthenticated ? 'hidden md:inline-flex' : ''
            }`}
          >
            <LifeBuoy className="h-5 w-5" />
          </Button>

          {isAuthenticated && user && (
            <>
              <div className="hidden md:flex flex-col items-end">
                <span className="text-sm font-semibold text-white">
                  Olá, {userFirstName}!
                </span>
                <span className="text-xs text-white/80">
                  Bem-vindo(a) de volta
                </span>
              </div>

              <Link to="/perfil" className="min-h-[44px] min-w-[44px] flex items-center justify-center">
                <Avatar className="h-9 w-9 border-2 border-white/40">
                  <AvatarImage src={user?.avatar_url} alt={userFirstName} />
                  <AvatarFallback className="bg-white/20 text-white font-bold">
                    {userInitials}
                  </AvatarFallback>
                </Avatar>
              </Link>

              <Link to="/meus-pedidos" className="relative hidden sm:flex min-h-[44px] min-w-[44px] items-center justify-center">
                <Button variant="ghost" size="icon" aria-label="Meus Pedidos" className="text-white hover:bg-white/15 hover:text-white">
                  <Receipt className="h-5 w-5" />
                </Button>
              </Link>

              {/* Avaliações — desktop apenas */}
              <Link to="/avaliacoes" className="relative hidden md:flex min-h-[44px] min-w-[44px] items-center justify-center">
                <Button variant="ghost" size="icon" aria-label="Avaliações" className="text-white hover:bg-white/15 hover:text-white">
                  <Star className="h-5 w-5" />
                </Button>
              </Link>

              {/* Clube — desktop apenas */}
              <Link to="/clube" className="relative hidden md:flex min-h-[44px] min-w-[44px] items-center justify-center">
                <Button variant="ghost" size="icon" aria-label="Clube Inksa" className="text-white hover:bg-white/15 hover:text-white">
                  <Medal className="h-5 w-5" />
                </Button>
              </Link>

              <Link to="/carrinho" className="relative hidden sm:flex min-h-[44px] min-w-[44px] items-center justify-center">
                <Button variant="ghost" size="icon" aria-label="Carrinho" className="text-white hover:bg-white/15 hover:text-white">
                  <ShoppingCart className="h-5 w-5" />
                  {totalItemsInCart > 0 && (
                    <Badge variant="destructive" className="absolute -top-2 -right-2 h-5 w-5 rounded-full flex items-center justify-center p-0 text-xs">
                      {totalItemsInCart}
                    </Badge>
                  )}
                </Button>
              </Link>

              {/* Sair — desktop apenas */}
              <Button variant="ghost" size="icon" aria-label="Sair" onClick={handleLogout} className="hidden md:flex min-h-[44px] min-w-[44px] text-white hover:bg-white/15 hover:text-white">
                <LogOut className="h-5 w-5" />
              </Button>
            </>
          )}

          {/* Visitante: o app agora abre sem conta, então o cabeçalho precisa
              de um caminho pra entrar — e do carrinho, que ele pode montar
              antes de ter conta. Sem isto ele navegaria sem saída visível. */}
          {!isAuthenticated && (
            <>
              <Link to="/carrinho" className="relative flex min-h-[44px] min-w-[44px] items-center justify-center">
                <Button variant="ghost" size="icon" aria-label="Carrinho" className="text-white hover:bg-white/15 hover:text-white">
                  <ShoppingCart className="h-5 w-5" />
                  {totalItemsInCart > 0 && (
                    <Badge variant="destructive" className="absolute -top-2 -right-2 h-5 w-5 rounded-full flex items-center justify-center p-0 text-xs">
                      {totalItemsInCart}
                    </Badge>
                  )}
                </Button>
              </Link>
              <Link to="/login">
                <Button className="min-h-[40px] bg-white px-4 font-bold text-orange-600 hover:bg-orange-50">
                  Entrar
                </Button>
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
