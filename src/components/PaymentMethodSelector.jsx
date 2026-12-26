// src/components/PaymentMethodSelector.jsx
import React from 'react';
import { CreditCard, QrCode, Banknote } from 'lucide-react';
import { brl } from '../utils/dinheiro';

// ERAM EMOJIS DO SISTEMA. Tres problemas, medidos em 26/12/2026 nesta mesma
// tela: (1) Credito e Debito usavam o MESMO desenho, entao o icone nao
// distinguia nada; (2) o emoji e desenhado pelo aparelho, e aqui convivia com
// 13 icones lucide -- duas linguagens de icone na mesma tela; (3) a cor era a
// do sistema, azul e lilas, fora da paleta. Numa tela de PAGAMENTO, onde a
// confianca e o que esta em jogo, isso conta.
const PAYMENT_OPTIONS = [
  { id: 'credit', label: 'Crédito',  Icone: CreditCard },
  { id: 'debit',  label: 'Débito',   Icone: CreditCard },
  { id: 'pix',    label: 'PIX',      Icone: QrCode },
  { id: 'cash',   label: 'Dinheiro', Icone: Banknote },
];

export function PaymentMethodSelector({
  selected,
  onChange,
  acceptsCash = true,
  total = 0,
  needsChange,
  onNeedsChangeToggle,
  changeFor,
  onChangeForChange,
}) {
  const options = acceptsCash
    ? PAYMENT_OPTIONS
    : PAYMENT_OPTIONS.filter(o => o.id !== 'cash');

  return (
    <div className="border-t pt-6 mt-4">
      <h3 className="font-semibold text-gray-800 mb-3">Forma de pagamento</h3>
      <div className="grid grid-cols-2 gap-3">
        {options.map(({ id, label, Icone }) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            className={`flex items-center gap-2 p-3 sm:p-4 min-h-[44px] rounded-lg border-2 text-left transition-all
              ${selected === id
                ? 'border-orange-500 bg-orange-50 font-semibold'
                : 'border-gray-200 hover:border-gray-300'}`}
          >
            <Icone
              className={`h-5 w-5 shrink-0 ${selected === id ? 'text-orange-500' : 'text-gray-400'}`}
              aria-hidden="true"
            />
            <span className="text-sm">{label}</span>
          </button>
        ))}
      </div>

      {selected === 'cash' && (
        <div className="mt-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg space-y-3">
          <p className="text-sm font-medium text-yellow-800">Precisa de troco?</p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => onNeedsChangeToggle(false)}
              className={`flex-1 py-2 min-h-[44px] rounded-lg border text-sm font-medium transition-all
                ${!needsChange
                  ? 'bg-yellow-500 text-white border-yellow-500'
                  : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}
            >
              Não
            </button>
            <button
              type="button"
              onClick={() => onNeedsChangeToggle(true)}
              className={`flex-1 py-2 min-h-[44px] rounded-lg border text-sm font-medium transition-all
                ${needsChange
                  ? 'bg-yellow-500 text-white border-yellow-500'
                  : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}
            >
              Sim
            </button>
          </div>
          {needsChange && (
            <div>
              <label className="text-sm text-gray-600 mb-1 block">Troco para R$</label>
              <input
                type="number"
                min={total + 0.01}
                step="0.01"
                value={changeFor}
                onChange={e => onChangeForChange(e.target.value)}
                placeholder={`Ex: ${(Math.ceil(total / 10) * 10).toFixed(2)}`}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-yellow-400"
              />
              <p className="text-xs text-gray-500 mt-1">
                Valor maior que {brl(total)}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
