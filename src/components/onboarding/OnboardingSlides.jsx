// src/components/onboarding/OnboardingSlides.jsx
// Controle via localStorage: chave "inksa_onboarding_done"
// Exibe apenas se localStorage.getItem('inksa_onboarding_done') !== 'true'

import { useState } from 'react';
import { Sacola, Scooter, Cartao } from './IlustracaoOnboarding';

const SLIDES = [
  {
    // Primeira frase que o cliente lê no app — é ela que define, na cabeça
    // dele, o que dá pra pedir aqui. Falava só em restaurante e prometia
    // "dezenas", duas coisas que não são verdade: a Inksa também entrega de
    // pet shop, padaria e mercado, e o catálogo ainda é curto.
    Arte: Sacola,
    title: 'Peça de tudo, aqui da sua cidade',
    desc: 'Restaurante, padaria, pet shop, mercado — tudo na mesma bolsa',
  },
  {
    Arte: Scooter,
    title: 'Acompanhe em tempo real',
    desc: 'Veja seu entregador se aproximando no mapa',
  },
  {
    Arte: Cartao,
    title: 'Pague com segurança',
    desc: 'PIX, cartão ou dinheiro. Você escolhe.',
  },
];

export default function OnboardingSlides({ onComplete }) {
  const [current, setCurrent] = useState(0);
  const [exiting, setExiting] = useState(false);

  const finish = () => {
    localStorage.setItem('inksa_onboarding_done', 'true');
    onComplete();
  };

  const goNext = () => {
    // ⚠️ DOIS TOQUES SEGUIDOS DERRUBAVAM O APP INTEIRO.
    //
    // A trava lia `current` do render atual, mas o incremento só acontecia
    // 200 ms depois, dentro do setTimeout. Dois toques dentro dessa janela
    // liam o MESMO `current`, passavam os dois pela trava e somavam dois:
    // do slide 2 o índice ia pra 3, SLIDES[3] é undefined e `slide.emoji`
    // estourava direto no ErrorBoundary ("Algo deu errado nesta tela").
    //
    // E o botão pede esse segundo toque: ele espera a transição de 200 ms
    // antes de mudar qualquer coisa na tela, então quem toca e não vê nada
    // acontecer toca de novo. Some com o primeiro app que a pessoa abre —
    // e sem chamar finish(), então recarregar devolve o onboarding.
    if (exiting) return;
    if (current < SLIDES.length - 1) {
      setExiting(true);
      setTimeout(() => {
        // O teto aqui é a segunda trava: mesmo que algo volte a entrar duas
        // vezes, o índice não passa do último slide.
        setCurrent((c) => Math.min(c + 1, SLIDES.length - 1));
        setExiting(false);
      }, 200);
    } else {
      finish();
    }
  };

  const slide = SLIDES[current];
  const isLast = current === SLIDES.length - 1;

  // ⚠ z-[90], NÃO z-50. O cabeçalho do app também é z-50, e no empate quem
  // vem depois no DOM ganha — o cabeçalho vinha. Medido no ar em 04/12/2026 a
  // 375px: o botão "Pular" fica em (319, 24) e o "Entrar" do cabeçalho em
  // (295, 10) 72×40 — eles se sobrepõem, e `document.elementFromPoint` no
  // centro do "Pular" devolvia o BOTÃO "ENTRAR". Ou seja: o cliente novo que
  // tocava em "Pular" pra ver a vitrine era mandado pra tela de LOGIN, na
  // primeira abertura do app. 90 fica acima do cabeçalho (50) e dos modais
  // (60-70), e abaixo do toast e da tela de erro (9999).
  return (
    <div className="fixed inset-0 z-[90] bg-white flex flex-col">
      {/* Botão Pular — só nos slides 1 e 2 */}
      <div className="flex justify-end px-6 pt-6 h-14">
        {!isLast && (
          <button
            onClick={finish}
            className="text-gray-400 text-sm font-medium"
          >
            Pular
          </button>
        )}
      </div>

      {/* Conteúdo do slide */}
      <div
        className={`flex-1 flex flex-col items-center justify-center px-8 text-center transition-opacity duration-300 ${
          exiting ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="mb-8 flex justify-center"><slide.Arte /></div>
        <h1 className="text-2xl font-bold text-orange-500 mb-4 leading-tight">
          {slide.title}
        </h1>
        <p className="text-gray-600 text-base leading-relaxed">{slide.desc}</p>
      </div>

      {/* Indicadores de progresso */}
      <div className="flex items-center justify-center gap-2 pb-6">
        {SLIDES.map((_, i) => (
          <span
            key={i}
            className={`block rounded-full transition-all duration-300 ${
              i === current
                ? 'w-6 h-2 bg-orange-500'
                : 'w-2 h-2 bg-gray-300'
            }`}
          />
        ))}
      </div>

      {/* Botão de ação */}
      <div className="px-6 pb-10">
        <button
          onClick={goNext}
          className="w-full bg-orange-500 text-white font-semibold text-base rounded-full min-h-[44px] py-3 active:opacity-80 transition-opacity"
        >
          {isLast ? 'Começar' : 'Próximo'}
        </button>
      </div>
    </div>
  );
}
