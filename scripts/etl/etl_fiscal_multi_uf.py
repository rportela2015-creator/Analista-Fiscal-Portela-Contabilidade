#!/usr/bin/env python3
"""
Compilador ETL Multi-UF Deterministico (PR, SP, SC, RS) + SQLite + Exportacao Atomica (`rules/uf/*.json`).

100% Python 3.13 stdlib puro (`sqlite3`, `json`, `re`, `hashlib`, `pathlib`, `argparse`, `os`, `sys`, `subprocess`).
Modos:
 - `--dry-run` (padrao): executa extracao, valida pisos e compara SHA-256 sem alterar `rules/uf/*.json`.
 - `--apply`: grava SQLite (`--db-path`) e exporta atomicamente `.tmp -> os.replace` os JSONs versionados.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from typing import Any, Dict, List, Optional

ETL_DIR = Path(__file__).resolve().parent
if str(ETL_DIR) not in sys.path:
    sys.path.insert(0, str(ETL_DIR))

from parsers_uf.sp_cat68 import parse_sp_cat68  # noqa: E402
from parsers_uf.sc_ricms import parse_sc_ricms  # noqa: E402
from parsers_uf.rs_ricms import parse_rs_ricms  # noqa: E402

QUARENTENA_RE = re.compile(r"(?:106201206080|anexo182608_43741)", re.I)

DEFAULT_DATA_REF = "2026-12-02"
MIN_ITENS_SP = 50
MIN_ITENS_SC = 15
MIN_REGRAS_SC = 7
MIN_ITENS_RS = 100

ALIQUOTAS_UF_SEED = [
    ("PR", "Paraná", 19.50, 0.00, 19.50, "Lei nº 11.580/1996, art. 14; Lei nº 21.850/2023", "2024-03-18", None, "Modal 19,5%; FECOP 2% Anexo XII; diferimento parcial B2B art. 28 Anexo VIII (12%)."),
    ("SP", "São Paulo", 18.00, 0.00, 18.00, "Lei nº 6.374/1989; RICMS/SP Decreto nº 45.490/2000, art. 52", "2016-01-01", None, "Modal 18%; rol ST pela Portaria CAT 68/2019 (MVA via Portarias SRE)."),
    ("SC", "Santa Catarina", 17.00, 0.00, 17.00, "Lei nº 10.297/1996, art. 19; RICMS/SC-01 Decreto nº 2.870/2001, art. 26", "2002-01-01", None, "Modal 17%; ST Anexo 3 / Anexo 1; regras NF-e cBenef N12-85..I05h-10."),
    ("RS", "Rio Grande do Sul", 17.00, 0.00, 17.00, "Lei nº 8.820/1989; RICMS/RS Decreto nº 37.699/1997, Livro I, art. 27", "2022-01-01", None, "Modal 17%; ST e MVAs no Apêndice II (Seções I–III); AMPARA/RS 2% em seletos."),
]

AJUSTES_EFD_SEED = [
    ("PR020081", "PR", "OUTROS_CREDITOS", "Crédito em 6 parcelas de estoque de mercadorias excluídas da ST", "RICMS/PR Anexo IX, art. 19; Dec. 6.048/2024 e 12.828/2026"),
    ("PR020170", "PR", "OUTROS_CREDITOS", "Recuperação/complemento ADRC-ST e apuração de DIFAL", "RICMS/PR Anexo IX, art. 6º-A; Dec. 3.886/2020"),
    ("PR020211", "PR", "OUTROS_CREDITOS", "Ressarcimento de ICMS-ST em saídas interestaduais", "RICMS/PR Anexo IX, art. 6º; Dec. 3.886/2020"),
    ("PR020216", "PR", "OUTROS_CREDITOS", "Ajuste/regularização de crédito em entradas divergentes na EFD", "RICMS/PR; Tabela 5.1.1 EFD ICMS/IPI PR"),
    ("PR000092", "PR", "OUTROS_DEBITOS", "Regularização/complementação de ICMS-ST na EFD/ADRC-ST", "RICMS/PR Anexo IX, art. 6º-A; Dec. 3.886/2020"),
    ("PR020021", "PR", "OUTROS_CREDITOS", "Recuperação/estorno de ICMS-ST retida indevidamente (ADRC-ST)", "RICMS/PR Anexo IX; Tabela 5.1.1 SEFA/PR"),
    ("PR030301", "PR", "ESTORNO_DEBITO", "Estorno de débito próprio nas saídas interestaduais por substituído", "RICMS/PR Anexo IX, art. 6º; Dec. 3.886/2020"),
]


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _escrever_atomico(target: Path, payload_bytes: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".{target.name}.tmp-{os.getpid()}"
    try:
        tmp.write_bytes(payload_bytes)
        os.replace(tmp, target)
    except Exception:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise


def _garantir_sem_quarentena(path_obj: Path) -> None:
    if QUARENTENA_RE.search(path_obj.name):
        raise ValueError(
            f"FONTE_QUARENTENA: arquivo proibido em quarentena recusado: {path_obj}"
        )


def _localizar_arquivo_md(md_dir: Path, pattern: str) -> Path:
    candidatos = sorted(p for p in md_dir.glob(pattern) if p.is_file() and not QUARENTENA_RE.search(p.name))
    if not candidatos:
        raise FileNotFoundError(f"Fonte Markdown não encontrada para padrão '{pattern}' em {md_dir}")
    _garantir_sem_quarentena(candidatos[0])
    return candidatos[0]


def _extrair_cbenef_sc_node(root: Path, raw_base_dir: Path) -> Optional[Dict[str, Any]]:
    script_node = root / "scripts" / "etl" / "extrair_cbenef_sc_pdf.mjs"
    if not script_node.exists():
        return None
    try:
        proc = subprocess.run(
            ["node", str(script_node), f"--raw-dir={raw_base_dir}"],
            cwd=str(root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=30,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return json.loads(proc.stdout.strip())
    except Exception:
        return None
    return None


def _validar_pisos_e_invariantes(sp: Dict[str, Any], sc: Dict[str, Any], rs: Dict[str, Any]) -> None:
    if len(sp.get("itensSt", [])) < MIN_ITENS_SP:
        raise ValueError(
            f"REGRESSAO_PISO_SP: {len(sp.get('itensSt', []))} itens ativos em SP (mínimo {MIN_ITENS_SP})."
        )
    if len(sc.get("itensSt", [])) < MIN_ITENS_SC:
        raise ValueError(
            f"REGRESSAO_PISO_SC: {len(sc.get('itensSt', []))} itens ativos em SC (mínimo {MIN_ITENS_SC})."
        )
    if len(sc.get("regrasNfe", [])) < MIN_REGRAS_SC:
        raise ValueError(
            f"REGRESSAO_REGRAS_SC: {len(sc.get('regrasNfe', []))} regras NF-e SC (mínimo {MIN_REGRAS_SC})."
        )
    if len(rs.get("itensSt", [])) < MIN_ITENS_RS:
        raise ValueError(
            f"REGRESSAO_PISO_RS: {len(rs.get('itensSt', []))} itens ativos em RS (mínimo {MIN_ITENS_RS})."
        )

    for uf, doc in (("SP", sp), ("SC", sc), ("RS", rs)):
        for it in doc.get("itensSt", []):
            if it.get("flgAtivo") == 0:
                raise ValueError(f"VAZAMENTO_INATIVO_{uf}: item com flgAtivo=0 encontrado em itensSt ({it}).")

    for it in sp.get("itensSt", []):
        if it.get("sujeitoSt") is not True:
            raise ValueError(f"CONTRATO_SP_SUJEITO_ST: item SP sem sujeitoSt=True ({it.get('cest')}).")
        if it.get("mvaOriginalPct") is not None:
            raise ValueError(f"CONTRATO_SP_MVA_SILENCIOSA: item SP com mvaOriginalPct != null ({it.get('cest')}).")
        if it.get("mvaStatus") != "PENDENTE_PORTARIA_SRE":
            raise ValueError(f"CONTRATO_SP_MVA_STATUS: esperado PENDENTE_PORTARIA_SRE ({it.get('cest')}).")
        if it.get("anexo") in ("ANEXO_X", "ANEXO_XV"):
            raise ValueError(f"VAZAMENTO_REVOGADO_SP: anexo revogado {it.get('anexo')} vazou para itensSt.")


def _gravar_sqlite_atomico(
    db_path: Path,
    schema_sql: str,
    rules_dir: Path,
    sp: Dict[str, Any],
    sc: Dict[str, Any],
    rs: Dict[str, Any],
    data_ref: str,
    modo: str,
    manifesto_sha256: str,
) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_db = db_path.parent / f"{db_path.name}.tmp-{os.getpid()}"
    if tmp_db.exists():
        tmp_db.unlink()

    cbenef_pr_path = rules_dir / "cbenef-pr.json"
    mva_pr_path = rules_dir / "mva-st-pr.json"
    cbenef_pr_itens = (
        json.loads(cbenef_pr_path.read_text(encoding="utf-8")).get("itens", [])
        if cbenef_pr_path.exists()
        else []
    )
    mva_pr_itens = (
        json.loads(mva_pr_path.read_text(encoding="utf-8")).get("itens", [])
        if mva_pr_path.exists()
        else []
    )

    conn = sqlite3.connect(str(tmp_db))
    try:
        conn.executescript(schema_sql)

        conn.executemany(
            """
            INSERT INTO tb_fiscal_aliquota_uf (
                uf, nome_estado, aliquota_modal, aliquota_fecop, aliquota_total_interna,
                base_legal, dt_inicio_vigencia, dt_fim_vigencia, obs_operacional
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ALIQUOTAS_UF_SEED,
        )

        conn.executemany(
            """
            INSERT INTO tb_fiscal_ajustes_efd (
                codigo_ajuste, uf, tipo_lancamento, descricao_ajuste, base_legal
            ) VALUES (?, ?, ?, ?, ?)
            """,
            AJUSTES_EFD_SEED,
        )

        # Secoes PR derivadas dos segmentos reais de mva-st-pr.json + Secoes revogadas principais
        secoes_pr_map: Dict[str, tuple[str, str, str, str, str, str]] = {
            "SECAO_IV_REV": ("Aparelhos Celulares e Cartões Inteligentes", "Arts. 26 e 27", "REVOGADA", "Decreto PR 12.828/2026", "2026-03-01", "Revogada em 01/03/2026"),
            "SECAO_VI_REV": ("Artefatos de Uso Doméstico", "Arts. 31 e 32", "REVOGADA", "Decreto PR 6.048/2024", "2024-08-01", "Revogada em 01/08/2024"),
            "SECAO_VII_REV": ("Artigos de Papelaria", "Arts. 33 e 34", "REVOGADA", "Decreto PR 6.048/2024", "2024-08-01", "Revogada em 01/08/2024"),
            "SECAO_XVIII_REV": ("Materiais de Limpeza", "Arts. 109 e 110", "REVOGADA", "Decreto PR 6.048/2024", "2024-08-01", "Revogada em 01/08/2024"),
            "SECAO_XXIII_REV": ("Produtos Eletrônicos e Eletrodomésticos", "Arts. 123 e 124", "REVOGADA", "Decreto PR 12.828/2026", "2026-03-01", "Revogada em 01/03/2026"),
        }
        mva_pr_rows = []
        for idx, it in enumerate(mva_pr_itens, start=1):
            seg = str(it.get("segmento") or "OUTROS").strip()
            seg_slug = re.sub(r"[^A-Z0-9]+", "_", seg.upper())[:24].strip("_") or "GERAL"
            sec_cod = f"PR_{seg_slug}"
            if sec_cod not in secoes_pr_map:
                secoes_pr_map[sec_cod] = (
                    seg,
                    "Anexo IX RICMS/PR",
                    "VIGENTE" if it.get("vigenciaFim") is None else "REVOGADA",
                    str(it.get("atoLegal") or "Resolução SEFA nº 571/2019"),
                    str(it.get("vigenciaInicio") or "2019-07-04"),
                    "",
                )
            mva_pr_rows.append(
                (
                    sec_cod,
                    idx,
                    str(it.get("cest") or ""),
                    str(it.get("ncm") or ""),
                    str(it.get("descricao") or seg),
                    float(it.get("mvaOriginalPct") or 0.0),
                    str(it.get("atoLegal") or "Resolução SEFA nº 571/2019"),
                    1 if it.get("vigenciaFim") is None else 0,
                )
            )

        conn.executemany(
            """
            INSERT INTO tb_fiscal_anexo_ix_secoes_pr (
                secao_codigo, segmento_mercadoria, artigos_ricms, status_vigencia,
                decreto_alteracao, dt_efeito_vigencia, regra_credito_estoque
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [(k, *v) for k, v in secoes_pr_map.items()],
        )

        conn.executemany(
            """
            INSERT INTO tb_fiscal_mva_st_pr (
                secao_codigo, item_secao, cest, ncm, descricao_mercadoria,
                mva_original_pct, dispositivo_legal, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            mva_pr_rows,
        )

        cbenef_pr_rows = [
            (
                str(it.get("codigo")),
                str(it.get("tipoBeneficio") or ""),
                ",".join(it.get("cstPermitidos") or []),
                str(it.get("atoLegal") or it.get("norma") or ""),
                str(it.get("vigenciaInicio") or "2018-08-01"),
                it.get("vigenciaFim"),
                str(it.get("descricao") or it.get("norma") or ""),
            )
            for it in cbenef_pr_itens
        ]
        conn.executemany(
            """
            INSERT INTO tb_fiscal_cbenef_pr (
                codigo_cbenef, tipo_tratamento, cst_autorizados, base_legal,
                dt_inicio_vigencia, dt_fim_vigencia, descricao
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            cbenef_pr_rows,
        )

        cbenef_uf_rows = [
            (
                "PR",
                str(it.get("codigo")),
                str(it.get("tipoBeneficio") or ""),
                ",".join(it.get("cstPermitidos") or []),
                str(it.get("atoLegal") or it.get("norma") or ""),
                str(it.get("vigenciaInicio") or "2018-08-01"),
                it.get("vigenciaFim"),
                str(it.get("descricao") or it.get("norma") or ""),
                1,
            )
            for it in cbenef_pr_itens
        ]
        for sc_cb in sc.get("cbenef", {}).get("itens", []):
            cbenef_uf_rows.append(
                (
                    "SC",
                    str(sc_cb.get("codigo")),
                    "beneficio_fiscal_sc",
                    "",
                    str(sc_cb.get("fonteOficial") or "Tabela 5.2 SEF/SC"),
                    None,
                    None,
                    str(sc_cb.get("descricao") or ""),
                    1,
                )
            )
        conn.executemany(
            """
            INSERT INTO tb_fiscal_cbenef_uf (
                uf, codigo_cbenef, tipo_tratamento, cst_autorizados, base_legal,
                dt_inicio_vigencia, dt_fim_vigencia, descricao, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            cbenef_uf_rows,
        )

        sp_rows = [
            (
                it["anexo"],
                it["segmento"],
                it["item"],
                it["cest"],
                it["ncm"],
                it["descricao"],
                it["mvaOriginalPct"],
                it["mvaStatus"],
                it.get("vigenciaFim"),
                None,
                1,
            )
            for it in sp.get("itensSt", [])
        ] + [
            (
                it["anexo"],
                it["segmento"],
                it["item"],
                it["cest"],
                it["ncm"],
                it["descricao"],
                it["mvaOriginalPct"],
                it["mvaStatus"],
                it.get("vigenciaFim"),
                it.get("motivoInatividade"),
                0,
            )
            for it in sp.get("itensHistorico", [])
        ]
        conn.executemany(
            """
            INSERT INTO tb_fiscal_st_sp_cat68 (
                anexo_cat68, segmento_sp, item_anexo, cest, ncm, descricao_mercadoria,
                mva_original_pct, mva_status, vigencia_fim, motivo_inatividade, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            sp_rows,
        )

        sc_rows = [
            (
                it["secaoAnexo3"],
                it["segmento"],
                it["item"],
                it.get("cest"),
                it["ncm"],
                it["descricao"],
                it.get("mvaOriginalPct"),
                1 if it.get("protocoloComPrRevogado") else 0,
                it["atoLegal"],
                None,
                1,
            )
            for it in sc.get("itensSt", [])
        ] + [
            (
                it["secaoAnexo3"],
                it["segmento"],
                it["itemCodigo"],
                it.get("cest"),
                it["ncm"],
                it["descricao"],
                it.get("mvaOriginalPct"),
                1 if it.get("protocoloComPrRevogado") else 0,
                it["atoLegal"],
                it.get("motivoInatividade"),
                0,
            )
            for it in sc.get("itensHistorico", [])
        ]
        conn.executemany(
            """
            INSERT INTO tb_fiscal_st_sc (
                secao_anexo3, segmento, item_codigo, cest, ncm, descricao_mercadoria,
                mva_original_pct, protocolo_com_pr_revogado, ato_legal, motivo_inatividade, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            sc_rows,
        )

        rs_rows = [
            (
                it["itemApendice"],
                it["segmento"],
                it["numeroItem"],
                it["cest"],
                it["ncm"],
                it["descricao"],
                it.get("mvaInternaPct"),
                it.get("mvaInterestadualPct"),
                it.get("mvaInterestadual4Pct"),
                it["atoLegal"],
                None,
                1,
            )
            for it in rs.get("itensSt", [])
        ] + [
            (
                it["itemApendice"],
                it["segmento"],
                it["numeroItem"],
                it["cest"],
                it["ncm"],
                it["descricao"],
                it.get("mvaInternaPct"),
                it.get("mvaInterestadualPct"),
                it.get("mvaInterestadual4Pct"),
                it["atoLegal"],
                it.get("motivoInatividade"),
                0,
            )
            for it in rs.get("itensHistorico", [])
        ]
        conn.executemany(
            """
            INSERT INTO tb_fiscal_st_rs (
                item_apendice, segmento, numero_item, cest, ncm, descricao_mercadoria,
                mva_interna_pct, mva_interestadual_12_pct, mva_interestadual_4_pct,
                ato_legal, motivo_inatividade, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rs_rows,
        )

        regras_rows = [
            (
                "SC",
                r["codigoRegra"],
                r["grupoXml"],
                r["severidade"],
                ",".join(r.get("cstsAfetados") or []),
                r["descricao"],
                r["baseLegal"],
                1,
            )
            for r in sc.get("regrasNfe", [])
        ]
        conn.executemany(
            """
            INSERT INTO tb_fiscal_regras_nfe_uf (
                uf, codigo_regra, grupo_xml, severidade, csts_afetados,
                descricao, base_legal, flg_ativo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            regras_rows,
        )

        conn.execute(
            """
            INSERT INTO tb_fiscal_execucoes_etl (
                data_referencia, modo, total_sp_ativos, total_sp_historico,
                total_sc_ativos, total_sc_historico, total_rs_ativos, total_rs_historico,
                manifesto_sha256, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                data_ref,
                modo,
                len(sp.get("itensSt", [])),
                len(sp.get("itensHistorico", [])),
                len(sc.get("itensSt", [])),
                len(sc.get("itensHistorico", [])),
                len(rs.get("itensSt", [])),
                len(rs.get("itensHistorico", [])),
                manifesto_sha256,
                "OK",
            ),
        )
        conn.commit()
    except Exception:
        conn.close()
        if tmp_db.exists():
            tmp_db.unlink(missing_ok=True)
        raise
    else:
        conn.close()

    try:
        os.replace(tmp_db, db_path)
    except Exception:
        if tmp_db.exists():
            tmp_db.unlink(missing_ok=True)
        raise


def executar_etl_multi_uf(
    cwd: Optional[Path] = None,
    apply: bool = False,
    data_ref: str = DEFAULT_DATA_REF,
    raw_dir: str = "data/raw/sefa-pr",
    rules_dir: str = "rules",
    out_dir: str = "rules/uf",
    db_path: str = "data/staging/fiscal_legal.db",
    source_sp: Optional[str] = None,
    source_sc_anexo1: Optional[str] = None,
    source_sc_anexo3: Optional[str] = None,
    source_sc_indice: Optional[str] = None,
    source_rs: Optional[str] = None,
) -> Dict[str, Any]:
    root = Path(cwd or os.getcwd()).resolve()
    raw_path = (root / raw_dir).resolve()
    md_dir = raw_path / "Arquivos MD"
    rules_path = (root / rules_dir).resolve()
    out_path = (root / out_dir).resolve()
    db_file = (root / db_path).resolve()
    schema_path = ETL_DIR / "schema_fiscal_multi_uf.sql"

    sp_md = (root / source_sp).resolve() if source_sp else _localizar_arquivo_md(md_dir, "*CAT*68*.md")
    sc_a1_md = (root / source_sc_anexo1).resolve() if source_sc_anexo1 else _localizar_arquivo_md(md_dir, "*Anexo*1*.md")
    sc_a3_md = (root / source_sc_anexo3).resolve() if source_sc_anexo3 else _localizar_arquivo_md(md_dir, "*Anexo*3*.md")
    sc_ind_md = (root / source_sc_indice).resolve() if source_sc_indice else _localizar_arquivo_md(md_dir, "*Indice*SC*.md")
    rs_md = (root / source_rs).resolve() if source_rs else _localizar_arquivo_md(md_dir, "*37.699*.md")

    for src in (sp_md, sc_a1_md, sc_a3_md, sc_ind_md, rs_md):
        _garantir_sem_quarentena(src)

    cbenef_sc_node = _extrair_cbenef_sc_node(root, raw_path.parent if raw_path.name == "sefa-pr" else raw_path)

    sp_full = parse_sp_cat68(sp_md, data_ref)
    sc_full = parse_sc_ricms(sc_a1_md, sc_a3_md, sc_ind_md, data_ref, cbenef_sc_node)
    rs_full = parse_rs_ricms(rs_md, data_ref)

    _validar_pisos_e_invariantes(sp_full, sc_full, rs_full)

    # Payloads JSON versionados contem APENAS regras vigentes (historico flg_ativo=0 fica no SQLite)
    sp_export = {k: v for k, v in sp_full.items() if k != "itensHistorico"}
    sc_export = {k: v for k, v in sc_full.items() if k != "itensHistorico"}
    rs_export = {k: v for k, v in rs_full.items() if k != "itensHistorico"}

    arquivos_uf = {
        "sp-icms.json": (json.dumps(sp_export, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
        "sc-icms.json": (json.dumps(sc_export, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
        "rs-icms.json": (json.dumps(rs_export, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
    }

    schema_sql = schema_path.read_text(encoding="utf-8")
    schema_sha = _sha256_bytes(schema_sql.encode("utf-8"))

    manifest_obj = {
        "versao": "2026.2-v8.5",
        "dataReferencia": data_ref,
        "schemaSqlSha256": schema_sha,
        "ufs": {
            "SP": {
                "arquivo": "sp-icms.json",
                "sha256": _sha256_bytes(arquivos_uf["sp-icms.json"]),
                "aliquotaModal": sp_export["aliquotaModal"],
                "totalItensStVigentes": sp_export["totalItensStVigentes"],
                "totalItensHistoricoSqlite": sp_full["totalItensHistorico"],
                "anexosRevogadosCount": len(sp_export["anexosRevogados"]),
            },
            "SC": {
                "arquivo": "sc-icms.json",
                "sha256": _sha256_bytes(arquivos_uf["sc-icms.json"]),
                "aliquotaModal": sc_export["aliquotaModal"],
                "totalItensStVigentes": sc_export["totalItensStVigentes"],
                "totalItensHistoricoSqlite": sc_full["totalItensHistorico"],
                "totalRegrasNfe": len(sc_export["regrasNfe"]),
                "cbenefDisponivel": bool(sc_export["cbenef"]["disponivel"]),
            },
            "RS": {
                "arquivo": "rs-icms.json",
                "sha256": _sha256_bytes(arquivos_uf["rs-icms.json"]),
                "aliquotaModal": rs_export["aliquotaModal"],
                "totalItensStVigentes": rs_export["totalItensStVigentes"],
                "totalItensHistoricoSqlite": rs_full["totalItensHistorico"],
            },
        },
    }
    manifest_bytes = (json.dumps(manifest_obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    manifest_sha = _sha256_bytes(manifest_bytes)
    arquivos_todos = {**arquivos_uf, "manifest.json": manifest_bytes}

    alteracoes: List[str] = []
    for nome, conteudo in arquivos_todos.items():
        alvo = out_path / nome
        atual = alvo.read_bytes() if alvo.exists() else None
        if atual != conteudo:
            alteracoes.append(nome)
            if apply:
                _escrever_atomico(alvo, conteudo)

    modo = "apply" if apply else "dry-run"
    if apply:
        _gravar_sqlite_atomico(
            db_file,
            schema_sql,
            rules_path,
            sp_full,
            sc_full,
            rs_full,
            data_ref,
            modo,
            manifest_sha,
        )

    return {
        "ok": True,
        "modoExecucao": modo,
        "dataReferencia": data_ref,
        "alterado": len(alteracoes) > 0,
        "arquivosAlterados": alteracoes,
        "outDir": str(out_path),
        "dbPath": str(db_file) if apply else None,
        "manifestoSha256": manifest_sha,
        "resumo": {
            "SP": {
                "aliquotaModal": sp_export["aliquotaModal"],
                "ativos": sp_export["totalItensStVigentes"],
                "historicoSqlite": sp_full["totalItensHistorico"],
                "anexosRevogados": len(sp_export["anexosRevogados"]),
                "sha256": manifest_obj["ufs"]["SP"]["sha256"],
            },
            "SC": {
                "aliquotaModal": sc_export["aliquotaModal"],
                "ativos": sc_export["totalItensStVigentes"],
                "historicoSqlite": sc_full["totalItensHistorico"],
                "regrasNfe": len(sc_export["regrasNfe"]),
                "cbenefPdfDisponivel": bool(sc_export["cbenef"]["disponivel"]),
                "sha256": manifest_obj["ufs"]["SC"]["sha256"],
            },
            "RS": {
                "aliquotaModal": rs_export["aliquotaModal"],
                "ativos": rs_export["totalItensStVigentes"],
                "historicoSqlite": rs_full["totalItensHistorico"],
                "sha256": manifest_obj["ufs"]["RS"]["sha256"],
            },
        },
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compilador ETL Multi-UF (SP, SC, RS) + SQLite")
    parser.add_argument("--apply", action="store_true", help="Grava SQLite e exporta rules/uf/*.json atomicamente")
    parser.add_argument("--dry-run", action="store_true", help="Valida e compara sem gravar em disco (padrao)")
    parser.add_argument("--json", action="store_true", help="Imprime relatorio JSON estruturado")
    parser.add_argument("--data-ref", default=DEFAULT_DATA_REF, help="Data de corte bitemporal YYYY-MM-DD")
    parser.add_argument("--raw-dir", default="data/raw/sefa-pr")
    parser.add_argument("--rules-dir", default="rules")
    parser.add_argument("--out-dir", default="rules/uf")
    parser.add_argument("--db-path", default="data/staging/fiscal_legal.db")
    parser.add_argument("--source-sp", default=None)
    parser.add_argument("--source-sc-anexo1", default=None)
    parser.add_argument("--source-sc-anexo3", default=None)
    parser.add_argument("--source-sc-indice", default=None)
    parser.add_argument("--source-rs", default=None)
    args = parser.parse_args(argv)

    apply_mode = bool(args.apply and not args.dry_run)
    try:
        rel = executar_etl_multi_uf(
            apply=apply_mode,
            data_ref=args.data_ref,
            raw_dir=args.raw_dir,
            rules_dir=args.rules_dir,
            out_dir=args.out_dir,
            db_path=args.db_path,
            source_sp=args.source_sp,
            source_sc_anexo1=args.source_sc_anexo1,
            source_sc_anexo3=args.source_sc_anexo3,
            source_sc_indice=args.source_sc_indice,
            source_rs=args.source_rs,
        )
        if args.json:
            print(json.dumps(rel, ensure_ascii=False, indent=2))
        else:
            print(
                f"[etl-multi-uf] modo={rel['modoExecucao']} | ref={rel['dataReferencia']} | alterado={rel['alterado']} | manifestoSha256={rel['manifestoSha256']}"
            )
            for uf, info in rel["resumo"].items():
                print(f"  {uf}: {info}")
        return 0
    except Exception as exc:
        if args.json:
            print(json.dumps({"ok": False, "erro": str(exc)}, ensure_ascii=False), file=sys.stderr)
        else:
            print(f"[etl-multi-uf] ERRO: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
