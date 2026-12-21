"""
Testes automatizados do Gerador de Dossiê Digital WORM v2.0 (ZIP + Parquet + XLSX + TXT ISO-8859-1).
Valida estrutura exata de diretórios 00..08, SHA-256 de todos os arquivos internos,
preservação de zeros à esquerda e precisão Decimal em Parquet e XLSX, e ausência de |1980| no TXT.
"""

from __future__ import annotations

import hashlib
import io
import json
import sys
import zipfile
from decimal import Decimal
from pathlib import Path
import xml.etree.ElementTree as ET

import polars as pl
import pyarrow.parquet as pq
import pytest

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from estoque_cbs_dossie import gerar_dossie_zip_estoque_cbs  # noqa: E402


def _payload_dossie_completo(output_zip: Path) -> dict:
    return {
        "outputZipPath": str(output_zip),
        "lote": {
            "id": "11111111-2222-4333-8444-555555555555",
            "empresa_id": "emp-dossie-test",
            "cnpj_matriz": "04123456000190",
            "pa_competencia": "022027",
            "tipo_escrit": "0",
            "num_rec_anterior": None,
            "regime_cbs_2027": "REGULAR",
            "regime_irpj_2026": "LUCRO_REAL",
            "cod_inc_trib_2026": 1,
            "metodo_custeio": "PEPS",
            "dt_inventario": "2026-12-31",
            "ja_transmitiu_f150": False,
            "status_lote": "APROVADO",
            "versao_normas": "2.0.0-normativo",
            "rfb_sqlite_sha256": "abc123def456",
            "content_hash_sha256": "deadbeef" * 8,
            "credito_legal_total": "1025.000000000000",
            "credito_escriturado_total": "1025.04",
            "diferenca_arredondamento": "-0.04",
            "credito_contingente_judicial": "50.00",
            "aprovado_por": "Contador Teste CRC-PR",
            "aprovado_em": "2027-03-01T10:00:00Z",
        },
        "estabelecimentos": [
            {
                "id": "22222222-2222-4333-8444-555555555555",
                "cnpj_estabelecimento": "04123456000190",
                "uf": "PR",
                "is_matriz": True,
            }
        ],
        "itens": [
            {
                "id": "33333333-0000-4000-8000-000000000001",
                "estabelecimento_id": "22222222-2222-4333-8444-555555555555",
                "cod_deposito": "PRINCIPAL",
                "id_item_sku": "000123",
                "descricao_item": "=CMD|Produto Nacional NCM Zero à Esquerda",
                "ncm": "01022110",
                "is_imovel": False,
                "tipo_item_sped": "00",
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "UN",
                "quantidade": "100.0000000000",
                "custo_unitario_irpj": "100.0000000000",
                "custo_total_irpj": "10000.0000000000",
                "ajuste_vrl_avp": "0.0000000000",
                "cod_cta": "1.1.04.01.001",
                "ativo_contrato_concessionaria": False,
                "origem_dado": "PLANILHA_ERP",
            },
            {
                "id": "33333333-0000-4000-8000-000000000002",
                "estabelecimento_id": "22222222-2222-4333-8444-555555555555",
                "cod_deposito": "IMPORT",
                "id_item_sku": "000999",
                "descricao_item": "Combustível Importado Ad Rem",
                "ncm": "27101259",
                "is_imovel": False,
                "tipo_item_sped": "00",
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "L",
                "quantidade": "200.0000000000",
                "custo_unitario_irpj": "5.0000000000",
                "custo_total_irpj": "1000.0000000000",
                "ajuste_vrl_avp": "0.0000000000",
                "cod_cta": "1.1.04.01.002",
                "ativo_contrato_concessionaria": False,
                "origem_dado": "DI_DUIMP",
            },
        ],
        "parcelas": [
            {
                "id": "44444444-0000-4000-8000-000000000001",
                "inventario_item_id": "33333333-0000-4000-8000-000000000001",
                "origem_aquisicao": "NACIONAL",
                "modalidade_aliquota": "AD_VALOREM",
                "tipo_fornecedor": "PJ",
                "cnpj_cpf_fornecedor": "01234567000188",
                "chave_doc": "41261000842602000277550040004033001047846354",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": "CUMULATIVO",
                "qtd_parcela": "100.0000000000",
                "custo_irpj_parcela": "10000.00",
                "status_elegibilidade": "ELEGIVEL",
            },
            {
                "id": "44444444-0000-4000-8000-000000000002",
                "inventario_item_id": "33333333-0000-4000-8000-000000000002",
                "origem_aquisicao": "IMPORTADO",
                "modalidade_aliquota": "AD_REM",
                "tipo_fornecedor": "EXTERIOR",
                "cnpj_cpf_fornecedor": None,
                "chave_doc": "00001234567890123456789012345678901234567890",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": "CUMULATIVO",
                "qtd_parcela": "200.0000000000",
                "custo_irpj_parcela": "1000.00",
                "status_elegibilidade": "ELEGIVEL",
            },
        ],
        "detalhesImportacao": [
            {
                "parcela_id": "44444444-0000-4000-8000-000000000002",
                "numero_di_duimp": "2600012345",
                "item_documento_importacao": "001",
                "data_importacao": "2026-08-15",
                "unidade_tributacao_imp": "L",
                "fator_conversao_unid": "1.0000",
                "quantidade_importada": "200.0000",
                "quantidade_saldo_elegivel": "200.0000",
                "valor_aduaneiro": "900.00",
                "pis_imp_efetivamente_pago": "20.00",
                "cofins_imp_paga_bruta": "80.00",
                "adicional_cofins_art8_p21_pago": "0.00",
            }
        ],
        "composicoes": [],
        "processos": [
            {
                "num_proc": "00012345620264047000",
                "ind_proc": "1",
                "transito_em_julgado": False,
                "desc_dec_jud": "Liminar sem trânsito em julgado",
            }
        ],
        "eventos": [],
        "agrupamentosF150": [
            {
                "estabelecimento_id": "22222222-2222-4333-8444-555555555555",
                "desc_est": "1",
                "modalidade_aliquota": "AD_VALOREM",
                "unidade_medida_grupo": "BRL",
                "cod_cta": "1.1.04.01.001",
                "cst_pis": "50",
                "aliq_pis": "1.6500",
                "cst_cofins": "50",
                "aliq_cofins": "7.6000",
                "vl_tot_est": "10000.00",
                "est_imp": "0.00",
                "vl_bc_est": "10000.00",
                "vl_bc_men_est": "833.33",
                "vl_cred_pis": "13.75",
                "vl_cred_cofins": "63.33",
                "credito_legal_apurado": "925.000000000000",
                "credito_escriturado": "924.96",
                "diferenca_arredondamento": "0.04",
            }
        ],
        "memorias": [
            {
                "parcela_id": "44444444-0000-4000-8000-000000000001",
                "sku": "000123",
                "unidade": "BRL",
                "v_tot": "10000.000000000000",
                "est_imp": "0.000000000000",
                "v_elegivel": "10000.000000000000",
                "pis_mensal": "13.750000000000",
                "cofins_mensal": "63.333333333333",
                "cbs_total_legal": "925.000000000000",
                "cbs_contingente_judicial": "50.000000000000",
                "status_elegibilidade": "ELEGIVEL",
                "motivo_detalhado": "ELEGIVEL_INTEGRAL_9_25",
                "regra_id": "CBS_EST_001",
                "content_hash_sha256": "a" * 64,
            }
        ],
        "cronograma12x": [
            {
                "numero_parcela": i,
                "competencia": f"{((i + 2 - 1) % 12) + 1:02d}2027" if i <= 10 else f"{i - 10:02d}2028",
                "valor_parcela": "85.42",
                "valor_utilizado": "0.00",
                "valor_estornado": "0.00",
                "saldo_disponivel_acumulado": "0.00",
                "status_parcela": "NAO_APROPRIADO",
            }
            for i in range(1, 13)
        ],
        "movimentacoes": [],
        "auditoriaLog": [],
        "regrasAplicadas": [{"regra_id": "CBS_EST_001"}],
        "validacoesExecutadas": {"totalF150": 1},
        "relatorioHtml": "<html><body><h1>Relatório Executivo</h1></body></html>",
        "trilhaOverrides": [
            {
                "timestamp": "2027-02-10T10:00:00Z",
                "sku": "000123",
                "campo": "regime_entrada_pis_cofins",
                "antes": "NAO_CUMULATIVO",
                "depois": "CUMULATIVO",
                "justificativa": "Conferência documental NF-e de aquisição.",
                "responsavel": "Contador Teste CRC-PR",
            }
        ],
        "spedTxt": (
            "|F010|04123456000190|\r\n"
            "|F150|18|10000,00|0,00|10000,00|833,33|50|1,6500|13,75|50|7,6000|63,33|1|1.1.04.01.001|\r\n"
            "|0500|31122026|01|A|5|1.1.04.01.001|CREDITO PRESUMIDO CBS ESTOQUE|\r\n"
        ),
        "espelho1980": {
            "natBcCred": "18",
            "vlPis": "13.75",
            "vlCofins": "63.33",
            "vlCredCbs": "77.08",
            "vlCredCbsEstoque": "924.96",
            "linhaEspelho": "|1980|18|13,75|63,33|77,08|924,96|",
        },
        "conciliacaoSped": {
            "conciliacaoId": "44444444-4444-4444-8444-444444444444",
            "executadoEm": "2027-01-15T12:00:00Z",
            "responsavel": "Contador Responsável",
            "ecd": {
                "disponivel": True,
                "totalEcdEstoque": "10500.00",
                "totalLoteComCodCta": "10000.00",
                "totalLoteSemCodCta": "0.00",
                "diferencaTotal": "500.00",
                "qtdContasAnalisadas": 1,
                "qtdContasDivergentes": 1,
                "itensSemCodCtaPercentual": "0.00",
                "contas": [
                    {
                        "codCta": "1.1.04.01.001",
                        "ctaNome": "=SUM(1,1) Estoque Mercadorias",
                        "status": "DIVERGENCIA_CONTA",
                        "indDcFin": "D",
                        "saldoEcdI155": "10500.00",
                        "saldoLoteErp": "10000.00",
                        "diferencaValor": "500.00",
                        "diferencaPercentual": "4.76",
                        "qtdItensSemCodCta": 0,
                        "acaoRecomendada": "Conciliar diferenca ECD x ERP",
                    }
                ],
            },
            "blocoH": {
                "disponivel": True,
                "itens": [
                    {
                        "codItem": "000123",
                        "descricao": "+CMD|Item Divergente Bloco H",
                        "status": "DIVERGENCIA_QUANTIDADE",
                        "qtdErp": "100.000000",
                        "qtdBlocoH": "95.000000",
                        "diferencaQtd": "-5.000000",
                        "vlErp": "10000.00",
                        "vlBlocoH": "9500.00",
                        "diferencaValor": "-500.00",
                        "indPropErp": "0",
                        "indPropBlocoH": "0",
                        "codCtaBlocoH": "1.1.04.01.001",
                        "ncmErp": "01022110",
                        "ncmBlocoH": "01022110",
                        "acaoRecomendada": "Ajustar quantidade H010",
                    }
                ],
            },
            "antiDuploCredito": {
                "disponivel": True,
                "itens": [
                    {
                        "parcelaId": "22222222-2222-4222-8222-222222222221",
                        "codItem": "000123",
                        "descricao": "Produto Nacional",
                        "chaveDocNfe": "41261000842602000277550040004033001047846354",
                        "cstPisEncontrado": "50",
                        "cstCofinsEncontrado": "50",
                        "vlPisCreditadoAnterior": "165.00",
                        "vlCofinsCreditadoAnterior": "760.00",
                        "vlSaldoCbsLote": "925.00",
                        "tipoRisco": "DUPLO_CREDITO_DIRECTO",
                        "bloqueioRecomendado": True,
                        "justificativa": "C170 com CST 50 na entrada",
                    }
                ],
            },
            "blocoK": {
                "disponivel": True,
                "qtdSugestoesValidas": 1,
                "qtdDescartadasNaoMpEmbalagem": 0,
                "sugestoes": [],
            },
            "radarPuc": {
                "disponivel": True,
                "fundamentoLegal": "IN RFB nº 2.355/2026 (arts. 56-A a 56-F)",
                "saldoPisRemanescente1100": "1500.00",
                "saldoCofinsRemanescente1500": "4500.00",
                "saldoTotalGrupo100": "2000.00",
                "saldoTotalGrupo200_300": "4000.00",
                "previas1950": [
                    {
                        "registro": "1950",
                        "indOri": "01",
                        "tributo": "PIS",
                        "perApuCred": "122026",
                        "codCred": "101",
                        "vlCredOrig": "1500.00",
                        "vlCredDisp": "1500.00",
                        "grupoNatureza": "GRUPO_100_TRIBUTADO_NAO_DESONERADO",
                    }
                ],
                "previas1959": [],
                "avisosPreventivos": ["IN RFB 2.355/2026: verificar PUC 1950/1959"],
            },
            "aplicacoes": {
                "bloqueiosAntiDuploCreditoAplicados": 0,
                "parcelasEnriquecidasBlocoH": 0,
                "composicoesBlocoKAplicadas": 0,
                "reapuracaoExecutada": False,
            },
        },
    }


def test_geracao_dossie_zip_parquet_xlsx_hashes_e_sped(tmp_path: Path) -> None:
    zip_dest = tmp_path / "dossie_teste.zip"
    payload = _payload_dossie_completo(zip_dest)

    res = gerar_dossie_zip_estoque_cbs(payload)
    assert res["ok"] is True
    assert zip_dest.exists()

    arquivos_esperados = {
        "00_MANIFESTO/manifesto.json",
        "00_MANIFESTO/versao_motor.json",
        "00_MANIFESTO/hashes_sha256.txt",
        "01_RELATORIO_EXECUTIVO/relatorio_executivo.html",
        "01_RELATORIO_EXECUTIVO/resumo_creditos.xlsx",
        "01_RELATORIO_EXECUTIVO/cronograma_apropriacao.xlsx",
        "02_INVENTARIO/inventario_original.parquet",
        "02_INVENTARIO/inventario_conciliado.xlsx",
        "02_INVENTARIO/conciliacao_contabil.xlsx",
        "02_INVENTARIO/divergencias_inventario.xlsx",
        "03_MEMORIA_CALCULO/memoria_individualizada.parquet",
        "03_MEMORIA_CALCULO/memoria_individualizada.xlsx",
        "03_MEMORIA_CALCULO/calculo_por_produto.xlsx",
        "03_MEMORIA_CALCULO/demonstrativo_mercado_interno.xlsx",
        "03_MEMORIA_CALCULO/demonstrativo_importacoes.xlsx",
        "03_MEMORIA_CALCULO/demonstrativo_industrial.xlsx",
        "03_MEMORIA_CALCULO/demonstrativo_arredondamentos.xlsx",
        "04_EXCLUSOES_E_PENDENCIAS/exclusoes_legais.xlsx",
        "04_EXCLUSOES_E_PENDENCIAS/creditos_parciais.xlsx",
        "04_EXCLUSOES_E_PENDENCIAS/pendencias_documentais.xlsx",
        "04_EXCLUSOES_E_PENDENCIAS/creditos_contingentes_processos.xlsx",
        "06_ESCRITURACAO/integracao_f150_f159.txt",
        "06_ESCRITURACAO/espelho_1980_conferencia.xlsx",
        "07_GESTAO_CREDITO/controle_12_parcelas.xlsx",
        "07_GESTAO_CREDITO/controle_estornos.xlsx",
        "07_GESTAO_CREDITO/saldo_credito.xlsx",
        "08_AUDITORIA/regras_aplicadas.json",
        "08_AUDITORIA/validacoes_executadas.json",
        "08_AUDITORIA/trilha_aprovacao_fiscal.json",
        "08_AUDITORIA/trilha_overrides_saneamento.json",
        "08_AUDITORIA/radar_puc_1950_1959.json",
    }

    with zipfile.ZipFile(zip_dest, "r") as zf:
        nomes = set(zf.namelist())
        faltantes = arquivos_esperados - nomes
        assert not faltantes, f"Arquivos ausentes no ZIP: {faltantes}"

        # 1. Conferência rigorosa de SHA-256 para TODOS os arquivos listados em hashes_sha256.txt
        hashes_raw = zf.read("00_MANIFESTO/hashes_sha256.txt").decode("utf-8").strip().splitlines()
        assert len(hashes_raw) == len(nomes) - 1
        for linha in hashes_raw:
            digest_esperado, rel_path = linha.split("  ", 1)
            digest_real = hashlib.sha256(zf.read(rel_path)).hexdigest()
            assert digest_real == digest_esperado, f"SHA-256 divergente para {rel_path}"

        manifesto = json.loads(zf.read("00_MANIFESTO/manifesto.json").decode("utf-8"))
        assert "5 anos" in manifesto["politica_guarda"]
        assert manifesto["cnpj_matriz"] == "04123456000190"

        # 2. Leitura real de inventario_original.parquet via Polars e PyArrow preservando zeros/decimais
        inv_pq_bytes = zf.read("02_INVENTARIO/inventario_original.parquet")
        df_inv = pl.read_parquet(io.BytesIO(inv_pq_bytes))
        assert df_inv.height == 2
        assert df_inv["ncm"].to_list()[0] == "01022110"
        assert df_inv["id_item_sku"].to_list()[0] == "000123"
        assert df_inv["tipo_item_sped"].to_list()[0] == "00"
        assert df_inv["custo_total_irpj"].to_list()[0] == Decimal("10000.0000000000")

        tabela_arrow_inv = pq.read_table(io.BytesIO(inv_pq_bytes))
        assert tabela_arrow_inv.schema.field("ncm").type == "string" or str(tabela_arrow_inv.schema.field("ncm").type) in ("string", "large_string")

        # 3. Leitura real de memoria_individualizada.parquet preservando chave 44d e Decimal(38,12)
        mem_pq_bytes = zf.read("03_MEMORIA_CALCULO/memoria_individualizada.parquet")
        df_mem = pl.read_parquet(io.BytesIO(mem_pq_bytes))
        assert df_mem.height == 1
        assert df_mem["chave_doc"].to_list()[0] == "41261000842602000277550040004033001047846354"
        assert df_mem["cnpj_cpf_fornecedor"].to_list()[0] == "01234567000188"
        assert df_mem["ncm"].to_list()[0] == "01022110"
        assert df_mem["cbs_total_legal"].to_list()[0] == Decimal("925.000000000000")

        # 4. Verifica ausência absoluta de |1980| no TXT ISO-8859-1 e uso de CRLF
        txt_bytes = zf.read("06_ESCRITURACAO/integracao_f150_f159.txt")
        assert b"\r\n" in txt_bytes
        txt_str = txt_bytes.decode("iso-8859-1")
        assert "|1980|" not in txt_str
        assert "|F150|18|" in txt_str

        # 5. Verifica que NCM '01022110', SKU '000123' e chave 44d em memoria_individualizada.xlsx
        # foram gravados como strings sem notação científica
        xlsx_bytes = zf.read("03_MEMORIA_CALCULO/memoria_individualizada.xlsx")
        with zipfile.ZipFile(io.BytesIO(xlsx_bytes), "r") as xzf:
            ss_xml = ET.fromstring(xzf.read("xl/sharedStrings.xml"))
            strings = [
                "".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                for si in ss_xml.findall("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si")
            ]
            assert "01022110" in strings
            assert "000123" in strings
            assert "41261000842602000277550040004033001047846354" in strings
            assert "01234567000188" in strings

        # 6. Verifica calculo_por_produto.xlsx (zeros à esquerda + proteção anti-Formula Injection) e trilha_overrides_saneamento.json
        prod_xlsx = zf.read("03_MEMORIA_CALCULO/calculo_por_produto.xlsx")
        with zipfile.ZipFile(io.BytesIO(prod_xlsx), "r") as pxzf:
            pss_xml = ET.fromstring(pxzf.read("xl/sharedStrings.xml"))
            pstrings = [
                "".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                for si in pss_xml.findall("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si")
            ]
            assert "01022110" in pstrings
            assert "000123" in pstrings
            assert "'=CMD|Produto Nacional NCM Zero à Esquerda" in pstrings

        trilha_json = json.loads(zf.read("08_AUDITORIA/trilha_overrides_saneamento.json").decode("utf-8"))
        assert trilha_json["total_overrides"] == 1
        assert trilha_json["trilha_overrides"][0]["sku"] == "000123"

        # 7. Verifica artefatos E7B: conciliacao_contabil.xlsx, divergencias_inventario.xlsx e radar_puc_1950_1959.json
        conc_xlsx = zf.read("02_INVENTARIO/conciliacao_contabil.xlsx")
        with zipfile.ZipFile(io.BytesIO(conc_xlsx), "r") as cxzf:
            css_xml = ET.fromstring(cxzf.read("xl/sharedStrings.xml"))
            cstrings = [
                "".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                for si in css_xml.findall("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si")
            ]
            assert "1.1.04.01.001" in cstrings
            assert "'=SUM(1,1) Estoque Mercadorias" in cstrings

        div_xlsx = zf.read("02_INVENTARIO/divergencias_inventario.xlsx")
        with zipfile.ZipFile(io.BytesIO(div_xlsx), "r") as dxzf:
            dss_xml = ET.fromstring(dxzf.read("xl/sharedStrings.xml"))
            dstrings = [
                "".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
                for si in dss_xml.findall("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si")
            ]
            assert "000123" in dstrings
            assert "'+CMD|Item Divergente Bloco H" in dstrings
            assert "41261000842602000277550040004033001047846354" in dstrings

        radar_json = json.loads(zf.read("08_AUDITORIA/radar_puc_1950_1959.json").decode("utf-8"))
        assert radar_json["disponivel"] is True
        assert radar_json["saldo_pis_remanescente_1100"] == "1500.00"
        assert radar_json["saldo_cofins_remanescente_1500"] == "4500.00"
        assert radar_json["previas_1950"][0]["codCred"] == "101"


def test_rejeita_txt_com_registro_1980(tmp_path: Path) -> None:
    payload = _payload_dossie_completo(tmp_path / "invalido.zip")
    payload["spedTxt"] += "|1980|18|13,75|63,33|77,08|924,96|\r\n"
    with pytest.raises(ValueError, match="VIOLACAO_SPED_1980"):
        gerar_dossie_zip_estoque_cbs(payload)


def test_empacota_opcional_efd_enriquecida_modo_b_e_rejeita_1980(tmp_path: Path) -> None:
    zip_dest = tmp_path / "dossie_modo_b.zip"
    payload = _payload_dossie_completo(zip_dest)
    payload["efdEnriquecidaTxt"] = (
        "|0000|006|0|||01022027|28022027|EMPRESA TESTE|04123456000190|PR|4106902||00|0|\r\n"
        "|0001|0|\r\n"
        "|0500|31122026|01|A|5|1.1.04.01.001|CREDITO PRESUMIDO CBS ESTOQUE ABERTURA|||\r\n"
        "|0990|4|\r\n"
        "|F001|0|\r\n"
        "|F010|04123456000190|\r\n"
        "|F150|18|10000,00|0,00|10000,00|833,33|50|1,6500|13,75|50|7,6000|63,33|1|1.1.04.01.001|\r\n"
        "|F990|4|\r\n"
        "|9001|0|\r\n"
        "|9990|2|\r\n"
        "|9999|10|\r\n"
    )

    res = gerar_dossie_zip_estoque_cbs(payload)
    assert res["ok"] is True

    with zipfile.ZipFile(zip_dest, "r") as zf:
        assert "06_ESCRITURACAO/efd_enriquecida.txt" in zf.namelist()
        enr_bytes = zf.read("06_ESCRITURACAO/efd_enriquecida.txt")
        assert b"\r\n" in enr_bytes
        enr_txt = enr_bytes.decode("iso-8859-1")
        assert "|1980|" not in enr_txt
        assert "|F150|18|" in enr_txt

        hashes_raw = zf.read("00_MANIFESTO/hashes_sha256.txt").decode("utf-8").splitlines()
        mapa_hashes = {line.split("  ", 1)[1]: line.split("  ", 1)[0] for line in hashes_raw}
        assert "06_ESCRITURACAO/efd_enriquecida.txt" in mapa_hashes
        assert hashlib.sha256(enr_bytes).hexdigest() == mapa_hashes["06_ESCRITURACAO/efd_enriquecida.txt"]

    payload_invalido = _payload_dossie_completo(tmp_path / "dossie_modo_b_invalido.zip")
    payload_invalido["efdEnriquecidaTxt"] = (
        "|0000|006|0|||01022027|28022027|EMPRESA TESTE|04123456000190|PR|4106902||00|0|\r\n"
        "|1980|18|13,75|63,33|77,08|924,96|\r\n"
        "|9999|2|\r\n"
    )
    with pytest.raises(ValueError, match="VIOLACAO_SPED_1980"):
        gerar_dossie_zip_estoque_cbs(payload_invalido)
