"""
Motor Matemático e Fiscal Determinístico v2.0 — Crédito Presumido de CBS
sobre Estoque de Abertura em 31/12/2026 (LC 214/2025 art. 381; Dec. 12.955/2026
arts. 605–611; NT EFD-Contribuições 013/2026).

Regras invioláveis:
- ZERO float binário em qualquer cálculo financeiro/proporcional: apenas decimal.Decimal
  com localcontext(prec=28).
- Arredondamento ROUND_HALF_UP SOMENTE na saída consolidada (Registro F150 e
  cronograma 12x), jamais item a item antes da soma do grupo.
- 100% determinístico, sem chamadas a APIs generativas externas.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_RULES_PATH = ROOT_DIR / "rules" / "estoque-cbs-regras.json"

ALIQ_PIS_MERCADO_INTERNO = Decimal("0.0165")
ALIQ_COFINS_MERCADO_INTERNO = Decimal("0.0760")
ALIQ_TOTAL_MERCADO_INTERNO = Decimal("0.0925")
DOZE = Decimal("12")
CEM = Decimal("100")
ZERO = Decimal("0")
UM = Decimal("1")
QUANT_2 = Decimal("0.01")

_CSTS_PERMITIDOS_FALLBACK = {"50", "51", "52", "53", "54", "55", "56"}
_TIPOS_ITEM_EXCLUIDOS = {"07", "08", "09", "10", "99"}
_TIPOS_ITEM_PENDENTES = {"05", "06"}
_TIPOS_ITEM_COMPOSICAO = {"03", "04"}
_STATUS_SEFAZ_INIDONEOS = {"CANCELADA", "DENEGADA", "INUTILIZADA"}
_REGIMES_ENTRADA_DESONERADOS = {
    "ALIQUOTA_ZERO",
    "ISENTO",
    "SUSPENSO",
    "IMUNE",
    "NAO_INCIDENCIA",
    "SEM_INCIDENCIA",
}


class MotorEstoqueCbsError(Exception):
    def __init__(self, codigo: str, mensagem: str) -> None:
        super().__init__(mensagem)
        self.codigo = codigo
        self.mensagem = mensagem


class LoteInvalidoError(MotorEstoqueCbsError):
    """Erro de trava de lote fail-fast (data-base, regime, custeio, retificação)."""


class ErroIntegridadeDadosError(MotorEstoqueCbsError):
    """Erro de integridade numérica/documental que não pode ser silenciado."""


def to_dec(valor: Any, nome_campo: str = "valor", default: str | None = None) -> Decimal:
    if valor is None or valor == "":
        if default is not None:
            return Decimal(default)
        raise ErroIntegridadeDadosError("CAMPO_OBRIGATORIO", f"Campo numérico '{nome_campo}' ausente.")
    if isinstance(valor, Decimal):
        d = valor
    elif isinstance(valor, bool):
        raise ErroIntegridadeDadosError("TIPO_INVALIDO", f"Campo '{nome_campo}' não aceita booleano.")
    elif isinstance(valor, int):
        d = Decimal(valor)
    else:
        bruto = str(valor).strip()
        try:
            d = Decimal(bruto)
        except InvalidOperation as exc:
            raise ErroIntegridadeDadosError(
                "DECIMAL_INVALIDO", f"Campo '{nome_campo}' possui valor decimal inválido: {valor!r}."
            ) from exc
    if not d.is_finite():
        raise ErroIntegridadeDadosError(
            "DECIMAL_NAO_FINITO", f"Campo '{nome_campo}' não pode ser NaN ou Infinito."
        )
    return d


def q2(valor: Decimal) -> Decimal:
    return valor.quantize(QUANT_2, rounding=ROUND_HALF_UP)


def fmt_dec(valor: Decimal, places: int | None = None) -> str:
    if places is not None:
        q = Decimal("1") if places <= 0 else Decimal(f"0.{'0' * (places - 1)}1")
        return format(valor.quantize(q, rounding=ROUND_HALF_UP), "f")
    txt = format(valor, "f")
    if "." in txt:
        txt = txt.rstrip("0").rstrip(".")
        if txt == "-0":
            return "0"
    return txt


def carregar_normas_estoque_cbs(rules_path: Path | str | None = None) -> dict[str, Any]:
    caminho = Path(rules_path) if rules_path else DEFAULT_RULES_PATH
    with caminho.open("r", encoding="utf-8") as fp:
        return json.load(fp, parse_float=Decimal)


def obter_aliquota_adicional_art8_p21(data_iso: str | None, normas: dict[str, Any]) -> Decimal:
    if not data_iso:
        return ZERO
    limpa = str(data_iso).strip()[:10]
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", limpa):
        return ZERO
    for faixa in normas.get("escalonamento_adicional_cofins_art8_p21", []):
        inicio = faixa.get("vigencia_inicio")
        fim = faixa.get("vigencia_fim")
        if (not inicio or limpa >= str(inicio)) and (not fim or limpa <= str(fim)):
            return to_dec(faixa.get("aliquota_pct"), "aliquota_pct", "0")
    return ZERO


def _desc_est_eh_ad_rem(codigo: str | None, normas: dict[str, Any]) -> bool:
    cod = str(codigo or "").strip()
    if not cod:
        return False
    for row in normas.get("tabela_desc_est", []):
        if str(row.get("codigo", "")).strip() == cod:
            return str(row.get("forma_tributacao", "")).upper() == "AD_REM"
    return cod in {"21", "41"}


def _obter_grupo_st_monofasico_art605_ii(
    ncm: Any, normas: dict[str, Any] | None
) -> dict[str, Any] | None:
    if not normas:
        return None
    ncm_dig = re.sub(r"\D", "", str(ncm or ""))
    if not ncm_dig:
        return None
    for grupo in normas.get("grupos_st_monofasico_art605_ii", []):
        for pref in grupo.get("prefixos_ncm") or []:
            pref_dig = re.sub(r"\D", "", str(pref))
            if pref_dig and ncm_dig.startswith(pref_dig):
                return grupo
    return None


def _parse_data_ou_datetime(raw: Any) -> tuple[bool, datetime]:
    """Retorna (eh_datetime_explicito, datetime_normalizado_utc_naive)."""
    txt = str(raw or "").strip()
    if not txt:
        raise ErroIntegridadeDadosError("DATA_HORA_AUSENTE", "Data/hora de evento ou corte ausente.")
    if len(txt) == 10 and re.match(r"^\d{4}-\d{2}-\d{2}$", txt):
        d = date.fromisoformat(txt)
        return False, datetime(d.year, d.month, d.day, 0, 0, 0)
    txt_norm = txt[:-1] + "+00:00" if txt.endswith("Z") else txt
    dt = datetime.fromisoformat(txt_norm)
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return True, dt


def _evento_eh_pos_transmissao(dt_evento_raw: Any, corte_raw: Any) -> bool:
    if not corte_raw:
        return False
    _, dt_ev = _parse_data_ou_datetime(dt_evento_raw)
    corte_tem_hora, dt_corte = _parse_data_ou_datetime(corte_raw)
    if not corte_tem_hora:
        # Data prevista/corte somente em YYYY-MM-DD: a partir das 00:00:00 desse dia é pós-transmissão
        return dt_ev.date() >= dt_corte.date()
    return dt_ev >= dt_corte


def _proxima_competencia(pa_mmyyyy: str, deslocamento: int) -> str:
    mm = int(pa_mmyyyy[:2])
    aaaa = int(pa_mmyyyy[2:])
    total_meses = (aaaa * 12 + (mm - 1)) + deslocamento
    novo_ano, novo_mes_zero = divmod(total_meses, 12)
    return f"{novo_mes_zero + 1:02d}{novo_ano:04d}"


def _normalizar_cst_2_digitos(val: Any) -> str:
    dig = re.sub(r"\D", "", str(val or ""))
    if not dig:
        return ""
    if len(dig) == 1:
        return dig.zfill(2)
    return dig[:2]


def _resolver_data_base_inventario(lote: dict[str, Any]) -> str:
    bruto = (
        lote.get("dataBaseInventario")
        or lote.get("data_base_inventario")
        or lote.get("dt_inventario")
        or "2027-02-28"
    )
    return str(bruto).strip()[:10]


def _validar_travas_lote(lote: dict[str, Any]) -> str:
    dt_inv = _resolver_data_base_inventario(lote)
    if dt_inv not in {"2027-02-28", "2026-12-31"}:
        raise LoteInvalidoError(
            "DATA_INVENTARIO_INVALIDA",
            f"Inventário deve ocorrer em 2027-02-28 (padrão pós-STF) ou 2026-12-31 (opcional IRPJ/ECF) (recebido: {dt_inv!r}).",
        )

    regime_cbs = str(lote.get("regime_cbs_2027") or "").strip().upper()
    if regime_cbs not in {"REGULAR", "SIMPLES_HIBRIDO_REGULAR"}:
        raise LoteInvalidoError(
            "REGIME_CBS_NAO_REGULAR",
            f"Apenas contribuintes no regime REGULAR ou SIMPLES_HIBRIDO_REGULAR da CBS em 2027 são elegíveis (recebido: {regime_cbs!r}).",
        )

    metodo = str(lote.get("metodo_custeio") or "").strip().upper()
    if metodo not in {"PEPS", "CUSTO_MEDIO"}:
        raise LoteInvalidoError(
            "METODO_CUSTEIO_VEDADO",
            f"Método de custeio '{metodo}' não permitido; utilize apenas PEPS ou CUSTO_MEDIO.",
        )

    ja_transmitiu = bool(lote.get("ja_transmitiu_f150", False))
    tipo_escrit = str(lote.get("tipo_escrit", "0")).strip()
    if ja_transmitiu and tipo_escrit == "0":
        raise LoteInvalidoError(
            "F150_JA_TRANSMITIDO_EXIGE_RETIFICADORA",
            "Registro F150 já transmitido em EFD anterior; transmissão adicional exige escrituração retificadora (tipo_escrit='1').",
        )

    pa = str(lote.get("pa_competencia") or "").strip()
    if dt_inv == "2027-02-28":
        if not re.match(r"^(0[3-8])2027$", pa):
            raise LoteInvalidoError(
                "PA_COMPETENCIA_FORA_JANELA",
                f"Para data-base pós-STF 2027-02-28 (vigência CBS 01/03/2027), competência do F150 deve estar entre 032027 e 082027 (recebido: {pa!r}).",
            )
    else:
        if not re.match(r"^(0[1-6])2027$", pa):
            raise LoteInvalidoError(
                "PA_COMPETENCIA_FORA_JANELA",
                f"Competência do F150 para data-base 2026-12-31 deve estar entre 012027 e 062027 (recebido: {pa!r}).",
            )
    return dt_inv


def _processo_aplica_ao_item(proc: dict[str, Any], item: dict[str, Any], parcela: dict[str, Any]) -> bool:
    escopo = proc.get("escopo_json") or {}
    ncms = {re.sub(r"\D", "", str(n)) for n in (escopo.get("ncms") or []) if str(n).strip()}
    skus = {str(s).strip() for s in (escopo.get("skus") or []) if str(s).strip()}
    parcelas_ids = {str(pid).strip() for pid in (escopo.get("parcelas_ids") or []) if str(pid).strip()}
    if not ncms and not skus and not parcelas_ids:
        return True
    item_ncm = re.sub(r"\D", "", str(item.get("ncm") or ""))
    item_sku = str(item.get("id_item_sku") or "").strip()
    parcela_id = str(parcela.get("id") or "").strip()
    return (
        (bool(ncms) and item_ncm in ncms)
        or (bool(skus) and item_sku in skus)
        or (bool(parcelas_ids) and parcela_id in parcelas_ids)
    )


def _avaliar_regras_elegibilidade_basicas(
    reg: dict[str, Any],
    cod_inc_trib_2026: int,
    normas: dict[str, Any] | None = None,
    tem_f159_valido: bool = False,
    regime_cbs_2027: str = "REGULAR",
    regime_irpj_2026: str = "",
    dt_inventario: str = "2027-02-28",
) -> tuple[str, str | None, str | None]:
    """
    Avalia causas de INELEGIBILIDADE (filtros 1..7) com precedência estrita
    sobre pendências documentais/contábeis (filtro 8).
    Retorna (status_parcial, motivo, regra_id).
    status_parcial in {'INELEGIVEL', 'PENDENTE_ANALISE', 'OK'}.
    """
    meta = reg.get("metadata_json") if isinstance(reg.get("metadata_json"), dict) else {}

    # 1) IND_PROP = 2 (de terceiros em poder do declarante) -> sempre INELEGIVEL
    ind_prop = reg.get("ind_prop", 0)
    ind_prop_int = int(ind_prop) if ind_prop is not None else 0
    if ind_prop_int == 2:
        return "INELEGIVEL", "GLOSA_PROPRIEDADE_TERCEIROS", "CBS_EST_004"

    # 2) tipo_item_sped excluído (07, 08, 09, 10, 99), imóvel ou ativo concessionária
    tipo_item = str(reg.get("tipo_item_sped") or "").strip()
    if tipo_item in _TIPOS_ITEM_EXCLUIDOS:
        return "INELEGIVEL", "GLOSA_TIPO_ITEM_EXCLUIDO", "CBS_EST_004"

    if bool(reg.get("is_imovel", False)):
        return "INELEGIVEL", "GLOSA_IMOVEL", "CBS_EST_001"

    if bool(reg.get("ativo_contrato_concessionaria", False)):
        return "INELEGIVEL", "GLOSA_ATIVO_CONTRATO", "CBS_EST_001"

    # 3) condicao_estado_bem != 'NOVO'
    cond_bem = str(reg.get("condicao_estado_bem") or "NOVO").strip().upper()
    if cond_bem != "NOVO":
        return "INELEGIVEL", "GLOSA_BEM_USADO", "CBS_EST_001"

    # 4) tipo_fornecedor == 'PF' / 'PESSOA_FISICA'
    tipo_forn = str(reg.get("tipo_fornecedor") or "").strip().upper()
    if tipo_forn in {"PF", "PESSOA_FISICA"}:
        return "INELEGIVEL", "GLOSA_FORNECEDOR_PF", "CBS_EST_005"

    # 5) TRIBUTADO_INTEGRAL_NC ou crédito já apropriado 2024-2026 (nunca cai em PENDENTE_ANALISE)
    regime_ent = str(reg.get("regime_entrada_pis_cofins") or "").strip().upper()
    if regime_ent == "TRIBUTADO_INTEGRAL_NC":
        return "INELEGIVEL", "GLOSA_JA_CREDITADO_NC", "CBS_EST_001"

    if bool(reg.get("apropriou_cred_2024_2026", False)):
        return "INELEGIVEL", "GLOSA_JA_CREDITADO_2024_2026", "CBS_EST_001"

    # 6) P&R RFB Q2: Monofásico Revenda (CST 04) × Alíquota Zero Própria (CST 06) / Desonerados (07/08/09)
    cst_pis_ent = _normalizar_cst_2_digitos(
        reg.get("cst_pis_entrada") or reg.get("cstPisEntrada") or meta.get("cst_pis_entrada")
    )
    cst_cofins_ent = _normalizar_cst_2_digitos(
        reg.get("cst_cofins_entrada") or reg.get("cstCofinsEntrada") or meta.get("cst_cofins_entrada")
    )
    csts_ent = {c for c in (cst_pis_ent, cst_cofins_ent) if c}

    if csts_ent & {"06", "07", "08", "09"}:
        return "INELEGIVEL", "GLOSA_ENTRADA_DESONERADA", "CBS_EST_001"
    if "04" in csts_ent:
        if normas is not None and not tem_f159_valido:
            if _obter_grupo_st_monofasico_art605_ii(reg.get("ncm"), normas) is None:
                return "INELEGIVEL", "GLOSA_ST_MONOFASICO_FORA_ART605_II", "CBS_EST_001"
    elif regime_ent in _REGIMES_ENTRADA_DESONERADOS:
        return "INELEGIVEL", "GLOSA_ENTRADA_DESONERADA", "CBS_EST_001"

    # 7) ST_MONOFASICO fora do rol fechado art. 605, II + demais glosas definitivas de mérito
    if regime_ent == "ST_MONOFASICO" and "04" not in csts_ent and normas is not None and not tem_f159_valido:
        if _obter_grupo_st_monofasico_art605_ii(reg.get("ncm"), normas) is None:
            return "INELEGIVEL", "GLOSA_ST_MONOFASICO_FORA_ART605_II", "CBS_EST_001"

    status_sefaz = str(reg.get("status_sefaz") or "").strip().upper()
    if status_sefaz in _STATUS_SEFAZ_INIDONEOS:
        return "INELEGIVEL", "GLOSA_DOC_INIDONEO", "CBS_EST_005"

    if regime_ent == "SIMPLES_NACIONAL_2026":
        if regime_irpj_2026 != "SIMPLES_NACIONAL" and regime_cbs_2027 != "SIMPLES_HIBRIDO_REGULAR":
            return "PENDENTE_ANALISE", "PENDENTE_CONFERENCIA_REGIME_SIMPLES_2026", "CBS_EST_010"
    elif regime_ent in {"CUMULATIVO_2026", "CUMULATIVO"}:
        if (
            regime_cbs_2027 != "SIMPLES_HIBRIDO_REGULAR"
            and regime_irpj_2026 != "SIMPLES_NACIONAL"
            and cod_inc_trib_2026 not in {2, 3}
        ):
            return "INELEGIVEL", "GLOSA_INCOMPATIVEL_REGIME", "CBS_EST_001"

    # P&R RFB Q3: validação temporal para IND_PROP = 1 / emTransito
    em_transito = bool(
        reg.get("em_transito")
        if reg.get("em_transito") is not None
        else (reg.get("emTransito") if reg.get("emTransito") is not None else meta.get("em_transito", False))
    )
    dt_aquisicao_raw = (
        reg.get("dt_aquisicao")
        or reg.get("dtAquisicao")
        or meta.get("dt_aquisicao")
        or reg.get("dt_emissao")
    )
    dt_aquisicao = str(dt_aquisicao_raw).strip()[:10] if dt_aquisicao_raw else ""
    if (ind_prop_int == 1 or em_transito) and dt_aquisicao and dt_aquisicao > dt_inventario:
        return "INELEGIVEL", "GLOSA_AQUISICAO_APOS_DATA_BASE", "CBS_EST_004"

    # 8) Somente após passar pelos 7 filtros de mérito: pendências de enquadramento / contábeis / lastro
    if tipo_item in _TIPOS_ITEM_PENDENTES:
        decisao_05_06 = str(meta.get("decisao_tipo_item_05_06") or "").strip().upper()
        if decisao_05_06 == "INELEGIVEL":
            return "INELEGIVEL", "GLOSA_DECISAO_FISCAL_05_06", "CBS_EST_PEND_01"
        if decisao_05_06 != "ELEGIVEL" and not bool(reg.get("tipo_item_validado", False)):
            return "PENDENTE_ANALISE", "PENDENTE_ENQUADRAMENTO_TIPO_ITEM", "CBS_EST_PEND_01"

    if ind_prop_int == 1 or em_transito:
        if em_transito and not dt_aquisicao:
            return "PENDENTE_ANALISE", "PENDENTE_COMPROVACAO_EM_TRANSITO", "CBS_EST_004"
        cod_cta_val = str(reg.get("cod_cta") or "").strip()
        if not cod_cta_val:
            return "PENDENTE_ANALISE", "PENDENTE_REGISTRO_CONTABIL_POSSE_TRANSITO", "CBS_EST_004"

    if bool(meta.get("chave_dv_invalido", False)) and not bool(
        meta.get("confirmar_chave_alternativa", False)
    ):
        return "PENDENTE_ANALISE", "PENDENTE_CHAVE_DV_INVALIDO", "CBS_EST_005"

    return "OK", None, None


def _definir_desc_est_padrao(
    origem: str,
    regime_ent: str,
    ad_rem: bool,
    cod_informado: str | None,
    ncm: Any = None,
    normas: dict[str, Any] | None = None,
    cst_pis_ent: str = "",
    cst_cofins_ent: str = "",
) -> str:
    if cod_informado and str(cod_informado).strip():
        return str(cod_informado).strip()
    if regime_ent == "ST_MONOFASICO" or cst_pis_ent == "04" or cst_cofins_ent == "04":
        grupo_st = _obter_grupo_st_monofasico_art605_ii(ncm, normas)
        if grupo_st and grupo_st.get("desc_est_associado"):
            return str(grupo_st["desc_est_associado"]).strip()
    if origem == "IMPORTADO":
        if regime_ent in {"RATEIO_PARCIAL", "VEDACAO_PARCIAL", "MISTO_RATEIO"}:
            return "41" if ad_rem else "4"
        return "21" if ad_rem else "2"
    if regime_ent in {"RATEIO_PARCIAL", "VEDACAO_PARCIAL", "MISTO_RATEIO"}:
        return "3"
    return "1"


def calcular_credito_estoque_cbs(
    payload: dict[str, Any],
    normas: dict[str, Any] | None = None,
) -> dict[str, Any]:
    normas_efetivas = normas if normas is not None else carregar_normas_estoque_cbs()

    with localcontext() as ctx:
        ctx.prec = 28

        lote = payload.get("lote") or {}
        dt_inv = _validar_travas_lote(lote)

        cod_inc_trib_2026 = int(lote.get("cod_inc_trib_2026", 1))
        regime_cbs_2027 = str(lote.get("regime_cbs_2027") or "").strip().upper()
        regime_irpj_2026 = str(lote.get("regime_irpj_2026") or "").strip().upper()
        corte_transmissao = lote.get("dt_transmissao_efetiva") or lote.get("dt_transmissao_prevista")
        pa_competencia = str(lote["pa_competencia"]).strip()

        estabelecimentos_map: dict[str, dict[str, Any]] = {}
        for est in payload.get("estabelecimentos") or []:
            est_id = str(est.get("id") or est.get("cnpj_estabelecimento") or "")
            if est_id:
                estabelecimentos_map[est_id] = est

        itens_map: dict[str, dict[str, Any]] = {}
        for it in payload.get("itens") or []:
            itens_map[str(it["id"])] = it

        detalhes_imp_map: dict[str, dict[str, Any]] = {}
        for det in payload.get("detalhes_importacao") or []:
            detalhes_imp_map[str(det["parcela_id"])] = det

        composicoes_por_item: dict[str, list[dict[str, Any]]] = {}
        for comp in payload.get("composicoes") or []:
            composicoes_por_item.setdefault(str(comp["inventario_item_id"]), []).append(comp)

        processos = list(payload.get("processos") or [])
        processos_indexados: list[tuple[dict[str, Any], set[str], set[str], set[str]]] = []
        for proc in processos:
            escopo = proc.get("escopo_json") or {}
            ncms_p = {re.sub(r"\D", "", str(n)) for n in (escopo.get("ncms") or []) if str(n).strip()}
            skus_p = {str(s).strip() for s in (escopo.get("skus") or []) if str(s).strip()}
            parcelas_p = {str(pid).strip() for pid in (escopo.get("parcelas_ids") or []) if str(pid).strip()}
            processos_indexados.append((proc, ncms_p, skus_p, parcelas_p))

        eventos_por_parcela: dict[str, list[dict[str, Any]]] = {}
        for ev in payload.get("eventos") or []:
            pid = str(ev.get("parcela_id") or "")
            if pid:
                eventos_por_parcela.setdefault(pid, []).append(ev)

        csts_permitidos = {str(c) for c in normas_efetivas.get("csts_credito_permitidos", _CSTS_PERMITIDOS_FALLBACK)}

        memorias: list[dict[str, Any]] = []
        alertas_lote: list[dict[str, Any]] = []
        if dt_inv == "2026-12-31":
            alertas_lote.append(
                {
                    "codigo": "ALERTA_DATA_BASE_OPCIONAL_2026_12_31",
                    "regra_id": "CBS_EST_003",
                    "mensagem": (
                        "Data-base opcional 31/12/2026 selecionada (encerramento IRPJ/ECF/Bloco H). "
                        "Atenção: pós-ADIs STF 8.053/8.071 e P&R RFB Q1 (30/12/2026), a vigência plena "
                        "da CBS inicia em 01/03/2027, sendo 28/02/2027 a data-base padrão com janela F150 até 31/08/2027."
                    ),
                }
            )
        if regime_cbs_2027 == "SIMPLES_HIBRIDO_REGULAR":
            alertas_lote.append(
                {
                    "codigo": "ALERTA_ADI_RFB_10_2026_COMPLIANCE",
                    "regra_id": "CBS_EST_010",
                    "pendencia_relacionada": "CBS_EST_PEND_05",
                    "mensagem": (
                        "Simples Híbrido (ADI RFB nº 10/2026, DOU 16/12/2026; Resolução CGSN nº 200/2026 — "
                        "suspensão jan–fev/2027 e início em 01/03/2027): obrigatório Livro de Inventário "
                        f"em {dt_inv}, guarda documental de 5 anos contados do 1º período de utilização "
                        "do crédito (Dec. 13.194/2026, art. 606 §§ 3º–4º) e monitoramento de CBS_EST_PEND_05."
                    ),
                }
            )
        propostas_estorno: list[dict[str, Any]] = []
        grupos_f150_acum: dict[tuple[Any, ...], dict[str, Any]] = {}
        produtos_acum: dict[tuple[str, str, str], dict[str, Any]] = {}

        credito_potencial_pendente = ZERO
        credito_contingente_judicial = ZERO
        totais_por_unidade: dict[str, dict[str, Decimal]] = {}

        for parcela in payload.get("parcelas") or []:
            parcela_id = str(parcela.get("id") or "")
            inv_id = str(parcela.get("inventario_item_id") or "")
            item = itens_map.get(inv_id)
            if not item:
                raise ErroIntegridadeDadosError(
                    "ITEM_INVENTARIO_INEXISTENTE",
                    f"Parcela '{parcela_id}' referencia item '{inv_id}' não encontrado no lote.",
                )

            est_id = str(item.get("estabelecimento_id") or "")
            est = estabelecimentos_map.get(est_id) or {}
            cnpj_estab = str(
                est.get("cnpj_estabelecimento")
                or item.get("cnpj_estabelecimento")
                or lote.get("cnpj_matriz")
                or ""
            ).strip()

            meta_parc_pre = parcela.get("metadata_json") if isinstance(parcela.get("metadata_json"), dict) else {}
            cst_pis_ent_p = _normalizar_cst_2_digitos(
                parcela.get("cst_pis_entrada") or parcela.get("cstPisEntrada") or meta_parc_pre.get("cst_pis_entrada")
            )
            cst_cofins_ent_p = _normalizar_cst_2_digitos(
                parcela.get("cst_cofins_entrada") or parcela.get("cstCofinsEntrada") or meta_parc_pre.get("cst_cofins_entrada")
            )
            origem = str(parcela.get("origem_aquisicao") or "NACIONAL").strip().upper()
            modalidade = str(parcela.get("modalidade_aliquota") or "AD_VALOREM").strip().upper()
            desc_est = _definir_desc_est_padrao(
                origem,
                str(parcela.get("regime_entrada_pis_cofins") or "").strip().upper(),
                modalidade == "AD_REM",
                parcela.get("desc_est_codigo"),
                item.get("ncm"),
                normas_efetivas,
                cst_pis_ent=cst_pis_ent_p,
                cst_cofins_ent=cst_cofins_ent_p,
            )
            eh_ad_rem = modalidade == "AD_REM" or _desc_est_eh_ad_rem(desc_est, normas_efetivas)
            if eh_ad_rem:
                modalidade = "AD_REM"

            imp_det = parcela.get("importacao_detalhe") or detalhes_imp_map.get(parcela_id)

            v_tot = to_dec(parcela.get("custo_irpj_parcela"), "custo_irpj_parcela")
            qtd_parcela = to_dec(parcela.get("qtd_parcela"), "qtd_parcela")
            pct_elegivel = to_dec(parcela.get("pct_elegivel_abertura", "1"), "pct_elegivel_abertura", "1")

            if v_tot < ZERO or qtd_parcela < ZERO:
                raise ErroIntegridadeDadosError(
                    "VALOR_NEGATIVO",
                    f"Parcela '{parcela_id}' possui custo ou quantidade negativa.",
                )
            if pct_elegivel < ZERO or pct_elegivel > UM:
                raise ErroIntegridadeDadosError(
                    "PERCENTUAL_ELEGIVEL_INVALIDO",
                    f"Parcela '{parcela_id}' possui pct_elegivel_abertura fora de [0, 1]: {pct_elegivel}.",
                )

            # Devoluções da parcela (filtrando estritamente DEV_COMPRA de compras até dt_inv)
            dev_pre = ZERO
            val_dev_pre_raw = (
                parcela.get("valor_devolucao_pre_envio")
                if parcela.get("valor_devolucao_pre_envio") is not None
                else (
                    parcela.get("valorDevolucaoPreEnvio")
                    if parcela.get("valorDevolucaoPreEnvio") is not None
                    else meta_parc_pre.get("valor_devolucao_pre_envio")
                )
            )
            if val_dev_pre_raw is not None and val_dev_pre_raw != "":
                val_dev_pre_dec = to_dec(val_dev_pre_raw, "valor_devolucao_pre_envio", "0")
                if val_dev_pre_dec < ZERO:
                    raise ErroIntegridadeDadosError(
                        "DEVOLUCAO_NEGATIVA",
                        f"valor_devolucao_pre_envio negativo na parcela '{parcela_id}'.",
                    )
                dev_pre += val_dev_pre_dec

            eventos_pos: list[dict[str, Any]] = []
            for ev in eventos_por_parcela.get(parcela_id, []):
                tipo_ev = str(ev.get("tipo_evento") or "").strip().upper()
                dt_orig = str(ev.get("dt_emissao_origem") or dt_inv).strip()[:10]
                if tipo_ev != "DEV_COMPRA" or dt_orig > dt_inv:
                    continue
                val_ev = to_dec(ev.get("valor_fiscal_evento"), "valor_fiscal_evento", "0")
                if val_ev < ZERO:
                    raise ErroIntegridadeDadosError(
                        "DEVOLUCAO_NEGATIVA",
                        f"Evento de devolução negativo na parcela '{parcela_id}'.",
                    )
                if _evento_eh_pos_transmissao(ev.get("dt_hora_evento"), corte_transmissao):
                    eventos_pos.append(ev)
                else:
                    dev_pre += val_ev

            if dev_pre > v_tot:
                raise ErroIntegridadeDadosError(
                    "DEVOLUCAO_MAIOR_QUE_ESTOQUE",
                    f"Devoluções pré-transmissão ({dev_pre}) excedem o estoque da parcela '{parcela_id}' ({v_tot}).",
                )

            # Verifica CST permitido quando informado
            cst_pis = str(parcela.get("cst_pis") or "50").strip()
            cst_cofins = str(parcela.get("cst_cofins") or "50").strip()

            # Avalia processos referenciados aplicáveis ao item/parcela (política não bloqueante)
            processos_validos_f159: list[dict[str, Any]] = []
            alerta_processo_sem_transito = False
            aliq_pis_auth: Decimal | None = None
            aliq_cofins_auth: Decimal | None = None
            cst_auth: str | None = None
            parc_contingente_judicial = ZERO

            item_ncm_proc = re.sub(r"\D", "", str(item.get("ncm") or ""))
            item_sku_proc = str(item.get("id_item_sku") or "").strip()
            for proc, ncms_p, skus_p, parcelas_p in processos_indexados:
                if (ncms_p or skus_p or parcelas_p) and not (
                    (ncms_p and item_ncm_proc in ncms_p)
                    or (skus_p and item_sku_proc in skus_p)
                    or (parcelas_p and parcela_id in parcelas_p)
                ):
                    continue
                ind_proc = str(proc.get("ind_proc") or "").strip()
                if ind_proc == "1" and not bool(proc.get("transito_em_julgado", False)):
                    alerta_processo_sem_transito = True
                    # Calcula diferença contingente judicial se processo pretendia alíquota superior
                    p_auth = to_dec(proc.get("aliq_pis_auth"), "aliq_pis_auth", "0") if proc.get("aliq_pis_auth") is not None else ALIQ_PIS_MERCADO_INTERNO
                    c_auth = to_dec(proc.get("aliq_cofins_auth"), "aliq_cofins_auth", "0") if proc.get("aliq_cofins_auth") is not None else ALIQ_COFINS_MERCADO_INTERNO
                    # Normaliza se informada em percentual (ex.: 1.65 vs 0.0165)
                    if p_auth > Decimal("0.5"):
                        p_auth = p_auth / CEM
                    if c_auth > Decimal("0.5"):
                        c_auth = c_auth / CEM
                    diff_aliq = (p_auth + c_auth) - ALIQ_TOTAL_MERCADO_INTERNO
                    if diff_aliq > ZERO:
                        base_contingente = (v_tot - dev_pre) * pct_elegivel
                        parc_contingente_judicial += base_contingente * diff_aliq
                        credito_contingente_judicial += base_contingente * diff_aliq
                    alertas_lote.append(
                        {
                            "codigo": "PROCESSO_SEM_TRANSITO_JULGADO",
                            "parcela_id": parcela_id,
                            "sku": item.get("id_item_sku"),
                            "num_proc": proc.get("num_proc"),
                            "mensagem": "Processo judicial (IND_PROC=1) sem trânsito em julgado: aplicada regra padrão no F150 sem emitir F159.",
                        }
                    )
                else:
                    processos_validos_f159.append(proc)
                    if proc.get("aliq_pis_auth") is not None:
                        pa_dec = to_dec(proc.get("aliq_pis_auth"), "aliq_pis_auth")
                        aliq_pis_auth = pa_dec / CEM if pa_dec > Decimal("0.5") else pa_dec
                    if proc.get("aliq_cofins_auth") is not None:
                        ca_dec = to_dec(proc.get("aliq_cofins_auth"), "aliq_cofins_auth")
                        aliq_cofins_auth = ca_dec / CEM if ca_dec > Decimal("0.5") else ca_dec
                    if proc.get("cst_auth"):
                        cst_auth = str(proc.get("cst_auth")).strip()

            if cst_auth and cst_auth in csts_permitidos:
                cst_pis = cst_auth
                cst_cofins = cst_auth

            meta_parcela = parcela.get("metadata_json") if isinstance(parcela.get("metadata_json"), dict) else {}
            chave_alternativa_confirmada = bool(meta_parcela.get("chave_dv_invalido", False)) and bool(
                meta_parcela.get("confirmar_chave_alternativa", False)
            )
            if chave_alternativa_confirmada:
                alertas_lote.append(
                    {
                        "codigo": "CHAVE_ALTERNATIVA_CONFIRMADA",
                        "parcela_id": parcela_id,
                        "sku": item.get("id_item_sku"),
                        "mensagem": "Chave alternativa/simulação confirmada via saneamento fino com justificativa auditada.",
                    }
                )

            # Junta contexto item + parcela para classificação
            contexto_classif = {
                **item,
                **parcela,
            }
            status_base, motivo, regra_id = _avaliar_regras_elegibilidade_basicas(
                contexto_classif,
                cod_inc_trib_2026,
                normas=normas_efetivas,
                tem_f159_valido=bool(processos_validos_f159),
                regime_cbs_2027=regime_cbs_2027,
                regime_irpj_2026=regime_irpj_2026,
                dt_inventario=dt_inv,
            )

            tipo_item = str(item.get("tipo_item_sped") or "").strip()
            regime_ent = str(parcela.get("regime_entrada_pis_cofins") or "").strip().upper()
            eh_elegivel_adi_rfb_10 = regime_cbs_2027 == "SIMPLES_HIBRIDO_REGULAR" and (
                regime_ent == "SIMPLES_NACIONAL_2026" or regime_ent in {"CUMULATIVO", "CUMULATIVO_2026"}
            )
            chave_doc = str(parcela.get("chave_doc") or "").strip()
            doc_idoneo = bool(parcela.get("doc_fiscal_idoneo", False)) or chave_alternativa_confirmada

            detalhamento_componentes: list[dict[str, Any]] = []
            aliq_pis_efetiva = aliq_pis_auth if aliq_pis_auth is not None else ALIQ_PIS_MERCADO_INTERNO
            aliq_cofins_efetiva = aliq_cofins_auth if aliq_cofins_auth is not None else ALIQ_COFINS_MERCADO_INTERNO

            unidade_medida = str(item.get("unidade_medida") or "UN").strip()
            unidade_grupo = "BRL"
            v_elegivel = ZERO
            est_imp = v_tot
            c_pis_total = ZERO
            c_cofins_total = ZERO
            cbs_total_legal = ZERO
            parc_potencial_pendente = ZERO
            status_final = status_base

            # 1) Se INELEGIVEL objetivamente, zera crédito e registra EST_IMP integral
            if status_base == "INELEGIVEL":
                v_elegivel = ZERO
                est_imp = v_tot

            # 2) Se tipo_item_sped 05/06 sem validação ou chave DV inválido -> PENDENTE_ANALISE
            elif status_base == "PENDENTE_ANALISE":
                v_elegivel = ZERO
                est_imp = v_tot
                parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                credito_potencial_pendente += parc_potencial_pendente

            # 3) Produtos em processo / acabados (03 / 04) -> composição industrial MP + Embalagem e/ou expurgo MOD/GGF (art. 609 § 2º)
            elif tipo_item in _TIPOS_ITEM_COMPOSICAO:
                comps = composicoes_por_item.get(inv_id, [])
                expurgo_mo_ggf_raw = (
                    parcela.get("custo_mo_ggf_expurgo")
                    if parcela.get("custo_mo_ggf_expurgo") is not None
                    else (
                        parcela.get("custoMoGgfExpurgo")
                        if parcela.get("custoMoGgfExpurgo") is not None
                        else meta_parc_pre.get("custo_mo_ggf_expurgo")
                    )
                )
                tem_expurgo_mo_ggf = expurgo_mo_ggf_raw is not None and expurgo_mo_ggf_raw != ""

                if not comps and not tem_expurgo_mo_ggf:
                    status_final = "PENDENTE_ANALISE"
                    motivo = "PENDENTE_COMPOSICAO_INDUSTRIAL"
                    regra_id = "CBS_EST_004"
                    v_elegivel = ZERO
                    est_imp = v_tot
                    parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                    credito_potencial_pendente += parc_potencial_pendente
                elif not doc_idoneo and not chave_doc:
                    status_final = "PENDENTE_ANALISE"
                    motivo = "PENDENTE_DOC_FISCAL"
                    regra_id = "CBS_EST_005"
                    v_elegivel = ZERO
                    est_imp = v_tot
                    parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                    credito_potencial_pendente += parc_potencial_pendente
                elif not comps and tem_expurgo_mo_ggf:
                    custo_mo_ggf = to_dec(expurgo_mo_ggf_raw, "custo_mo_ggf_expurgo", "0")
                    if custo_mo_ggf < ZERO:
                        raise ErroIntegridadeDadosError(
                            "COMPONENTE_NEGATIVO",
                            f"custo_mo_ggf_expurgo negativo na parcela '{parcela_id}'.",
                        )
                    if custo_mo_ggf > v_tot:
                        raise ErroIntegridadeDadosError(
                            "COMPOSICAO_EXCEDE_CUSTO_IRPJ",
                            f"custo_mo_ggf_expurgo ({custo_mo_ggf}) excede o custo total IRPJ ({v_tot}) no item '{inv_id}'.",
                        )
                    base_mp_emb = v_tot - custo_mo_ggf
                    detalhamento_componentes.append(
                        {
                            "descricao": "Expurgo MOD/Energia/Depreciação/GGF (Art. 609, § 2º Dec. 12.955/2026)",
                            "tipo_componente": "MO_GGF_EXPURGO",
                            "custo": fmt_dec(custo_mo_ggf),
                            "custo_elegivel": "0",
                            "status": "INELEGIVEL",
                            "motivo": "GLOSA_MO_ENERGIA_GGF_ACABADO",
                        }
                    )
                    base_apos_dev = base_mp_emb - dev_pre
                    if base_apos_dev < ZERO:
                        base_apos_dev = ZERO
                    v_elegivel = base_apos_dev * pct_elegivel
                    est_imp = v_tot - v_elegivel
                    c_pis_total = v_elegivel * aliq_pis_efetiva
                    c_cofins_total = v_elegivel * aliq_cofins_efetiva
                    cbs_total_legal = c_pis_total + c_cofins_total
                    regra_id = "CBS_EST_010" if (eh_elegivel_adi_rfb_10 and v_elegivel > ZERO) else "CBS_EST_004"
                    if v_elegivel == ZERO:
                        status_final = "INELEGIVEL"
                        motivo = "GLOSA_COMPOSICAO_SEM_MP_EMB_ELEGIVEL"
                    elif v_elegivel < v_tot:
                        status_final = "ELEGIVEL_PARCIAL"
                        motivo = "COMPOSICAO_LIMITADA_MP_EMB_ELEGIVEL"
                    else:
                        status_final = "ELEGIVEL"
                        motivo = "ELEGIVEL_COMPOSICAO_INTEGRAL"
                else:
                    soma_mp_emb = ZERO
                    soma_elegivel_comp = ZERO
                    for comp in comps:
                        tipo_comp = str(comp.get("tipo_componente") or "").strip().upper()
                        custo_comp = to_dec(comp.get("custo_empregado"), "custo_empregado")
                        if custo_comp < ZERO:
                            raise ErroIntegridadeDadosError(
                                "COMPONENTE_NEGATIVO",
                                f"Componente '{comp.get('descricao_componente')}' com custo negativo.",
                            )
                        if tipo_comp in {"MP", "EMBALAGEM"}:
                            soma_mp_emb += custo_comp
                            st_comp, mot_comp, _ = _avaliar_regras_elegibilidade_basicas(
                                {**comp, "tipo_item_sped": "01" if tipo_comp == "MP" else "02"},
                                cod_inc_trib_2026,
                                normas=normas_efetivas,
                                tem_f159_valido=bool(processos_validos_f159),
                                regime_cbs_2027=regime_cbs_2027,
                                regime_irpj_2026=regime_irpj_2026,
                                dt_inventario=dt_inv,
                            )
                            if st_comp in {"INELEGIVEL", "PENDENTE_ANALISE"}:
                                detalhamento_componentes.append(
                                    {
                                        "descricao": comp.get("descricao_componente"),
                                        "tipo_componente": tipo_comp,
                                        "custo": fmt_dec(custo_comp),
                                        "custo_elegivel": "0",
                                        "status": st_comp,
                                        "motivo": mot_comp,
                                    }
                                )
                            else:
                                pct_comp = to_dec(comp.get("pct_elegivel_abertura", "1"), "pct_elegivel_abertura", "1")
                                eleg_comp = custo_comp * pct_comp
                                soma_elegivel_comp += eleg_comp
                                detalhamento_componentes.append(
                                    {
                                        "descricao": comp.get("descricao_componente"),
                                        "tipo_componente": tipo_comp,
                                        "custo": fmt_dec(custo_comp),
                                        "custo_elegivel": fmt_dec(eleg_comp),
                                        "status": "ELEGIVEL" if pct_comp == UM else "ELEGIVEL_PARCIAL",
                                        "motivo": "COMPONENTE_MP_EMB_ELEGIVEL" if pct_comp == UM else "COMPONENTE_MP_EMB_PARCIAL",
                                    }
                                )
                    if soma_mp_emb > v_tot:
                        raise ErroIntegridadeDadosError(
                            "COMPOSICAO_EXCEDE_CUSTO_IRPJ",
                            f"Soma de MP+Embalagem ({soma_mp_emb}) excede o custo total IRPJ ({v_tot}) no item '{inv_id}'.",
                        )

                    residuo_mo_ggf = v_tot - soma_mp_emb
                    if tem_expurgo_mo_ggf:
                        expurgo_inf = to_dec(expurgo_mo_ggf_raw, "custo_mo_ggf_expurgo", "0")
                        if expurgo_inf < ZERO:
                            raise ErroIntegridadeDadosError(
                                "COMPONENTE_NEGATIVO",
                                f"custo_mo_ggf_expurgo negativo na parcela '{parcela_id}'.",
                            )
                        if expurgo_inf > v_tot:
                            raise ErroIntegridadeDadosError(
                                "COMPOSICAO_EXCEDE_CUSTO_IRPJ",
                                f"custo_mo_ggf_expurgo ({expurgo_inf}) excede o custo total IRPJ ({v_tot}) no item '{inv_id}'.",
                            )
                        if expurgo_inf > residuo_mo_ggf:
                            excesso = expurgo_inf - residuo_mo_ggf
                            soma_elegivel_comp = max(ZERO, soma_elegivel_comp - excesso)
                            residuo_mo_ggf = expurgo_inf
                    detalhamento_componentes.append(
                        {
                            "descricao": "Mão de obra, energia, depreciação e GGF (não creditáveis no acabado/em processo)",
                            "tipo_componente": "MO_GGF_RESIDUO",
                            "custo": fmt_dec(residuo_mo_ggf),
                            "custo_elegivel": "0",
                            "status": "INELEGIVEL",
                            "motivo": "GLOSA_MO_ENERGIA_GGF_ACABADO",
                        }
                    )

                    base_apos_dev = soma_elegivel_comp - dev_pre
                    if base_apos_dev < ZERO:
                        base_apos_dev = ZERO
                    v_elegivel = base_apos_dev * pct_elegivel
                    est_imp = v_tot - v_elegivel
                    c_pis_total = v_elegivel * aliq_pis_efetiva
                    c_cofins_total = v_elegivel * aliq_cofins_efetiva
                    cbs_total_legal = c_pis_total + c_cofins_total
                    regra_id = "CBS_EST_010" if (eh_elegivel_adi_rfb_10 and v_elegivel > ZERO) else "CBS_EST_004"
                    if v_elegivel == ZERO:
                        status_final = "INELEGIVEL"
                        motivo = "GLOSA_COMPOSICAO_SEM_MP_EMB_ELEGIVEL"
                    elif v_elegivel < v_tot:
                        status_final = "ELEGIVEL_PARCIAL"
                        motivo = "COMPOSICAO_LIMITADA_MP_EMB_ELEGIVEL"
                    else:
                        status_final = "ELEGIVEL"
                        motivo = "ELEGIVEL_COMPOSICAO_INTEGRAL"

            # 4) Importação (AD_VALOREM ou AD_REM)
            elif origem == "IMPORTADO":
                if not imp_det or not imp_det.get("numero_di_duimp") or not imp_det.get("data_importacao"):
                    status_final = "PENDENTE_ANALISE"
                    motivo = "PENDENTE_COMPROVANTE_IMPORTACAO"
                    regra_id = "CBS_EST_002"
                    v_elegivel = ZERO
                    est_imp = v_tot
                    parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                    credito_potencial_pendente += parc_potencial_pendente
                elif not doc_idoneo:
                    status_final = "PENDENTE_ANALISE"
                    motivo = "PENDENTE_DOC_FISCAL"
                    regra_id = "CBS_EST_005"
                    v_elegivel = ZERO
                    est_imp = v_tot
                    parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                    credito_potencial_pendente += parc_potencial_pendente
                else:
                    qtd_imp = to_dec(imp_det.get("quantidade_importada"), "quantidade_importada")
                    qtd_saldo = to_dec(imp_det.get("quantidade_saldo_elegivel", qtd_parcela), "quantidade_saldo_elegivel")
                    fator_conv = to_dec(imp_det.get("fator_conversao_unid", "1"), "fator_conversao_unid", "1")
                    valor_aduaneiro = to_dec(imp_det.get("valor_aduaneiro"), "valor_aduaneiro", "0")

                    if qtd_imp <= ZERO or qtd_saldo < ZERO or qtd_saldo > qtd_imp or fator_conv <= ZERO:
                        raise ErroIntegridadeDadosError(
                            "IMPORTACAO_QUANTIDADES_INVALIDAS",
                            f"Quantidades ou fator de conversão inválidos na importação da parcela '{parcela_id}'.",
                        )

                    if v_tot > valor_aduaneiro and valor_aduaneiro > ZERO:
                        alertas_lote.append(
                            {
                                "codigo": "CUSTO_IRPJ_MAIOR_VALOR_ADUANEIRO",
                                "parcela_id": parcela_id,
                                "sku": item.get("id_item_sku"),
                                "mensagem": f"Custo IRPJ ({v_tot}) superior ao Valor Aduaneiro ({valor_aduaneiro}); crédito limitado ao PIS/Cofins efetivamente pago.",
                            }
                        )

                    if eh_ad_rem:
                        unidade_trib = str(imp_det.get("unidade_tributacao_imp") or unidade_medida).strip()
                        unidade_grupo = unidade_trib
                        base_fisica_total = qtd_saldo * fator_conv
                        if v_tot > ZERO and dev_pre > ZERO:
                            proporcao_nao_devolvida = (v_tot - dev_pre) / v_tot
                            base_fisica_total = base_fisica_total * proporcao_nao_devolvida
                        base_fisica_elegivel = base_fisica_total * pct_elegivel
                        v_elegivel = base_fisica_elegivel
                        est_imp = (qtd_saldo * fator_conv) - v_elegivel

                        aliq_pis_ad_rem = to_dec(imp_det.get("aliq_pis_imp"), "aliq_pis_imp", "0") if imp_det.get("aliq_pis_imp") is not None else ZERO
                        aliq_cof_ad_rem = to_dec(imp_det.get("aliq_cofins_imp_cheia"), "aliq_cofins_imp_cheia", "0") if imp_det.get("aliq_cofins_imp_cheia") is not None else ZERO
                        aliq_pis_efetiva = aliq_pis_ad_rem
                        aliq_cofins_efetiva = aliq_cof_ad_rem

                        # AD_REM: NUNCA dividir alíquota específica por 100
                        c_pis_total = base_fisica_elegivel * aliq_pis_ad_rem
                        c_cofins_total = base_fisica_elegivel * aliq_cof_ad_rem
                        cbs_total_legal = c_pis_total + c_cofins_total
                        regra_id = "CBS_EST_010" if eh_elegivel_adi_rfb_10 else "CBS_EST_002"
                        if v_elegivel == ZERO and cbs_total_legal == ZERO:
                            status_final = "INELEGIVEL"
                            motivo = "GLOSA_BASE_ZERADA_POS_DEVOLUCAO_OU_RATEIO"
                        else:
                            status_final = (
                                "ELEGIVEL_PARCIAL"
                                if pct_elegivel < UM or regime_ent in {"RATEIO_PARCIAL", "VEDACAO_PARCIAL", "MISTO_RATEIO"}
                                else "ELEGIVEL"
                            )
                            motivo = "ELEGIVEL_IMPORTADO_AD_REM"
                    else:
                        pis_pago = to_dec(imp_det.get("pis_imp_efetivamente_pago"), "pis_imp_efetivamente_pago", "0")
                        cofins_bruta = to_dec(imp_det.get("cofins_imp_paga_bruta"), "cofins_imp_paga_bruta", "0")
                        if pis_pago < ZERO or cofins_bruta < ZERO:
                            raise ErroIntegridadeDadosError(
                                "IMPORTACAO_VALORES_NEGATIVOS",
                                f"PIS/Cofins-Importação negativos na parcela '{parcela_id}'.",
                            )

                        adicional_ja_expurgado = bool(imp_det.get("adicional_ja_expurgado", False))
                        adicional_informado = imp_det.get("adicional_cofins_art8_p21_pago")
                        aliq_adicional_tabela = obter_aliquota_adicional_art8_p21(imp_det.get("data_importacao"), normas_efetivas)

                        if adicional_ja_expurgado:
                            adicional_expurgar = ZERO
                        elif adicional_informado is not None and adicional_informado != "":
                            adicional_dec = to_dec(adicional_informado, "adicional_cofins_art8_p21_pago")
                            if adicional_dec < ZERO or adicional_dec > cofins_bruta:
                                raise ErroIntegridadeDadosError(
                                    "ADICIONAL_MAIOR_QUE_COFINS_BRUTA",
                                    f"Adicional § 21 informado ({adicional_dec}) inválido frente à Cofins bruta ({cofins_bruta}).",
                                )
                            adicional_expurgar = adicional_dec
                        else:
                            adicional_tabela = valor_aduaneiro * (aliq_adicional_tabela / CEM)
                            if adicional_tabela > cofins_bruta:
                                adicional_expurgar = cofins_bruta if cofins_bruta > ZERO else ZERO
                            else:
                                adicional_expurgar = adicional_tabela

                        f_saldo = qtd_saldo / qtd_imp
                        fator_dev = ((v_tot - dev_pre) / v_tot) if v_tot > ZERO else UM
                        f_efetivo = f_saldo * fator_dev * pct_elegivel

                        c_pis_total = pis_pago * f_efetivo
                        c_cofins_total = (cofins_bruta - adicional_expurgar) * f_efetivo
                        cbs_total_legal = c_pis_total + c_cofins_total

                        v_elegivel = (v_tot - dev_pre) * pct_elegivel
                        est_imp = v_tot - v_elegivel
                        # NT EFD-Contribuições 013/2026 (DESC_EST 2 e 4 — AD_VALOREM):
                        # Alíquotas efetivas sobre VL_BC_EST (custo IRPJ elegível) com 4 casas em % (6 casas em fração),
                        # fechando VL_BC_MEN_EST * ALIQ / 100 == VL_CRED e isolando grupos de alíquotas efetivas distintas.
                        if v_elegivel > ZERO:
                            aliq_pis_efetiva = (c_pis_total / v_elegivel).quantize(
                                Decimal("0.000001"), rounding=ROUND_HALF_UP
                            )
                            aliq_cofins_efetiva = (c_cofins_total / v_elegivel).quantize(
                                Decimal("0.000001"), rounding=ROUND_HALF_UP
                            )
                        else:
                            aliq_pis_efetiva = ZERO
                            aliq_cofins_efetiva = ZERO
                        if aliq_pis_auth is not None or aliq_cofins_auth is not None:
                            alertas_lote.append(
                                {
                                    "codigo": "PROCESSO_F159_ALIQ_IMPORTADO_AD_VALOREM_MANTIDO_PAGO",
                                    "parcela_id": parcela_id,
                                    "sku": item.get("id_item_sku"),
                                    "mensagem": (
                                        "Importação AD_VALOREM (DESC_EST 2/4): mantidos os valores efetivamente "
                                        "pagos na DI/DUIMP (expurgado § 21-A) sobre VL_BC_EST; alíquotas nominais "
                                        "de F159 não sobrescrevem o cálculo efetivo."
                                    ),
                                }
                            )
                        regra_id = "CBS_EST_010" if eh_elegivel_adi_rfb_10 else "CBS_EST_002"
                        if v_elegivel == ZERO and cbs_total_legal == ZERO:
                            status_final = "INELEGIVEL"
                            motivo = "GLOSA_BASE_ZERADA_POS_DEVOLUCAO_OU_RATEIO"
                        else:
                            status_final = (
                                "ELEGIVEL_PARCIAL"
                                if pct_elegivel < UM or regime_ent in {"RATEIO_PARCIAL", "VEDACAO_PARCIAL", "MISTO_RATEIO"}
                                else "ELEGIVEL"
                            )
                            motivo = "ELEGIVEL_IMPORTADO_VALOR_EFETIVO"

            # 5) Mercado Interno (NACIONAL)
            else:
                if not chave_doc or not doc_idoneo:
                    status_final = "PENDENTE_ANALISE"
                    motivo = "PENDENTE_DOC_FISCAL"
                    regra_id = "CBS_EST_005"
                    v_elegivel = ZERO
                    est_imp = v_tot
                    parc_potencial_pendente = (v_tot - dev_pre) * pct_elegivel * (aliq_pis_efetiva + aliq_cofins_efetiva)
                    credito_potencial_pendente += parc_potencial_pendente
                else:
                    # BUG C-02 SANADO: abater devoluções pré-transmissão ANTES de aplicar pct_elegivel_abertura
                    base_remanescente = v_tot - dev_pre
                    v_elegivel = base_remanescente * pct_elegivel
                    est_imp = v_tot - v_elegivel
                    c_pis_total = v_elegivel * aliq_pis_efetiva
                    c_cofins_total = v_elegivel * aliq_cofins_efetiva
                    cbs_total_legal = c_pis_total + c_cofins_total
                    regra_id = "CBS_EST_010" if eh_elegivel_adi_rfb_10 else "CBS_EST_001"

                    if v_elegivel == ZERO and cbs_total_legal == ZERO:
                        status_final = "INELEGIVEL"
                        motivo = "GLOSA_BASE_ZERADA_POS_DEVOLUCAO_OU_RATEIO"
                    elif regime_ent in {"RATEIO_PARCIAL", "VEDACAO_PARCIAL", "MISTO_RATEIO"} or pct_elegivel < UM:
                        status_final = "ELEGIVEL_PARCIAL"
                        motivo = "ELEGIVEL_PARCIAL_RATEIO_9_25"
                    else:
                        status_final = "ELEGIVEL"
                        motivo = "ELEGIVEL_INTEGRAL_9_25"

            pis_mensal = c_pis_total / DOZE
            cofins_mensal = c_cofins_total / DOZE

            # Registro de propostas de estorno pós-transmissão (Art. 611)
            for ev_pos in eventos_pos:
                val_ev = to_dec(ev_pos.get("valor_fiscal_evento"), "valor_fiscal_evento", "0")
                parcelas_apr = int(ev_pos.get("parcelas_apropriadas", 0))
                if parcelas_apr < 0 or parcelas_apr > 12:
                    raise ErroIntegridadeDadosError(
                        "PARCELAS_APROPRIADAS_INVALIDAS",
                        f"parcelas_apropriadas deve estar entre 0 e 12 (recebido: {parcelas_apr}).",
                    )
                prop_ev = (val_ev / v_tot) if v_tot > ZERO else ZERO
                if prop_ev > UM:
                    prop_ev = UM
                credito_afetado = cbs_total_legal * prop_ev
                fator_apropriado = Decimal(parcelas_apr) / DOZE
                fator_futuro = Decimal(12 - parcelas_apr) / DOZE
                propostas_estorno.append(
                    {
                        "evento_id": ev_pos.get("id") or "",
                        "parcela_id": parcela_id,
                        "sku": item.get("id_item_sku"),
                        "valor_fiscal_evento": fmt_dec(q2(val_ev), 2),
                        "parcelas_apropriadas": parcelas_apr,
                        "credito_devolvido_total": fmt_dec(q2(credito_afetado), 2),
                        "valor_estorno_apuracao_assistida": fmt_dec(q2(credito_afetado * fator_apropriado), 2),
                        "valor_reducao_parcelas_futuras": fmt_dec(q2(credito_afetado * fator_futuro), 2),
                        "impacta_f150": False,
                    }
                )

            # Acumula totais segregados por unidade (BRL vs AD_REM físico)
            un_bucket = totais_por_unidade.setdefault(
                unidade_grupo,
                {
                    "v_tot": ZERO,
                    "est_imp": ZERO,
                    "v_elegivel": ZERO,
                    "credito_legal": ZERO,
                },
            )
            if not eh_ad_rem:
                un_bucket["v_tot"] += v_tot
                un_bucket["est_imp"] += est_imp
                un_bucket["v_elegivel"] += v_elegivel
            else:
                v_fis_tot = (
                    to_dec(imp_det.get("quantidade_saldo_elegivel", qtd_parcela), "quantidade_saldo_elegivel")
                    * to_dec(imp_det.get("fator_conversao_unid", "1"), "fator_conversao_unid", "1")
                    if imp_det
                    else qtd_parcela
                )
                un_bucket["v_tot"] += v_fis_tot
                un_bucket["est_imp"] += est_imp
                un_bucket["v_elegivel"] += v_elegivel
            un_bucket["credito_legal"] += cbs_total_legal

            # Alimenta agrupamento F150 quando houver base elegível ou crédito > 0
            if status_final in {"ELEGIVEL", "ELEGIVEL_PARCIAL"} and (v_elegivel > ZERO or cbs_total_legal > ZERO):
                cod_cta = str(item.get("cod_cta") or "").strip()
                procs_ordenados = tuple(
                    sorted(
                        (str(p.get("ind_proc", "")), str(p.get("num_proc", "")))
                        for p in processos_validos_f159
                    )
                )
                chave_grupo = (
                    cnpj_estab,
                    desc_est,
                    origem,
                    modalidade,
                    unidade_grupo,
                    cst_pis,
                    fmt_dec(aliq_pis_efetiva),
                    cst_cofins,
                    fmt_dec(aliq_cofins_efetiva),
                    cod_cta,
                    procs_ordenados,
                )
                grupo = grupos_f150_acum.get(chave_grupo)
                if not grupo:
                    grupo = {
                        "estabelecimento_id": est_id,
                        "cnpj_estabelecimento": cnpj_estab,
                        "chave_agrupamento": "|".join(
                            [
                                cnpj_estab,
                                desc_est,
                                origem,
                                modalidade,
                                unidade_grupo,
                                cst_pis,
                                fmt_dec(aliq_pis_efetiva),
                                cst_cofins,
                                fmt_dec(aliq_cofins_efetiva),
                                cod_cta or "-",
                                ",".join(f"{i}:{n}" for i, n in procs_ordenados) or "-",
                            ]
                        ),
                        "nat_bc_cred": "18",
                        "desc_est": desc_est,
                        "origem_aquisicao": origem,
                        "modalidade_aliquota": modalidade,
                        "unidade_medida_grupo": unidade_grupo,
                        "cod_cta": cod_cta or None,
                        "cst_pis": cst_pis,
                        "aliq_pis_dec": aliq_pis_efetiva,
                        "cst_cofins": cst_cofins,
                        "aliq_cofins_dec": aliq_cofins_efetiva,
                        "vl_tot_dec": ZERO,
                        "est_imp_dec": ZERO,
                        "v_elegivel_dec": ZERO,
                        "pis_mensal_dec": ZERO,
                        "cofins_mensal_dec": ZERO,
                        "credito_legal_dec": ZERO,
                        "processos_f159": [
                            {
                                "num_proc": str(p.get("num_proc", "")),
                                "ind_proc": str(p.get("ind_proc", "")),
                                "transito_em_julgado": bool(p.get("transito_em_julgado", False)),
                            }
                            for p in sorted(
                                processos_validos_f159,
                                key=lambda x: (str(x.get("ind_proc", "")), str(x.get("num_proc", ""))),
                            )
                        ],
                    }
                    grupos_f150_acum[chave_grupo] = grupo

                v_tot_grupo = (
                    to_dec(imp_det.get("quantidade_saldo_elegivel", qtd_parcela), "quantidade_saldo_elegivel")
                    * to_dec(imp_det.get("fator_conversao_unid", "1"), "fator_conversao_unid", "1")
                    if eh_ad_rem and imp_det
                    else (qtd_parcela if eh_ad_rem else v_tot)
                )
                grupo["vl_tot_dec"] += v_tot_grupo
                grupo["est_imp_dec"] += est_imp
                grupo["v_elegivel_dec"] += v_elegivel
                grupo["pis_mensal_dec"] += pis_mensal
                grupo["cofins_mensal_dec"] += cofins_mensal
                grupo["credito_legal_dec"] += cbs_total_legal

            # Memória de cálculo individualizada (nunca arredondada antes do F150)
            mem_canonica = {
                "sku": str(item.get("id_item_sku") or ""),
                "origem": origem,
                "modalidade": modalidade,
                "v_tot": fmt_dec(v_tot),
                "est_imp": fmt_dec(est_imp),
                "v_elegivel": fmt_dec(v_elegivel),
                "cbs_total_legal": fmt_dec(cbs_total_legal),
                "status_elegibilidade": status_final,
                "motivo_detalhado": motivo or "",
                "regra_id": regra_id or "",
            }
            mem_hash = hashlib.sha256(
                json.dumps(mem_canonica, sort_keys=True, ensure_ascii=False).encode("utf-8")
            ).hexdigest()

            memorias.append(
                {
                    "parcela_id": parcela_id,
                    "sku": str(item.get("id_item_sku") or ""),
                    "cnpj_estabelecimento": cnpj_estab,
                    "unidade": unidade_grupo,
                    "v_tot": fmt_dec(v_tot),
                    "est_imp": fmt_dec(est_imp),
                    "v_elegivel": fmt_dec(v_elegivel),
                    "pis_mensal": fmt_dec(pis_mensal),
                    "cofins_mensal": fmt_dec(cofins_mensal),
                    "cbs_total_legal": fmt_dec(cbs_total_legal),
                    "cbs_contingente_judicial": fmt_dec(parc_contingente_judicial),
                    "status_elegibilidade": status_final,
                    "motivo_detalhado": motivo or "",
                    "regra_id": regra_id,
                    "alerta_processo_sem_transito": alerta_processo_sem_transito,
                    "detalhamento_componentes": detalhamento_componentes,
                    "content_hash_sha256": mem_hash,
                }
            )

            # Acumula consolidação por Produto (SKU) em Decimal exato
            cod_deposito = str(item.get("cod_deposito") or "PRINCIPAL").strip() or "PRINCIPAL"
            sku_item = str(item.get("id_item_sku") or "")
            chave_prod = (cnpj_estab, cod_deposito, sku_item)
            prod_bucket = produtos_acum.get(chave_prod)
            if not prod_bucket:
                prod_bucket = {
                    "cnpj_estabelecimento": cnpj_estab,
                    "cod_deposito": cod_deposito,
                    "inventario_item_id": inv_id,
                    "sku": sku_item,
                    "descricao_item": str(item.get("descricao_item") or ""),
                    "ncm": str(item.get("ncm") or ""),
                    "tipo_item_sped": tipo_item,
                    "unidade_medida": unidade_medida,
                    "quantidade": to_dec(item.get("quantidade"), "quantidade", "0"),
                    "custo_unitario_irpj": to_dec(item.get("custo_unitario_irpj"), "custo_unitario_irpj", "0"),
                    "custo_total_irpj": to_dec(item.get("custo_total_irpj"), "custo_total_irpj", "0"),
                    "modalidade_aliquota": modalidade,
                    "unidade_calculo": unidade_grupo,
                    "v_tot_dec": ZERO,
                    "est_imp_dec": ZERO,
                    "v_elegivel_dec": ZERO,
                    "cbs_total_dec": ZERO,
                    "potencial_dec": ZERO,
                    "contingente_dec": ZERO,
                    "qtd_parcelas": 0,
                    "possui_override": False,
                    "statuses": set(),
                    "motivos": [],
                    "aliquotas": [],
                }
                produtos_acum[chave_prod] = prod_bucket

            prod_bucket["v_tot_dec"] += (
                to_dec(imp_det.get("quantidade_saldo_elegivel", qtd_parcela), "quantidade_saldo_elegivel")
                * to_dec(imp_det.get("fator_conversao_unid", "1"), "fator_conversao_unid", "1")
                if eh_ad_rem and imp_det
                else (qtd_parcela if eh_ad_rem else v_tot)
            )
            prod_bucket["est_imp_dec"] += est_imp
            prod_bucket["v_elegivel_dec"] += v_elegivel
            prod_bucket["cbs_total_dec"] += cbs_total_legal
            prod_bucket["potencial_dec"] += parc_potencial_pendente
            prod_bucket["contingente_dec"] += parc_contingente_judicial
            prod_bucket["qtd_parcelas"] += 1
            if eh_ad_rem:
                prod_bucket["modalidade_aliquota"] = "AD_REM"
                prod_bucket["unidade_calculo"] = unidade_grupo
            if isinstance(meta_parcela.get("overrides"), list) and len(meta_parcela["overrides"]) > 0:
                prod_bucket["possui_override"] = True
            prod_bucket["statuses"].add(status_final)
            if motivo and motivo not in prod_bucket["motivos"]:
                prod_bucket["motivos"].append(motivo)
            if eh_ad_rem:
                regra_aliq = f"AD_REM ({fmt_dec(aliq_pis_efetiva)}+{fmt_dec(aliq_cofins_efetiva)}/{unidade_grupo})"
            elif origem == "IMPORTADO":
                regra_aliq = "Valor Efetivo DI"
            else:
                regra_aliq = f"{fmt_dec((aliq_pis_efetiva + aliq_cofins_efetiva) * CEM, 2)}%"
            if regra_aliq not in prod_bucket["aliquotas"]:
                prod_bucket["aliquotas"].append(regra_aliq)

        # Consolidação F150 com arredondamento apenas na saída (ROUND_HALF_UP)
        agrupamentos_f150: list[dict[str, Any]] = []
        credito_legal_total = ZERO
        credito_escriturado_total = ZERO
        vl_pis_mensal_total_1980 = ZERO
        vl_cofins_mensal_total_1980 = ZERO

        for _, g in sorted(grupos_f150_acum.items(), key=lambda kv: kv[1]["chave_agrupamento"]):
            vl_bc_est = q2(g["v_elegivel_dec"])
            if vl_bc_est == QUANT_2 * 0:
                # Nunca emitir linha F150 com VL_BC_EST == 0.00
                continue

            vl_tot_est = q2(g["vl_tot_dec"])
            # Garante identidade contábil exata pós-arredondamento: vl_bc_est == vl_tot_est - est_imp
            est_imp_f150 = q2(vl_tot_est - vl_bc_est)
            vl_bc_men_est = q2(vl_bc_est / DOZE)
            vl_cred_pis = q2(g["pis_mensal_dec"])
            vl_cred_cofins = q2(g["cofins_mensal_dec"])
            credito_escriturado_grupo = q2((vl_cred_pis + vl_cred_cofins) * DOZE)
            credito_legal_grupo = g["credito_legal_dec"]
            diferenca_grupo = q2(credito_legal_grupo - credito_escriturado_grupo)

            credito_legal_total += credito_legal_grupo
            credito_escriturado_total += credito_escriturado_grupo
            vl_pis_mensal_total_1980 += vl_cred_pis
            vl_cofins_mensal_total_1980 += vl_cred_cofins

            if g["modalidade_aliquota"] == "AD_REM":
                aliq_pis_str = fmt_dec(g["aliq_pis_dec"])
                aliq_cofins_str = fmt_dec(g["aliq_cofins_dec"])
            elif g["origem_aquisicao"] == "IMPORTADO":
                aliq_pis_pct = (
                    ((g["pis_mensal_dec"] * DOZE / g["v_elegivel_dec"]) * CEM).quantize(
                        Decimal("0.0001"), rounding=ROUND_HALF_UP
                    )
                    if g["v_elegivel_dec"] > ZERO
                    else ZERO
                )
                aliq_cofins_pct = (
                    ((g["cofins_mensal_dec"] * DOZE / g["v_elegivel_dec"]) * CEM).quantize(
                        Decimal("0.0001"), rounding=ROUND_HALF_UP
                    )
                    if g["v_elegivel_dec"] > ZERO
                    else ZERO
                )
                aliq_pis_str = fmt_dec(aliq_pis_pct, 4)
                aliq_cofins_str = fmt_dec(aliq_cofins_pct, 4)
            else:
                aliq_pis_str = fmt_dec(g["aliq_pis_dec"] * CEM)
                aliq_cofins_str = fmt_dec(g["aliq_cofins_dec"] * CEM)

            agrupamentos_f150.append(
                {
                    "estabelecimento_id": g["estabelecimento_id"],
                    "cnpj_estabelecimento": g["cnpj_estabelecimento"],
                    "chave_agrupamento": g["chave_agrupamento"],
                    "nat_bc_cred": g["nat_bc_cred"],
                    "desc_est": g["desc_est"],
                    "origem_aquisicao": g["origem_aquisicao"],
                    "modalidade_aliquota": g["modalidade_aliquota"],
                    "unidade_medida_grupo": g["unidade_medida_grupo"],
                    "cod_cta": g["cod_cta"],
                    "cst_pis": g["cst_pis"],
                    "aliq_pis": aliq_pis_str,
                    "cst_cofins": g["cst_cofins"],
                    "aliq_cofins": aliq_cofins_str,
                    "vl_tot_est": fmt_dec(vl_tot_est, 2),
                    "est_imp": fmt_dec(est_imp_f150, 2),
                    "vl_bc_est": fmt_dec(vl_bc_est, 2),
                    "vl_bc_men_est": fmt_dec(vl_bc_men_est, 2),
                    "vl_cred_pis": fmt_dec(vl_cred_pis, 2),
                    "vl_cred_cofins": fmt_dec(vl_cred_cofins, 2),
                    "credito_legal_apurado": fmt_dec(credito_legal_grupo),
                    "credito_escriturado": fmt_dec(credito_escriturado_grupo, 2),
                    "diferenca_arredondamento": fmt_dec(diferenca_grupo, 2),
                    "processos_f159": g["processos_f159"],
                }
            )

        diferenca_arredondamento_total = q2(credito_legal_total - credito_escriturado_total)

        # Espelho do Registro 1980 (gerado pelo PGE, NUNCA gravado no TXT da EFD)
        vl_cred_cbs_mensal_1980 = q2(vl_pis_mensal_total_1980 + vl_cofins_mensal_total_1980)
        espelho_1980 = {
            "vl_pis": fmt_dec(vl_pis_mensal_total_1980, 2),
            "vl_cofins": fmt_dec(vl_cofins_mensal_total_1980, 2),
            "vl_cred_cbs": fmt_dec(vl_cred_cbs_mensal_1980, 2),
            "vl_cred_cbs_estoque": fmt_dec(credito_escriturado_total, 2),
        }

        # Cronograma 12x iniciando no mês subsequente ao PA do F150
        cronograma_12x: list[dict[str, Any]] = []
        parcela_mensal_fixa = q2(credito_escriturado_total / DOZE)
        acumulado_11 = ZERO
        for n in range(1, 13):
            comp_str = _proxima_competencia(pa_competencia, n)
            if n < 12:
                val_parc = parcela_mensal_fixa
                acumulado_11 += val_parc
            else:
                # 12ª parcela fecha exatamente o total escriturado (absorve resíduo de divisão por 12)
                val_parc = q2(credito_escriturado_total - acumulado_11)
            cronograma_12x.append(
                {
                    "numero_parcela": n,
                    "competencia": comp_str,
                    "valor_parcela": fmt_dec(val_parc, 2),
                    "status_parcela": "NAO_APROPRIADO",
                }
            )

        totais_unidade_out = {
            un: {k: fmt_dec(v) for k, v in vals.items()}
            for un, vals in sorted(totais_por_unidade.items())
        }

        # Hash canônico imutável (exclui timestamps e UUIDs voláteis)
        payload_hash = {
            "lote": {
                "cnpj_matriz": str(lote.get("cnpj_matriz") or ""),
                "pa_competencia": pa_competencia,
                "tipo_escrit": str(lote.get("tipo_escrit") or "0"),
                "regime_cbs_2027": str(lote.get("regime_cbs_2027") or ""),
                "cod_inc_trib_2026": cod_inc_trib_2026,
                "metodo_custeio": str(lote.get("metodo_custeio") or ""),
                "dt_inventario": str(lote.get("dt_inventario") or ""),
            },
            "resumo": {
                "credito_legal_total": fmt_dec(credito_legal_total),
                "credito_escriturado_total": fmt_dec(credito_escriturado_total, 2),
                "diferenca_arredondamento": fmt_dec(diferenca_arredondamento_total, 2),
                "credito_potencial_pendente": fmt_dec(q2(credito_potencial_pendente), 2),
                "credito_contingente_judicial": fmt_dec(q2(credito_contingente_judicial), 2),
            },
            "agrupamentos_f150": [
                {
                    "chave_agrupamento": g["chave_agrupamento"],
                    "vl_tot_est": g["vl_tot_est"],
                    "est_imp": g["est_imp"],
                    "vl_bc_est": g["vl_bc_est"],
                    "vl_cred_pis": g["vl_cred_pis"],
                    "vl_cred_cofins": g["vl_cred_cofins"],
                }
                for g in agrupamentos_f150
            ],
            "memorias": sorted(
                (
                    {
                        "sku": m["sku"],
                        "cnpj_estabelecimento": m["cnpj_estabelecimento"],
                        "unidade": m["unidade"],
                        "v_tot": m["v_tot"],
                        "est_imp": m["est_imp"],
                        "v_elegivel": m["v_elegivel"],
                        "cbs_total_legal": m["cbs_total_legal"],
                        "status_elegibilidade": m["status_elegibilidade"],
                        "motivo_detalhado": m["motivo_detalhado"],
                    }
                    for m in memorias
                ),
                key=lambda x: (x["sku"], x["motivo_detalhado"], x["v_tot"]),
            ),
            "cronograma_12x": cronograma_12x,
        }
        content_hash_sha256 = hashlib.sha256(
            json.dumps(payload_hash, sort_keys=True, ensure_ascii=False).encode("utf-8")
        ).hexdigest()

        resumo_por_produto: list[dict[str, Any]] = []
        for _, pb in sorted(produtos_acum.items(), key=lambda kv: kv[0]):
            sts = pb["statuses"]
            if sts == {"ELEGIVEL"}:
                status_consolidado = "ELEGIVEL"
            elif sts == {"INELEGIVEL"}:
                status_consolidado = "INELEGIVEL"
            elif sts == {"PENDENTE_ANALISE"}:
                status_consolidado = "PENDENTE_ANALISE"
            elif "ELEGIVEL" in sts or "ELEGIVEL_PARCIAL" in sts:
                status_consolidado = "ELEGIVEL_PARCIAL"
            else:
                status_consolidado = "PENDENTE_ANALISE"

            cbs_tot_prod = pb["cbs_total_dec"]
            resumo_por_produto.append(
                {
                    "cnpj_estabelecimento": pb["cnpj_estabelecimento"],
                    "cod_deposito": pb["cod_deposito"],
                    "inventario_item_id": pb["inventario_item_id"],
                    "sku": pb["sku"],
                    "descricao_item": pb["descricao_item"],
                    "ncm": pb["ncm"],
                    "tipo_item_sped": pb["tipo_item_sped"],
                    "unidade_medida": pb["unidade_medida"],
                    "quantidade": fmt_dec(pb["quantidade"]),
                    "custo_unitario_irpj": fmt_dec(pb["custo_unitario_irpj"]),
                    "custo_total_irpj": fmt_dec(pb["custo_total_irpj"]),
                    "modalidade_aliquota": pb["modalidade_aliquota"],
                    "unidade_calculo": pb["unidade_calculo"],
                    "v_tot": fmt_dec(pb["v_tot_dec"]),
                    "est_imp": fmt_dec(pb["est_imp_dec"]),
                    "v_elegivel": fmt_dec(pb["v_elegivel_dec"]),
                    "aliquota_ou_regra": " | ".join(pb["aliquotas"]) if pb["aliquotas"] else "9.25%",
                    "cbs_total_legal": fmt_dec(cbs_tot_prod),
                    "cbs_mensal_1_12": fmt_dec(q2(cbs_tot_prod / DOZE), 2),
                    "credito_potencial_pendente": fmt_dec(q2(pb["potencial_dec"]), 2),
                    "cbs_contingente_judicial": fmt_dec(q2(pb["contingente_dec"]), 2),
                    "qtd_parcelas": pb["qtd_parcelas"],
                    "possui_override": pb["possui_override"],
                    "status_consolidado": status_consolidado,
                    "motivos": sorted(pb["motivos"]),
                }
            )

        return {
            "ok": True,
            "versao_motor": "2.0.0",
            "versao_normas": normas_efetivas.get("versao", "2.0.0-normativo"),
            "marco_temporal": {
                "data_base_inventario": dt_inv,
                "vigencia_cbs_inicio": "2027-03-01",
                "janela_f150_fim": "2027-08-31" if dt_inv == "2027-02-28" else "2027-06-30",
                "aviso_comparativo": (
                    "Data-base opcional 31/12/2026 (encerramento IRPJ/ECF/Bloco H); pós-STF (ADIs 8.053/8.071) o padrão é 28/02/2027."
                    if dt_inv == "2026-12-31"
                    else None
                ),
            },
            "resumo": {
                "credito_legal_total": fmt_dec(credito_legal_total),
                "credito_escriturado_total": fmt_dec(credito_escriturado_total, 2),
                "diferenca_arredondamento": fmt_dec(diferenca_arredondamento_total, 2),
                "credito_potencial_pendente": fmt_dec(q2(credito_potencial_pendente), 2),
                "credito_contingente_judicial": fmt_dec(q2(credito_contingente_judicial), 2),
            },
            "totais_por_unidade": totais_unidade_out,
            "espelho_1980": espelho_1980,
            "agrupamentos_f150": agrupamentos_f150,
            "memorias": memorias,
            "resumo_por_produto": resumo_por_produto,
            "cronograma_12x": cronograma_12x,
            "propostas_estorno_pos_transmissao": propostas_estorno,
            "alertas": alertas_lote,
            "content_hash_sha256": content_hash_sha256,
        }
