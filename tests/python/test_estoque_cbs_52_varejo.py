"""
Suíte QA Canônica — Matriz Expandida de 52 Produtos de Varejo (Aba 7 — Estoque CBS).

Cobre:
1. Legislação vigente (COD_INC_TRIB = 3, sem F159 para Bebidas Frias Lei 13.097/2015),
   alíquotas efetivas exatas em DESC_EST = 2 (1,6800% / 7,7200%), isolamento de alíquotas
   importadas distintas, Espelho 1980 e saneamento dos pendentes.
2. Cenário com processo judicial transitado em julgado (F159) cobrindo Bebidas Frias
   (22011000, 22021000, 22029900, 22030000), 3 pendentes (R$ 1.221,00) e pós-saneamento.
3. Cenário COD_INC_TRIB = 1 (Lucro Real 100% NC): ST_MONOFASICO art. 605, II e importados
   não cumulativos/mistos permanecem elegíveis enquanto CUMULATIVO é glosado.
4. Cenário SIMPLES_HIBRIDO_REGULAR (ADI RFB nº 10/2026): elegibilidade com CBS_EST_010
   preservando integralmente as travas e glosas dos arts. 605 a 613 do Dec. nº 12.955/2026.
"""

from __future__ import annotations

import copy
import json
import sys
import uuid
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from estoque_cbs_motor import calcular_credito_estoque_cbs  # noqa: E402

FIXTURE_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "estoque-cbs-52-itens-varejo.json"


def _montar_payload_varejo(
    *,
    regularizar_pendentes: bool = False,
    incluir_f159_bebidas: bool = False,
    lote_override: dict | None = None,
    parcela_transform=None,
    incluir_aliq_imp_declarada: bool = False,
) -> tuple[dict, dict]:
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

        if sku in {"EL-003", "BB-004"} and not regularizar_pendentes:
            meta["chave_dv_invalido"] = True
        if regularizar_pendentes and sku in chaves_reg:
            chave_doc = chaves_reg[sku]
            doc_idoneo = True
            meta = {}

        parc = {
            "id": parc_id,
            "inventario_item_id": item_id,
            "origem_aquisicao": row["origem_aquisicao"],
            "modalidade_aliquota": row["modalidade_aliquota"],
            "tipo_fornecedor": row["tipo_fornecedor"],
            "cnpj_cpf_fornecedor": row["cnpj_cpf_fornecedor"] or None,
            "chave_doc": chave_doc or None,
            "dt_emissao": row["dt_emissao"],
            "dt_entrada": row["dt_entrada"],
            "status_sefaz": "AUTORIZADA" if (regularizar_pendentes and sku in chaves_reg) else row["status_sefaz"],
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
        if parcela_transform:
            parcela_transform(row, parc)
        parcelas_in.append(parc)

        if row["origem_aquisicao"] == "IMPORTADO":
            det = {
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
            }
            if incluir_aliq_imp_declarada:
                det["aliq_pis_imp"] = "2.10"
                det["aliq_cofins_imp_cheia"] = "10.25"
            detalhes_imp_in.append(det)

    lote = {**fixture["lote"], **(lote_override or {})}
    payload = {
        "lote": lote,
        "estabelecimentos": [{"id": estab_id, "cnpj_estabelecimento": lote["cnpj_matriz"], "is_matriz": True}],
        "itens": itens_in,
        "parcelas": parcelas_in,
        "detalhes_importacao": detalhes_imp_in,
        "processos": [fixture["processoF159BebidasFrias"]] if incluir_f159_bebidas else [],
    }
    return payload, fixture


def test_52_varejo_legislacao_vigente_cod_inc_trib_3():
    payload, fixture = _montar_payload_varejo(
        regularizar_pendentes=False,
        incluir_f159_bebidas=False,
        incluir_aliq_imp_declarada=False,
    )
    gab = fixture["gabaritoLegislacaoVigente"]

    res = calcular_credito_estoque_cbs(payload)
    assert res["ok"] is True
    assert len(res["memorias"]) == 52

    ufs = {r["uf_origem_ref"] for r in fixture["itens"]}
    assert ufs == {"PR", "SP", "SC", "RS", "MG", "RJ", "BA", "GO", "PE", "EX"}

    mem_por_sku = {m["sku"]: m for m in res["memorias"]}
    contagens = {"ELEGIVEL": 0, "ELEGIVEL_PARCIAL": 0, "INELEGIVEL": 0, "PENDENTE_ANALISE": 0}
    soma_irpj = Decimal("0")
    soma_base = Decimal("0")
    soma_est_imp = Decimal("0")

    for row in fixture["itens"]:
        sku = row["id_item_sku"]
        esp = row["esperadoVigente"]
        mem = mem_por_sku[sku]
        assert mem["status_elegibilidade"] == esp["status"], f"{sku}: {mem['status_elegibilidade']} != {esp['status']}"
        assert mem["motivo_detalhado"] == esp["motivo"], f"{sku}: {mem['motivo_detalhado']} != {esp['motivo']}"
        assert Decimal(mem["v_tot"]) == Decimal(esp["v_tot"]), f"{sku}: v_tot"
        assert Decimal(mem["est_imp"]) == Decimal(esp["est_imp"]), f"{sku}: est_imp"
        assert Decimal(mem["v_elegivel"]) == Decimal(esp["v_elegivel"]), f"{sku}: v_elegivel"
        assert Decimal(mem["cbs_total_legal"]) == Decimal(esp["cbs_total_legal"]), f"{sku}: cbs_total_legal"
        contagens[mem["status_elegibilidade"]] += 1
        soma_irpj += Decimal(mem["v_tot"])
        soma_base += Decimal(mem["v_elegivel"])
        soma_est_imp += Decimal(mem["est_imp"])

    assert contagens == gab["contagens"]
    assert soma_irpj == Decimal("278500.00")
    assert soma_base == Decimal(gab["baseElegivelTotal"])
    assert soma_est_imp == Decimal(gab["exclusoesEPendentes"])
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal(gab["cbsLegalTotal"])
    assert (Decimal(res["resumo"]["credito_legal_total"]) / Decimal("12")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal(gab["parcela12Legal"])
    assert res["resumo"]["credito_potencial_pendente"] == gab["creditoPotencialPendente"]
    assert res["resumo"]["credito_escriturado_total"] == gab["espelho1980"]["vl_cred_cbs_estoque"]
    assert res["resumo"]["diferenca_arredondamento"] == gab["diferencaArredondamento"]
    assert res["espelho_1980"] == gab["espelho1980"]
    assert len(res["agrupamentos_f150"]) == gab["totalAgrupamentosF150"]

    # Validação canônica de DESC_EST = 2 (3 importados: BA-002 + IM-001 + IM-002 = 32.000,00)
    g_imp = [a for a in res["agrupamentos_f150"] if a["desc_est"] == "2"]
    assert len(g_imp) == 1
    assert g_imp[0]["vl_tot_est"] == "32000.00"
    assert g_imp[0]["vl_bc_est"] == "32000.00"
    assert g_imp[0]["vl_bc_men_est"] == "2666.67"
    assert g_imp[0]["aliq_pis"] == "1.6800"
    assert g_imp[0]["vl_cred_pis"] == "44.80"
    assert g_imp[0]["aliq_cofins"] == "7.7200"
    assert g_imp[0]["vl_cred_cofins"] == "205.87"
    assert Decimal(g_imp[0]["credito_legal_apurado"]) == Decimal("3008.00")
    assert g_imp[0]["credito_escriturado"] == "3008.04"
    # Fechamento ao centavo: 2666.67 * 1.6800% = 44.80 e 2666.67 * 7.7200% = 205.87
    vl_bc_men = Decimal(g_imp[0]["vl_bc_men_est"])
    assert (vl_bc_men * Decimal(g_imp[0]["aliq_pis"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal("44.80")
    assert (vl_bc_men * Decimal(g_imp[0]["aliq_cofins"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal("205.87")

    # Mesmo quando aliq_pis_imp/aliq_cofins_imp_cheia vêm declaradas sobre Valor Aduaneiro (2.10/10.25),
    # o motor deve emitir a alíquota efetiva sobre VL_BC_EST (1.6800% / 7.7200%)
    payload_decl, _ = _montar_payload_varejo(incluir_aliq_imp_declarada=True)
    res_decl = calcular_credito_estoque_cbs(payload_decl)
    g_imp_decl = [a for a in res_decl["agrupamentos_f150"] if a["desc_est"] == "2"]
    assert len(g_imp_decl) == 1
    assert g_imp_decl[0]["aliq_pis"] == "1.6800"
    assert g_imp_decl[0]["aliq_cofins"] == "7.7200"

    # Isolamento de agrupamento F150 quando um item importado possui alíquota efetiva distinta
    payload_iso = copy.deepcopy(payload)
    est_id = payload_iso["estabelecimentos"][0]["id"]
    item_extra_id = str(uuid.uuid4())
    parc_extra_id = str(uuid.uuid4())
    payload_iso["itens"].append(
        {
            "id": item_extra_id,
            "estabelecimento_id": est_id,
            "cod_deposito": "PRINCIPAL",
            "id_item_sku": "IM-EXTRA",
            "descricao_item": "Maquina Importada Aliquota Efetiva Distinta",
            "ncm": "84818019",
            "is_imovel": False,
            "tipo_item_sped": "00",
            "ind_prop": 0,
            "condicao_estado_bem": "NOVO",
            "unidade_medida": "UN",
            "quantidade": "10",
            "custo_unitario_irpj": "1000.00",
            "custo_total_irpj": "10000.00",
            "cod_cta": "1.1.04.02.001",
        }
    )
    payload_iso["parcelas"].append(
        {
            "id": parc_extra_id,
            "inventario_item_id": item_extra_id,
            "origem_aquisicao": "IMPORTADO",
            "modalidade_aliquota": "AD_VALOREM",
            "tipo_fornecedor": "EXTERIOR",
            "doc_fiscal_idoneo": True,
            "regime_entrada_pis_cofins": "CUMULATIVO",
            "pct_elegivel_abertura": "1",
            "qtd_parcela": "10",
            "custo_irpj_parcela": "10000.00",
            "desc_est_codigo": "2",
            "cst_pis": "50",
            "cst_cofins": "50",
        }
    )
    payload_iso["detalhes_importacao"].append(
        {
            "parcela_id": parc_extra_id,
            "numero_di_duimp": "26BR0005555555",
            "data_importacao": "2026-07-01",
            "unidade_tributacao_imp": "UN",
            "fator_conversao_unid": "1",
            "quantidade_importada": "10",
            "quantidade_saldo_elegivel": "10",
            "valor_aduaneiro": "10000.00",
            "pis_imp_efetivamente_pago": "210.00",
            "cofins_imp_paga_bruta": "1025.00",
            "adicional_cofins_art8_p21_pago": "60.00",
        }
    )
    res_iso = calcular_credito_estoque_cbs(payload_iso)
    g_imp_iso = [a for a in res_iso["agrupamentos_f150"] if a["desc_est"] == "2"]
    assert len(g_imp_iso) == 2
    aliqs_imp = sorted((a["aliq_pis"], a["aliq_cofins"]) for a in g_imp_iso)
    assert aliqs_imp == [("1.6800", "7.7200"), ("2.1000", "9.6500")]

    # Pós-saneamento vigente (TN-004 + EL-003 -> +925,00)
    payload_pos, _ = _montar_payload_varejo(regularizar_pendentes=True, incluir_f159_bebidas=False)
    res_pos = calcular_credito_estoque_cbs(payload_pos)
    pendentes_pos = [m for m in res_pos["memorias"] if m["status_elegibilidade"] == "PENDENTE_ANALISE"]
    assert len(pendentes_pos) == 0
    assert Decimal(res_pos["resumo"]["credito_legal_total"]) == Decimal(gab["posSaneamento"]["cbsLegalTotal"])
    assert Decimal(res_pos["resumo"]["credito_legal_total"]) - Decimal(res["resumo"]["credito_legal_total"]) == Decimal("925.00")


def test_52_varejo_com_f159_bebidas_frias_e_saneamento_3_pendentes_1221():
    payload, fixture = _montar_payload_varejo(regularizar_pendentes=False, incluir_f159_bebidas=True)
    gab = fixture["gabaritoComF159BebidasFrias"]

    res = calcular_credito_estoque_cbs(payload)
    mem_por_sku = {m["sku"]: m for m in res["memorias"]}

    for sku in ("BB-001", "BB-002", "BB-003"):
        assert mem_por_sku[sku]["status_elegibilidade"] == "ELEGIVEL"
    assert mem_por_sku["BB-004"]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert mem_por_sku["BB-004"]["motivo_detalhado"] == "PENDENTE_CHAVE_DV_INVALIDO"

    pendentes = sorted(m["sku"] for m in res["memorias"] if m["status_elegibilidade"] == "PENDENTE_ANALISE")
    assert pendentes == ["BB-004", "EL-003", "TN-004"]
    assert res["resumo"]["credito_potencial_pendente"] == "1221.00"
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal(gab["cbsLegalTotal"])
    assert any(
        any(p["num_proc"] == fixture["processoF159BebidasFrias"]["num_proc"] for p in g["processos_f159"])
        for g in res["agrupamentos_f150"]
    )

    payload_pos, _ = _montar_payload_varejo(regularizar_pendentes=True, incluir_f159_bebidas=True)
    res_pos = calcular_credito_estoque_cbs(payload_pos)
    assert sum(1 for m in res_pos["memorias"] if m["status_elegibilidade"] == "PENDENTE_ANALISE") == 0
    assert Decimal(res_pos["resumo"]["credito_legal_total"]) == Decimal(gab["posSaneamento"]["cbsLegalTotal"])
    assert Decimal(res_pos["resumo"]["credito_legal_total"]) - Decimal(res["resumo"]["credito_legal_total"]) == Decimal("1221.00")


def test_52_varejo_cod_inc_trib_1_lucro_real_nc():
    def _ajustar_para_nc(row, parc):
        # Em Lucro Real 100% NC, importados seguem VEDACAO_PARCIAL (DESC_EST=4) com direito a credito
        if row["origem_aquisicao"] == "IMPORTADO":
            parc["regime_entrada_pis_cofins"] = "VEDACAO_PARCIAL"
            parc["desc_est_codigo"] = "4"

    payload, _ = _montar_payload_varejo(
        lote_override={"regime_irpj_2026": "LUCRO_REAL", "cod_inc_trib_2026": 1},
        parcela_transform=_ajustar_para_nc,
    )
    res = calcular_credito_estoque_cbs(payload)
    mem_por_sku = {m["sku"]: m for m in res["memorias"]}

    # Todos os 9 ST_MONOFASICO da lista fechada (art. 605, II) permanecem ELEGIVEIS
    for sku in ("PN-001", "PN-002", "PN-003", "PN-004", "AP-001", "AP-002", "AP-004", "MH-001", "MH-002"):
        assert mem_por_sku[sku]["status_elegibilidade"] == "ELEGIVEL", f"{sku} deveria ser elegivel em COD_INC_TRIB=1"

    # Itens CUMULATIVO (inclusive AP-003 fora da Lei 10.485) sao glosados
    for sku in ("MC-001", "TN-001", "EL-001", "BA-001", "AL-003", "AP-003"):
        assert mem_por_sku[sku]["status_elegibilidade"] == "INELEGIVEL"
        assert mem_por_sku[sku]["motivo_detalhado"] == "GLOSA_INCOMPATIVEL_REGIME"

    # Os 3 importados geram 3.008,00 em DESC_EST=4 com aliquotas efetivas 1.6800% / 7.7200%
    g_imp4 = [a for a in res["agrupamentos_f150"] if a["desc_est"] == "4"]
    assert len(g_imp4) == 1
    assert g_imp4[0]["aliq_pis"] == "1.6800"
    assert g_imp4[0]["aliq_cofins"] == "7.7200"
    assert Decimal(g_imp4[0]["credito_legal_apurado"]) == Decimal("3008.00")
    vl_bc_men_4 = Decimal(g_imp4[0]["vl_bc_men_est"])
    assert (vl_bc_men_4 * Decimal(g_imp4[0]["aliq_pis"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal(g_imp4[0]["vl_cred_pis"])
    assert (vl_bc_men_4 * Decimal(g_imp4[0]["aliq_cofins"]) / Decimal("100")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    ) == Decimal(g_imp4[0]["vl_cred_cofins"])


def test_52_varejo_simples_hibrido_regular_adi_rfb_10_2026():
    payload, fixture = _montar_payload_varejo(
        lote_override={
            "regime_cbs_2027": "SIMPLES_HIBRIDO_REGULAR",
            "regime_irpj_2026": "SIMPLES_NACIONAL",
            "cod_inc_trib_2026": 1,
        }
    )
    res = calcular_credito_estoque_cbs(payload)
    assert res["ok"] is True
    assert any(a["codigo"] == "ALERTA_ADI_RFB_10_2026_COMPLIANCE" for a in res["alertas"])

    mem_por_sku = {m["sku"]: m for m in res["memorias"]}
    # Todas as glosas obrigatorias dos arts. 605 a 613 permanecem intactas
    for sku in (
        "MC-007", "MC-008", "TN-005", "EL-004", "EL-005",
        "BB-001", "BB-002", "BB-003", "BB-004",
        "AL-001", "AL-002", "AL-005", "AL-007",
        "MF-001", "MF-002", "VD-001", "VD-002", "UC-001", "UC-002",
    ):
        assert mem_por_sku[sku]["status_elegibilidade"] == "INELEGIVEL", f"{sku} deve permanecer glosado no Simples Hibrido"

    # Itens cumulativos/importados elegiveis apontam CBS_EST_010
    for sku in ("MC-001", "TN-001", "EL-001", "BA-001", "BA-002", "IM-001", "IM-002", "AP-003"):
        assert mem_por_sku[sku]["status_elegibilidade"] == "ELEGIVEL"
        assert mem_por_sku[sku]["regra_id"] == "CBS_EST_010"

    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal(fixture["gabaritoLegislacaoVigente"]["cbsLegalTotal"])
