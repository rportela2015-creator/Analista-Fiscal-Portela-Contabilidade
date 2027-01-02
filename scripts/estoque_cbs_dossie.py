"""
Gerador de Dossiê Digital WORM v2.0 (ZIP / Parquet / XLSX / JSON / TXT ISO-8859-1)
para Crédito Presumido de CBS sobre Estoque de Abertura em 31/12/2026.

Estrutura obrigatória do ZIP:
  00_MANIFESTO/         (manifesto.json, versao_motor.json, hashes_sha256.txt)
  01_RELATORIO_EXECUTIVO/ (relatorio_executivo.html, resumo_creditos.xlsx, cronograma_apropriacao.xlsx)
  02_INVENTARIO/        (inventario_original.parquet, inventario_conciliado.xlsx)
  03_MEMORIA_CALCULO/   (memoria_individualizada.parquet, memoria_individualizada.xlsx,
                         demonstrativo_mercado_interno.xlsx, demonstrativo_importacoes.xlsx,
                         demonstrativo_industrial.xlsx, demonstrativo_arredondamentos.xlsx)
  04_EXCLUSOES_E_PENDENCIAS/ (exclusoes_legais.xlsx, creditos_parciais.xlsx,
                         pendencias_documentais.xlsx, creditos_contingentes_processos.xlsx)
  06_ESCRITURACAO/      (integracao_f150_f159.txt, espelho_1980_conferencia.xlsx)
  07_GESTAO_CREDITO/    (controle_12_parcelas.xlsx, controle_estornos.xlsx, saldo_credito.xlsx)
  08_AUDITORIA/         (regras_aplicadas.json, validacoes_executadas.json, trilha_aprovacao_fiscal.json)
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import platform
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from typing import Any

import polars as pl
import pyarrow as pa
import xlsxwriter

COLUNAS_TEXTO_ESTRITO = {
    "id",
    "lote_id",
    "estabelecimento_id",
    "inventario_item_id",
    "parcela_id",
    "agrupamento_f150_id",
    "ncm",
    "cnpj",
    "cnpj_matriz",
    "cnpj_estabelecimento",
    "cnpj_cpf_fornecedor",
    "cpf",
    "chave_doc",
    "chave_doc_origem",
    "chave_doc_evento",
    "cod_cta",
    "tipo_item_sped",
    "ind_prop",
    "num_proc",
    "ind_proc",
    "desc_est",
    "desc_est_codigo",
    "cst_pis",
    "cst_cofins",
    "nat_bc_cred",
    "pa_competencia",
    "competencia",
    "id_item_sku",
    "sku",
    "descricao_item",
    "aliquota_ou_regra",
    "status_consolidado",
    "motivos",
    "modalidade_aliquota",
    "unidade_calculo",
    "numero_di_duimp",
    "item_documento_importacao",
    "num_rec_anterior",
    "inscricao_estadual",
    "cod_deposito",
    "unidade_medida",
    "unidade",
    "regra_id",
    "regra_id_aplicada",
    "content_hash_sha256",
    "cod_item",
    "descricao",
    "cta_nome",
    "ind_dc_fin",
    "status",
    "ind_prop_erp",
    "ind_prop_bloco_h",
    "cod_cta_bloco_h",
    "ncm_erp",
    "ncm_bloco_h",
    "acao_recomendada",
    "chave_doc_nfe",
    "cst_pis_encontrado",
    "cst_cofins_encontrado",
    "tipo_risco",
    "justificativa",
}

COLUNAS_MOEDA = {
    "custo_unitario_irpj",
    "custo_total_irpj",
    "ajuste_vrl_avp",
    "custo_irpj_parcela",
    "vl_tot_est",
    "est_imp",
    "vl_bc_est",
    "vl_bc_men_est",
    "vl_cred_pis",
    "vl_cred_cofins",
    "credito_legal_apurado",
    "credito_escriturado",
    "diferenca_arredondamento",
    "v_tot",
    "v_elegivel",
    "pis_mensal",
    "cofins_mensal",
    "cbs_total_legal",
    "cbs_mensal_1_12",
    "cbs_contingente_judicial",
    "valor_parcela",
    "debito_cbs_projetado",
    "valor_utilizado",
    "valor_estornado",
    "saldo_disponivel_acumulado",
    "valor_aduaneiro",
    "pis_imp_efetivamente_pago",
    "cofins_imp_paga_bruta",
    "adicional_cofins_art8_p21_pago",
    "custo_empregado",
    "valor_fiscal_evento",
    "credito_afetado",
    "valor",
    "credito_legal_total",
    "credito_escriturado_total",
    "credito_potencial_pendente",
    "credito_contingente_judicial",
    "vl_pis",
    "vl_cofins",
    "vl_cred_cbs",
    "vl_cred_cbs_estoque",
    "total_ecd_estoque",
    "total_lote_com_cod_cta",
    "total_lote_sem_cod_cta",
    "diferenca_total",
    "saldo_ecd_i155",
    "saldo_lote_erp",
    "diferenca_valor",
    "vl_erp",
    "vl_bloco_h",
    "vl_pis_creditado_anterior",
    "vl_cofins_creditado_anterior",
    "vl_saldo_cbs_lote",
}

COLUNAS_DECIMAL_4 = {
    "aliq_pis",
    "aliq_cofins",
    "aliq_pis_imp",
    "aliq_cofins_imp_cheia",
    "diferenca_percentual",
    "itens_sem_cod_cta_percentual",
    "aliq_adicional_aplicada",
    "quantidade",
    "qtd_parcela",
    "quantidade_importada",
    "quantidade_saldo_elegivel",
    "quantidade_empregada",
    "quantidade_evento",
    "fator_conversao_unid",
    "pct_elegivel_abertura",
}

COLUNAS_DECIMAL_6 = {
    "qtd_erp",
    "qtd_bloco_h",
    "diferenca_qtd",
}


def _to_dec(val: Any, scale: int | None = None) -> Decimal:
    try:
        if val is None or val == "":
            d = Decimal("0")
        elif isinstance(val, Decimal):
            d = val
        else:
            s = str(val).strip()
            if "," in s and "." in s:
                s = s.replace(".", "").replace(",", ".")
            else:
                s = s.replace(",", ".")
            d = Decimal(s)
        if not d.is_finite():
            d = Decimal("0")
        if scale is not None:
            q = Decimal("1").scaleb(-scale)
            return d.quantize(q, rounding=ROUND_HALF_UP)
        return d
    except (InvalidOperation, ValueError):
        d = Decimal("0")
        if scale is not None:
            return d.quantize(Decimal("1").scaleb(-scale), rounding=ROUND_HALF_UP)
        return d


def _str_or_empty(val: Any) -> str:
    if val is None:
        return ""
    return str(val)


def _sanitizar_celula_texto_excel(texto: str) -> str:
    if not texto:
        return texto
    if texto[0] in ("=", "+", "-", "@", "\t", "\r", "\n") or texto.lstrip()[:1] in ("=", "+", "-", "@"):
        return f"'{texto}"
    return texto


def _escrever_xlsx_bytes(
    sheets: list[tuple[str, list[str], list[dict[str, Any]]]],
) -> bytes:
    buf = io.BytesIO()
    with xlsxwriter.Workbook(
        buf,
        {
            "in_memory": True,
            "constant_memory": False,
            "strings_to_formulas": False,
            "strings_to_urls": False,
        },
    ) as wb:
        fmt_header = wb.add_format(
            {
                "bold": True,
                "font_color": "#FFFFFF",
                "bg_color": "#3A4A1E",
                "border": 1,
            }
        )
        fmt_texto = wb.add_format({"num_format": "@"})
        fmt_moeda = wb.add_format({"num_format": "#,##0.00"})
        fmt_dec4 = wb.add_format({"num_format": "#,##0.0000"})
        fmt_dec6 = wb.add_format({"num_format": "#,##0.000000"})
        fmt_int = wb.add_format({"num_format": "#,##0"})

        for sheet_name, cols, rows in sheets:
            safe_name = (sheet_name or "Planilha")[:31]
            ws = wb.add_worksheet(safe_name)

            # Define formato texto "@" em toda a coluna para identificadores críticos
            for c_idx, col_name in enumerate(cols):
                if col_name in COLUNAS_TEXTO_ESTRITO:
                    ws.set_column(c_idx, c_idx, max(len(col_name) + 6, 18), fmt_texto)
                elif (
                    col_name in COLUNAS_MOEDA
                    or col_name in COLUNAS_DECIMAL_4
                    or col_name in COLUNAS_DECIMAL_6
                ):
                    ws.set_column(c_idx, c_idx, max(len(col_name) + 6, 16))
                else:
                    ws.set_column(c_idx, c_idx, max(len(col_name) + 6, 18))

                ws.write_string(0, c_idx, col_name, fmt_header)

            for r_idx, row in enumerate(rows, start=1):
                for c_idx, col_name in enumerate(cols):
                    raw_val = row.get(col_name)
                    if col_name in COLUNAS_TEXTO_ESTRITO:
                        ws.write_string(
                            r_idx,
                            c_idx,
                            _sanitizar_celula_texto_excel(_str_or_empty(raw_val)),
                            fmt_texto,
                        )
                    elif raw_val is None or raw_val == "":
                        ws.write_string(r_idx, c_idx, "")
                    elif col_name in COLUNAS_MOEDA:
                        try:
                            eh_ad_rem_fisico = (
                                str(row.get("modalidade_aliquota") or "").upper() == "AD_REM"
                                and col_name in {"v_tot", "est_imp", "v_elegivel"}
                            )
                            escala_col = 4 if eh_ad_rem_fisico else 2
                            fmt_num = fmt_dec4 if eh_ad_rem_fisico else fmt_moeda
                            num = float(_to_dec(raw_val, escala_col))
                            ws.write_number(r_idx, c_idx, num, fmt_num)
                        except (InvalidOperation, ValueError, OverflowError):
                            ws.write_string(
                                r_idx,
                                c_idx,
                                _sanitizar_celula_texto_excel(_str_or_empty(raw_val)),
                                fmt_texto,
                            )
                    elif col_name in COLUNAS_DECIMAL_6:
                        try:
                            num = float(_to_dec(raw_val, 6))
                            ws.write_number(r_idx, c_idx, num, fmt_dec6)
                        except (InvalidOperation, ValueError, OverflowError):
                            ws.write_string(
                                r_idx,
                                c_idx,
                                _sanitizar_celula_texto_excel(_str_or_empty(raw_val)),
                                fmt_texto,
                            )
                    elif col_name in COLUNAS_DECIMAL_4:
                        try:
                            num = float(_to_dec(raw_val, 4))
                            ws.write_number(r_idx, c_idx, num, fmt_dec4)
                        except (InvalidOperation, ValueError, OverflowError):
                            ws.write_string(
                                r_idx,
                                c_idx,
                                _sanitizar_celula_texto_excel(_str_or_empty(raw_val)),
                                fmt_texto,
                            )
                    elif isinstance(raw_val, bool):
                        ws.write_string(r_idx, c_idx, "SIM" if raw_val else "NAO", fmt_texto)
                    elif isinstance(raw_val, int):
                        ws.write_number(r_idx, c_idx, raw_val, fmt_int)
                    else:
                        ws.write_string(
                            r_idx,
                            c_idx,
                            _sanitizar_celula_texto_excel(_str_or_empty(raw_val)),
                            fmt_texto,
                        )

    return buf.getvalue()


def _parquet_inventario_bytes(itens: list[dict[str, Any]]) -> bytes:
    schema: dict[str, pl.DataType] = {
        "id": pl.String,
        "estabelecimento_id": pl.String,
        "cod_deposito": pl.String,
        "id_item_sku": pl.String,
        "descricao_item": pl.String,
        "ncm": pl.String,
        "is_imovel": pl.Boolean,
        "tipo_item_sped": pl.String,
        "ind_prop": pl.Int64,
        "condicao_estado_bem": pl.String,
        "unidade_medida": pl.String,
        "quantidade": pl.Decimal(38, 10),
        "custo_unitario_irpj": pl.Decimal(38, 10),
        "custo_total_irpj": pl.Decimal(38, 10),
        "ajuste_vrl_avp": pl.Decimal(38, 10),
        "cod_cta": pl.String,
        "ativo_contrato_concessionaria": pl.Boolean,
        "origem_dado": pl.String,
    }
    cols_data: dict[str, list[Any]] = {k: [] for k in schema}
    for it in itens:
        cols_data["id"].append(_str_or_empty(it.get("id")))
        cols_data["estabelecimento_id"].append(_str_or_empty(it.get("estabelecimento_id")))
        cols_data["cod_deposito"].append(_str_or_empty(it.get("cod_deposito") or "PRINCIPAL"))
        cols_data["id_item_sku"].append(_str_or_empty(it.get("id_item_sku")))
        cols_data["descricao_item"].append(_str_or_empty(it.get("descricao_item")))
        cols_data["ncm"].append(_str_or_empty(it.get("ncm")))
        cols_data["is_imovel"].append(bool(it.get("is_imovel", False)))
        cols_data["tipo_item_sped"].append(_str_or_empty(it.get("tipo_item_sped")))
        cols_data["ind_prop"].append(int(it.get("ind_prop") or 0))
        cols_data["condicao_estado_bem"].append(_str_or_empty(it.get("condicao_estado_bem") or "NOVO"))
        cols_data["unidade_medida"].append(_str_or_empty(it.get("unidade_medida") or "UN"))
        cols_data["quantidade"].append(_to_dec(it.get("quantidade"), 10))
        cols_data["custo_unitario_irpj"].append(_to_dec(it.get("custo_unitario_irpj"), 10))
        cols_data["custo_total_irpj"].append(_to_dec(it.get("custo_total_irpj"), 10))
        cols_data["ajuste_vrl_avp"].append(_to_dec(it.get("ajuste_vrl_avp"), 10))
        cols_data["cod_cta"].append(_str_or_empty(it.get("cod_cta")))
        cols_data["ativo_contrato_concessionaria"].append(bool(it.get("ativo_contrato_concessionaria", False)))
        cols_data["origem_dado"].append(_str_or_empty(it.get("origem_dado") or "PLANILHA_ERP"))

    df = pl.DataFrame(cols_data, schema=schema)
    buf = io.BytesIO()
    df.write_parquet(buf, use_pyarrow=True)
    return buf.getvalue()


def _parquet_memoria_bytes(
    memorias: list[dict[str, Any]],
    parcelas_map: dict[str, dict[str, Any]],
    itens_map: dict[str, dict[str, Any]],
) -> bytes:
    schema: dict[str, pl.DataType] = {
        "parcela_id": pl.String,
        "id_item_sku": pl.String,
        "ncm": pl.String,
        "chave_doc": pl.String,
        "cnpj_cpf_fornecedor": pl.String,
        "origem_aquisicao": pl.String,
        "modalidade_aliquota": pl.String,
        "unidade": pl.String,
        "v_tot": pl.Decimal(38, 12),
        "est_imp": pl.Decimal(38, 12),
        "v_elegivel": pl.Decimal(38, 12),
        "pis_mensal": pl.Decimal(38, 12),
        "cofins_mensal": pl.Decimal(38, 12),
        "cbs_total_legal": pl.Decimal(38, 12),
        "cbs_contingente_judicial": pl.Decimal(38, 12),
        "status_elegibilidade": pl.String,
        "motivo_detalhado": pl.String,
        "regra_id": pl.String,
        "content_hash_sha256": pl.String,
    }
    cols_data: dict[str, list[Any]] = {k: [] for k in schema}
    for m in memorias:
        p_id = _str_or_empty(m.get("parcela_id"))
        parc = parcelas_map.get(p_id, {})
        it = itens_map.get(_str_or_empty(parc.get("inventario_item_id")), {})
        cols_data["parcela_id"].append(p_id)
        cols_data["id_item_sku"].append(_str_or_empty(it.get("id_item_sku") or m.get("sku")))
        cols_data["ncm"].append(_str_or_empty(it.get("ncm")))
        cols_data["chave_doc"].append(_str_or_empty(parc.get("chave_doc")))
        cols_data["cnpj_cpf_fornecedor"].append(_str_or_empty(parc.get("cnpj_cpf_fornecedor")))
        cols_data["origem_aquisicao"].append(_str_or_empty(parc.get("origem_aquisicao")))
        cols_data["modalidade_aliquota"].append(_str_or_empty(parc.get("modalidade_aliquota")))
        cols_data["unidade"].append(_str_or_empty(m.get("unidade") or "BRL"))
        cols_data["v_tot"].append(_to_dec(m.get("v_tot"), 12))
        cols_data["est_imp"].append(_to_dec(m.get("est_imp"), 12))
        cols_data["v_elegivel"].append(_to_dec(m.get("v_elegivel"), 12))
        cols_data["pis_mensal"].append(_to_dec(m.get("pis_mensal"), 12))
        cols_data["cofins_mensal"].append(_to_dec(m.get("cofins_mensal"), 12))
        cols_data["cbs_total_legal"].append(_to_dec(m.get("cbs_total_legal"), 12))
        cols_data["cbs_contingente_judicial"].append(_to_dec(m.get("cbs_contingente_judicial"), 12))
        cols_data["status_elegibilidade"].append(_str_or_empty(m.get("status_elegibilidade")))
        cols_data["motivo_detalhado"].append(_str_or_empty(m.get("motivo_detalhado")))
        cols_data["regra_id"].append(_str_or_empty(m.get("regra_id")))
        cols_data["content_hash_sha256"].append(_str_or_empty(m.get("content_hash_sha256")))

    df = pl.DataFrame(cols_data, schema=schema)
    buf = io.BytesIO()
    df.write_parquet(buf, use_pyarrow=True)
    return buf.getvalue()


def _json_default(obj: Any) -> str:
    if isinstance(obj, Decimal):
        return str(obj)
    if hasattr(obj, "isoformat"):
        return obj.isoformat()
    return str(obj)


def _obter_git_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "HEAD"],
            stderr=subprocess.DEVNULL,
            timeout=3,
        )
        return out.decode("utf-8").strip()
    except Exception:
        return "INDISPONIVEL"


def _codificar_latin1_crlf(texto: str) -> bytes:
    subs = {
        "—": "-",
        "–": "-",
        "―": "-",
        "“": '"',
        "”": '"',
        "‘": "'",
        "’": "'",
        "•": "*",
        "…": "...",
        "€": "EUR",
        "™": "TM",
        "≥": ">=",
        "≤": "<=",
        "≠": "!=",
        "×": "x",
    }
    norm_chars: list[str] = []
    for ch in texto:
        if ch in subs:
            norm_chars.append(subs[ch])
        elif ord(ch) <= 0xFF:
            norm_chars.append(ch)
        else:
            norm_chars.append("?")
    norm_txt = "".join(norm_chars).replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\r\n")
    return norm_txt.encode("iso-8859-1", errors="replace")


def _linha_eh_registro_1980(linha: str) -> bool:
    limpa = linha.lstrip("\ufeff").strip()
    if not limpa.startswith("|"):
        return False
    partes = limpa.split("|")
    return len(partes) > 1 and partes[1].strip() == "1980"


def gerar_dossie_zip_estoque_cbs(payload: dict[str, Any]) -> dict[str, Any]:
    lote = payload.get("lote") or {}
    estabelecimentos = list(payload.get("estabelecimentos") or [])
    itens = list(payload.get("itens") or [])
    parcelas = list(payload.get("parcelas") or [])
    detalhes_imp = list(payload.get("detalhesImportacao") or payload.get("detalhes_importacao") or [])
    composicoes = list(payload.get("composicoes") or [])
    processos = list(payload.get("processos") or [])
    eventos = list(payload.get("eventos") or [])
    agrupamentos = list(payload.get("agrupamentosF150") or payload.get("agrupamentos_f150") or [])
    memorias = list(payload.get("memorias") or [])
    cronograma_12x = list(payload.get("cronograma12x") or payload.get("cronograma_12x") or [])
    movimentacoes = list(payload.get("movimentacoes") or [])
    auditoria_log = list(payload.get("auditoriaLog") or payload.get("auditoria_log") or [])
    regras_aplicadas = list(payload.get("regrasAplicadas") or [])
    validacoes_executadas = dict(payload.get("validacoesExecutadas") or {})
    resumo_por_produto = list(payload.get("resumoPorProduto") or payload.get("resumo_por_produto") or [])
    trilha_overrides = list(payload.get("trilhaOverrides") or payload.get("trilha_overrides") or [])
    conciliacao_sped = payload.get("conciliacaoSped") or payload.get("conciliacao_sped") or {}
    if not isinstance(conciliacao_sped, dict):
        conciliacao_sped = {}

    relatorio_html = str(payload.get("relatorioHtml") or "")
    sped_txt = str(payload.get("spedTxt") or "")
    efd_enriquecida_txt = str(payload.get("efdEnriquecidaTxt") or "")
    espelho_1980 = dict(payload.get("espelho1980") or {})

    # Trava SPED inegociável: registro 1980 NUNCA pode aparecer no TXT de integração nem no TXT enriquecido
    for linha in sped_txt.splitlines():
        if _linha_eh_registro_1980(linha):
            raise ValueError("VIOLACAO_SPED_1980: Registro |1980| não pode constar em integracao_f150_f159.txt.")
    for linha in efd_enriquecida_txt.splitlines():
        if _linha_eh_registro_1980(linha):
            raise ValueError("VIOLACAO_SPED_1980: Registro |1980| não pode constar em efd_enriquecida.txt.")

    itens_map = {str(it.get("id") or ""): it for it in itens}
    parcelas_map = {str(p.get("id") or ""): p for p in parcelas}

    # Enriquecer linhas para Excel mantendo strings preservadas
    linhas_memoria_enr: list[dict[str, Any]] = []
    for m in memorias:
        p = parcelas_map.get(str(m.get("parcela_id") or ""), {})
        it = itens_map.get(str(p.get("inventario_item_id") or ""), {})
        linhas_memoria_enr.append(
            {
                "parcela_id": m.get("parcela_id"),
                "id_item_sku": it.get("id_item_sku") or m.get("sku"),
                "descricao_item": it.get("descricao_item"),
                "ncm": it.get("ncm"),
                "tipo_item_sped": it.get("tipo_item_sped"),
                "cod_cta": it.get("cod_cta"),
                "origem_aquisicao": p.get("origem_aquisicao"),
                "modalidade_aliquota": p.get("modalidade_aliquota"),
                "chave_doc": p.get("chave_doc"),
                "cnpj_cpf_fornecedor": p.get("cnpj_cpf_fornecedor"),
                "unidade": m.get("unidade"),
                "v_tot": m.get("v_tot"),
                "est_imp": m.get("est_imp"),
                "v_elegivel": m.get("v_elegivel"),
                "pis_mensal": m.get("pis_mensal"),
                "cofins_mensal": m.get("cofins_mensal"),
                "cbs_total_legal": m.get("cbs_total_legal"),
                "cbs_contingente_judicial": m.get("cbs_contingente_judicial") or "0",
                "status_elegibilidade": m.get("status_elegibilidade"),
                "motivo_detalhado": m.get("motivo_detalhado"),
                "regra_id": m.get("regra_id"),
                "content_hash_sha256": m.get("content_hash_sha256"),
            }
        )

    exclusoes_rows = [r for r in linhas_memoria_enr if r["status_elegibilidade"] == "INELEGIVEL"]
    parciais_rows = [r for r in linhas_memoria_enr if r["status_elegibilidade"] == "ELEGIVEL_PARCIAL"]
    pendencias_rows = [r for r in linhas_memoria_enr if r["status_elegibilidade"] == "PENDENTE_ANALISE"]
    mercado_interno_rows = [r for r in linhas_memoria_enr if str(r.get("origem_aquisicao") or "").upper() == "NACIONAL"]
    importacoes_rows = [r for r in linhas_memoria_enr if str(r.get("origem_aquisicao") or "").upper() == "IMPORTADO"]

    cols_mem = [
        "parcela_id",
        "id_item_sku",
        "descricao_item",
        "ncm",
        "tipo_item_sped",
        "cod_cta",
        "origem_aquisicao",
        "modalidade_aliquota",
        "chave_doc",
        "cnpj_cpf_fornecedor",
        "unidade",
        "v_tot",
        "est_imp",
        "v_elegivel",
        "pis_mensal",
        "cofins_mensal",
        "cbs_total_legal",
        "cbs_contingente_judicial",
        "status_elegibilidade",
        "motivo_detalhado",
        "regra_id",
        "content_hash_sha256",
    ]

    arred_rows = [
        {
            "estabelecimento_id": a.get("estabelecimento_id"),
            "desc_est": a.get("desc_est"),
            "modalidade_aliquota": a.get("modalidade_aliquota"),
            "unidade_medida_grupo": a.get("unidade_medida_grupo"),
            "cod_cta": a.get("cod_cta"),
            "credito_legal_apurado": a.get("credito_legal_apurado"),
            "credito_escriturado": a.get("credito_escriturado"),
            "diferenca_arredondamento": a.get("diferenca_arredondamento"),
        }
        for a in agrupamentos
    ]

    saldo_rows = [
        {
            "numero_parcela": c.get("numero_parcela"),
            "competencia": c.get("competencia"),
            "valor_parcela": c.get("valor_parcela"),
            "valor_utilizado": c.get("valor_utilizado") or "0.00",
            "valor_estornado": c.get("valor_estornado") or "0.00",
            "saldo_disponivel_acumulado": c.get("saldo_disponivel_acumulado") or "0.00",
            "status_parcela": c.get("status_parcela"),
        }
        for c in cronograma_12x
    ]

    arquivos_binarios: dict[str, bytes] = {}

    # 01_RELATORIO_EXECUTIVO/
    arquivos_binarios["01_RELATORIO_EXECUTIVO/relatorio_executivo.html"] = relatorio_html.encode("utf-8")
    resumo_ad_val = [a for a in agrupamentos if str(a.get("modalidade_aliquota") or "").upper() != "AD_REM"]
    resumo_ad_rem = [a for a in agrupamentos if str(a.get("modalidade_aliquota") or "").upper() == "AD_REM"]
    cols_agr = [
        "estabelecimento_id",
        "desc_est",
        "modalidade_aliquota",
        "unidade_medida_grupo",
        "cod_cta",
        "cst_pis",
        "aliq_pis",
        "cst_cofins",
        "aliq_cofins",
        "vl_tot_est",
        "est_imp",
        "vl_bc_est",
        "vl_bc_men_est",
        "vl_cred_pis",
        "vl_cred_cofins",
        "credito_legal_apurado",
        "credito_escriturado",
        "diferenca_arredondamento",
    ]
    arquivos_binarios["01_RELATORIO_EXECUTIVO/resumo_creditos.xlsx"] = _escrever_xlsx_bytes(
        [
            ("Resumo_Ad_Valorem", cols_agr, resumo_ad_val),
            ("Resumo_Ad_Rem", cols_agr, resumo_ad_rem),
            (
                "Consolidado_Lote",
                [
                    "cnpj_matriz",
                    "pa_competencia",
                    "credito_legal_total",
                    "credito_escriturado_total",
                    "diferenca_arredondamento",
                    "credito_contingente_judicial",
                    "status_lote",
                ],
                [lote],
            ),
        ]
    )
    arquivos_binarios["01_RELATORIO_EXECUTIVO/cronograma_apropriacao.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Cronograma_12x",
                [
                    "numero_parcela",
                    "competencia",
                    "valor_parcela",
                    "debito_cbs_projetado",
                    "valor_utilizado",
                    "valor_estornado",
                    "saldo_disponivel_acumulado",
                    "status_parcela",
                ],
                cronograma_12x,
            ),
            (
                "Aviso_Legal",
                ["regra", "orientacao"],
                [
                    {
                        "regra": "LC 214/2025 art. 381 § 4º; Dec. 12.955/2026 art. 607 § 4º",
                        "orientacao": "Compensação exclusiva com débitos da CBS. Vedado ressarcimento em espécie ou compensação cruzada.",
                    }
                ],
            ),
        ]
    )

    # 02_INVENTARIO/
    arquivos_binarios["02_INVENTARIO/inventario_original.parquet"] = _parquet_inventario_bytes(itens)
    arquivos_binarios["02_INVENTARIO/inventario_conciliado.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Inventario_Conciliado",
                [
                    "id",
                    "estabelecimento_id",
                    "cod_deposito",
                    "id_item_sku",
                    "descricao_item",
                    "ncm",
                    "tipo_item_sped",
                    "ind_prop",
                    "unidade_medida",
                    "quantidade",
                    "custo_unitario_irpj",
                    "custo_total_irpj",
                    "ajuste_vrl_avp",
                    "cod_cta",
                    "origem_dado",
                ],
                itens,
            )
        ]
    )

    # 03_MEMORIA_CALCULO/
    arquivos_binarios["03_MEMORIA_CALCULO/memoria_individualizada.parquet"] = _parquet_memoria_bytes(
        memorias, parcelas_map, itens_map
    )
    arquivos_binarios["03_MEMORIA_CALCULO/memoria_individualizada.xlsx"] = _escrever_xlsx_bytes(
        [("Memoria_Individualizada", cols_mem, linhas_memoria_enr)]
    )
    arquivos_binarios["03_MEMORIA_CALCULO/demonstrativo_mercado_interno.xlsx"] = _escrever_xlsx_bytes(
        [("Mercado_Interno", cols_mem, mercado_interno_rows)]
    )
    arquivos_binarios["03_MEMORIA_CALCULO/demonstrativo_importacoes.xlsx"] = _escrever_xlsx_bytes(
        [
            ("Importacoes_Memoria", cols_mem, importacoes_rows),
            (
                "Detalhes_DI_DUIMP",
                [
                    "parcela_id",
                    "numero_di_duimp",
                    "item_documento_importacao",
                    "data_importacao",
                    "unidade_tributacao_imp",
                    "fator_conversao_unid",
                    "quantidade_importada",
                    "quantidade_saldo_elegivel",
                    "valor_aduaneiro",
                    "pis_imp_efetivamente_pago",
                    "cofins_imp_paga_bruta",
                    "adicional_cofins_art8_p21_pago",
                ],
                detalhes_imp,
            ),
        ]
    )

    ecd_res = dict(conciliacao_sped.get("ecd") or {})
    bloco_h_res = dict(conciliacao_sped.get("blocoH") or {})
    anti_duplo_res = dict(conciliacao_sped.get("antiDuploCredito") or {})
    bloco_k_res = dict(conciliacao_sped.get("blocoK") or {})
    radar_puc_res = dict(conciliacao_sped.get("radarPuc") or {})

    linhas_ecd_contas = [
        {
            "cod_cta": c.get("codCta"),
            "cta_nome": c.get("ctaNome"),
            "status": c.get("status"),
            "ind_dc_fin": c.get("indDcFin"),
            "saldo_ecd_i155": c.get("saldoEcdI155"),
            "saldo_lote_erp": c.get("saldoLoteErp"),
            "diferenca_valor": c.get("diferencaValor"),
            "diferenca_percentual": c.get("diferencaPercentual"),
            "qtd_itens_sem_cod_cta": c.get("qtdItensSemCodCta") or 0,
            "acao_recomendada": c.get("acaoRecomendada"),
        }
        for c in list(ecd_res.get("contas") or [])
    ]
    linhas_ecd_resumo = [
        {
            "disponivel": bool(ecd_res.get("disponivel", False)),
            "total_ecd_estoque": ecd_res.get("totalEcdEstoque") or "0.00",
            "total_lote_com_cod_cta": ecd_res.get("totalLoteComCodCta") or "0.00",
            "total_lote_sem_cod_cta": ecd_res.get("totalLoteSemCodCta") or "0.00",
            "diferenca_total": ecd_res.get("diferencaTotal") or "0.00",
            "qtd_contas_analisadas": ecd_res.get("qtdContasAnalisadas") or 0,
            "qtd_contas_divergentes": ecd_res.get("qtdContasDivergentes") or 0,
            "itens_sem_cod_cta_percentual": ecd_res.get("itensSemCodCtaPercentual") or "0.00",
        }
    ]
    arquivos_binarios["02_INVENTARIO/conciliacao_contabil.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Resumo_Conciliacao",
                [
                    "disponivel",
                    "total_ecd_estoque",
                    "total_lote_com_cod_cta",
                    "total_lote_sem_cod_cta",
                    "diferenca_total",
                    "qtd_contas_analisadas",
                    "qtd_contas_divergentes",
                    "itens_sem_cod_cta_percentual",
                ],
                linhas_ecd_resumo,
            ),
            (
                "Contas_ECD_I155",
                [
                    "cod_cta",
                    "cta_nome",
                    "status",
                    "ind_dc_fin",
                    "saldo_ecd_i155",
                    "saldo_lote_erp",
                    "diferenca_valor",
                    "diferenca_percentual",
                    "qtd_itens_sem_cod_cta",
                    "acao_recomendada",
                ],
                linhas_ecd_contas,
            ),
        ]
    )

    linhas_bloco_h_div = [
        {
            "cod_item": it.get("codItem"),
            "descricao": it.get("descricao"),
            "status": it.get("status"),
            "qtd_erp": it.get("qtdErp"),
            "qtd_bloco_h": it.get("qtdBlocoH"),
            "diferenca_qtd": it.get("diferencaQtd"),
            "vl_erp": it.get("vlErp"),
            "vl_bloco_h": it.get("vlBlocoH"),
            "diferenca_valor": it.get("diferencaValor"),
            "ind_prop_erp": it.get("indPropErp"),
            "ind_prop_bloco_h": it.get("indPropBlocoH"),
            "cod_cta_bloco_h": it.get("codCtaBlocoH"),
            "ncm_erp": it.get("ncmErp"),
            "ncm_bloco_h": it.get("ncmBlocoH"),
            "acao_recomendada": it.get("acaoRecomendada"),
        }
        for it in list(bloco_h_res.get("itens") or [])
    ]
    linhas_anti_duplo = [
        {
            "parcela_id": it.get("parcelaId"),
            "cod_item": it.get("codItem"),
            "descricao": it.get("descricao"),
            "chave_doc_nfe": it.get("chaveDocNfe"),
            "cst_pis_encontrado": it.get("cstPisEncontrado"),
            "cst_cofins_encontrado": it.get("cstCofinsEncontrado"),
            "vl_pis_creditado_anterior": it.get("vlPisCreditadoAnterior"),
            "vl_cofins_creditado_anterior": it.get("vlCofinsCreditadoAnterior"),
            "vl_saldo_cbs_lote": it.get("vlSaldoCbsLote"),
            "tipo_risco": it.get("tipoRisco"),
            "bloqueio_recomendado": bool(it.get("bloqueioRecomendado", False)),
            "justificativa": it.get("justificativa"),
        }
        for it in list(anti_duplo_res.get("itens") or [])
    ]
    arquivos_binarios["02_INVENTARIO/divergencias_inventario.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Bloco_H_vs_ERP",
                [
                    "cod_item",
                    "descricao",
                    "status",
                    "qtd_erp",
                    "qtd_bloco_h",
                    "diferenca_qtd",
                    "vl_erp",
                    "vl_bloco_h",
                    "diferenca_valor",
                    "ind_prop_erp",
                    "ind_prop_bloco_h",
                    "cod_cta_bloco_h",
                    "ncm_erp",
                    "ncm_bloco_h",
                    "acao_recomendada",
                ],
                linhas_bloco_h_div,
            ),
            (
                "Anti_Duplo_Credito",
                [
                    "parcela_id",
                    "cod_item",
                    "descricao",
                    "chave_doc_nfe",
                    "cst_pis_encontrado",
                    "cst_cofins_encontrado",
                    "vl_pis_creditado_anterior",
                    "vl_cofins_creditado_anterior",
                    "vl_saldo_cbs_lote",
                    "tipo_risco",
                    "bloqueio_recomendado",
                    "justificativa",
                ],
                linhas_anti_duplo,
            ),
        ]
    )
    arquivos_binarios["03_MEMORIA_CALCULO/demonstrativo_industrial.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Composicao_Industrial_BOM",
                [
                    "inventario_item_id",
                    "tipo_componente",
                    "descricao_componente",
                    "quantidade_empregada",
                    "custo_empregado",
                    "elegivel_composicao",
                ],
                composicoes,
            )
        ]
    )
    arquivos_binarios["03_MEMORIA_CALCULO/demonstrativo_arredondamentos.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Arredondamentos_F150",
                [
                    "estabelecimento_id",
                    "desc_est",
                    "modalidade_aliquota",
                    "unidade_medida_grupo",
                    "cod_cta",
                    "credito_legal_apurado",
                    "credito_escriturado",
                    "diferenca_arredondamento",
                ],
                arred_rows,
            )
        ]
    )

    if not resumo_por_produto and itens:
        # Fallback determinístico quando o chamador não pré-consolidar resumoPorProduto
        estabs_map = {str(e.get("id") or ""): e for e in estabelecimentos}
        mem_por_parc = {str(m.get("parcela_id") or ""): m for m in memorias}
        parcs_por_item: dict[str, list[dict[str, Any]]] = {}
        for p in parcelas:
            parcs_por_item.setdefault(str(p.get("inventario_item_id") or ""), []).append(p)
        for it in itens:
            it_id = str(it.get("id") or "")
            est = estabs_map.get(str(it.get("estabelecimento_id") or ""), {})
            parcs_it = parcs_por_item.get(it_id, [])
            v_tot_acc = Decimal("0")
            est_imp_acc = Decimal("0")
            v_el_acc = Decimal("0")
            cbs_acc = Decimal("0")
            mots: list[str] = []
            sts: set[str] = set()
            mod = "AD_VALOREM"
            un_calc = "BRL"
            for p in parcs_it:
                m = mem_por_parc.get(str(p.get("id") or ""), {})
                if str(p.get("modalidade_aliquota") or "").upper() == "AD_REM":
                    mod = "AD_REM"
                    un_calc = str(m.get("unidade") or it.get("unidade_medida") or "UN")
                v_tot_acc += _to_dec(m.get("v_tot") if m else p.get("custo_irpj_parcela"))
                est_imp_acc += _to_dec(m.get("est_imp") if m else "0")
                v_el_acc += _to_dec(m.get("v_elegivel") if m else "0")
                cbs_acc += _to_dec(m.get("cbs_total_legal") if m else "0")
                st = str(m.get("status_elegibilidade") or p.get("status_elegibilidade") or "PENDENTE_ANALISE")
                sts.add(st)
                mt = str(m.get("motivo_detalhado") or p.get("motivo_classificacao") or "")
                if mt and mt not in mots:
                    mots.append(mt)
            st_cons = list(sts)[0] if len(sts) == 1 else ("ELEGIVEL_PARCIAL" if ("ELEGIVEL" in sts or "ELEGIVEL_PARCIAL" in sts) else "PENDENTE_ANALISE")
            resumo_por_produto.append(
                {
                    "cnpj_estabelecimento": est.get("cnpj_estabelecimento") or lote.get("cnpj_matriz") or "",
                    "cod_deposito": it.get("cod_deposito") or "PRINCIPAL",
                    "sku": it.get("id_item_sku") or "",
                    "descricao_item": it.get("descricao_item") or "",
                    "ncm": it.get("ncm") or "",
                    "tipo_item_sped": it.get("tipo_item_sped") or "00",
                    "unidade_medida": it.get("unidade_medida") or "UN",
                    "quantidade": it.get("quantidade") or "0",
                    "custo_unitario_irpj": it.get("custo_unitario_irpj") or "0",
                    "custo_total_irpj": it.get("custo_total_irpj") or "0",
                    "modalidade_aliquota": mod,
                    "unidade_calculo": un_calc,
                    "v_tot": str(v_tot_acc),
                    "est_imp": str(est_imp_acc),
                    "v_elegivel": str(v_el_acc),
                    "aliquota_ou_regra": "AD_REM" if mod == "AD_REM" else "9,25% (1,65% + 7,60%)",
                    "cbs_total_legal": str(cbs_acc),
                    "cbs_mensal_1_12": str((cbs_acc / Decimal("12")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                    "status_consolidado": st_cons,
                    "motivos": "; ".join(mots) if mots else "-",
                }
            )

    produtos_xlsx_rows = [
        {
            **rp,
            "motivos": (
                "; ".join(str(x) for x in rp.get("motivos", []))
                if isinstance(rp.get("motivos"), list)
                else str(rp.get("motivos") or "-")
            ),
        }
        for rp in resumo_por_produto
    ]
    arquivos_binarios["03_MEMORIA_CALCULO/calculo_por_produto.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Calculo_Por_Produto_SKU",
                [
                    "cnpj_estabelecimento",
                    "cod_deposito",
                    "sku",
                    "descricao_item",
                    "ncm",
                    "tipo_item_sped",
                    "unidade_medida",
                    "quantidade",
                    "custo_unitario_irpj",
                    "custo_total_irpj",
                    "modalidade_aliquota",
                    "unidade_calculo",
                    "v_tot",
                    "est_imp",
                    "v_elegivel",
                    "aliquota_ou_regra",
                    "cbs_total_legal",
                    "cbs_mensal_1_12",
                    "status_consolidado",
                    "motivos",
                ],
                produtos_xlsx_rows,
            )
        ]
    )

    # 04_EXCLUSOES_E_PENDENCIAS/
    arquivos_binarios["04_EXCLUSOES_E_PENDENCIAS/exclusoes_legais.xlsx"] = _escrever_xlsx_bytes(
        [("Exclusoes_Legais", cols_mem, exclusoes_rows)]
    )
    arquivos_binarios["04_EXCLUSOES_E_PENDENCIAS/creditos_parciais.xlsx"] = _escrever_xlsx_bytes(
        [("Creditos_Parciais", cols_mem, parciais_rows)]
    )
    arquivos_binarios["04_EXCLUSOES_E_PENDENCIAS/pendencias_documentais.xlsx"] = _escrever_xlsx_bytes(
        [("Pendencias_Documentais", cols_mem, pendencias_rows)]
    )
    arquivos_binarios["04_EXCLUSOES_E_PENDENCIAS/creditos_contingentes_processos.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Processos_Referenciados",
                [
                    "num_proc",
                    "ind_proc",
                    "transito_em_julgado",
                    "dt_transito_em_julgado",
                    "ind_nat_acao",
                    "desc_dec_jud",
                    "dt_sent_adm",
                    "id_sec_jud",
                    "id_vara",
                    "cst_auth",
                ],
                processos,
            )
        ]
    )

    # 06_ESCRITURACAO/
    arquivos_binarios["06_ESCRITURACAO/integracao_f150_f159.txt"] = _codificar_latin1_crlf(sped_txt)
    if efd_enriquecida_txt.strip():
        arquivos_binarios["06_ESCRITURACAO/efd_enriquecida.txt"] = _codificar_latin1_crlf(efd_enriquecida_txt)
    arquivos_binarios["06_ESCRITURACAO/espelho_1980_conferencia.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Espelho_1980_PGE",
                [
                    "nat_bc_cred",
                    "vl_pis",
                    "vl_cofins",
                    "vl_cred_cbs",
                    "vl_cred_cbs_estoque",
                    "linha_espelho",
                    "aviso_pge",
                ],
                [
                    {
                        "nat_bc_cred": espelho_1980.get("natBcCred") or "18",
                        "vl_pis": espelho_1980.get("vlPis") or "0.00",
                        "vl_cofins": espelho_1980.get("vlCofins") or "0.00",
                        "vl_cred_cbs": espelho_1980.get("vlCredCbs") or "0.00",
                        "vl_cred_cbs_estoque": espelho_1980.get("vlCredCbsEstoque") or "0.00",
                        "linha_espelho": espelho_1980.get("linhaEspelho") or "",
                        "aviso_pge": espelho_1980.get("avisoPge")
                        or "Registro 1980 gerado automaticamente pelo PGE (omitido no TXT).",
                    }
                ],
            )
        ]
    )

    # 07_GESTAO_CREDITO/
    arquivos_binarios["07_GESTAO_CREDITO/controle_12_parcelas.xlsx"] = _escrever_xlsx_bytes(
        [("Controle_12_Parcelas", list(saldo_rows[0].keys()) if saldo_rows else ["numero_parcela", "competencia", "valor_parcela", "valor_utilizado", "valor_estornado", "saldo_disponivel_acumulado", "status_parcela"], saldo_rows)]
    )
    arquivos_binarios["07_GESTAO_CREDITO/controle_estornos.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Eventos_Estornos_Art611",
                [
                    "id",
                    "parcela_id",
                    "tipo_evento",
                    "momento_corte",
                    "dt_hora_evento",
                    "chave_doc_origem",
                    "chave_doc_evento",
                    "quantidade_evento",
                    "valor_fiscal_evento",
                    "credito_afetado",
                    "status_processamento",
                ],
                eventos,
            )
        ]
    )
    arquivos_binarios["07_GESTAO_CREDITO/saldo_credito.xlsx"] = _escrever_xlsx_bytes(
        [
            (
                "Movimentacoes_Saldo",
                [
                    "id",
                    "cronograma_id",
                    "evento_id",
                    "estado_credito",
                    "competencia",
                    "valor",
                    "observacao",
                    "created_at",
                ],
                movimentacoes,
            )
        ]
    )

    # 08_AUDITORIA/
    arquivos_binarios["08_AUDITORIA/regras_aplicadas.json"] = json.dumps(
        regras_aplicadas, ensure_ascii=False, indent=2, default=_json_default
    ).encode("utf-8")
    arquivos_binarios["08_AUDITORIA/validacoes_executadas.json"] = json.dumps(
        validacoes_executadas, ensure_ascii=False, indent=2, default=_json_default
    ).encode("utf-8")
    arquivos_binarios["08_AUDITORIA/trilha_aprovacao_fiscal.json"] = json.dumps(
        {
            "lote_id": lote.get("id"),
            "status_lote": lote.get("status_lote"),
            "aprovado_por": lote.get("aprovado_por"),
            "aprovado_em": lote.get("aprovado_em"),
            "dt_transmissao_efetiva": lote.get("dt_transmissao_efetiva"),
            "ja_transmitiu_f150": lote.get("ja_transmitiu_f150"),
            "auditoria_log": auditoria_log,
        },
        ensure_ascii=False,
        indent=2,
        default=_json_default,
    ).encode("utf-8")
    arquivos_binarios["08_AUDITORIA/trilha_overrides_saneamento.json"] = json.dumps(
        {
            "lote_id": lote.get("id"),
            "total_overrides": len(trilha_overrides),
            "trilha_overrides": trilha_overrides,
        },
        ensure_ascii=False,
        indent=2,
        default=_json_default,
    ).encode("utf-8")
    arquivos_binarios["08_AUDITORIA/radar_puc_1950_1959.json"] = json.dumps(
        {
            "lote_id": lote.get("id"),
            "conciliacao_id": conciliacao_sped.get("conciliacaoId"),
            "executado_em": conciliacao_sped.get("executadoEm"),
            "responsavel": conciliacao_sped.get("responsavel"),
            "disponivel": bool(radar_puc_res.get("disponivel", False)),
            "fundamento_legal": radar_puc_res.get(
                "fundamentoLegal",
                "IN RFB nº 2.355/2026 (arts. 56-A a 56-F) e NT EFD-Contribuições 013/2026",
            ),
            "saldo_pis_remanescente_1100": radar_puc_res.get("saldoPisRemanescente1100", "0.00"),
            "saldo_cofins_remanescente_1500": radar_puc_res.get("saldoCofinsRemanescente1500", "0.00"),
            "saldo_total_grupo_100": radar_puc_res.get("saldoTotalGrupo100", "0.00"),
            "saldo_total_grupo_200_300": radar_puc_res.get("saldoTotalGrupo200_300", "0.00"),
            "previas_1950": list(radar_puc_res.get("previas1950") or []),
            "previas_1959": list(radar_puc_res.get("previas1959") or []),
            "avisos_preventivos": list(radar_puc_res.get("avisosPreventivos") or []),
            "sugestoes_bloco_k": bloco_k_res,
            "aplicacoes": dict(conciliacao_sped.get("aplicacoes") or {}),
        },
        ensure_ascii=False,
        indent=2,
        default=_json_default,
    ).encode("utf-8")

    # 00_MANIFESTO/versao_motor.json
    versao_motor_obj = {
        "versao_motor": "2.0.0",
        "versao_normas": lote.get("versao_normas") or "2.0.0-normativo",
        "git_sha": _obter_git_sha(),
        "rfb_sqlite_sha256": lote.get("rfb_sqlite_sha256") or "INDISPONIVEL",
        "python_version": platform.python_version(),
        "polars_version": getattr(pl, "__version__", "unknown"),
        "pyarrow_version": getattr(pa, "__version__", "unknown"),
        "xlsxwriter_version": getattr(xlsxwriter, "__version__", "unknown"),
        "gerado_em_utc": datetime.now(timezone.utc).isoformat(),
    }
    arquivos_binarios["00_MANIFESTO/versao_motor.json"] = json.dumps(
        versao_motor_obj, ensure_ascii=False, indent=2, default=_json_default
    ).encode("utf-8")

    # Manifesto intermediário sem manifesto/hashes para calcular SHA-256 de todos os arquivos de conteúdo
    arquivos_meta: list[dict[str, Any]] = []
    for caminho in sorted(arquivos_binarios.keys()):
        conteudo = arquivos_binarios[caminho]
        digest = hashlib.sha256(conteudo).hexdigest()
        arquivos_meta.append(
            {
                "caminho": caminho,
                "tamanho_bytes": len(conteudo),
                "sha256": digest,
            }
        )

    adi_rfb_10_2026_aplicavel = (
        str(lote.get("regime_cbs_2027") or "").strip().upper() == "SIMPLES_HIBRIDO_REGULAR"
        or any(str(m.get("regra_id") or "").strip().upper() == "CBS_EST_010" for m in memorias)
        or any(
            str(p.get("regra_id_aplicada") or "").strip().upper() == "CBS_EST_010"
            or str(p.get("regime_entrada_pis_cofins") or "").strip().upper() == "SIMPLES_NACIONAL_2026"
            for p in parcelas
        )
    )

    manifesto_obj = {
        "lote_id": lote.get("id"),
        "cnpj_matriz": lote.get("cnpj_matriz"),
        "pa_competencia": lote.get("pa_competencia"),
        "regime_cbs_2027": lote.get("regime_cbs_2027"),
        "adi_rfb_10_2026_aplicavel": adi_rfb_10_2026_aplicavel,
        "metodo_custeio": lote.get("metodo_custeio"),
        "content_hash_sha256": lote.get("content_hash_sha256") or "",
        "politica_guarda": "5 anos contados a partir do 1º período de utilização do crédito (Dec. nº 13.194/2026, art. 606, §§ 3º e 4º)",
        "versao_motor": versao_motor_obj["versao_motor"],
        "versao_normas": versao_motor_obj["versao_normas"],
        "rfb_sqlite_sha256": versao_motor_obj["rfb_sqlite_sha256"],
        "total_estabelecimentos": len(estabelecimentos),
        "total_arquivos": len(arquivos_meta) + 2,
        "arquivos": arquivos_meta,
    }
    manifesto_bytes = json.dumps(
        manifesto_obj, ensure_ascii=False, indent=2, default=_json_default
    ).encode("utf-8")
    arquivos_binarios["00_MANIFESTO/manifesto.json"] = manifesto_bytes
    arquivos_meta.append(
        {
            "caminho": "00_MANIFESTO/manifesto.json",
            "tamanho_bytes": len(manifesto_bytes),
            "sha256": hashlib.sha256(manifesto_bytes).hexdigest(),
        }
    )
    arquivos_meta.sort(key=lambda item: item["caminho"])

    hashes_linhas = [f"{item['sha256']}  {item['caminho']}" for item in arquivos_meta]
    hashes_sha256_txt = "\n".join(hashes_linhas) + "\n"
    arquivos_binarios["00_MANIFESTO/hashes_sha256.txt"] = hashes_sha256_txt.encode("utf-8")

    # Empacotamento determinístico do ZIP
    output_zip_path = payload.get("outputZipPath")
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for caminho in sorted(arquivos_binarios.keys()):
            zi = zipfile.ZipInfo(caminho, date_time=(2027, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zi, arquivos_binarios[caminho])

    zip_bytes = zip_buf.getvalue()
    zip_sha256 = hashlib.sha256(zip_bytes).hexdigest()

    if output_zip_path:
        dest = Path(str(output_zip_path))
        dest.parent.mkdir(parents=True, exist_ok=True)
        # Escrita atômica em arquivo temporário dentro do mesmo diretório
        with tempfile.NamedTemporaryFile(
            dir=str(dest.parent), prefix=".tmp-dossie-", suffix=".zip", delete=False
        ) as tmp:
            tmp.write(zip_bytes)
            tmp_path = Path(tmp.name)
        os.replace(tmp_path, dest)
        return {
            "ok": True,
            "zipPath": str(dest),
            "zipSha256": zip_sha256,
            "tamanhoBytes": len(zip_bytes),
            "manifesto": manifesto_obj,
            "hashesSha256Txt": hashes_sha256_txt,
        }

    return {
        "ok": True,
        "zipBase64": base64.b64encode(zip_bytes).decode("ascii"),
        "zipSha256": zip_sha256,
        "tamanhoBytes": len(zip_bytes),
        "manifesto": manifesto_obj,
        "hashesSha256Txt": hashes_sha256_txt,
    }
