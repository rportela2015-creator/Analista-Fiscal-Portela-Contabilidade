import json
import sys
import uuid
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from estoque_cbs_motor import calcular_credito_estoque_cbs

FIXTURE_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "estoque-cbs-30-itens-15-casos.json"


def _montar_payload_fixture(regularizar_pendentes: bool = False) -> tuple[dict, dict]:
    fixture = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    estab_id = str(uuid.uuid4())
    itens_in = []
    parcelas_in = []
    detalhes_imp_in = []
    chaves_reg = fixture["chavesRegularizacaoPosSaneamento"]

    for row in fixture["itens"]:
        item_id = str(uuid.uuid4())
        parc_id = str(uuid.uuid4())
        sku = row["id_item_sku"]

        itens_in.append(
            {
                "id": item_id,
                "estabelecimento_id": estab_id,
                "cod_deposito": "PRINCIPAL",
                "id_item_sku": sku,
                "descricao_item": row["descricao_item"],
                "ncm": row["ncm"],
                "is_imovel": False,
                "tipo_item_sped": row["tipo_item_sped"],
                "ind_prop": row["ind_prop"],
                "condicao_estado_bem": row["condicao_estado_bem"],
                "unidade_medida": row["unidade_medida"],
                "quantidade": row["quantidade"],
                "custo_unitario_irpj": row["custo_unitario_irpj"],
                "custo_total_irpj": row["custo_total_irpj"],
                "cod_cta": row["cod_cta"],
            }
        )

        chave_doc = row["chave_doc"]
        doc_idoneo = bool(row["doc_fiscal_idoneo"])
        meta = {}

        if sku == "PD-002" and not regularizar_pendentes:
            meta["chave_dv_invalido"] = True
        if regularizar_pendentes and sku in chaves_reg:
            chave_doc = chaves_reg[sku]
            doc_idoneo = True
            meta = {}

        parcelas_in.append(
            {
                "id": parc_id,
                "inventario_item_id": item_id,
                "origem_aquisicao": row["origem_aquisicao"],
                "modalidade_aliquota": row["modalidade_aliquota"],
                "tipo_fornecedor": row["tipo_fornecedor"],
                "cnpj_cpf_fornecedor": row["cnpj_cpf_fornecedor"] or None,
                "chave_doc": chave_doc or None,
                "dt_emissao": row["dt_emissao"],
                "dt_entrada": row["dt_entrada"],
                "status_sefaz": row["status_sefaz"],
                "doc_fiscal_idoneo": doc_idoneo,
                "regime_entrada_pis_cofins": row["regime_entrada_pis_cofins"],
                "apropriou_cred_2024_2026": row["regime_entrada_pis_cofins"] == "TRIBUTADO_INTEGRAL_NC",
                "pct_elegivel_abertura": row["pct_elegivel_abertura"],
                "qtd_parcela": row["quantidade"],
                "custo_irpj_parcela": row["custo_total_irpj"],
                "desc_est_codigo": row["desc_est_codigo"] or None,
                "cst_pis": "50",
                "cst_cofins": "50",
                "metadata_json": meta or None,
            }
        )

        if row["origem_aquisicao"] == "IMPORTADO" and row.get("numero_di_duimp"):
            detalhes_imp_in.append(
                {
                    "parcela_id": parc_id,
                    "numero_di_duimp": row["numero_di_duimp"],
                    "data_importacao": row["data_importacao"],
                    "unidade_tributacao_imp": row["unidade_tributacao_imp"],
                    "fator_conversao_unid": row["fator_conversao_unid"],
                    "quantidade_importada": row["quantidade_importada"],
                    "quantidade_saldo_elegivel": row["quantidade_saldo_elegivel"],
                    "valor_aduaneiro": row["valor_aduaneiro"],
                    "pis_imp_efetivamente_pago": row["pis_imp_efetivamente_pago"],
                    "cofins_imp_paga_bruta": row["cofins_imp_paga_bruta"],
                    "adicional_cofins_art8_p21_pago": row["adicional_cofins_art8_p21_pago"],
                    "aliq_pis_imp": row["aliq_pis_imp"],
                    "aliq_cofins_imp_cheia": row["aliq_cofins_imp_cheia"],
                }
            )

    payload = {
        "lote": fixture["lote"],
        "estabelecimentos": [{"id": estab_id, "cnpj_estabelecimento": fixture["lote"]["cnpj_matriz"], "is_matriz": True}],
        "itens": itens_in,
        "parcelas": parcelas_in,
        "detalhes_importacao": detalhes_imp_in,
    }
    return payload, fixture


def test_i2_matriz_30_produtos_15_casos_e_8_f150_exatos():
    payload, fixture = _montar_payload_fixture(regularizar_pendentes=False)
    gab = fixture["gabarito"]

    res = calcular_credito_estoque_cbs(payload)
    assert res["ok"] is True
    assert len(res["memorias"]) == 30

    mem_por_sku = {m["sku"]: m for m in res["memorias"]}
    contagens = {"ELEGIVEL": 0, "ELEGIVEL_PARCIAL": 0, "INELEGIVEL": 0, "PENDENTE_ANALISE": 0}
    soma_irpj = Decimal("0")
    soma_base = Decimal("0")
    soma_est_imp = Decimal("0")

    for row in fixture["itens"]:
        sku = row["id_item_sku"]
        esp = row["esperado"]
        mem = mem_por_sku[sku]
        assert mem["status_elegibilidade"] == esp["status"], f"{sku}: status {mem['status_elegibilidade']} != {esp['status']}"
        assert mem["motivo_detalhado"] == esp["motivo"], f"{sku}: motivo {mem['motivo_detalhado']} != {esp['motivo']}"
        assert Decimal(mem["v_tot"]) == Decimal(esp["v_tot"]), f"{sku}: v_tot"
        assert Decimal(mem["est_imp"]) == Decimal(esp["est_imp"]), f"{sku}: est_imp"
        assert Decimal(mem["v_elegivel"]) == Decimal(esp["v_elegivel"]), f"{sku}: v_elegivel"
        assert Decimal(mem["cbs_total_legal"]) == Decimal(esp["cbs_total_legal"]), f"{sku}: cbs_total_legal"
        contagens[mem["status_elegibilidade"]] += 1
        soma_irpj += Decimal(mem["v_tot"])
        soma_base += Decimal(mem["v_elegivel"])
        soma_est_imp += Decimal(mem["est_imp"])

    assert contagens == gab["contagens"]
    assert soma_irpj == Decimal(gab["estoqueTotalIrpj"])
    assert soma_base == Decimal(gab["baseElegivelTotal"])
    assert soma_est_imp == Decimal(gab["exclusoesEPendentes"])

    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal(gab["cbsLegalTotal"])
    assert (Decimal(res["resumo"]["credito_legal_total"]) / Decimal("12")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal(gab["parcela12Legal"])
    assert res["resumo"]["credito_potencial_pendente"] == gab["creditoPotencialPendente"]
    assert res["resumo"]["credito_escriturado_total"] == gab["espelho1980"]["vl_cred_cbs_estoque"]
    assert res["resumo"]["diferenca_arredondamento"] == gab["diferencaArredondamento"]

    # 8 agrupamentos F150 emitidos (grupos zerados omitidos)
    assert len(res["agrupamentos_f150"]) == gab["totalAgrupamentosF150"]
    for agr in res["agrupamentos_f150"]:
        assert Decimal(agr["vl_bc_est"]) > Decimal("0")

    # Validação exata do grupo IMPORTADO DESC_EST = 2 (Obs. 4 NT 013/2026)
    g_imp = [a for a in res["agrupamentos_f150"] if a["desc_est"] == "2"]
    assert len(g_imp) == 1
    esp_imp = gab["grupoImportadoDescEst2"]
    for k, v in esp_imp.items():
        assert g_imp[0][k] == v, f"DESC_EST=2 campo {k}: {g_imp[0][k]} != {v}"
    assert Decimal(g_imp[0]["aliq_pis"]) == Decimal("1.6800")
    assert Decimal(g_imp[0]["aliq_cofins"]) == Decimal("7.7200")
    # Fechamento matematico exato: VL_BC_MEN_EST * ALIQ / 100 == VL_CRED (NT 013/2026)
    vl_bc_men_imp = Decimal(g_imp[0]["vl_bc_men_est"])
    assert (vl_bc_men_imp * Decimal(g_imp[0]["aliq_pis"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal("28.00")
    assert (vl_bc_men_imp * Decimal(g_imp[0]["aliq_cofins"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal("128.67")

    # Espelho 1980
    assert res["espelho_1980"] == gab["espelho1980"]


def test_i2_pos_saneamento_pd001_pd002_fecha_10205():
    payload, fixture = _montar_payload_fixture(regularizar_pendentes=True)
    esp = fixture["gabarito"]["posSaneamento"]

    res = calcular_credito_estoque_cbs(payload)
    pendentes = [m for m in res["memorias"] if m["status_elegibilidade"] == "PENDENTE_ANALISE"]
    assert len(pendentes) == esp["pendentes"]

    soma_base = sum(Decimal(m["v_elegivel"]) for m in res["memorias"])
    assert soma_base == Decimal(esp["baseElegivelTotal"])
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal(esp["cbsLegalTotal"])
    assert (Decimal(res["resumo"]["credito_legal_total"]) / Decimal("12")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal(esp["parcela12Legal"])
    assert res["resumo"]["credito_potencial_pendente"] == esp["creditoPotencialPendente"]
    assert len(res["agrupamentos_f150"]) == 8
    assert Decimal(res["espelho_1980"]["vl_cred_cbs_estoque"]) >= Decimal("10205.00")
