"""
CLI / Worker JSON sobre stdin -> stdout para o Motor Matemático v2.0 de Estoque CBS
e parser XLSX com preservação estrita de strings (zeros à esquerda / chaves 44 dígitos).
Uso:
  .venv-estoque\\Scripts\\python.exe scripts/estoque_cbs_worker.py --action calcular
  .venv-estoque\\Scripts\\python.exe scripts/estoque_cbs_worker.py --action parse-planilha
"""

from __future__ import annotations

import argparse
import base64
import datetime
import io
import json
import posixpath
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal, InvalidOperation, localcontext

from estoque_cbs_motor import MotorEstoqueCbsError, calcular_credito_estoque_cbs
from estoque_cbs_dossie import gerar_dossie_zip_estoque_cbs

_NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_NS_REL_DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_NS_REL_PKG = "http://schemas.openxmlformats.org/package/2006/relationships"
_MAX_XLSX_ENTRY_BYTES = 50 * 1024 * 1024
_MAX_XLSX_TOTAL_BYTES = 100 * 1024 * 1024
_MAX_XLSX_ENTRIES = 500
_EXCEL_DATE_EPOCH = datetime.date(1899, 12, 30)
_BUILTIN_DATE_FMT_IDS = (
    set(range(14, 23))
    | set(range(27, 37))
    | {45, 46, 47}
    | set(range(50, 59))
)
_RE_DATE_HEADER = re.compile(
    r"^(?:data_|dt_)|^(?:data_importacao|dt_emissao|dt_entrada|dt_aquisicao|data_aquisicao|data_emissao|data_entrada|dt_registro|dt_inv)$"
)
_RE_DATE_FORMAT_TOKEN = re.compile(r"(?:yyyy|yy|dd|mm)", re.IGNORECASE)
_RE_STRIP_QUOTES_BRACKETS = re.compile(r'"[^"]*"|\[[^\]]*\]|\\.')
_RE_SINGLE_DIGIT = re.compile(r"^\d$")
_RE_SEVEN_DIGITS = re.compile(r"^\d{7}$")
_RE_CLEAN_NON_ALNUM = re.compile(r"[^a-z0-9]+")

_HEADERS_TIPO_ITEM = {"tipo_item_sped", "tipo_item", "tipo_sped", "b1_tipo"}
_HEADERS_NCM = {"ncm", "cod_ncm", "codigo_ncm"}
_HEADERS_CHAVE_DOCUMENTO = {
    "chave_doc",
    "chave_dfe",
    "chavedfe",
    "chave_df_e",
    "chave_nfe",
    "chave_nf_e",
    "chnfe",
    "chvnfe",
    "f1_chvnfe",
    "chave_acesso",
    "chaveacesso",
    "chave_acesso_nfe",
    "chave_nfe_ou_di",
    "chave_doc_fiscal",
    "cnpj_estabelecimento",
    "cnpj_cpf_fornecedor",
    "numero_di_duimp",
}

_INVENTORY_SIGNAL_GROUPS: tuple[set[str], ...] = (
    {"sku", "id_item_sku", "cod_item", "cod_prod", "codigo_produto", "codi_psv", "b1_cod", "matnr", "codpro"},
    {"ncm", "cod_ncm", "codigo_ncm", "b1_posipi", "classificacao_fiscal", "steuc"},
    {"descricao", "descricao_item", "descricao_produto", "descr_item", "xprod", "b1_desc", "nome_produto"},
    {"custo", "custo_total", "custo_total_irpj", "custo_unitario", "custo_unitario_irpj", "valor_total", "vl_item", "vl_item_ir"},
    {"quantidade", "qtd", "qtd_estoque", "saldo_fisico", "estoque", "saldo", "b2_qatu", "menge"},
)


def _normalizar_cabecalho(raw: str) -> str:
    sem_acento = "".join(
        ch for ch in unicodedata.normalize("NFKD", str(raw or "")) if not unicodedata.combining(ch)
    )
    limpo = _RE_CLEAN_NON_ALNUM.sub("_", sem_acento.lower()).strip("_")
    return limpo


def _col_ref_to_index(cell_ref: str) -> int | None:
    letras = "".join(ch for ch in cell_ref if ch.isascii() and ch.isalpha()).upper()
    if not letras:
        return None
    idx = 0
    for ch in letras:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _read_zip_member_safe(
    zf: zipfile.ZipFile,
    member_name: str,
    max_entry_bytes: int,
    remaining_budget: int,
) -> tuple[bytes, int]:
    """Lê membro ZIP aplicando limite real de bytes descomprimidos (anti-Zip Bomb)."""
    limite_efetivo = min(max_entry_bytes, remaining_budget)
    if limite_efetivo < 0:
        raise ValueError("ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO")

    chunks: list[bytes] = []
    lidos = 0
    with zf.open(member_name, "r") as fp:
        while True:
            bloco = fp.read(65536)
            if not bloco:
                break
            lidos += len(bloco)
            if lidos > limite_efetivo:
                raise ValueError("ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO")
            chunks.append(bloco)
    return b"".join(chunks), remaining_budget - lidos


def _is_date_format_code(fmt_code: str) -> bool:
    if not fmt_code:
        return False
    limpo = _RE_STRIP_QUOTES_BRACKETS.sub("", fmt_code)
    if not limpo:
        return False
    # Ignora formatos puramente numéricos / monetários que contenham apenas 0, #, ., ,, R$
    tokens = [tok.lower() for tok in _RE_DATE_FORMAT_TOKEN.findall(limpo)]
    if not tokens:
        return False
    token_set = set(tokens)
    if "yyyy" in token_set or "dd" in token_set:
        return True
    if "yy" in token_set and "mm" in token_set:
        return True
    if "mm" in token_set and ("/" in limpo or "-" in limpo):
        return True
    return False


def _carregar_estilos_data(
    zf: zipfile.ZipFile,
    namelist_set: set[str],
    remaining_budget: int,
) -> tuple[set[int], int]:
    date_style_indices: set[int] = set()
    if "xl/styles.xml" not in namelist_set:
        return date_style_indices, remaining_budget

    raw_styles, remaining_budget = _read_zip_member_safe(
        zf, "xl/styles.xml", _MAX_XLSX_ENTRY_BYTES, remaining_budget
    )
    root_styles = ET.fromstring(raw_styles)

    custom_date_fmt_ids: set[int] = set()
    num_fmts_el = root_styles.find(f"{{{_NS_MAIN}}}numFmts")
    if num_fmts_el is not None:
        for nf in num_fmts_el.findall(f"{{{_NS_MAIN}}}numFmt"):
            fmt_id_str = nf.attrib.get("numFmtId", "").strip()
            fmt_code = nf.attrib.get("formatCode", "")
            try:
                fmt_id = int(fmt_id_str)
            except ValueError:
                continue
            if _is_date_format_code(fmt_code):
                custom_date_fmt_ids.add(fmt_id)

    cell_xfs_el = root_styles.find(f"{{{_NS_MAIN}}}cellXfs")
    if cell_xfs_el is not None:
        for idx, xf in enumerate(cell_xfs_el.findall(f"{{{_NS_MAIN}}}xf")):
            fmt_id_str = xf.attrib.get("numFmtId", "").strip()
            try:
                fmt_id = int(fmt_id_str)
            except ValueError:
                continue
            if fmt_id in _BUILTIN_DATE_FMT_IDS or fmt_id in custom_date_fmt_ids:
                date_style_indices.add(idx)

    return date_style_indices, remaining_budget


def _normalizar_target_worksheet(target: str) -> str:
    t = str(target or "").strip().replace("\\", "/")
    if not t:
        return ""
    if t.startswith("/"):
        t = t.lstrip("/")
        norm = posixpath.normpath(t)
    else:
        norm = posixpath.normpath(f"xl/{t}")
    if not norm.startswith("xl/worksheets/") or ".." in norm.split("/"):
        return ""
    return norm


def _resolver_abas_xlsx(
    zf: zipfile.ZipFile,
    namelist: list[str],
    namelist_set: set[str],
    remaining_budget: int,
) -> tuple[list[tuple[str, str]], int]:
    abas: list[tuple[str, str]] = []
    if "xl/workbook.xml" in namelist_set and "xl/_rels/workbook.xml.rels" in namelist_set:
        raw_wb, remaining_budget = _read_zip_member_safe(
            zf, "xl/workbook.xml", _MAX_XLSX_ENTRY_BYTES, remaining_budget
        )
        raw_rels, remaining_budget = _read_zip_member_safe(
            zf, "xl/_rels/workbook.xml.rels", _MAX_XLSX_ENTRY_BYTES, remaining_budget
        )
        root_wb = ET.fromstring(raw_wb)
        root_rels = ET.fromstring(raw_rels)

        rels_map: dict[str, str] = {}
        for rel in root_rels.findall(f"{{{_NS_REL_PKG}}}Relationship"):
            if rel.attrib.get("TargetMode", "").strip().lower() == "external":
                continue
            r_id = rel.attrib.get("Id", "").strip()
            target = _normalizar_target_worksheet(rel.attrib.get("Target", ""))
            if r_id and target and target in namelist_set:
                rels_map[r_id] = target

        for sheet_el in root_wb.iter(f"{{{_NS_MAIN}}}sheet"):
            nome = sheet_el.attrib.get("name", "").strip()
            r_id = sheet_el.attrib.get(f"{{{_NS_REL_DOC}}}id", "").strip()
            path = rels_map.get(r_id, "")
            if path:
                abas.append((nome or posixpath.basename(path), path))

    if not abas:
        candidates = sorted(
            name for name in namelist if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        abas = [(posixpath.splitext(posixpath.basename(p))[0], p) for p in candidates]

    return abas, remaining_budget


def _excel_serial_para_iso(val: Decimal) -> str | None:
    if not val.is_finite():
        return None
    if val < Decimal(1) or val > Decimal(100000):
        return None
    try:
        dias = int(val)
        return (_EXCEL_DATE_EPOCH + datetime.timedelta(days=dias)).isoformat()
    except (ValueError, OverflowError):
        return None


def _formatar_numero_limpo(v_text: str) -> str:
    bruto = v_text.strip()
    if not bruto:
        return ""
    with localcontext() as ctx:
        ctx.prec = 60
        try:
            d = Decimal(bruto)
        except InvalidOperation:
            return bruto
        if not d.is_finite():
            return bruto
        if abs(d.adjusted()) > 200:
            return bruto
        if d == d.to_integral_value():
            return str(int(d))
        if "e" in bruto.lower():
            return format(d.normalize(), "f")
        return bruto


def _extrair_celula(
    c_el: ET.Element,
    shared_strings: list[str],
    date_style_indices: set[int],
) -> tuple[str, bool, bool]:
    """Retorna (valor_str, eh_numerico, eh_data_estilo)."""
    t_attr = c_el.attrib.get("t", "").strip()
    s_attr = c_el.attrib.get("s", "").strip()
    eh_data_estilo = False
    if s_attr.isdigit() and int(s_attr) in date_style_indices:
        eh_data_estilo = True

    if t_attr == "s":
        v_el = c_el.find(f"{{{_NS_MAIN}}}v")
        if v_el is not None and v_el.text is not None:
            try:
                ss_idx = int(v_el.text.strip())
            except ValueError:
                return "", False, False
            return (shared_strings[ss_idx] if 0 <= ss_idx < len(shared_strings) else "").strip(), False, False
        return "", False, False

    if t_attr == "inlineStr":
        is_el = c_el.find(f"{{{_NS_MAIN}}}is")
        if is_el is not None:
            return "".join(t.text or "" for t in is_el.iter(f"{{{_NS_MAIN}}}t")).strip(), False, False
        return "", False, False

    if t_attr == "b":
        v_el = c_el.find(f"{{{_NS_MAIN}}}v")
        if v_el is not None and v_el.text is not None:
            return ("true" if v_el.text.strip().lower() in ("1", "true") else "false"), False, False
        return "", False, False

    if t_attr == "str":
        v_el = c_el.find(f"{{{_NS_MAIN}}}v")
        if v_el is not None and v_el.text is not None:
            return v_el.text.strip(), False, False
        return "", False, False

    # Numérico ou fórmula numérica (t="" ou t="n")
    v_el = c_el.find(f"{{{_NS_MAIN}}}v")
    if v_el is None or v_el.text is None:
        return "", False, eh_data_estilo

    bruto = v_el.text.strip()
    if not bruto:
        return "", False, eh_data_estilo

    if eh_data_estilo:
        try:
            d = Decimal(bruto)
            iso = _excel_serial_para_iso(d)
            if iso is not None:
                return iso, False, True
        except InvalidOperation:
            pass

    return bruto, True, eh_data_estilo


def _pontuar_cabecalhos_inventario(headers: list[str]) -> int:
    norms = {_normalizar_cabecalho(h) for h in headers if h}
    score = 0
    for grupo in _INVENTORY_SIGNAL_GROUPS:
        if norms & grupo:
            score += 1
    return score


def _ler_primeira_linha_nao_vazia(
    root_sheet: ET.Element,
    shared_strings: list[str],
    date_style_indices: set[int],
) -> list[str]:
    for row_el in root_sheet.iter(f"{{{_NS_MAIN}}}row"):
        mapa_cols: dict[int, str] = {}
        max_col = -1
        prox_idx = 0
        for c_el in row_el.findall(f"{{{_NS_MAIN}}}c"):
            ref = c_el.attrib.get("r", "")
            col_idx = _col_ref_to_index(ref) if ref else None
            if col_idx is None:
                col_idx = prox_idx
            prox_idx = col_idx + 1
            max_col = max(max_col, col_idx)
            valor_str, eh_num, _ = _extrair_celula(c_el, shared_strings, date_style_indices)
            if eh_num:
                valor_str = _formatar_numero_limpo(valor_str)
            mapa_cols[col_idx] = valor_str.strip()

        if max_col >= 0:
            row_vals = [mapa_cols.get(i, "") for i in range(max_col + 1)]
            if any(v != "" for v in row_vals):
                return row_vals
    return []


def _parse_xlsx_base64_como_strings(xlsx_b64: str) -> dict:
    raw = base64.b64decode(xlsx_b64.encode("ascii"), validate=True)
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        infos = zf.infolist()
        if len(infos) > _MAX_XLSX_ENTRIES:
            raise ValueError("ARQUIVO_XLSX_EXCEDE_LIMITE_ENTRADAS")
        total_header_size = 0
        namelist = zf.namelist()
        namelist_set = set(namelist)
        for info in infos:
            if info.file_size > _MAX_XLSX_ENTRY_BYTES:
                raise ValueError("ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO")
            total_header_size += max(0, info.file_size)
            if total_header_size > _MAX_XLSX_TOTAL_BYTES:
                raise ValueError("ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO")

        remaining_budget = _MAX_XLSX_TOTAL_BYTES

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in namelist_set:
            raw_ss, remaining_budget = _read_zip_member_safe(
                zf, "xl/sharedStrings.xml", _MAX_XLSX_ENTRY_BYTES, remaining_budget
            )
            root_ss = ET.fromstring(raw_ss)
            for si in root_ss.findall(f"{{{_NS_MAIN}}}si"):
                textos = [t.text or "" for t in si.iter(f"{{{_NS_MAIN}}}t")]
                shared_strings.append("".join(textos))

        date_style_indices, remaining_budget = _carregar_estilos_data(
            zf, namelist_set, remaining_budget
        )

        abas, remaining_budget = _resolver_abas_xlsx(zf, namelist, namelist_set, remaining_budget)
        if not abas:
            raise ValueError("Arquivo XLSX não contém planilhas em xl/worksheets/.")

        abas_disponiveis = [nome for nome, _ in abas]
        roots_cache: dict[str, ET.Element] = {}

        aba_selecionada_nome = abas[0][0]
        aba_selecionada_path = abas[0][1]

        if len(abas) > 1:
            melhor_score = -1
            for nome, path in abas:
                if path in roots_cache:
                    root_candidate = roots_cache[path]
                else:
                    raw_sheet, remaining_budget = _read_zip_member_safe(
                        zf, path, _MAX_XLSX_ENTRY_BYTES, remaining_budget
                    )
                    root_candidate = ET.fromstring(raw_sheet)
                    roots_cache[path] = root_candidate
                cab_cand = _ler_primeira_linha_nao_vazia(
                    root_candidate, shared_strings, date_style_indices
                )
                score = _pontuar_cabecalhos_inventario(cab_cand)
                if score > melhor_score:
                    melhor_score = score
                    aba_selecionada_nome = nome
                    aba_selecionada_path = path

        if aba_selecionada_path in roots_cache:
            root_sheet = roots_cache[aba_selecionada_path]
        else:
            raw_sheet, remaining_budget = _read_zip_member_safe(
                zf, aba_selecionada_path, _MAX_XLSX_ENTRY_BYTES, remaining_budget
            )
            root_sheet = ET.fromstring(raw_sheet)

        linhas_matriz: list[list[tuple[str, bool, bool]]] = []
        max_col_global = -1

        for row_el in root_sheet.iter(f"{{{_NS_MAIN}}}row"):
            mapa_cols: dict[int, tuple[str, bool, bool]] = {}
            max_col = -1
            prox_idx = 0
            for c_el in row_el.findall(f"{{{_NS_MAIN}}}c"):
                ref = c_el.attrib.get("r", "")
                col_idx = _col_ref_to_index(ref) if ref else None
                if col_idx is None:
                    col_idx = prox_idx
                prox_idx = col_idx + 1
                max_col = max(max_col, col_idx)
                valor_str, eh_num, eh_data_estilo = _extrair_celula(
                    c_el, shared_strings, date_style_indices
                )
                mapa_cols[col_idx] = (valor_str, eh_num, eh_data_estilo)

            if max_col >= 0:
                max_col_global = max(max_col_global, max_col)
                row_vals = [mapa_cols.get(i, ("", False, False)) for i in range(max_col + 1)]
                if any(v[0] != "" for v in row_vals):
                    linhas_matriz.append(row_vals)

        if not linhas_matriz:
            return {
                "ok": True,
                "headers": [],
                "linhas": [],
                "totalLinhas": 0,
                "abaSelecionada": aba_selecionada_nome,
                "abasDisponiveis": abas_disponiveis,
            }

        headers_raw = linhas_matriz[0]
        headers: list[str] = []
        for i in range(max_col_global + 1):
            if i < len(headers_raw):
                val, eh_num, _ = headers_raw[i]
                headers.append((_formatar_numero_limpo(val) if eh_num else val).strip())
            else:
                headers.append("")

        headers_norm = [_normalizar_cabecalho(h) for h in headers]
        registros: list[dict[str, str]] = []

        for row_vals in linhas_matriz[1:]:
            reg: dict[str, str] = {}
            for i, cab in enumerate(headers):
                if not cab:
                    continue
                if i < len(row_vals):
                    val, eh_num, eh_data_estilo = row_vals[i]
                    cab_n = headers_norm[i]
                    if eh_num and not eh_data_estilo:
                        if cab_n in _HEADERS_CHAVE_DOCUMENTO:
                            val = _formatar_numero_limpo(val)
                        elif _RE_DATE_HEADER.search(cab_n):
                            try:
                                iso = _excel_serial_para_iso(Decimal(val))
                                val = iso if iso is not None else _formatar_numero_limpo(val)
                            except InvalidOperation:
                                val = _formatar_numero_limpo(val)
                        else:
                            val = _formatar_numero_limpo(val)

                    val = val.strip()
                    if cab_n in _HEADERS_CHAVE_DOCUMENTO and val.startswith("'"):
                        val = val.lstrip("'").strip()
                    if cab_n in _HEADERS_TIPO_ITEM and _RE_SINGLE_DIGIT.match(val):
                        val = val.zfill(2)
                    elif cab_n in _HEADERS_NCM and eh_num and _RE_SEVEN_DIGITS.match(val):
                        val = val.zfill(8)
                    reg[cab] = val
                else:
                    reg[cab] = ""
            registros.append(reg)

        return {
            "ok": True,
            "headers": headers,
            "linhas": registros,
            "totalLinhas": len(registros),
            "abaSelecionada": aba_selecionada_nome,
            "abasDisponiveis": abas_disponiveis,
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="Worker CLI do Motor Estoque CBS v2.0")
    parser.add_argument(
        "--action",
        required=True,
        choices=["calcular", "parse-planilha", "gerar-dossie"],
        help="Ação a executar",
    )
    args = parser.parse_args()

    try:
        raw_stdin = sys.stdin.read()
        payload = json.loads(raw_stdin, parse_float=Decimal)
        if not isinstance(payload, dict):
            raise ValueError("Payload JSON de entrada deve ser um objeto.")

        if args.action == "calcular":
            resultado = calcular_credito_estoque_cbs(payload)
            sys.stdout.write(json.dumps(resultado, ensure_ascii=False))
            sys.stdout.flush()
            return 0

        if args.action == "parse-planilha":
            b64 = str(payload.get("xlsxBase64") or "")
            if not b64:
                raise ValueError("Campo 'xlsxBase64' obrigatório para parse-planilha.")
            resultado_parse = _parse_xlsx_base64_como_strings(b64)
            sys.stdout.write(json.dumps(resultado_parse, ensure_ascii=False))
            sys.stdout.flush()
            return 0

        if args.action == "gerar-dossie":
            resultado_dossie = gerar_dossie_zip_estoque_cbs(payload)
            sys.stdout.write(json.dumps(resultado_dossie, ensure_ascii=False))
            sys.stdout.flush()
            return 0
    except MotorEstoqueCbsError as exc:
        sys.stderr.write(
            json.dumps(
                {"ok": False, "codigo": exc.codigo, "mensagem": exc.mensagem},
                ensure_ascii=False,
            )
        )
        sys.stderr.flush()
        return 2
    except Exception as exc:  # pragma: no cover - erro inesperado em runtime
        sys.stderr.write(
            json.dumps(
                {"ok": False, "codigo": "ERRO_INTERNO_WORKER", "mensagem": str(exc)},
                ensure_ascii=False,
            )
        )
        sys.stderr.flush()
        return 1

    return 1


if __name__ == "__main__":
    sys.exit(main())
