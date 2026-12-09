// src/components/AddressBook.jsx
// Gerenciamento de múltiplos endereços do cliente: listar, adicionar,
// editar, remover e definir o padrão. Inclui marcação do ponto no mapa.

import { useState, useEffect, useCallback } from "react";
import { MapPin, Plus, Star, Pencil, Trash2, Loader2, Check, X } from "lucide-react";
import AddressService, { formatAddress } from "../services/addressService";
import { CLIENT_API_URL } from "../services/api";
import AddressMapPicker from "./AddressMapPicker";
import { useToast } from "../context/ToastContext";
import { useConfirm } from "./ConfirmProvider.jsx";
import { mensagemDeErro } from '../utils/mensagemDeErro.js';

const EMPTY = {
  label: "Casa", street: "", number: "", complement: "",
  neighborhood: "", city: "", state: "", zipcode: "", reference: "",
  latitude: null, longitude: null,
};

function AddressForm({ initial, onCancel, onSaved }) {
  const { addToast } = useToast();
  const [form, setForm] = useState({ ...EMPTY, ...initial });
  const [saving, setSaving] = useState(false);
  const [loadingCep, setLoadingCep] = useState(false);

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const coord = form.latitude != null && form.longitude != null
    ? { lat: Number(form.latitude), lng: Number(form.longitude) }
    : null;

  const geocodeOnMap = async (logradouro, bairro, cidade, uf) => {
    // Centraliza o mapa no endereco. Passa pelo NOSSO backend (cache +
    // User-Agent, que o navegador nao deixa definir) em vez de chamar o
    // Nominatim direto — e no dia que virar provedor pago, a chave fica la.
    try {
      const p = new URLSearchParams({
        street: logradouro || "", neighborhood: bairro || "",
        city: cidade || "", state: uf || "",
      });
      const res = await fetch(`${CLIENT_API_URL}/api/public/geocode?${p}`);
      if (!res.ok) return;
      const j = await res.json();
      const lat = Number(j?.data?.lat);
      const lng = Number(j?.data?.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        setForm((p2) => ({ ...p2, latitude: lat, longitude: lng }));
      }
    } catch {
      // silencioso - usuario ainda pode marcar manualmente no mapa
    }
  };

  const lookupCep = async () => {
    const cep = String(form.zipcode || "").replace(/\D/g, "");
    if (cep.length !== 8) return;
    setLoadingCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await res.json();
      if (data.erro) {
        addToast("error", "CEP não encontrado. Confira o número.");
        return;
      }
      const novo = {
        street: data.logradouro || form.street,
        neighborhood: data.bairro || form.neighborhood,
        city: data.localidade || form.city,
        state: data.uf || form.state,
      };
      setForm((p) => ({ ...p, ...novo }));
      addToast("success", "Endereço preenchido. Confirme o número e veja o mapa.");
      // Centraliza o mapa no endereco do CEP
      await geocodeOnMap(novo.street, novo.neighborhood, novo.city, novo.state);
    } catch {
      addToast("error", "Não foi possível buscar o CEP agora.");
    } finally {
      setLoadingCep(false);
    }
  };

  // ⚠️ CIDADE E ESTADO SÃO OBRIGATÓRIOS — e não é burocracia de formulário.
  //
  // Este endereço vira a string que o app do ENTREGADOR manda pro mapa:
  // formatAddress() → orders.delivery_address → enderecoParaBusca() lá.
  // Sem cidade, essa string é uma rua solta — "Rua Exemplo, 97". O Waze
  // aceita e pode largar o entregador em qualquer cidade do país que tenha
  // uma rua com esse nome, e a limpeza do lado dele NÃO conserta: ela precisa
  // da cidade justamente pra saber o que preservar.
  //
  // Até 09/12/2026 aqui só se exigia rua e número. Nenhum dos 39 endereços
  // salvos caiu nisso — mas só porque todo mundo digitou o CEP, que preenche
  // cidade e estado sozinho. Era HÁBITO segurando a regra, não regra.
  //
  // Diz o que falta, em vez de "preencha os campos": quem errou precisa saber
  // ONDE errou. E lembra do CEP, que resolve os quatro de uma vez.
  const submit = async () => {
    const faltando = [
      !String(form.street || "").trim() && "rua",
      !String(form.number || "").trim() && "número",
      !String(form.city || "").trim() && "cidade",
      !String(form.state || "").trim() && "estado",
    ].filter(Boolean);
    if (faltando.length) {
      addToast("warning",
        `Falta preencher: ${faltando.join(", ")}. Dica: digite o CEP que a gente preenche pra você.`);
      return;
    }
    setSaving(true);
    try {
      if (initial?.id) {
        await AddressService.update(initial.id, form);
      } else {
        await AddressService.create(form);
      }
      addToast("success", "Endereço salvo!");
      onSaved();
    } catch (e) {
      addToast("error", mensagemDeErro(e, "Erro ao salvar endereço."));
    } finally {
      setSaving(false);
    }
  };

  const field = (k, label, cls = "") => (
    <div className={cls}>
      <label className="text-xs font-medium text-gray-600">{label}</label>
      <input
        value={form[k] || ""}
        onChange={(e) => set(k, e.target.value)}
        className="w-full border rounded-lg px-3 py-2 text-sm mt-0.5"
      />
    </div>
  );

  return (
    <div className="border border-orange-200 rounded-xl p-4 bg-orange-50/40 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {field("label", "Identificação (ex: Casa, Trabalho)", "col-span-2")}
        <div>
          <label className="text-xs font-medium text-gray-600">CEP</label>
          <div className="relative">
            <input
              value={form.zipcode || ""}
              onChange={(e) => set("zipcode", e.target.value)}
              onBlur={lookupCep}
              inputMode="numeric"
              maxLength={9}
              placeholder="00000-000"
              className="w-full border rounded-lg px-3 py-2 text-sm mt-0.5 pr-8"
            />
            {loadingCep && (
              <Loader2 className="animate-spin h-4 w-4 text-orange-500 absolute right-2 top-1/2 -translate-y-1/2" />
            )}
          </div>
        </div>
        {field("number", "Número *")}
        {field("street", "Rua *", "col-span-2")}
        {field("complement", "Complemento")}
        {field("neighborhood", "Bairro")}
        {field("city", "Cidade *")}
        {field("state", "Estado *")}
        {field("reference", "Ponto de referência", "col-span-2")}
      </div>
      <p className="text-xs text-gray-500 -mt-1">
        💡 Digite o CEP que preenchemos rua, bairro, cidade e estado pra você.
      </p>

      <AddressMapPicker
        value={coord}
        onChange={(c) => setForm((p) => ({ ...p, latitude: c.lat, longitude: c.lng }))}
      />

      <div className="flex gap-2 justify-end pt-1">
        <button onClick={onCancel} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-100 flex items-center gap-1">
          <X className="w-4 h-4" /> Cancelar
        </button>
        <button onClick={submit} disabled={saving} className="px-4 py-2 rounded-lg text-sm font-bold bg-orange-500 text-white flex items-center gap-1 disabled:opacity-60">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Salvar
        </button>
      </div>
    </div>
  );
}

export default function AddressBook() {
  const { addToast } = useToast();
  const confirm = useConfirm();
  const [addresses, setAddresses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // 'new' | address object | null

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setAddresses(await AddressService.list());
    } catch (e) {
      addToast("error", mensagemDeErro(e, "Erro ao carregar endereços."));
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => { load(); }, [load]);

  const onSaved = () => { setEditing(null); load(); };

  const remove = async (id) => {
    if (!(await confirm({ title: 'Remover endereço', message: 'Remover este endereço?', confirmText: 'Remover', danger: true }))) return;
    try {
      await AddressService.remove(id);
      load();
    } catch (e) {
      addToast("error", mensagemDeErro(e, "Erro ao remover."));
    }
  };

  const makeDefault = async (id) => {
    try {
      await AddressService.setDefault(id);
      load();
    } catch (e) {
      addToast("error", mensagemDeErro(e, "Erro ao definir padrão."));
    }
  };

  return (
    <div className="bg-white p-4 sm:p-8 rounded-lg shadow-md mt-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-xl font-semibold text-gray-700 flex items-center gap-2">
          <MapPin className="w-5 h-5 text-orange-500" /> Meus Endereços
        </h2>
        {editing === null && (
          <button onClick={() => setEditing("new")} className="px-3 py-2 rounded-lg text-sm font-bold bg-orange-500 text-white flex items-center gap-1">
            <Plus className="w-4 h-4" /> Adicionar
          </button>
        )}
      </div>

      {editing === "new" && <AddressForm onCancel={() => setEditing(null)} onSaved={onSaved} />}

      {loading ? (
        <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-orange-500" /></div>
      ) : addresses.length === 0 && editing === null ? (
        <p className="text-sm text-gray-500 text-center py-6">Você ainda não cadastrou endereços. Adicione um para agilizar seus pedidos.</p>
      ) : (
        <div className="space-y-3 mt-3">
          {addresses.map((a) => (
            editing?.id === a.id ? (
              <AddressForm key={a.id} initial={a} onCancel={() => setEditing(null)} onSaved={onSaved} />
            ) : (
              <div key={a.id} className="border rounded-xl p-4 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-800 text-sm">{a.label}</span>
                    {a.is_default && (
                      <span className="text-[10px] font-bold bg-green-100 text-green-700 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Star className="w-3 h-3 fill-current" /> Padrão
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-600 mt-0.5 truncate">{formatAddress(a)}</p>
                  {a.latitude != null && <p className="text-xs text-green-600 mt-0.5">📍 Localização marcada no mapa</p>}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {!a.is_default && (
                    <button onClick={() => makeDefault(a.id)} title="Definir como padrão" className="p-2 rounded-lg hover:bg-gray-100 text-gray-500">
                      <Star className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={() => setEditing(a)} title="Editar" className="p-2 rounded-lg hover:bg-gray-100 text-gray-500">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button onClick={() => remove(a.id)} title="Remover" className="p-2 rounded-lg hover:bg-red-50 text-red-400">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )
          ))}
        </div>
      )}
    </div>
  );
}
