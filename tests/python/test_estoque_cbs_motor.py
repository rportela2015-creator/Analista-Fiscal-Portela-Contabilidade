"""
Suíte QA Completa (T01–T28 + Hypothesis Property-Based Tests)
Motor Matemático v2.0 — Crédito Presumido de CBS sobre Estoque de Abertura.
"""

from __future__ import annotations

import copy
import sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import uuid

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = ROOT_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from estoque_cbs_motor import (  # noqa: E402
    ErroIntegridadeDadosError,
    LoteInvalidoError,
    calcular_credito_estoque_cbs,
    carregar_normas_estoque_cbs,
    obter_aliquota_adicional_art8_p21,
)


def _uid() -> str:
    return str(uuid.uuid4())


def _payload_base(
    *,
    custo_irpj: str = "1000.00",
    qtd: str = "100",
    origem: str = "NACIONAL",
    modalidade: str = "AD_VALOREM",
    regime_ent: str = "CUMULATIVO_2026",
    cod_inc_trib: int = 2,
    tipo_item: str = "00",
    pct_elegivel: str = "1",
    desc_est: str | None = "1",
) -> dict:
    est_id = _uid()
    item_id = _uid()
    parc_id = _uid()
    return {
        "lote": {
            "id": _uid(),
            "empresa_id": "emp-qa-01",
            "cnpj_matriz": "80815574000157",
            "pa_competencia": "022027",
            "tipo_escrit": "0",
            "regime_cbs_2027": "REGULAR",
            "regime_irpj_2026": "LUCRO_PRESUMIDO",
            "cod_inc_trib_2026": cod_inc_trib,
            "metodo_custeio": "PEPS",
            "possui_custos_integrados": True,
            "dt_inventario": "2026-12-31",
            "dt_transmissao_prevista": "2027-03-10",
            "ja_transmitiu_f150": False,
        },
        "estabelecimentos": [
            {
                "id": est_id,
                "cnpj_estabelecimento": "80815574000157",
                "uf": "PR",
                "is_matriz": True,
            }
        ],
        "itens": [
            {
                "id": item_id,
                "estabelecimento_id": est_id,
                "id_item_sku": "SKU-001",
                "descricao_item": "Mercadoria Teste",
                "ncm": "84821010",
                "is_imovel": False,
                "tipo_item_sped": tipo_item,
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "UN",
                "quantidade": qtd,
                "custo_unitario_irpj": "10.00",
                "custo_total_irpj": custo_irpj,
            }
        ],
        "parcelas": [
            {
                "id": parc_id,
                "inventario_item_id": item_id,
                "origem_aquisicao": origem,
                "modalidade_aliquota": modalidade,
                "tipo_fornecedor": "PJ_REGIME_NORMAL",
                "cnpj_cpf_fornecedor": "11222333000181",
                "chave_doc": "41261000842602000277550040004033001047846354",
                "dt_emissao": "2026-10-15",
                "status_sefaz": "AUTORIZADA",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": regime_ent,
                "apropriou_cred_2024_2026": False,
                "pct_elegivel_abertura": pct_elegivel,
                "qtd_parcela": qtd,
                "custo_irpj_parcela": custo_irpj,
                "desc_est_codigo": desc_est,
                "cst_pis": "50",
                "cst_cofins": "50",
            }
        ],
        "detalhes_importacao": [],
        "composicoes": [],
        "processos": [],
        "eventos": [],
    }


def test_t01_bloqueia_data_inventario_diferente_2026_12_31():
    p = _payload_base()
    p["lote"]["dt_inventario"] = "2027-01-01"
    with pytest.raises(LoteInvalidoError) as exc:
        calcular_credito_estoque_cbs(p)
    assert exc.value.codigo == "DATA_INVENTARIO_INVALIDA"


def test_t02_mercado_interno_9_25_e_cronograma_12x():
    p = _payload_base(custo_irpj="12000.00")
    res = calcular_credito_estoque_cbs(p)
    assert res["ok"] is True
    # 12000 * 9.25% = 1110.00 -> 198.00 + 912.00 = 1110.00 -> 16.50 + 76.00/mês
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal("1110")
    assert res["resumo"]["credito_escriturado_total"] == "1110.00"
    assert res["resumo"]["diferenca_arredondamento"] == "0.00"
    assert len(res["agrupamentos_f150"]) == 1
    f150 = res["agrupamentos_f150"][0]
    assert f150["vl_bc_est"] == "12000.00"
    assert f150["vl_bc_men_est"] == "1000.00"
    assert f150["vl_cred_pis"] == "16.50"
    assert f150["vl_cred_cofins"] == "76.00"
    assert len(res["cronograma_12x"]) == 12
    assert res["cronograma_12x"][0]["competencia"] == "032027"
    assert res["cronograma_12x"][11]["competencia"] == "022028"
    soma_cron = sum(Decimal(c["valor_parcela"]) for c in res["cronograma_12x"])
    assert soma_cron == Decimal("1110.00")


def test_t03_importado_ad_valorem_expurgo_art8_p21_e_anti_dupla_subtracao():
    normas = carregar_normas_estoque_cbs()
    assert obter_aliquota_adicional_art8_p21("2024-06-15", normas) == Decimal("1.0")
    assert obter_aliquota_adicional_art8_p21("2025-06-15", normas) == Decimal("0.8")
    assert obter_aliquota_adicional_art8_p21("2026-06-15", normas) == Decimal("0.6")
    assert obter_aliquota_adicional_art8_p21("2027-06-15", normas) == Decimal("0.4")

    p = _payload_base(
        custo_irpj="6000.00",
        qtd="50",
        origem="IMPORTADO",
        regime_ent="CUMULATIVO_2026",
        desc_est="2",
    )
    parc_id = p["parcelas"][0]["id"]
    p["detalhes_importacao"] = [
        {
            "parcela_id": parc_id,
            "numero_di_duimp": "26/0001234-5",
            "data_importacao": "2026-05-20",
            "quantidade_importada": "100",
            "quantidade_saldo_elegivel": "50",
            "valor_aduaneiro": "5000.00",  # menor que custo IRPJ 6000.00 -> deve gerar alerta
            "pis_imp_efetivamente_pago": "105.00",
            "cofins_imp_paga_bruta": "512.50",  # inclui 0.6% de 5000 = 30.00
            "adicional_cofins_art8_p21_pago": "30.00",
            "aliq_pis_imp": "2.10",
            "aliq_cofins_imp_cheia": "10.25",
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    # F_s = 50/100 = 0.5 -> PIS = 52.50; COFINS = (512.50 - 30.00) * 0.5 = 241.25; total = 293.75
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal("293.75")
    assert any(a["codigo"] == "CUSTO_IRPJ_MAIOR_VALOR_ADUANEIRO" for a in res["alertas"])

    # Proteção anti-subtração dupla: se adicional_ja_expurgado=True com cofins já líquida (482.50), não subtrai 30.00 de novo
    p2 = copy.deepcopy(p)
    p2["detalhes_importacao"][0]["cofins_imp_paga_bruta"] = "482.50"
    p2["detalhes_importacao"][0]["adicional_cofins_art8_p21_pago"] = "0"
    p2["detalhes_importacao"][0]["adicional_ja_expurgado"] = True
    res2 = calcular_credito_estoque_cbs(p2)
    assert Decimal(res2["resumo"]["credito_legal_total"]) == Decimal("293.75")


def test_t04_importado_ad_rem_desc_est_21_41_sem_dividir_por_100():
    p = _payload_base(
        custo_irpj="4000.00",
        qtd="120",
        origem="IMPORTADO",
        modalidade="AD_REM",
        desc_est="21",
    )
    parc_id = p["parcelas"][0]["id"]
    p["detalhes_importacao"] = [
        {
            "parcela_id": parc_id,
            "numero_di_duimp": "26/0009999-1",
            "data_importacao": "2026-07-01",
            "unidade_tributacao_imp": "L",
            "fator_conversao_unid": "10",  # 120 UN * 10 = 1200 L
            "quantidade_importada": "120",
            "quantidade_saldo_elegivel": "120",
            "valor_aduaneiro": "3800.00",
            "aliq_pis_imp": "0.10",     # R$ 0,10 por L (NAO dividir por 100!)
            "aliq_cofins_imp_cheia": "0.50",  # R$ 0,50 por L
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    f150 = res["agrupamentos_f150"][0]
    assert f150["modalidade_aliquota"] == "AD_REM"
    assert f150["unidade_medida_grupo"] == "L"
    assert f150["vl_bc_est"] == "1200.00"
    assert f150["vl_bc_men_est"] == "100.00"
    # Sem dividir por 100: 100 * 0.10 = 10.00 e 100 * 0.50 = 50.00
    assert f150["vl_cred_pis"] == "10.00"
    assert f150["vl_cred_cofins"] == "50.00"
    assert res["resumo"]["credito_escriturado_total"] == "720.00"


def test_t05_processo_judicial_sem_transito_nao_bloqueante_e_contingente():
    p = _payload_base(custo_irpj="10000.00")
    p["processos"] = [
        {
            "num_proc": "50012345620254047000",
            "ind_proc": "1",
            "transito_em_julgado": False,
            "aliq_pis_auth": "2.00",
            "aliq_cofins_auth": "9.00",
            "cst_auth": "50",
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    # NÃO bloqueia: aplica regra padrão 9.25% = 925.00, sem F159, alerta ativo e contingente = 10000 * (11% - 9.25%) = 175.00
    assert res["ok"] is True
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal("925")
    assert Decimal(res["resumo"]["credito_contingente_judicial"]) == Decimal("175.00")
    assert res["agrupamentos_f150"][0]["processos_f159"] == []
    assert res["memorias"][0]["alerta_processo_sem_transito"] is True
    assert any(a["codigo"] == "PROCESSO_SEM_TRANSITO_JULGADO" for a in res["alertas"])


def test_t06_devolucao_pre_transmissao_bug_c02_abatida_antes_rateio():
    p = _payload_base(
        custo_irpj="1000.00",
        regime_ent="RATEIO_PARCIAL",
        cod_inc_trib=3,
        pct_elegivel="0.5",
        desc_est="3",
    )
    parc_id = p["parcelas"][0]["id"]
    p["eventos"] = [
        {
            "id": _uid(),
            "parcela_id": parc_id,
            "tipo_evento": "DEV_COMPRA",
            "dt_emissao_origem": "2026-11-05",
            "dt_hora_evento": "2027-02-01T10:00:00",  # antes do corte 2027-03-10
            "quantidade_evento": "20",
            "valor_fiscal_evento": "200.00",
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    mem = res["memorias"][0]
    # Bug C-02 sanado: (1000 - 200) * 0.5 = 400 (NÃO 1000*0.5 - 200 = 300)
    assert Decimal(mem["v_elegivel"]) == Decimal("400")
    assert Decimal(mem["est_imp"]) == Decimal("600")
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal("37")


def test_t07_devolucao_pos_transmissao_mantem_f150_e_proporcionaliza_estorno():
    p = _payload_base(custo_irpj="12000.00")
    parc_id = p["parcelas"][0]["id"]
    p["eventos"] = [
        {
            "id": _uid(),
            "parcela_id": parc_id,
            "tipo_evento": "DEV_COMPRA",
            "dt_emissao_origem": "2026-12-01",
            "dt_hora_evento": "2027-05-15T14:00:00",  # após corte 2027-03-10
            "quantidade_evento": "10",
            "valor_fiscal_evento": "4000.00",  # 1/3 do estoque => crédito devolvido = 370.00
            "parcelas_apropriadas": 3,          # 3/12 apropriadas => 92.50 estorno assistida, 277.50 redução futura
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    assert res["agrupamentos_f150"][0]["vl_bc_est"] == "12000.00"
    assert res["agrupamentos_f150"][0]["est_imp"] == "0.00"
    assert len(res["propostas_estorno_pos_transmissao"]) == 1
    prop = res["propostas_estorno_pos_transmissao"][0]
    assert prop["impacta_f150"] is False
    assert prop["credito_devolvido_total"] == "370.00"
    assert prop["valor_estorno_apuracao_assistida"] == "92.50"
    assert prop["valor_reducao_parcelas_futuras"] == "277.50"


def test_t08_glosa_propriedade_terceiros_ind_prop_2():
    p = _payload_base()
    p["itens"][0]["ind_prop"] = 2
    res = calcular_credito_estoque_cbs(p)
    assert res["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
    assert res["memorias"][0]["motivo_detalhado"] == "GLOSA_PROPRIEDADE_TERCEIROS"
    assert res["agrupamentos_f150"] == []


def test_t09_glosa_imovel_sem_exigir_ncm_8_digitos():
    p = _payload_base()
    p["itens"][0]["is_imovel"] = True
    p["itens"][0]["ncm"] = None
    res = calcular_credito_estoque_cbs(p)
    assert res["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
    assert res["memorias"][0]["motivo_detalhado"] == "GLOSA_IMOVEL"


def test_t10_bloqueia_regime_cbs_2027_nao_regular():
    p = _payload_base()
    p["lote"]["regime_cbs_2027"] = "SIMPLES_TRADICIONAL"
    with pytest.raises(LoteInvalidoError) as exc:
        calcular_credito_estoque_cbs(p)
    assert exc.value.codigo == "REGIME_CBS_NAO_REGULAR"


def test_t11_glosa_fornecedor_pf_e_bem_usado():
    p_pf = _payload_base()
    p_pf["parcelas"][0]["tipo_fornecedor"] = "PF"
    res_pf = calcular_credito_estoque_cbs(p_pf)
    assert res_pf["memorias"][0]["motivo_detalhado"] == "GLOSA_FORNECEDOR_PF"

    p_usado = _payload_base()
    p_usado["itens"][0]["condicao_estado_bem"] = "USADO"
    res_usado = calcular_credito_estoque_cbs(p_usado)
    assert res_usado["memorias"][0]["motivo_detalhado"] == "GLOSA_BEM_USADO"


def test_t12_glosa_tipos_item_07_a_10_99_e_ativo_concessionaria():
    for tipo in ["07", "08", "09", "10", "99"]:
        p = _payload_base(tipo_item=tipo)
        res = calcular_credito_estoque_cbs(p)
        assert res["memorias"][0]["motivo_detalhado"] == "GLOSA_TIPO_ITEM_EXCLUIDO"

    p_conc = _payload_base()
    p_conc["itens"][0]["ativo_contrato_concessionaria"] = True
    res_conc = calcular_credito_estoque_cbs(p_conc)
    assert res_conc["memorias"][0]["motivo_detalhado"] == "GLOSA_ATIVO_CONTRATO"


def test_t13_rejeita_invariantes_negativos_ou_est_imp_negativo():
    # 1. Devolução pré > v_tot (EST_IMP negativo)
    p_dev = _payload_base(custo_irpj="500.00")
    p_dev["eventos"] = [
        {
            "id": _uid(),
            "parcela_id": p_dev["parcelas"][0]["id"],
            "tipo_evento": "DEV_COMPRA",
            "dt_emissao_origem": "2026-10-10",
            "dt_hora_evento": "2027-01-10T10:00:00",
            "quantidade_evento": "60",
            "valor_fiscal_evento": "600.00",
        }
    ]
    with pytest.raises(ErroIntegridadeDadosError):
        calcular_credito_estoque_cbs(p_dev)

    # 2. v_tot < 0
    p_neg = _payload_base(custo_irpj="-10.00")
    with pytest.raises(ErroIntegridadeDadosError):
        calcular_credito_estoque_cbs(p_neg)

    # 3. adicional > cofins_bruta
    p_imp = _payload_base(origem="IMPORTADO", desc_est="2")
    p_imp["detalhes_importacao"] = [
        {
            "parcela_id": p_imp["parcelas"][0]["id"],
            "numero_di_duimp": "26/1111111-1",
            "data_importacao": "2026-06-01",
            "quantidade_importada": "100",
            "quantidade_saldo_elegivel": "100",
            "valor_aduaneiro": "900.00",
            "pis_imp_efetivamente_pago": "20.00",
            "cofins_imp_paga_bruta": "50.00",
            "adicional_cofins_art8_p21_pago": "80.00",
        }
    ]
    with pytest.raises(ErroIntegridadeDadosError):
        calcular_credito_estoque_cbs(p_imp)

    # 4. soma(MP+Emb) > custo_total_irpj em produto 04
    p_bom = _payload_base(custo_irpj="500.00", tipo_item="04")
    p_bom["composicoes"] = [
        {
            "id": _uid(),
            "inventario_item_id": p_bom["itens"][0]["id"],
            "tipo_componente": "MP",
            "descricao_componente": "Aço",
            "custo_empregado": "600.00",
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "tipo_fornecedor": "PJ_REGIME_NORMAL",
        }
    ]
    with pytest.raises(ErroIntegridadeDadosError):
        calcular_credito_estoque_cbs(p_bom)


def test_t14_produto_acabado_04_composicao_bom_mp_emb_e_residuo():
    p = _payload_base(custo_irpj="1000.00", tipo_item="04")
    item_id = p["itens"][0]["id"]
    p["composicoes"] = [
        {
            "id": _uid(),
            "inventario_item_id": item_id,
            "tipo_componente": "MP",
            "descricao_componente": "Resina Virgem PJ",
            "custo_empregado": "400.00",
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "tipo_fornecedor": "PJ_REGIME_NORMAL",
        },
        {
            "id": _uid(),
            "inventario_item_id": item_id,
            "tipo_componente": "MP",
            "descricao_componente": "Insumo Rural PF",
            "custo_empregado": "200.00",
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "tipo_fornecedor": "PF",
        },
        {
            "id": _uid(),
            "inventario_item_id": item_id,
            "tipo_componente": "EMBALAGEM",
            "descricao_componente": "Caixa Papelão",
            "custo_empregado": "100.00",
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "tipo_fornecedor": "PJ_REGIME_NORMAL",
        },
    ]
    res = calcular_credito_estoque_cbs(p)
    mem = res["memorias"][0]
    # Elegíveis: 400 + 100 = 500; Inelegível PF = 200; Resíduo MO/GGF = 300; Soma = 1000
    assert Decimal(mem["v_elegivel"]) == Decimal("500")
    assert Decimal(mem["est_imp"]) == Decimal("500")
    soma_detalhe = sum(Decimal(c["custo"]) for c in mem["detalhamento_componentes"])
    assert soma_detalhe == Decimal("1000")
    assert any(c["motivo"] == "GLOSA_FORNECEDOR_PF" for c in mem["detalhamento_componentes"])
    assert any(c["motivo"] == "GLOSA_MO_ENERGIA_GGF_ACABADO" and Decimal(c["custo"]) == Decimal("300") for c in mem["detalhamento_componentes"])


def test_t15_produto_03_04_sem_composicao_pendente_com_credito_potencial():
    p = _payload_base(custo_irpj="2000.00", tipo_item="03")
    res = calcular_credito_estoque_cbs(p)
    assert res["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert res["memorias"][0]["motivo_detalhado"] == "PENDENTE_COMPOSICAO_INDUSTRIAL"
    assert res["agrupamentos_f150"] == []
    assert res["resumo"]["credito_potencial_pendente"] == "185.00"


def test_t16_tipos_item_05_06_pendente_analise():
    for tp in ["05", "06"]:
        p = _payload_base(custo_irpj="1000.00", tipo_item=tp)
        res = calcular_credito_estoque_cbs(p)
        assert res["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
        assert res["memorias"][0]["motivo_detalhado"] == "PENDENTE_ENQUADRAMENTO_TIPO_ITEM"
        assert res["resumo"]["credito_potencial_pendente"] == "92.50"


def test_t17_doc_fiscal_inidoneo_vs_pendente_doc_e_importado_sem_di():
    p_can = _payload_base()
    p_can["parcelas"][0]["status_sefaz"] = "CANCELADA"
    res_can = calcular_credito_estoque_cbs(p_can)
    assert res_can["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
    assert res_can["memorias"][0]["motivo_detalhado"] == "GLOSA_DOC_INIDONEO"

    p_pend = _payload_base()
    p_pend["parcelas"][0]["doc_fiscal_idoneo"] = False
    res_pend = calcular_credito_estoque_cbs(p_pend)
    assert res_pend["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert res_pend["memorias"][0]["motivo_detalhado"] == "PENDENTE_DOC_FISCAL"

    p_imp = _payload_base(origem="IMPORTADO", desc_est="2")
    res_imp = calcular_credito_estoque_cbs(p_imp)
    assert res_imp["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert res_imp["memorias"][0]["motivo_detalhado"] == "PENDENTE_COMPROVANTE_IMPORTACAO"


def test_t18_entradas_desoneradas_pis_cofins():
    for reg in ["ALIQUOTA_ZERO", "ISENTO", "SUSPENSO", "NAO_INCIDENCIA"]:
        p = _payload_base(regime_ent=reg)
        res = calcular_credito_estoque_cbs(p)
        assert res["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
        assert res["memorias"][0]["motivo_detalhado"] == "GLOSA_ENTRADA_DESONERADA"


def test_t19_ja_creditado_2024_2026_e_cumulativo_incompativel():
    p1 = _payload_base(regime_ent="TRIBUTADO_INTEGRAL_NC")
    assert calcular_credito_estoque_cbs(p1)["memorias"][0]["motivo_detalhado"] == "GLOSA_JA_CREDITADO_2024_2026"

    p2 = _payload_base()
    p2["parcelas"][0]["apropriou_cred_2024_2026"] = True
    assert calcular_credito_estoque_cbs(p2)["memorias"][0]["motivo_detalhado"] == "GLOSA_JA_CREDITADO_2024_2026"

    # cod_inc_trib_2026=1 (exclusivamente não cumulativo) não pode ter entrada CUMULATIVO_2026 sem inciso II/III
    p3 = _payload_base(regime_ent="CUMULATIVO_2026", cod_inc_trib=1)
    assert calcular_credito_estoque_cbs(p3)["memorias"][0]["motivo_detalhado"] == "GLOSA_INCOMPATIVEL_REGIME"


def test_t20_ignora_dev_venda_e_dev_compra_de_2027():
    p = _payload_base(custo_irpj="1000.00")
    parc_id = p["parcelas"][0]["id"]
    p["eventos"] = [
        {
            "id": _uid(),
            "parcela_id": parc_id,
            "tipo_evento": "DEV_VENDA",
            "dt_emissao_origem": "2026-12-15",
            "dt_hora_evento": "2027-01-10T10:00:00",
            "valor_fiscal_evento": "300.00",
        },
        {
            "id": _uid(),
            "parcela_id": parc_id,
            "tipo_evento": "DEV_COMPRA",
            "dt_emissao_origem": "2027-01-05",  # compra de 2027 não entra no estoque 2026-12-31
            "dt_hora_evento": "2027-01-20T10:00:00",
            "valor_fiscal_evento": "400.00",
        },
    ]
    res = calcular_credito_estoque_cbs(p)
    assert Decimal(res["memorias"][0]["v_elegivel"]) == Decimal("1000")
    assert res["propostas_estorno_pos_transmissao"] == []


def test_t21_estorno_pos_transmissao_extremos_0_de_12_e_12_de_12():
    for apr, esp_assistida, esp_futura in [(0, "0.00", "92.50"), (12, "92.50", "0.00")]:
        p = _payload_base(custo_irpj="10000.00")
        p["eventos"] = [
            {
                "id": _uid(),
                "parcela_id": p["parcelas"][0]["id"],
                "tipo_evento": "DEV_COMPRA",
                "dt_emissao_origem": "2026-12-10",
                "dt_hora_evento": "2027-06-01T12:00:00",
                "valor_fiscal_evento": "1000.00",
                "parcelas_apropriadas": apr,
            }
        ]
        res = calcular_credito_estoque_cbs(p)
        prop = res["propostas_estorno_pos_transmissao"][0]
        assert prop["valor_estorno_apuracao_assistida"] == esp_assistida
        assert prop["valor_reducao_parcelas_futuras"] == esp_futura


def test_t22_bloqueia_custeio_ueps_e_aceita_peps_custo_medio():
    p_ueps = _payload_base()
    p_ueps["lote"]["metodo_custeio"] = "UEPS"
    with pytest.raises(LoteInvalidoError) as exc:
        calcular_credito_estoque_cbs(p_ueps)
    assert exc.value.codigo == "METODO_CUSTEIO_VEDADO"

    p_cm = _payload_base()
    p_cm["lote"]["metodo_custeio"] = "CUSTO_MEDIO"
    assert calcular_credito_estoque_cbs(p_cm)["ok"] is True


def test_t23_idempotencia_content_hash_sha256_sem_uuids_volateis():
    p1 = _payload_base(custo_irpj="2500.00")
    p2 = _payload_base(custo_irpj="2500.00")  # outros UUIDs gerados por _uid()
    r1 = calcular_credito_estoque_cbs(p1)
    r2 = calcular_credito_estoque_cbs(p2)
    assert r1["content_hash_sha256"] == r2["content_hash_sha256"]


def test_t24_agrupamento_f150_multi_filial_omissao_zero_espelho_1980():
    p = _payload_base(custo_irpj="1000.00")
    est_filial = _uid()
    item_zero = _uid()
    p["estabelecimentos"].append(
        {"id": est_filial, "cnpj_estabelecimento": "80815574000238", "uf": "PR", "is_matriz": False}
    )
    p["itens"].append(
        {
            "id": item_zero,
            "estabelecimento_id": est_filial,
            "id_item_sku": "SKU-ZERO",
            "descricao_item": "Item Zerado",
            "tipo_item_sped": "07",  # inelegível -> vl_bc_est == 0.00
            "ind_prop": 0,
            "condicao_estado_bem": "NOVO",
            "unidade_medida": "UN",
            "quantidade": "10",
            "custo_unitario_irpj": "50.00",
            "custo_total_irpj": "500.00",
        }
    )
    p["parcelas"].append(
        {
            "id": _uid(),
            "inventario_item_id": item_zero,
            "origem_aquisicao": "NACIONAL",
            "modalidade_aliquota": "AD_VALOREM",
            "tipo_fornecedor": "PJ_REGIME_NORMAL",
            "chave_doc": "41261000842602000277550040004033001047846354",
            "doc_fiscal_idoneo": True,
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "pct_elegivel_abertura": "1",
            "qtd_parcela": "10",
            "custo_irpj_parcela": "500.00",
            "desc_est_codigo": "1",
        }
    )
    res = calcular_credito_estoque_cbs(p)
    # Filial com vl_bc_est == 0.00 não gera linha F150, mas permanece em memórias
    assert len(res["agrupamentos_f150"]) == 1
    assert len(res["memorias"]) == 2
    assert res["espelho_1980"]["vl_cred_cbs_estoque"] == res["resumo"]["credito_escriturado_total"]
    assert "diferenca_arredondamento" in res["resumo"]


def test_t25_processo_transitado_e_admin_isola_escopo_em_f150_com_f159():
    p = _payload_base(custo_irpj="1000.00")
    est_id = p["estabelecimentos"][0]["id"]
    item2_id = _uid()
    p["itens"].append(
        {
            "id": item2_id,
            "estabelecimento_id": est_id,
            "id_item_sku": "SKU-PROC",
            "descricao_item": "Item com Processo Transitado",
            "ncm": "30049099",
            "tipo_item_sped": "00",
            "ind_prop": 0,
            "condicao_estado_bem": "NOVO",
            "unidade_medida": "UN",
            "quantidade": "100",
            "custo_unitario_irpj": "10.00",
            "custo_total_irpj": "1000.00",
        }
    )
    p["parcelas"].append(
        {
            **copy.deepcopy(p["parcelas"][0]),
            "id": _uid(),
            "inventario_item_id": item2_id,
        }
    )
    p["processos"] = [
        {
            "num_proc": "50012345620254047000",
            "ind_proc": "1",
            "transito_em_julgado": True,
            "aliq_pis_auth": "2.00",
            "aliq_cofins_auth": "8.00",
            "cst_auth": "51",
            "escopo_json": {"skus": ["SKU-PROC"]},
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    assert len(res["agrupamentos_f150"]) == 2
    com_proc = [g for g in res["agrupamentos_f150"] if g["processos_f159"]]
    sem_proc = [g for g in res["agrupamentos_f150"] if not g["processos_f159"]]
    assert len(com_proc) == 1
    assert len(sem_proc) == 1
    assert com_proc[0]["cst_pis"] == "51"
    assert com_proc[0]["processos_f159"][0]["num_proc"] == "50012345620254047000"


def test_t26_unicidade_f150_bloqueia_original_apos_transmissao():
    p = _payload_base()
    p["lote"]["ja_transmitiu_f150"] = True
    p["lote"]["tipo_escrit"] = "0"
    with pytest.raises(LoteInvalidoError) as exc:
        calcular_credito_estoque_cbs(p)
    assert exc.value.codigo == "F150_JA_TRANSMITIDO_EXIGE_RETIFICADORA"

    p["lote"]["tipo_escrit"] = "1"
    assert calcular_credito_estoque_cbs(p)["ok"] is True


def test_t27_corte_dt_transmissao_efetiva_prevalece_sobre_prevista():
    p = _payload_base(custo_irpj="1000.00")
    p["lote"]["dt_transmissao_prevista"] = "2027-04-10"
    p["lote"]["dt_transmissao_efetiva"] = "2027-03-01T09:00:00"
    # Evento em 2027-03-15 é ANTERIOR à prevista, mas POSTERIOR à efetiva!
    p["eventos"] = [
        {
            "id": _uid(),
            "parcela_id": p["parcelas"][0]["id"],
            "tipo_evento": "DEV_COMPRA",
            "dt_emissao_origem": "2026-11-20",
            "dt_hora_evento": "2027-03-15T10:00:00",
            "valor_fiscal_evento": "200.00",
            "parcelas_apropriadas": 1,
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    assert res["agrupamentos_f150"][0]["vl_bc_est"] == "1000.00"
    assert len(res["propostas_estorno_pos_transmissao"]) == 1


def test_t28_segregacao_ad_rem_vs_brl_e_rateio_parcial():
    p = _payload_base(
        custo_irpj="1000.00",
        regime_ent="RATEIO_PARCIAL",
        cod_inc_trib=3,
        pct_elegivel="0.6",
        desc_est="3",
    )
    est_id = p["estabelecimentos"][0]["id"]
    item_rem = _uid()
    parc_rem = _uid()
    p["itens"].append(
        {
            "id": item_rem,
            "estabelecimento_id": est_id,
            "id_item_sku": "SKU-ADREM",
            "descricao_item": "Bebida Importada AD_REM",
            "tipo_item_sped": "00",
            "ind_prop": 0,
            "condicao_estado_bem": "NOVO",
            "unidade_medida": "CX",
            "quantidade": "10",
            "custo_unitario_irpj": "50.00",
            "custo_total_irpj": "500.00",
        }
    )
    p["parcelas"].append(
        {
            "id": parc_rem,
            "inventario_item_id": item_rem,
            "origem_aquisicao": "IMPORTADO",
            "modalidade_aliquota": "AD_REM",
            "tipo_fornecedor": "EXTERIOR",
            "doc_fiscal_idoneo": True,
            "regime_entrada_pis_cofins": "CUMULATIVO_2026",
            "pct_elegivel_abertura": "1",
            "qtd_parcela": "10",
            "custo_irpj_parcela": "500.00",
            "desc_est_codigo": "21",
        }
    )
    p["detalhes_importacao"].append(
        {
            "parcela_id": parc_rem,
            "numero_di_duimp": "26/8888888-8",
            "data_importacao": "2026-08-10",
            "unidade_tributacao_imp": "L",
            "fator_conversao_unid": "12",
            "quantidade_importada": "10",
            "quantidade_saldo_elegivel": "10",
            "valor_aduaneiro": "450.00",
            "aliq_pis_imp": "0.20",
            "aliq_cofins_imp_cheia": "0.80",
        }
    )
    res = calcular_credito_estoque_cbs(p)
    assert res["memorias"][0]["status_elegibilidade"] == "ELEGIVEL_PARCIAL"
    assert "BRL" in res["totais_por_unidade"]
    assert "L" in res["totais_por_unidade"]
    assert Decimal(res["totais_por_unidade"]["BRL"]["v_elegivel"]) == Decimal("600")
    assert Decimal(res["totais_por_unidade"]["L"]["v_elegivel"]) == Decimal("120")


@settings(max_examples=40, deadline=None)
@given(
    v_tot=st.decimals(min_value=Decimal("0.01"), max_value=Decimal("1000000.00"), places=2),
    frac_dev=st.decimals(min_value=Decimal("0"), max_value=Decimal("0.9"), places=4),
    pct=st.decimals(min_value=Decimal("0"), max_value=Decimal("1"), places=4),
)
def test_hypothesis_invariantes_decimal_mercado_interno(
    v_tot: Decimal, frac_dev: Decimal, pct: Decimal
):
    dev_pre = (v_tot * frac_dev).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    p = _payload_base(
        custo_irpj=str(v_tot),
        regime_ent="RATEIO_PARCIAL" if pct < Decimal("1") else "CUMULATIVO_2026",
        cod_inc_trib=3,
        pct_elegivel=str(pct),
        desc_est="3" if pct < Decimal("1") else "1",
    )
    if dev_pre > Decimal("0"):
        p["eventos"] = [
            {
                "id": _uid(),
                "parcela_id": p["parcelas"][0]["id"],
                "tipo_evento": "DEV_COMPRA",
                "dt_emissao_origem": "2026-11-01",
                "dt_hora_evento": "2027-02-01T10:00:00",
                "valor_fiscal_evento": str(dev_pre),
            }
        ]

    res1 = calcular_credito_estoque_cbs(p)
    res2 = calcular_credito_estoque_cbs(copy.deepcopy(p))

    mem = res1["memorias"][0]
    v_tot_out = Decimal(mem["v_tot"])
    est_imp_out = Decimal(mem["est_imp"])
    v_el_out = Decimal(mem["v_elegivel"])

    assert v_tot_out.is_finite()
    assert est_imp_out >= Decimal("0")
    assert v_el_out >= Decimal("0")
    assert v_tot_out == est_imp_out + v_el_out

    for grp in res1["agrupamentos_f150"]:
        assert Decimal(grp["vl_bc_est"]) == Decimal(grp["vl_tot_est"]) - Decimal(grp["est_imp"])
        assert Decimal(grp["vl_bc_est"]) > Decimal("0")

    assert res1["content_hash_sha256"] == res2["content_hash_sha256"]


def test_e7a_st_monofasico_lista_fechada_art605_ii() -> None:
    # Telha de fibrocimento (68118200) fora do Art. 605 II deve ser glosada
    p_telha = _payload_base(
        custo_irpj="3100.00",
        regime_ent="ST_MONOFASICO",
        cod_inc_trib=2,
        desc_est=None,
    )
    p_telha["itens"][0]["ncm"] = "68118200"
    res_telha = calcular_credito_estoque_cbs(p_telha)
    assert res_telha["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
    assert res_telha["memorias"][0]["motivo_detalhado"] == "GLOSA_ST_MONOFASICO_FORA_ART605_II"
    assert res_telha["resumo"]["credito_legal_total"] == "0"

    # Medicamento (30049099) pertence ao Art. 605 II e recebe DESC_EST 5 automatico
    p_med = _payload_base(
        custo_irpj="2000.00",
        regime_ent="ST_MONOFASICO",
        cod_inc_trib=1,
        desc_est=None,
    )
    p_med["itens"][0]["ncm"] = "30049099"
    res_med = calcular_credito_estoque_cbs(p_med)
    assert res_med["memorias"][0]["status_elegibilidade"] == "ELEGIVEL"
    assert res_med["agrupamentos_f150"][0]["desc_est"] == "5"


def test_e7a_chave_dv_invalido_e_confirmacao_alternativa() -> None:
    p = _payload_base(custo_irpj="1000.00", regime_ent="CUMULATIVO_2026", cod_inc_trib=2)
    p["parcelas"][0]["doc_fiscal_idoneo"] = False
    p["parcelas"][0]["metadata_json"] = {"chave_dv_invalido": True}
    res_pend = calcular_credito_estoque_cbs(p)
    assert res_pend["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert res_pend["memorias"][0]["motivo_detalhado"] == "PENDENTE_CHAVE_DV_INVALIDO"
    assert res_pend["resumo"]["credito_potencial_pendente"] == "92.50"

    p["parcelas"][0]["metadata_json"] = {
        "chave_dv_invalido": True,
        "confirmar_chave_alternativa": True,
    }
    res_ok = calcular_credito_estoque_cbs(p)
    assert res_ok["memorias"][0]["status_elegibilidade"] == "ELEGIVEL"
    assert Decimal(res_ok["resumo"]["credito_legal_total"]) == Decimal("92.50")
    assert any(a["codigo"] == "CHAVE_ALTERNATIVA_CONFIRMADA" for a in res_ok["alertas"])


def test_e7a_decisao_tipo_item_05_06_e_resumo_por_produto() -> None:
    p = _payload_base(
        custo_irpj="1000.00",
        tipo_item="05",
        regime_ent="CUMULATIVO_2026",
        cod_inc_trib=2,
    )
    p["parcelas"][0]["metadata_json"] = {"decisao_tipo_item_05_06": "ELEGIVEL", "overrides": [{"campo": "decisao"}]}
    res_el = calcular_credito_estoque_cbs(p)
    assert res_el["memorias"][0]["status_elegibilidade"] == "ELEGIVEL"
    assert len(res_el["resumo_por_produto"]) == 1
    prod = res_el["resumo_por_produto"][0]
    assert prod["sku"] == "SKU-001"
    assert prod["possui_override"] is True
    assert prod["cbs_mensal_1_12"] == "7.71"

    p["parcelas"][0]["metadata_json"] = {"decisao_tipo_item_05_06": "INELEGIVEL"}
    res_in = calcular_credito_estoque_cbs(p)
    assert res_in["memorias"][0]["status_elegibilidade"] == "INELEGIVEL"
    assert res_in["memorias"][0]["motivo_detalhado"] == "GLOSA_DECISAO_FISCAL_05_06"


def test_e7a_cbs_contingente_judicial_isolado_por_parcela() -> None:
    p = _payload_base(custo_irpj="1000.00")
    est_id = p["estabelecimentos"][0]["id"]
    item2_id = _uid()
    p["itens"].append(
        {
            "id": item2_id,
            "estabelecimento_id": est_id,
            "id_item_sku": "SKU-JUD",
            "descricao_item": "Item com Processo Sem Transito",
            "ncm": "25232910",
            "tipo_item_sped": "00",
            "ind_prop": 0,
            "condicao_estado_bem": "NOVO",
            "unidade_medida": "UN",
            "quantidade": "10",
            "custo_unitario_irpj": "100.00",
            "custo_total_irpj": "1000.00",
        }
    )
    p["parcelas"].append(
        {
            **copy.deepcopy(p["parcelas"][0]),
            "id": _uid(),
            "inventario_item_id": item2_id,
        }
    )
    p["processos"] = [
        {
            "num_proc": "50099988820264047000",
            "ind_proc": "1",
            "transito_em_julgado": False,
            "aliq_pis_auth": "2.65",
            "aliq_cofins_auth": "8.60",
            "escopo_json": {"skus": ["SKU-JUD"]},
        }
    ]
    res = calcular_credito_estoque_cbs(p)
    mem_comum = next(m for m in res["memorias"] if m["sku"] == "SKU-001")
    mem_jud = next(m for m in res["memorias"] if m["sku"] == "SKU-JUD")
    assert Decimal(mem_comum["cbs_contingente_judicial"]) == Decimal("0")
    assert Decimal(mem_jud["cbs_contingente_judicial"]) == Decimal("20")


def test_t29_adi_rfb_10_2026_simples_hibrido_regular_elegivel_com_travas_art605_613() -> None:
    p = _payload_base(
        custo_irpj="1000.00",
        regime_ent="SIMPLES_NACIONAL_2026",
        cod_inc_trib=2,
        desc_est="1",
    )
    p["lote"]["regime_cbs_2027"] = "SIMPLES_HIBRIDO_REGULAR"
    p["lote"]["regime_irpj_2026"] = "SIMPLES_NACIONAL"

    est_id = p["estabelecimentos"][0]["id"]
    item_imp = _uid()
    parc_imp = _uid()
    item_pf = _uid()
    parc_pf = _uid()
    item_uso = _uid()
    parc_uso = _uid()

    p["itens"].extend(
        [
            {
                "id": item_imp,
                "estabelecimento_id": est_id,
                "id_item_sku": "SKU-IMP-SN",
                "descricao_item": "Insumo Importado Simples Hibrido",
                "ncm": "84821010",
                "tipo_item_sped": "00",
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "UN",
                "quantidade": "10",
                "custo_unitario_irpj": "200.00",
                "custo_total_irpj": "2000.00",
            },
            {
                "id": item_pf,
                "estabelecimento_id": est_id,
                "id_item_sku": "SKU-PF-SN",
                "descricao_item": "Compra de Pessoa Fisica",
                "ncm": "84821010",
                "tipo_item_sped": "00",
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "UN",
                "quantidade": "5",
                "custo_unitario_irpj": "100.00",
                "custo_total_irpj": "500.00",
            },
            {
                "id": item_uso,
                "estabelecimento_id": est_id,
                "id_item_sku": "SKU-USO-SN",
                "descricao_item": "Material de Uso e Consumo 07",
                "ncm": "84821010",
                "tipo_item_sped": "07",
                "ind_prop": 0,
                "condicao_estado_bem": "NOVO",
                "unidade_medida": "UN",
                "quantidade": "5",
                "custo_unitario_irpj": "100.00",
                "custo_total_irpj": "500.00",
            },
        ]
    )
    p["parcelas"].extend(
        [
            {
                "id": parc_imp,
                "inventario_item_id": item_imp,
                "origem_aquisicao": "IMPORTADO",
                "modalidade_aliquota": "AD_VALOREM",
                "tipo_fornecedor": "EXTERIOR",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": "SIMPLES_NACIONAL_2026",
                "pct_elegivel_abertura": "1",
                "qtd_parcela": "10",
                "custo_irpj_parcela": "2000.00",
                "desc_est_codigo": "2",
                "cst_pis": "50",
                "cst_cofins": "50",
            },
            {
                "id": parc_pf,
                "inventario_item_id": item_pf,
                "origem_aquisicao": "NACIONAL",
                "modalidade_aliquota": "AD_VALOREM",
                "tipo_fornecedor": "PESSOA_FISICA",
                "chave_doc": "41261000842602000277550040004033001047846354",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": "SIMPLES_NACIONAL_2026",
                "pct_elegivel_abertura": "1",
                "qtd_parcela": "5",
                "custo_irpj_parcela": "500.00",
                "desc_est_codigo": "1",
                "cst_pis": "50",
                "cst_cofins": "50",
            },
            {
                "id": parc_uso,
                "inventario_item_id": item_uso,
                "origem_aquisicao": "NACIONAL",
                "modalidade_aliquota": "AD_VALOREM",
                "tipo_fornecedor": "PJ_REGIME_NORMAL",
                "chave_doc": "41261000842602000277550040004033001047846354",
                "doc_fiscal_idoneo": True,
                "regime_entrada_pis_cofins": "SIMPLES_NACIONAL_2026",
                "pct_elegivel_abertura": "1",
                "qtd_parcela": "5",
                "custo_irpj_parcela": "500.00",
                "desc_est_codigo": "1",
                "cst_pis": "50",
                "cst_cofins": "50",
            },
        ]
    )
    p["detalhes_importacao"] = [
        {
            "parcela_id": parc_imp,
            "numero_di_duimp": "26/1234000-1",
            "data_importacao": "2026-06-10",
            "quantidade_importada": "10",
            "quantidade_saldo_elegivel": "10",
            "valor_aduaneiro": "2000.00",
            "pis_imp_efetivamente_pago": "42.00",
            "cofins_imp_paga_bruta": "205.00",
            "adicional_cofins_art8_p21_pago": "12.00",
            "aliq_pis_imp": "2.10",
            "aliq_cofins_imp_cheia": "10.25",
        }
    ]

    res = calcular_credito_estoque_cbs(p)
    assert res["ok"] is True
    assert any(a["codigo"] == "ALERTA_ADI_RFB_10_2026_COMPLIANCE" for a in res["alertas"])

    mem_nac = next(m for m in res["memorias"] if m["sku"] == "SKU-001")
    mem_imp = next(m for m in res["memorias"] if m["sku"] == "SKU-IMP-SN")
    mem_pf = next(m for m in res["memorias"] if m["sku"] == "SKU-PF-SN")
    mem_uso = next(m for m in res["memorias"] if m["sku"] == "SKU-USO-SN")

    assert mem_nac["status_elegibilidade"] == "ELEGIVEL"
    assert mem_nac["regra_id"] == "CBS_EST_010"
    assert Decimal(mem_nac["cbs_total_legal"]) == Decimal("92.5")

    assert mem_imp["status_elegibilidade"] == "ELEGIVEL"
    assert mem_imp["regra_id"] == "CBS_EST_010"
    # Importado sem § 21: 42.00 + (205.00 - 12.00) = 235.00
    assert Decimal(mem_imp["cbs_total_legal"]) == Decimal("235")

    assert mem_pf["status_elegibilidade"] == "INELEGIVEL"
    assert mem_pf["motivo_detalhado"] == "GLOSA_FORNECEDOR_PF"
    assert mem_uso["status_elegibilidade"] == "INELEGIVEL"
    assert mem_uso["motivo_detalhado"] == "GLOSA_TIPO_ITEM_EXCLUIDO"

    # Total legal exato = 92.50 + 235.00 = 327.50
    assert Decimal(res["resumo"]["credito_legal_total"]) == Decimal("327.5")


def test_t30_adi_rfb_10_2026_simples_das_permanece_bloqueado() -> None:
    for regime_vedado in ("SIMPLES_DAS", "IMUNE"):
        p = _payload_base()
        p["lote"]["regime_cbs_2027"] = regime_vedado
        with pytest.raises(LoteInvalidoError) as exc:
            calcular_credito_estoque_cbs(p)
        assert exc.value.codigo == "REGIME_CBS_NAO_REGULAR"


def test_t31_simples_nacional_2026_em_empresa_nao_simples_pendente_analise() -> None:
    p = _payload_base(
        custo_irpj="1000.00",
        regime_ent="SIMPLES_NACIONAL_2026",
        cod_inc_trib=1,
    )
    p["lote"]["regime_cbs_2027"] = "REGULAR"
    p["lote"]["regime_irpj_2026"] = "LUCRO_REAL"
    res = calcular_credito_estoque_cbs(p)
    assert res["memorias"][0]["status_elegibilidade"] == "PENDENTE_ANALISE"
    assert res["memorias"][0]["motivo_detalhado"] == "PENDENTE_CONFERENCIA_REGIME_SIMPLES_2026"
    assert res["memorias"][0]["regra_id"] == "CBS_EST_010"
    assert Decimal(res["resumo"]["credito_potencial_pendente"]) == Decimal("92.50")
