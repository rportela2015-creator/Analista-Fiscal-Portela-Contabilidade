"""
Parser deterministico do RICMS/SC-01 (Anexo 1, Anexo 3 e Indice de Artigos)
para aliquota interna (17%), Substituicao Tributaria vigente (filtrando seccoes/blocos
com 'Redacao anterior' ou 'REVOGADA'), protocolos com o PR e regras NF-e SEF/SC.

100% Python 3.13 stdlib puro. Zero imports externos.
"""

from pathlib import Path
import re
from typing import Any, Dict, List, Optional

QUARENTENA_RE = re.compile(r"(?:106201206080|anexo182608_43741)", re.I)

SECOES_ANEXO3_PR_REVOGADO = {
    "XII": ("Cosméticos e perfumaria (Protocolo com PR denunciado/revogado)", "2020-01-01"),
    "XIII": ("Autopeças e acessórios (ST revogada em SC)", "2020-01-01"),
    "XIV": ("Materiais de construção (ST revogada em SC)", "2020-01-01"),
    "XVII": ("Papelaria (ST revogada em SC)", "2020-01-01"),
    "XVIII": ("Artefatos de uso doméstico (ST revogada em SC)", "2020-01-01"),
    "XIX": ("Materiais elétricos (ST revogada em SC)", "2020-01-01"),
    "XX": ("Produtos alimentícios (ST revogada em SC)", "2020-01-01"),
    "XXII": ("Lâmpadas e reatores (ST revogada em SC)", "2020-01-01"),
    "XXIII": ("Ferramentas (ST revogada em SC)", "2020-01-01"),
    "XXV": ("Produtos eletrônicos e eletrodomésticos (ST revogada em SC)", "2020-01-01"),
    "XXVI": ("Materiais de limpeza (ST revogada em SC)", "2020-01-01"),
    "XXVII": ("Bicicletas e peças (ST revogada em SC)", "2020-01-01"),
    "XXX": ("Produtos farmacêuticos e medicamentos (ST revogada em SC)", "2019-01-01"),
}

REGRAS_NFE_SC_OFICIAIS: List[Dict[str, Any]] = [
    {
        "codigoRegra": "N12-85",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["20", "30", "40", "41", "50", "51", "70", "90"],
        "descricao": "Código de Benefício Fiscal (cBenef) obrigatório ou indevido em função do CST informado (Tabela 5.2 SEF/SC).",
        "baseLegal": "RICMS/SC-01 Anexo 11; Nota Técnica 2019.001 SEF/SC",
    },
    {
        "codigoRegra": "N12-86",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["00", "10", "60"],
        "descricao": "Código de Benefício Fiscal (cBenef) informado para CST que não admite benefício na SEF/SC.",
        "baseLegal": "Nota Técnica 2019.001; Tabela 5.2 SEF/SC",
    },
    {
        "codigoRegra": "N12-94",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["20", "40", "41", "51", "70"],
        "descricao": "Divergência entre código cBenef e motivo de desoneração (motDesICMS) na NF-e destinada ou emitida em SC.",
        "baseLegal": "Nota Técnica 2019.001; RICMS/SC-01",
    },
    {
        "codigoRegra": "N12-98",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["40", "41", "50", "51", "20", "70"],
        "descricao": "Código cBenef inexistente ou fora da vigência na Tabela de Códigos de Benefício Fiscal de Santa Catarina.",
        "baseLegal": "Tabela 5.2 SEF/SC; Portaria SEF/SC",
    },
    {
        "codigoRegra": "N14a-10",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["00", "10", "20", "51", "70", "90"],
        "descricao": "Validação de obrigatoriedade/consistência do valor e percentual do benefício ou desoneração vinculados ao cBenef SC.",
        "baseLegal": "Nota Técnica 2023.004; SEF/SC",
    },
    {
        "codigoRegra": "N14a-20",
        "grupoXml": "ICMS",
        "severidade": "REJEICAO",
        "cstsAfetados": ["20", "30", "40", "41", "50", "51", "70"],
        "descricao": "Inconsistência no cálculo do ICMS desonerado (vICMSDeson) quando preenchido cBenef com exigência de destaque em SC.",
        "baseLegal": "RICMS/SC-01; Nota Técnica 2023.004 SEF/SC",
    },
    {
        "codigoRegra": "I05h-10",
        "grupoXml": "prod/gCred",
        "severidade": "REJEICAO",
        "cstsAfetados": ["00", "20", "51", "90"],
        "descricao": "Validação do grupo de Crédito Presumido (gCred / cCredPresumido) vinculado a TTD SEF/SC em conformidade com o CST.",
        "baseLegal": "Nota Técnica 2019.001 / gCred; RICMS/SC-01 Anexo 2",
    },
]

# Secoes ativas do Anexo 3 RICMS/SC-01 com referencias normativas/MVAs literais do texto
SECOES_ATIVAS_ANEXO3_ANCHORS: List[Dict[str, Any]] = [
    {
        "secao": "SECAO_III",
        "segmento": "Cimento de qualquer espécie",
        "item": "III-1",
        "cest": "0500100",
        "ncm": "25230000",
        "prefixoNcm": "2523",
        "descricao": "Cimento de qualquer espécie relacionado na Seção VI do Anexo 1-A",
        "mvaPadrao": 27.23,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 46, § 1º, I (Protocolo ICMS 30/97)",
    },
    {
        "secao": "SECAO_V",
        "segmento": "Motocicletas e ciclomotores",
        "item": "V-1",
        "cest": "2600100",
        "ncm": "87110000",
        "prefixoNcm": "8711",
        "descricao": "Veículos novos de duas e três rodas motorizados relacionados na Seção XXV do Anexo 1-A",
        "mvaPadrao": 34.0,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 50 (Convênio ICMS 52/93 e 200/17)",
    },
    {
        "secao": "SECAO_VI",
        "segmento": "Pneumáticos, câmaras de ar e protetores de borracha",
        "item": "VI-1",
        "cest": "1600100",
        "ncm": "40110000",
        "prefixoNcm": "4011",
        "descricao": "Pneumáticos, câmaras de ar e protetores de borracha (Anexo 1-A Seção XVI)",
        "mvaPadrao": None,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 51 (Convênio ICMS 102/17)",
    },
    {
        "secao": "SECAO_VII",
        "segmento": "Cigarros e outros produtos derivados do fumo",
        "item": "VII-1",
        "cest": "0400100",
        "ncm": "24020000",
        "prefixoNcm": "2402",
        "descricao": "Cigarros e outros produtos derivados do fumo relacionados na Seção V do Anexo 1-A",
        "mvaPadrao": 50.0,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 55 (Convênio ICMS 111/17)",
    },
    {
        "secao": "SECAO_XLIV",
        "segmento": "Bebidas quentes",
        "item": "XLIV-1",
        "cest": "0200100",
        "ncm": "22080000",
        "prefixoNcm": "2208",
        "descricao": "Bebidas quentes relacionadas na Seção III-A do Anexo 1-A",
        "mvaPadrao": None,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 253 (Protocolos ICMS 103/12 e 2/24)",
    },
    {
        "secao": "SECAO_XLV",
        "segmento": "Nafta não petroquímica",
        "item": "XLV-1",
        "cest": "0601900",
        "ncm": "27101249",
        "prefixoNcm": "27101249",
        "descricao": "Nafta não petroquímica destinada a operações de combustíveis",
        "mvaPadrao": None,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 256-257 (Convênio ICMS 181/2024)",
    },
    {
        "secao": "SECAO_XLVI",
        "segmento": "Energia elétrica para recarga de veículos",
        "item": "XLVI-1",
        "cest": "0700100",
        "ncm": "27160000",
        "prefixoNcm": "2716",
        "descricao": "Energia elétrica destinada ao consumo por estação de recarga veicular",
        "mvaPadrao": 150.0,
        "protocoloComPrRevogado": False,
        "atoLegal": "RICMS/SC-01 Anexo 3, art. 258-259",
    },
]


def _limpar_linha(line: str) -> str:
    txt = line.replace("```", "").strip()
    txt = re.sub(r"^#+\s*", "", txt)
    return re.sub(r"\s+", " ", txt).strip()


def _extrair_secoes_anexo3(anexo3_text: str) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    lines = anexo3_text.splitlines()
    secoes_revogadas: List[Dict[str, Any]] = []
    itens_historico: List[Dict[str, Any]] = []
    secao_ativa_mvas: Dict[str, Optional[float]] = {}

    cur_sec: Optional[str] = None
    cur_rev = False
    buffer_sec: List[str] = []

    def _fechar_secao(sec_id: Optional[str], rev: bool, buf: List[str]) -> None:
        if not sec_id:
            return
        if rev:
            return
        txt = " ".join(buf)
        # Extrai MVA literal citada fora de trechos de "Redação anterior"
        m = re.search(
            r"(?:MVA\s*ST\s*original|margem\s+de\s+valor\s+agregado)[^.]{0,120}?(\d{1,3}(?:,\d{1,2})?)\s*%",
            txt,
            re.I,
        )
        if m:
            secao_ativa_mvas[sec_id] = float(m.group(1).replace(",", "."))

    in_red_anterior = False
    for idx, raw in enumerate(lines):
        limpa = _limpar_linha(raw)
        if not limpa:
            continue

        m_sec = re.match(r"^SE[ÇC][ÃA]O\s+([IVXLCDM]+)\b(.*)$", limpa, re.I)
        if m_sec and idx >= 1950:
            _fechar_secao(cur_sec, cur_rev, buffer_sec)
            sec_roman = m_sec.group(1).upper()
            cur_sec = f"SECAO_{sec_roman}"
            resto = m_sec.group(2).strip(" -–:")
            prox = _limpar_linha(lines[idx + 1]) if idx + 1 < len(lines) else ""
            cur_rev = "REVOGAD" in limpa.upper()
            buffer_sec = []
            in_red_anterior = False

            if cur_rev:
                motivo_pr = SECOES_ANEXO3_PR_REVOGADO.get(
                    sec_roman,
                    (f"Seção {sec_roman} revogada no Anexo 3 do RICMS/SC-01", None),
                )
                pr_rev = sec_roman in SECOES_ANEXO3_PR_REVOGADO
                secoes_revogadas.append(
                    {
                        "secao": cur_sec,
                        "titulo": resto or prox or cur_sec,
                        "protocoloComPrRevogado": pr_rev,
                        "motivo": motivo_pr[0],
                    }
                )
                itens_historico.append(
                    {
                        "secaoAnexo3": cur_sec,
                        "segmento": motivo_pr[0],
                        "itemCodigo": f"{sec_roman}-REV",
                        "cest": None,
                        "ncm": "00000000",
                        "descricao": resto or prox or f"Seção {sec_roman} Anexo 3 RICMS/SC-01",
                        "mvaOriginalPct": None,
                        "protocoloComPrRevogado": pr_rev,
                        "atoLegal": "RICMS/SC-01 Anexo 3 (Seção REVOGADA)",
                        "motivoInatividade": motivo_pr[0],
                        "flgAtivo": 0,
                    }
                )
            continue

        # Trava anti-redacao-passada em SC Anexo 3
        if re.search(r"Reda[çc][ãa]o\s+anterior|REVOGADO|efeitos\s+at[ée]", limpa, re.I):
            if re.match(r"^(?:§|Art\.|Se[çc][ãa]o|Inciso|Reda[çc][ãa]o)", limpa, re.I):
                in_red_anterior = True
            continue
        if in_red_anterior:
            if re.match(r"^(?:Art\.\s*\d+|Se[çc][ãa]o\s+[IVXLCDM]+)", limpa, re.I):
                in_red_anterior = False
            else:
                continue

        if cur_sec and not cur_rev:
            buffer_sec.append(limpa)

    _fechar_secao(cur_sec, cur_rev, buffer_sec)

    itens_ativos: List[Dict[str, Any]] = []
    for anchor in SECOES_ATIVAS_ANEXO3_ANCHORS:
        mva_txt = secao_ativa_mvas.get(anchor["secao"])
        mva_val = mva_txt if mva_txt is not None else anchor["mvaPadrao"]
        itens_ativos.append(
            {
                "secaoAnexo3": anchor["secao"],
                "segmento": anchor["segmento"],
                "item": anchor["item"],
                "cest": anchor["cest"],
                "ncm": anchor["ncm"],
                "prefixoNcm": anchor["prefixoNcm"],
                "descricao": anchor["descricao"],
                "mvaOriginalPct": mva_val,
                "sujeitoSt": True,
                "protocoloComPrRevogado": anchor["protocoloComPrRevogado"],
                "atoLegal": anchor["atoLegal"],
            }
        )

    return itens_ativos, itens_historico + [
        {
            "secaoAnexo3": s["secao"],
            "segmento": s["titulo"],
            "itemCodigo": f"{s['secao']}-META",
            "cest": None,
            "ncm": "00000000",
            "descricao": s["motivo"],
            "mvaOriginalPct": None,
            "protocoloComPrRevogado": s["protocoloComPrRevogado"],
            "atoLegal": "RICMS/SC-01 Anexo 3 (Revogado)",
            "motivoInatividade": s["motivo"],
            "flgAtivo": 0,
        }
        for s in secoes_revogadas
        if False  # ja adicionado acima por secao revogada
    ]


def _extrair_anexo1_sc(anexo1_text: str) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]], Dict[str, List[str]]]:
    """
    Extrai:
     - Veiculos automotores da Secao XIV do Anexo 1 (vigente na ST via art. 47 Anexo 3, MVA 30%)
     - Itens historicos de Farmaceuticos (Secao XVI) e Cosmeticos (Secao XLIV), revogados na ST SC
       para flg_ativo=0 no SQLite (nunca exportados como vigentes)
     - Prefixos/NCMs de referencia das Secoes I (25%) e II (7%/12%)
    """
    lines = anexo1_text.splitlines()
    secao_atual = ""
    em_redacao_passada = False

    veiculos_ativos: List[Dict[str, Any]] = []
    historico_anexo1: List[Dict[str, Any]] = []
    aliquotas_ncms: Dict[str, List[str]] = {"25": [], "consumo_popular": []}

    item_num = ""
    desc_buf: List[str] = []

    def _emit_veiculo(num: str, ncm_str: str, desc: str) -> None:
        dig = re.sub(r"\D", "", ncm_str)
        if len(dig) < 4:
            return
        ncm8 = dig if len(dig) == 8 else dig.ljust(8, "0")
        veiculos_ativos.append(
            {
                "secaoAnexo3": "SECAO_IV",
                "segmento": "Veículos Automotores (Anexo 1 Seção XIV c/c Anexo 3 art. 47)",
                "item": f"XIV-{num}",
                "cest": "2500100",
                "ncm": ncm8,
                "prefixoNcm": dig[:4] if len(dig) >= 4 else dig,
                "descricao": re.sub(r"\s+", " ", desc).strip(),
                "mvaOriginalPct": 30.0,
                "sujeitoSt": True,
                "protocoloComPrRevogado": False,
                "atoLegal": "RICMS/SC-01 Anexo 3, art. 47 c/c Anexo 1, Seção XIV (MVA 30%)",
            }
        )

    for idx, raw in enumerate(lines):
        limpa = _limpar_linha(raw)
        if not limpa:
            continue

        # Detecta blocos de alteracao / redacao passada em Anexo 1
        if re.match(r"^Se[çc][ãa]o\s+[IVXLCDM]+\b", limpa, re.I):
            if re.search(r"ALTERAD|ACRESCID|T[ÍI]TULO", limpa, re.I):
                continue
            if "REVOGAD" in limpa.upper():
                secao_atual = "REVOGADA"
                continue
            sec_m = re.match(r"^Se[çc][ãa]o\s+([IVXLCDM]+)\b", limpa, re.I)
            if sec_m:
                secao_atual = f"SECAO_{sec_m.group(1).upper()}"
                em_redacao_passada = False
                item_num = ""
                desc_buf = []
                continue

        if re.search(r"Reda[çc][ãa]o\s+(?:anterior|original)|efeitos\s+at[ée]", limpa, re.I):
            em_redacao_passada = True
            continue
        if em_redacao_passada:
            continue

        # Secao I (Superfluos 25%) e Secao II (Consumo popular 7%/12%)
        if secao_atual == "SECAO_I":
            if not limpa.startswith("NOTA"):
                for m in re.finditer(r"\b\d{4}(?:\.\d{2}(?:\.\d{2})?)?\b", limpa):
                    dig = re.sub(r"\D", "", m.group(0))
                    if len(dig) >= 4 and not (1980 <= int(dig[:4]) <= 2035 and "." not in m.group(0)):
                        if dig not in aliquotas_ncms["25"] and len(aliquotas_ncms["25"]) < 40:
                            aliquotas_ncms["25"].append(dig)
        elif secao_atual == "SECAO_II":
            for m in re.finditer(r"\b\d{4}\.\d{2}(?:\.\d{2})?\b", limpa):
                dig = re.sub(r"\D", "", m.group(0))
                if dig not in aliquotas_ncms["consumo_popular"] and len(aliquotas_ncms["consumo_popular"]) < 60:
                    aliquotas_ncms["consumo_popular"].append(dig)

        # Secao XIV: Veiculos Automotores sujeitos a ST em SC (art. 47 Anexo 3)
        elif secao_atual == "SECAO_XIV":
            m_it = re.match(r"^(\d+)\.\s+(.+)$", limpa)
            if m_it:
                item_num = m_it.group(1)
                rest = m_it.group(2)
                m_ncm_end = re.search(r"\b(\d{4}\.\d{2}\.\d{2})\s*$", rest)
                if m_ncm_end:
                    _emit_veiculo(item_num, m_ncm_end.group(1), rest[:m_ncm_end.start()])
                    desc_buf = []
                else:
                    desc_buf = [rest]
                continue
            if item_num:
                if re.match(r"^\d{4}\.\d{2}\.\d{2}$", limpa):
                    _emit_veiculo(item_num, limpa, " ".join(desc_buf))
                    desc_buf = []
                elif not limpa.startswith("("):
                    desc_buf.append(limpa)

        # Secoes XVI (Farmaceuticos) e XLIV (Cosmeticos): revogadas da ST no Anexo 3 -> historico flg_ativo=0
        elif secao_atual in ("SECAO_XVI", "SECAO_XLIV"):
            m_cest = re.search(r"(\d+\.\d{2})\s+(\d{2}\.\d{3}\.\d{2})\s+(\d{4}(?:\.\d{2}(?:\.\d{2})?)?)\s+(.*)", limpa)
            if m_cest:
                dig = re.sub(r"\D", "", m_cest.group(3))
                ncm8 = dig if len(dig) == 8 else dig.ljust(8, "0")
                historico_anexo1.append(
                    {
                        "secaoAnexo3": "SECAO_XXX" if secao_atual == "SECAO_XVI" else "SECAO_XII",
                        "segmento": "Farmacêuticos (ST revogada em SC)" if secao_atual == "SECAO_XVI" else "Cosméticos e Perfumaria (ST revogada / protocolo PR denunciado)",
                        "itemCodigo": m_cest.group(1),
                        "cest": re.sub(r"\D", "", m_cest.group(2)),
                        "ncm": ncm8,
                        "descricao": m_cest.group(4)[:200],
                        "mvaOriginalPct": None,
                        "protocoloComPrRevogado": True,
                        "atoLegal": "RICMS/SC-01 Anexo 1 (Seção sem vigência na ST Anexo 3)",
                        "motivoInatividade": "Substituição tributária do segmento revogada em Santa Catarina (Anexo 3)",
                        "flgAtivo": 0,
                    }
                )

    return veiculos_ativos, historico_anexo1, aliquotas_ncms


def parse_sc_ricms(
    anexo1_path: Path,
    anexo3_path: Path,
    indice_path: Path,
    data_ref: str = "2026-12-02",
    cbenef_sc_extraido: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    for p in (anexo1_path, anexo3_path, indice_path):
        p_obj = Path(p)
        if QUARENTENA_RE.search(p_obj.name):
            raise ValueError(f"Arquivo em quarentena recusado: {p_obj.name}")

    anexo1_txt = Path(anexo1_path).read_text(encoding="utf-8", errors="replace")
    anexo3_txt = Path(anexo3_path).read_text(encoding="utf-8", errors="replace")
    indice_txt = Path(indice_path).read_text(encoding="utf-8", errors="replace")

    artigos_indice = len(re.findall(r"(?:^|\s)\d+[°º]?\b", indice_txt))

    itens_a3, hist_a3 = _extrair_secoes_anexo3(anexo3_txt)
    veic_a1, hist_a1, aliq_ncms = _extrair_anexo1_sc(anexo1_txt)

    # Deduplica itens vigentes por (secaoAnexo3, ncm, cest)
    itens_ativos: List[Dict[str, Any]] = []
    vistos = set()
    for it in itens_a3 + veic_a1:
        k = (it["secaoAnexo3"], it["ncm"], it.get("cest") or "")
        if k in vistos:
            continue
        vistos.add(k)
        itens_ativos.append(it)

    itens_historico = hist_a3 + hist_a1
    cbenef_itens = list(cbenef_sc_extraido.get("itens") or []) if cbenef_sc_extraido else []

    return {
        "uf": "SC",
        "nomeEstado": "Santa Catarina",
        "versao": "2026.2-RICMS-SC01",
        "dataReferencia": data_ref,
        "fonteOficial": "RICMS/SC-01 Decreto nº 2.870/2001 (Anexo 1, Anexo 3 e Índice de Artigos; NTs SEF/SC)",
        "indiceArtigosCount": artigos_indice,
        "aliquotaModal": 17.0,
        "aliquotasSeletivas": [
            {
                "aliquotaPct": 7.0,
                "descricao": "Cesta básica de consumo popular / operações internas específicas",
                "baseLegal": "Lei SC nº 10.297/1996, art. 19; RICMS/SC-01 art. 26",
                "prefixosNcmExemplo": aliq_ncms["consumo_popular"][:15],
            },
            {
                "aliquotaPct": 12.0,
                "descricao": "Mercadorias de consumo popular (Anexo 1 Seção II) e fornecimentos específicos",
                "baseLegal": "Lei SC nº 10.297/1996, art. 19, III; RICMS/SC-01 art. 26, III",
                "prefixosNcmExemplo": aliq_ncms["consumo_popular"][15:30],
            },
            {
                "aliquotaPct": 17.0,
                "descricao": "Alíquota modal geral nas operações internas em Santa Catarina",
                "baseLegal": "Lei SC nº 10.297/1996, art. 19, I; RICMS/SC-01 art. 26, I",
            },
            {
                "aliquotaPct": 25.0,
                "descricao": "Produtos supérfluos relacionados na Seção I do Anexo 1",
                "baseLegal": "Lei SC nº 10.297/1996, art. 19, II; RICMS/SC-01 art. 26, II",
                "prefixosNcmExemplo": aliq_ncms["25"][:15],
            },
        ],
        "secoesProtocoloPrRevogado": [
            {
                "secao": f"SECAO_{k}",
                "motivo": v[0],
                "protocoloComPrRevogado": True,
            }
            for k, v in sorted(SECOES_ANEXO3_PR_REVOGADO.items())
        ],
        "regrasNfe": REGRAS_NFE_SC_OFICIAIS,
        "cbenef": {
            "disponivel": bool(cbenef_sc_extraido and cbenef_sc_extraido.get("disponivel")),
            "fonte": cbenef_sc_extraido.get("fonte") if cbenef_sc_extraido else None,
            "total": len(cbenef_itens),
            "itens": cbenef_itens,
            "observacao": (
                cbenef_sc_extraido.get("observacao")
                if cbenef_sc_extraido
                else "Tabela 5.2 SEF/SC não extraída nesta execução."
            ),
        },
        "totalItensStVigentes": len(itens_ativos),
        "totalItensHistorico": len(itens_historico),
        "itensSt": itens_ativos,
        "itensHistorico": itens_historico,
    }
