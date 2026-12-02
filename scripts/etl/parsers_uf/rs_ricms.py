"""
Parser deterministico do RICMS/RS (Decreto Estadual nº 37.699/1997):
 - Livro I, art. 27 (aliquota modal 17% + seletivas + AMPARA/RS)
 - Apendice II (Secoes I a III): Substituicao Tributaria, NCM, CEST,
   mvaInternaPct e mvaInterestadualPct (12% e 4% quando informada).

100% Python 3.13 stdlib puro. Zero imports externos.
Trava anti-redacao-passada:
 - ITEMs marcados como REVOGADO ou blocos com "Redacao anterior"/"REVOGADO" vao para
   `itensHistorico` (flg_ativo=0) e nunca sao exportados em `itensSt`.
"""

from pathlib import Path
import re
from typing import Any, Dict, List, Optional

QUARENTENA_RE = re.compile(r"(?:106201206080|anexo182608_43741)", re.I)

APENDICE_II_HDR_RE = re.compile(r"^#*\s*AP[ÊE]NDICE\s+II\b", re.I)
APENDICE_III_HDR_RE = re.compile(r"^#*\s*AP[ÊE]NDICE\s+III\b", re.I)
ITEM_AP2_HDR_RE = re.compile(r"^ITEM\s+([IVXLCDM]+)\s*[-–]\s*(.+)$", re.I)

# Captura tupla: NCM(s) + CEST (XX.XXX.XX) + MVAs decimais (ex.: "1704.90.10 17.001.00 43,77 54,29 68,32")
TUPLE_MVA_RE = re.compile(
    r"(?P<ncms>\d{4}(?:\.\d{2}(?:\.\d{2})?)?(?:(?:\s*[,;e/]\s*|\s+|(?<=\d))\d{4}(?:\.\d{2}(?:\.\d{2})?)?)*)\s+"
    r"(?P<cest>\d{2}\.\d{3}\.\d{2})\s+"
    r"(?P<mva1>\d{1,3},\d{2})"
    r"(?:\s+(?P<mva2>\d{1,3},\d{2})(?:[^0-9,]{0,40}?\s+(?P<mva3>\d{1,3},\d{2}))?)?"
)


def _limpar_linha(raw: str) -> str:
    txt = raw.replace("```", "").strip()
    txt = re.sub(r"^#+\s*", "", txt)
    return re.sub(r"\s+", " ", txt).strip()


def _limpar_notas(texto: str) -> str:
    limpo = re.sub(
        r"\((?:Reda[çc][ãa]o\s+(?:dada|anterior)|Acrescentad[oa]|Altera[çc][ãa]o|Revogad[oa]|NOTA)[^)]*\)",
        " ",
        texto,
        flags=re.I,
    )
    return re.sub(r"\s+", " ", limpo).strip()


def _parse_apendice_ii(lines: List[str]) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    ap2_idx: Optional[int] = None
    ap3_idx: int = len(lines)
    for i, raw in enumerate(lines):
        s = _limpar_linha(raw)
        if ap2_idx is None and i > 50000 and APENDICE_II_HDR_RE.match(s):
            ap2_idx = i
        elif ap2_idx is not None and APENDICE_III_HDR_RE.match(s):
            ap3_idx = i
            break

    if ap2_idx is None:
        return [], []

    itens_ativos: List[Dict[str, Any]] = []
    itens_historico: List[Dict[str, Any]] = []
    vistos_ativos = set()

    cur_item_cod = ""
    cur_segmento = ""
    cur_revogado = False
    cur_linhas: List[str] = []

    def _flush_item_apendice() -> None:
        if not cur_item_cod:
            return
        if cur_revogado:
            itens_historico.append(
                {
                    "itemApendice": cur_item_cod,
                    "segmento": cur_segmento,
                    "numeroItem": "REV",
                    "cest": "0000000",
                    "ncm": "00000000",
                    "descricao": cur_segmento,
                    "mvaInternaPct": None,
                    "mvaInterestadualPct": None,
                    "mvaInterestadual4Pct": None,
                    "atoLegal": "RICMS/RS Decreto nº 37.699/1997, Apêndice II (ITEM REVOGADO)",
                    "motivoInatividade": f"{cur_item_cod} revogado no Apêndice II do RICMS/RS",
                    "flgAtivo": 0,
                }
            )
            return

        # Segmenta linhas em blocos por numero inicial ("1 ...", "1.1 ...", "2 ...")
        blocos: List[Dict[str, Any]] = []
        ignorando_cabecalho = True
        for ln in cur_linhas:
            if re.match(r"^(?:N[ÚU]MERO|MERCADORIAS|CLASSIFICA[ÇC][ÃA]O|NA$|NBM/SH|C[ÓO]DIGO|ESPECIFICADOR|DA$|SUBSTITUI|TRIBUT[ÁA]RIA|CEST$|MARGEM|AGREGADO|OPERA[ÇC][ÃA]O|INTERNA$|INTERESTADUAL|SUJEITA|AL[ÍI]QUOTA|DE\s+12%|DE\s+4%)", ln, re.I):
                ignorando_cabecalho = True
                continue
            if re.match(r"^NOTA\s*\d*\s*[-–]", ln, re.I):
                continue

            m_num = re.match(r"^(\d+(?:\.\d+)?)(?:\s+(.*))?$", ln)
            # Evita confundir anos/codigos NCM com numero de item (numero de item geralmente <= 250)
            if m_num and float(m_num.group(1)) <= 250 and "." not in m_num.group(1):
                ignorando_cabecalho = False
                num = m_num.group(1)
                rest = (m_num.group(2) or "").strip()
                blocos.append({"num": num, "linhas": [rest] if rest else []})
                continue

            if not ignorando_cabecalho and blocos:
                blocos[-1]["linhas"].append(ln)

        for blk in blocos:
            raw_txt = " ".join(blk["linhas"])
            if not raw_txt:
                continue

            if re.search(r"\b(?:REVOGAD[OA]|Reda[çc][ãa]o\s+anterior)\b", raw_txt, re.I):
                cest_m = re.search(r"\b(\d{2}\.\d{3}\.\d{2})\b", raw_txt)
                ncm_m = re.search(r"\b(\d{4}\.\d{2}(?:\.\d{2})?|\d{4})\b", raw_txt)
                itens_historico.append(
                    {
                        "itemApendice": cur_item_cod,
                        "segmento": cur_segmento,
                        "numeroItem": blk["num"],
                        "cest": re.sub(r"\D", "", cest_m.group(1)) if cest_m else "0000000",
                        "ncm": (re.sub(r"\D", "", ncm_m.group(1)).ljust(8, "0")[:8]) if ncm_m else "00000000",
                        "descricao": _limpar_notas(raw_txt)[:180],
                        "mvaInternaPct": None,
                        "mvaInterestadualPct": None,
                        "mvaInterestadual4Pct": None,
                        "atoLegal": "RICMS/RS Decreto nº 37.699/1997, Apêndice II",
                        "motivoInatividade": f"Item {blk['num']} marcado como Revogado/Redação anterior no Apêndice II",
                        "flgAtivo": 0,
                    }
                )
                continue

            txt_limpo = _limpar_notas(raw_txt)
            # Procura a ultima ocorrencia de NCM + CEST + MVA no bloco (evita "exceto CEST xx.xxx.xx" no meio da descricao)
            matches = list(TUPLE_MVA_RE.finditer(txt_limpo))
            if not matches:
                continue
            m = matches[-1]
            cest_fmt = m.group("cest")
            cest_limpo = re.sub(r"\D", "", cest_fmt)
            mva1 = float(m.group("mva1").replace(",", "."))
            mva2 = float(m.group("mva2").replace(",", ".")) if m.group("mva2") else None
            mva3 = float(m.group("mva3").replace(",", ".")) if m.group("mva3") else None

            ncms_found = re.findall(r"\b\d{4}\.\d{2}\.\d{2}\b|\b\d{4}\.\d{2}\b|\b\d{4}\b", m.group("ncms"))
            desc = txt_limpo[: m.start()].strip(" ,;-")
            if not desc:
                desc = f"{cur_segmento} (Item {blk['num']})"
            if len(desc) > 220:
                desc = desc[:217].rstrip() + "..."

            for ncm_tok in ncms_found:
                dig = re.sub(r"\D", "", ncm_tok)
                if len(dig) < 4:
                    continue
                ncm8 = dig if len(dig) == 8 else dig.ljust(8, "0")
                pref = dig[:4] if len(dig) == 8 else dig
                chave = (cur_item_cod, ncm8, cest_limpo)
                if chave in vistos_ativos:
                    continue
                vistos_ativos.add(chave)
                itens_ativos.append(
                    {
                        "itemApendice": cur_item_cod,
                        "segmento": cur_segmento,
                        "numeroItem": blk["num"],
                        "cest": cest_limpo,
                        "cestFormatado": cest_fmt,
                        "ncm": ncm8,
                        "prefixoNcm": pref,
                        "descricao": desc,
                        "mvaInternaPct": mva1,
                        "mvaInterestadualPct": mva2,
                        "mvaInterestadual4Pct": mva3,
                        "sujeitoSt": True,
                        "atoLegal": f"RICMS/RS Decreto nº 37.699/1997, Apêndice II, {cur_item_cod}",
                    }
                )

    for i in range(ap2_idx + 1, ap3_idx):
        s = _limpar_linha(lines[i])
        if not s:
            continue
        m_item = ITEM_AP2_HDR_RE.match(s)
        if m_item:
            roman = m_item.group(1).upper()
            titulo = m_item.group(2).strip()
            # Na Secao III subsecoes de combustiveis repetem ITEM I..XIV; diferencie pelo prefixo de texto
            _flush_item_apendice()
            cur_item_cod = f"ITEM_{roman}"
            cur_segmento = titulo
            cur_revogado = "REVOGAD" in s.upper()
            cur_linhas = []
            continue
        if cur_item_cod:
            cur_linhas.append(s)

    _flush_item_apendice()
    return itens_ativos, itens_historico


def parse_rs_ricms(md_path: Path, data_ref: str = "2026-12-02") -> Dict[str, Any]:
    path_obj = Path(md_path)
    if QUARENTENA_RE.search(path_obj.name):
        raise ValueError(f"Arquivo em quarentena recusado: {path_obj.name}")

    lines = path_obj.read_text(encoding="utf-8", errors="replace").splitlines()
    itens_ativos, itens_historico = _parse_apendice_ii(lines)

    return {
        "uf": "RS",
        "nomeEstado": "Rio Grande do Sul",
        "versao": "2026.2-RICMS-RS",
        "dataReferencia": data_ref,
        "fonteOficial": "RICMS/RS Decreto nº 37.699/1997 (Livro I, art. 27 e Apêndice II Seções I–III)",
        "aliquotaModal": 17.0,
        "aliquotaFecopAmparaPct": 2.0,
        "aliquotasSeletivas": [
            {
                "aliquotaPct": 12.0,
                "descricao": "Alíquota reduzida de 12% para cesta básica e operações especificadas",
                "baseLegal": "RICMS/RS Decreto nº 37.699/1997, Livro I, art. 27, II",
            },
            {
                "aliquotaPct": 17.0,
                "descricao": "Alíquota modal geral nas operações internas no Rio Grande do Sul",
                "baseLegal": "RICMS/RS Decreto nº 37.699/1997, Livro I, art. 27, X",
            },
            {
                "aliquotaPct": 25.0,
                "descricao": "Mercadorias supérfluas (armas, fumo, perfumes, bebidas alcoólicas selecionadas)",
                "baseLegal": "RICMS/RS Decreto nº 37.699/1997, Livro I, art. 27, I (+ 2% AMPARA/RS quando aplicável)",
            },
        ],
        "totalItensStVigentes": len(itens_ativos),
        "totalItensHistorico": len(itens_historico),
        "itensSt": itens_ativos,
        "itensHistorico": itens_historico,
    }
