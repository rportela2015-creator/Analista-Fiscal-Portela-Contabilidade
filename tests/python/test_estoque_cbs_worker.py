import base64
import io
import sys
import zipfile
from pathlib import Path

import pytest
import xlsxwriter

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import estoque_cbs_worker as worker


def _zip_bytes_para_b64(arquivos: dict[str, str | bytes]) -> str:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for nome, conteudo in arquivos.items():
            zf.writestr(nome, conteudo)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_xlsx_esparsas_tipos_ooxml_datas_e_zeros_a_esquerda():
    shared_strings = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">
  <si><t>id_item_sku</t></si>
  <si><r><t>Parafuso </t></r><r><t>Especial</t></r></si>
  <si><t>IMP-001</t></si>
  <si><t>26/0001234-5</t></si>
</sst>"""

    styles = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>
  </numFmts>
  <cellXfs count="3">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
    <xf numFmtId="164"/>
  </cellXfs>
</styleSheet>"""

    workbook = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Resumo_Gabarito" sheetId="1" r:id="rId1"/>
    <sheet name="Entrada_Estoque" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>"""

    rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>"""

    sheet_resumo = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Indicador</t></is></c><c r="B1" t="inlineStr"><is><t>Valor</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>Total Credito</t></is></c><c r="B2"><v>9999.99</v></c></row>
  </sheetData>
</worksheet>"""

    # Linha 2: esparsa (pula colunas entre F e AG), inclui sharedStrings rich text, inlineStr, bool, formula str, data serial, .0 e notação científica
    sheet_dados = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="inlineStr"><is><t>descricao_item</t></is></c>
      <c r="C1" t="inlineStr"><is><t>ncm</t></is></c>
      <c r="D1" t="inlineStr"><is><t>tipo_item_sped</t></is></c>
      <c r="E1" t="inlineStr"><is><t>doc_fiscal_idoneo</t></is></c>
      <c r="F1" t="inlineStr"><is><t>custo_total_irpj</t></is></c>
      <c r="G1" t="inlineStr"><is><t>cnpj_estabelecimento</t></is></c>
      <c r="H1" t="inlineStr"><is><t>dt_emissao</t></is></c>
      <c r="I1" t="inlineStr"><is><t>data_importacao</t></is></c>
      <c r="J1" t="inlineStr"><is><t>chave_doc</t></is></c>
      <c r="AA1" t="inlineStr"><is><t>numero_di_duimp</t></is></c>
      <c r="AG1" t="inlineStr"><is><t>adicional_cofins_art8_p21_pago</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>2</v></c>
      <c r="B2" t="s"><v>1</v></c>
      <c r="C2"><v>7011000.0</v></c>
      <c r="D2"><v>0.0</v></c>
      <c r="E2" t="b"><v>1</v></c>
      <c r="F2" t="str"><f>"5600.00"</f><v>5600.00</v></c>
      <c r="G2"><v>8.0815574000157E+13</v></c>
      <c r="H2" s="1"><v>45915</v></c>
      <c r="I2"><v>45916</v></c>
      <c r="AA2" t="s"><v>3</v></c>
      <c r="AG2"><v>30.50</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><r><t>SKU-</t></r><r><t>007</t></r></is></c>
      <c r="B3" t="inlineStr"><is><t>Material Uso</t></is></c>
      <c r="C3"><v>25232910.0</v></c>
      <c r="D3"><v>7</v></c>
      <c r="E3" t="b"><v>0</v></c>
      <c r="F3"><v>1234.56</v></c>
      <c r="H3" s="2"><v>45915</v></c>
    </row>
  </sheetData>
</worksheet>"""

    b64 = _zip_bytes_para_b64(
        {
            "xl/sharedStrings.xml": shared_strings,
            "xl/styles.xml": styles,
            "xl/workbook.xml": workbook,
            "xl/_rels/workbook.xml.rels": rels,
            "xl/worksheets/sheet1.xml": sheet_resumo,
            "xl/worksheets/sheet2.xml": sheet_dados,
        }
    )

    res = worker._parse_xlsx_base64_como_strings(b64)
    assert res["ok"] is True
    assert res["abaSelecionada"] == "Entrada_Estoque"
    assert res["abasDisponiveis"] == ["Resumo_Gabarito", "Entrada_Estoque"]
    assert res["totalLinhas"] == 2

    l0 = res["linhas"][0]
    assert l0["id_item_sku"] == "IMP-001"
    assert l0["descricao_item"] == "Parafuso Especial"
    assert l0["ncm"] == "07011000"
    assert l0["tipo_item_sped"] == "00"
    assert l0["doc_fiscal_idoneo"] == "true"
    assert l0["custo_total_irpj"] == "5600.00"
    assert l0["cnpj_estabelecimento"] == "80815574000157"
    assert l0["dt_emissao"] == "2025-09-15"
    assert l0["data_importacao"] == "2025-09-16"
    assert l0["chave_doc"] == ""
    assert l0["numero_di_duimp"] == "26/0001234-5"
    assert l0["adicional_cofins_art8_p21_pago"] == "30.50"

    l1 = res["linhas"][1]
    assert l1["id_item_sku"] == "SKU-007"
    assert l1["ncm"] == "25232910"
    assert l1["tipo_item_sped"] == "07"
    assert l1["doc_fiscal_idoneo"] == "false"
    assert l1["dt_emissao"] == "2025-09-15"


def test_xlsx_multiaba_xlsxwriter_com_resumo_antes_dos_dados(tmp_path):
    arquivo = tmp_path / "multiaba.xlsx"
    wb = xlsxwriter.Workbook(str(arquivo))
    fmt_data = wb.add_format({"num_format": "dd/mm/yyyy"})
    fmt_moeda = wb.add_format({"num_format": "R$ #,##0.00"})

    ws_resumo = wb.add_worksheet("Resumo_Gabarito")
    ws_resumo.write_row(0, 0, ["Campo", "Total"])
    ws_resumo.write_row(1, 0, ["Esperado", 100])

    ws_inv = wb.add_worksheet("Entrada_30_Itens")
    headers = ["id_item_sku", "descricao_item", "ncm", "tipo_item_sped", "quantidade", "custo_total_irpj", "dt_emissao"]
    ws_inv.write_row(0, 0, headers)
    ws_inv.write(1, 0, "SKU-X1")
    ws_inv.write(1, 1, "Produto Teste")
    ws_inv.write_number(1, 2, 84821010)
    ws_inv.write_number(1, 3, 8)
    ws_inv.write_number(1, 4, 10)
    ws_inv.write_number(1, 5, 5600.5, fmt_moeda)
    ws_inv.write_number(1, 6, 45915, fmt_data)
    wb.close()

    b64 = base64.b64encode(arquivo.read_bytes()).decode("ascii")
    res = worker._parse_xlsx_base64_como_strings(b64)
    assert res["abaSelecionada"] == "Entrada_30_Itens"
    assert res["totalLinhas"] == 1
    row = res["linhas"][0]
    assert row["ncm"] == "84821010"
    assert row["tipo_item_sped"] == "08"
    assert row["custo_total_irpj"] == "5600.5"
    assert row["dt_emissao"] == "2025-09-15"


def test_xlsx_bloqueia_zip_bomb(monkeypatch):
    monkeypatch.setattr(worker, "_MAX_XLSX_ENTRY_BYTES", 200)
    monkeypatch.setattr(worker, "_MAX_XLSX_TOTAL_BYTES", 300)

    payload_grande = "A" * 500
    b64 = _zip_bytes_para_b64(
        {
            "xl/worksheets/sheet1.xml": (
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f"<sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>{payload_grande}</t></is></c></row></sheetData>"
                "</worksheet>"
            )
        }
    )

    with pytest.raises(ValueError, match="ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO"):
        worker._parse_xlsx_base64_como_strings(b64)


def test_xlsx_bloqueia_zip_bomb_com_header_falsificado_e_path_traversal(monkeypatch):
    # Testa _read_zip_member_safe diretamente ignorando header falso
    payload_grande = "B" * 500
    b64 = _zip_bytes_para_b64(
        {
            "xl/worksheets/sheet1.xml": (
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f"<sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>{payload_grande}</t></is></c></row></sheetData>"
                "</worksheet>"
            )
        }
    )
    raw = base64.b64decode(b64.encode("ascii"))
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        with pytest.raises(ValueError, match="ARQUIVO_XLSX_EXCEDE_LIMITE_DESCOMPRESSAO"):
            worker._read_zip_member_safe(zf, "xl/worksheets/sheet1.xml", 120, 120)

    # Path traversal e TargetMode="External" em workbook.xml.rels devem ser rejeitados
    assert worker._normalizar_target_worksheet("../../etc/passwd") == ""
    assert worker._normalizar_target_worksheet("..\\styles.xml") == ""
    assert worker._normalizar_target_worksheet("/xl/workbook.xml") == ""
    assert worker._normalizar_target_worksheet("worksheets/sheet1.xml") == "xl/worksheets/sheet1.xml"

    wb_ext = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Externa" sheetId="1" r:id="rId1"/>
    <sheet name="Valida" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>"""
    rels_ext = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="https://evil.example/sheet.xml" TargetMode="External"/>
  <Relationship Id="rId2" Target="worksheets/sheet1.xml"/>
</Relationships>"""
    b64_ext = _zip_bytes_para_b64(
        {
            "xl/workbook.xml": wb_ext,
            "xl/_rels/workbook.xml.rels": rels_ext,
            "xl/worksheets/sheet1.xml": (
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>id_item_sku</t></is></c></row></sheetData>'
                '</worksheet>'
            ),
        }
    )
    res_ext = worker._parse_xlsx_base64_como_strings(b64_ext)
    assert res_ext["abaSelecionada"] == "Valida"
    assert res_ext["abasDisponiveis"] == ["Valida"]
