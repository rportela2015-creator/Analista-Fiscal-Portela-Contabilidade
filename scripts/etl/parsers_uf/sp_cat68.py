"""
Parser deterministico da Portaria CAT 68/2019 (consolidada ate Portaria SRE-54/26)
e matriz de aliquotas internas do ICMS/SP (RICMS/SP Decreto 45.490/2000, arts. 52-55).

100% Python 3.13 stdlib puro. Zero imports externos.
Trava anti-redacao-passada:
 - Anexos revogados ate `data_ref` (ex.: Anexo X Bebidas Alcoolicas e Anexo XV Lampadas,
   revogados em 2026-01-01 pela Portaria SRE-64/25) vao para `itensHistorico` com flg_ativo=0.
 - Itens vigentes levam explicitamente `sujeitoSt=True`, `mvaOriginalPct=None`,
   `mvaStatus="PENDENTE_PORTARIA_SRE"` (nunca 0 silencioso).
"""

from pathlib import Path
import re
from typing import Any, Dict, List, Optional

MESES_PT = {
    "janeiro": 1,
    "fevereiro": 2,
    "março": 3,
    "marco": 3,
    "abril": 4,
    "maio": 5,
    "junho": 6,
    "julho": 7,
    "agosto": 8,
    "setembro": 9,
    "outubro": 10,
    "novembro": 11,
    "dezembro": 12,
}

QUARENTENA_RE = re.compile(r"(?:106201206080|anexo182608_43741)", re.I)
ANEXO_HDR_RE = re.compile(r"^#*\s*ANEXO\s+([IVXLCDM]+)\b(.*)$", re.I)
DATA_EXTENSO_RE = re.compile(
    r"(?:a\s+partir\s+de|em\s+vigor\s+em|efeitos\s+a\s+partir\s+de)\s+"
    r"(1º|\d{1,2})\s+de\s+([a-zçãõé]+)\s+de\s+(\d{4})",
    re.I,
)
PORTARIA_REVOG_RE = re.compile(
    r"\((?:Anexo\s+)?(?:Item\s+)?[Rr]evogad[oa][^)]*\)",
    re.I,
)
ITEM_START_NOTE_RE = re.compile(
    r"^(\d+(?:\.\d+)?)\s*\((?:Item\s+revogado|Reda[çc][ãa]o\s+(?:dada|anterior)|Item\s+acrescentado)",
    re.I,
)
CEST_LINE_RE = re.compile(
    r"^(?:(\d+(?:\.\d+)?)\s*)?(\d{2}\.\d{3}\.\d{2})\s*(.*)$"
)
NCM_TOKEN_RE = re.compile(r"\b\d{4}\.\d{2}\.\d{2}\b|\b\d{4}\.\d{1,2}\b|\b\d{4}\b")


def _limpar_linha_md(line: str) -> str:
    txt = re.sub(r"^#+\s*", "", line).replace("\uf077", "").replace("", "")
    return re.sub(r"\s+", " ", txt).strip()


def _parse_data_extenso_iso(texto: str) -> Optional[str]:
    m = DATA_EXTENSO_RE.search(texto)
    if not m:
        return None
    dia_raw, mes_raw, ano_raw = m.group(1), m.group(2).lower(), int(m.group(3))
    dia = 1 if "1" in dia_raw and "º" in dia_raw else int(re.sub(r"\D", "", dia_raw) or "1")
    mes = MESES_PT.get(mes_raw)
    if not mes:
        return None
    return f"{ano_raw:04d}-{mes:02d}-{dia:02d}"


def _subtrair_um_dia_iso(data_iso: str) -> str:
    ano, mes, dia = map(int, data_iso.split("-"))
    if dia > 1:
        return f"{ano:04d}-{mes:02d}-{dia - 1:02d}"
    if mes == 1:
        return f"{ano - 1:04d}-12-31"
    dias_mes = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if ano % 4 == 0 and (ano % 100 != 0 or ano % 400 == 0):
        dias_mes[2] = 29
    return f"{ano:04d}-{mes - 1:02d}-{dias_mes[mes - 1]:02d}"


def _avaliar_revogacao(cabecalho_texto: str, data_ref: str) -> Dict[str, Any]:
    has_revog = bool(re.search(r"\b[Rr]evogad[oa]\b", cabecalho_texto))
    if not has_revog:
        return {"revogado": False, "dt_efeito": None, "vigencia_fim": None, "motivo": None}

    dt_efeito = _parse_data_extenso_iso(cabecalho_texto)
    note_m = PORTARIA_REVOG_RE.search(cabecalho_texto)
    motivo = re.sub(r"\s+", " ", note_m.group(0)).strip("() ") if note_m else "Revogado na Portaria CAT 68/2019"

    if dt_efeito is None or dt_efeito <= data_ref:
        return {
            "revogado": True,
            "dt_efeito": dt_efeito,
            "vigencia_fim": _subtrair_um_dia_iso(dt_efeito) if dt_efeito else None,
            "motivo": motivo,
        }
    return {
        "revogado": False,
        "dt_efeito": dt_efeito,
        "vigencia_fim": _subtrair_um_dia_iso(dt_efeito),
        "motivo": f"Revogacao programada para {dt_efeito} ({motivo})",
    }


def _extrair_ncms_e_descricao(linhas_bloco: List[str], cest_fmt: str) -> tuple[List[str], str]:
    texto_joined = " ".join(linhas_bloco)
    # Remove notas de revogacao/redacao e trechos de exclusao ("exceto ... CEST xx.xxx.xx")
    texto_sem_notas = re.sub(
        r"\((?:Item\s+revogado|Anexo\s+revogado|Reda[çc][ãa]o\s+(?:dada|anterior)|Item\s+acrescentado|NOTA)[^)]*\)",
        " ",
        texto_joined,
        flags=re.I,
    )
    texto_sem_notas = re.sub(r"\s+", " ", texto_sem_notas).strip()

    # Coleta NCMs apenas do trecho inicial antes do texto descritivo longo
    # ou das linhas iniciais que contem apenas digitos/pontos NCM
    ncms_raw: List[str] = []
    desc_partes: List[str] = []
    for idx, ln in enumerate(linhas_bloco):
        ln_limpa = re.sub(
            r"\((?:Item\s+revogado|Reda[çc][ãa]o\s+(?:dada|anterior)|Item\s+acrescentado)[^)]*\)",
            "",
            ln,
            flags=re.I,
        ).strip()
        if not ln_limpa:
            continue
        # Remove o proprio CEST no inicio da primeira linha
        if idx == 0:
            ln_limpa = re.sub(r"^(?:\d+(?:\.\d+)?\s*)?" + re.escape(cest_fmt) + r"\s*", "", ln_limpa).strip()

        # Captura NCMs colados no comeco da linha (ex.: "2201.10.00Água" ou "2402Charutos" ou "2202.99.00")
        rest = ln_limpa
        while True:
            m_ncm = re.match(r"^(\d{4}\.\d{2}\.\d{2}|\d{4}\.\d{1,2}|\d{4})(?=[^\d.]|$)\s*[,;e/\s]*", rest)
            if not m_ncm:
                break
            tok = m_ncm.group(1)
            dig = re.sub(r"\D", "", tok)
            if len(dig) in (4, 5, 6, 8) and tok not in ncms_raw:
                ncms_raw.append(tok)
            rest = rest[m_ncm.end():].strip()
        if rest and not re.match(r"^(?:e|ou)$", rest, re.I):
            desc_partes.append(rest)

    # Caso edge: linha colada no meio (ex.: "exceto ...") nao gera falso NCM,
    # mas se nao capturou NCM na frente, busca primeiro codigo NCM antes de substantivo
    if not ncms_raw:
        prefixo = texto_sem_notas[:80]
        prefixo = prefixo.replace(cest_fmt, " ")
        for m in NCM_TOKEN_RE.finditer(prefixo):
            tok = m.group(0)
            dig = re.sub(r"\D", "", tok)
            if len(dig) in (4, 6, 8) and not (1900 <= int(dig[:4]) <= 2035 and "." not in tok):
                if tok not in ncms_raw:
                    ncms_raw.append(tok)
                break

    descricao = re.sub(r"\s+", " ", " ".join(desc_partes)).strip()
    descricao = re.sub(r"\s+([,;.)])", r"\1", descricao).strip()
    if len(descricao) > 220:
        descricao = descricao[:217].rstrip() + "..."

    return ncms_raw, descricao


def _dividir_anexos(lines: List[str]) -> List[Dict[str, Any]]:
    anexos: List[Dict[str, Any]] = []
    atual: Optional[Dict[str, Any]] = None

    for raw in lines:
        limpa = _limpar_linha_md(raw)
        if not limpa:
            continue
        m_anx = ANEXO_HDR_RE.match(limpa)
        if m_anx:
            cod = m_anx.group(1).upper()
            # Mesmo anexo com cabecalho repetido antes dos itens (ex.: ANEXO XVI, XVII, XXII)
            if atual and atual["codigo"] == cod and not any(re.search(r"\d{2}\.\d{3}\.\d{2}", l) for l in atual["linhas"]):
                atual["header_linhas"].append(limpa)
                continue
            atual = {
                "codigo": cod,
                "header_linhas": [limpa],
                "linhas": [],
                "in_table": False,
            }
            anexos.append(atual)
            continue

        if atual is None:
            continue

        if "ITEMCESTNCM" in limpa.replace(" ", "").upper() or re.match(r"^ITEM\s+CEST", limpa, re.I):
            atual["in_table"] = True
            continue

        if not atual["in_table"]:
            atual["header_linhas"].append(limpa)
        else:
            atual["linhas"].append(limpa)

    return anexos


def parse_sp_cat68(md_path: Path, data_ref: str = "2026-12-02") -> Dict[str, Any]:
    path_obj = Path(md_path)
    if QUARENTENA_RE.search(path_obj.name):
        raise ValueError(f"Arquivo em quarentena recusado: {path_obj.name}")

    lines = path_obj.read_text(encoding="utf-8", errors="replace").splitlines()
    anexos = _dividir_anexos(lines)

    itens_ativos: List[Dict[str, Any]] = []
    itens_historico: List[Dict[str, Any]] = []
    anexos_revogados: List[Dict[str, Any]] = []
    vistos_ativos = set()

    for anx in anexos:
        cod_anexo = f"ANEXO_{anx['codigo']}"
        hdr_txt = " ".join(anx["header_linhas"])
        rev_anx = _avaliar_revogacao(hdr_txt, data_ref)

        # Segmento = primeira linha maiuscula apos ANEXO sem "(...)"
        segmento = cod_anexo
        for hl in anx["header_linhas"][1:]:
            if hl.startswith("(") or hl.upper().startswith("NOTA") or re.match(r"^ANEXO\s+", hl, re.I):
                continue
            segmento = hl
            break

        if rev_anx["revogado"]:
            anexos_revogados.append(
                {
                    "anexo": cod_anexo,
                    "segmento": segmento,
                    "dataRevogacao": rev_anx["dt_efeito"],
                    "motivo": rev_anx["motivo"],
                }
            )

        # Quebra as linhas da tabela do anexo em blocos de itens
        blocos: List[Dict[str, Any]] = []
        pendente_item: Optional[str] = None
        pendente_notas: List[str] = []
        coletando_nota = False

        for ln in anx["linhas"]:
            if re.match(r"^(?:ANEXO\s+[IVXLCDM]+|Portaria\s+CAT)", ln, re.I):
                continue

            m_note_start = ITEM_START_NOTE_RE.match(ln)
            m_cest = CEST_LINE_RE.match(ln)

            if m_note_start:
                pendente_item = m_note_start.group(1)
                pendente_notas.append(ln)
                coletando_nota = "(" in ln and ")" not in ln
                continue

            if coletando_nota:
                pendente_notas.append(ln)
                if ")" in ln:
                    coletando_nota = False
                continue

            if m_cest:
                item_num = m_cest.group(1) or pendente_item or str(len(blocos) + 1)
                cest_fmt = m_cest.group(2)
                notas_txt = " ".join(pendente_notas)
                pendente_item = None
                pendente_notas = []
                blocos.append(
                    {
                        "item": item_num,
                        "cest_fmt": cest_fmt,
                        "notas": notas_txt,
                        "linhas": [ln],
                    }
                )
                continue

            if ln.startswith("(") and any(k in ln.lower() for k in ("revogad", "reda", "acrescent")):
                if blocos and blocos[-1]["linhas"]:
                    # Nota logo antes do proximo item OU continua nota
                    if ")" not in ln:
                        coletando_nota = True
                    pendente_notas.append(ln)
                else:
                    pendente_notas.append(ln)
                continue

            if blocos:
                blocos[-1]["linhas"].append(ln)

        itens_vistos_anexo = set()
        for blk in blocos:
            item_num = blk["item"]
            cest_fmt = blk["cest_fmt"]
            cest_limpo = re.sub(r"\D", "", cest_fmt)
            ncms_raw, descricao = _extrair_ncms_e_descricao(blk["linhas"], cest_fmt)
            if not ncms_raw:
                continue

            # Checa se bloco traz nota de revogacao interna (Redacao anterior)
            rev_item = _avaliar_revogacao(blk["notas"], data_ref)
            eh_redacao_antiga = item_num in itens_vistos_anexo
            itens_vistos_anexo.add(item_num)

            if rev_anx["revogado"]:
                flg_ativo = 0
                motivo_inativo = rev_anx["motivo"]
                vigencia_fim = rev_anx["vigencia_fim"]
            elif eh_redacao_antiga:
                flg_ativo = 0
                motivo_inativo = f"Redacao anterior do item {item_num} no {cod_anexo}"
                vigencia_fim = None
            elif rev_item["revogado"]:
                flg_ativo = 0
                motivo_inativo = rev_item["motivo"]
                vigencia_fim = rev_item["vigencia_fim"]
            else:
                flg_ativo = 1
                motivo_inativo = None
                vigencia_fim = rev_anx["vigencia_fim"] or rev_item["vigencia_fim"]

            for ncm_tok in ncms_raw:
                dig = re.sub(r"\D", "", ncm_tok)
                if len(dig) < 4:
                    continue
                ncm_norm = dig if len(dig) == 8 else dig.ljust(8, "0")
                pref_ncm = dig[:4] if len(dig) == 8 else dig

                if flg_ativo == 0:
                    itens_historico.append(
                        {
                            "anexo": cod_anexo,
                            "segmento": segmento,
                            "item": item_num,
                            "cest": cest_limpo,
                            "cestFormatado": cest_fmt,
                            "ncm": ncm_norm,
                            "prefixoNcm": pref_ncm,
                            "descricao": descricao,
                            "sujeitoSt": False,
                            "mvaOriginalPct": None,
                            "mvaStatus": "PENDENTE_PORTARIA_SRE",
                            "vigenciaFim": vigencia_fim,
                            "motivoInatividade": motivo_inativo,
                            "flgAtivo": 0,
                        }
                    )
                else:
                    chave = (cod_anexo, cest_limpo, ncm_norm)
                    if chave in vistos_ativos:
                        continue
                    vistos_ativos.add(chave)
                    itens_ativos.append(
                        {
                            "anexo": cod_anexo,
                            "segmento": segmento,
                            "item": item_num,
                            "cest": cest_limpo,
                            "cestFormatado": cest_fmt,
                            "ncm": ncm_norm,
                            "prefixoNcm": pref_ncm,
                            "descricao": descricao,
                            "sujeitoSt": True,
                            "mvaOriginalPct": None,
                            "mvaStatus": "PENDENTE_PORTARIA_SRE",
                            "vigenciaFim": vigencia_fim,
                            "atoLegal": "Portaria CAT nº 68/2019 (consolidada até SRE-54/26)",
                        }
                    )

    return {
        "uf": "SP",
        "nomeEstado": "São Paulo",
        "versao": "2026.2-CAT68-SRE54",
        "dataReferencia": data_ref,
        "fonteOficial": "Portaria CAT nº 68/2019 SEFAZ/SP (consolidada até Portaria SRE-54/26) c/c RICMS/SP Decreto nº 45.490/2000",
        "aliquotaModal": 18.0,
        "aliquotasSeletivas": [
            {
                "aliquotaPct": 7.0,
                "descricao": "Cesta básica e insumos agropecuários / cargas reduzidas específicas",
                "baseLegal": "RICMS/SP Anexo II e Anexo III",
            },
            {
                "aliquotaPct": 12.0,
                "descricao": "Alíquota reduzida de 12% (gêneros alimentícios essenciais, máquinas, implementos)",
                "baseLegal": "RICMS/SP art. 54",
            },
            {
                "aliquotaPct": 18.0,
                "descricao": "Alíquota modal geral nas operações internas em São Paulo",
                "baseLegal": "RICMS/SP art. 52, I",
            },
            {
                "aliquotaPct": 25.0,
                "descricao": "Produtos supérfluos (bebidas alcoólicas, fumo, perfumes/cosméticos selecionados)",
                "baseLegal": "RICMS/SP art. 55",
            },
        ],
        "observacaoMva": "A Portaria CAT 68/2019 define o rol de mercadorias sujeitas à ST em SP (CEST/NCM). Os percentuais de MVA constam de Portarias SRE específicas por segmento (mvaStatus=PENDENTE_PORTARIA_SRE).",
        "totalItensStVigentes": len(itens_ativos),
        "totalItensHistorico": len(itens_historico),
        "anexosRevogados": anexos_revogados,
        "itensSt": itens_ativos,
        "itensHistorico": itens_historico,
    }
