/**
 * Helpers puros de Consolidação por Produto (SKU), Detecção de Conflito de Regime
 * e Trilha de Overrides do Saneamento Fino (100% isomórfico DEP-1 — zero node:*).
 */

import { DecimalHalfUp } from '../math/decimal-fiscal';
import type { LoteEstoqueCbsCompleto } from '../types/credito-estoque';

const ZERO = new DecimalHalfUp(0);
const DOZE = new DecimalHalfUp(12);
const ALIQUOTA_POTENCIAL = new DecimalHalfUp('0.0925');

function toDec(val: unknown, fallback = '0'): InstanceType<typeof DecimalHalfUp> {
  if (val === null || val === undefined || val === '') return new DecimalHalfUp(fallback);
  const str = String(val).trim().replace(',', '.');
  const d = new DecimalHalfUp(str);
  return d.isFinite() ? d : new DecimalHalfUp(fallback);
}

export interface AlertaComplianceSimplesHibrido {
  ativo: boolean;
  regraId: 'CBS_EST_010';
  pendenciaRelacionada: 'CBS_EST_PEND_05';
  titulo: string;
  mensagem: string;
  checklist: string[];
}

export interface ConflitoRegimeCumulativo {
  detectado: boolean;
  codIncTribAtual: number;
  parcelasCumulativasCount: number;
  valorEmRiscoGlosa: string;
  sugestaoCodIncTrib: 2;
  mensagem: string;
  alertaComplianceSimplesHibrido: AlertaComplianceSimplesHibrido;
}

export function detectarAlertaComplianceSimplesHibrido(
  lote: { regime_cbs_2027?: unknown; regime_irpj_2026?: unknown } | null | undefined
): AlertaComplianceSimplesHibrido {
  const regimeCbs = String(lote?.regime_cbs_2027 ?? '').trim().toUpperCase();
  const ativo = regimeCbs === 'SIMPLES_HIBRIDO_REGULAR';

  if (!ativo) {
    return {
      ativo: false,
      regraId: 'CBS_EST_010',
      pendenciaRelacionada: 'CBS_EST_PEND_05',
      titulo: '',
      mensagem: '',
      checklist: [],
    };
  }

  return {
    ativo: true,
    regraId: 'CBS_EST_010',
    pendenciaRelacionada: 'CBS_EST_PEND_05',
    titulo: 'Conformidade Obrigatória Simples Híbrido — ADI RFB nº 10/2026 (DOU 16/12/2026)',
    mensagem:
      'Optante pelo Simples Nacional no regime regular da CBS (Simples Híbrido) tem direito ao crédito presumido de estoque (9,25% mercado interno / valor efetivo importado sem § 21), mediante cumprimento integral dos arts. 605 a 613 do Dec. nº 12.955/2026 (suspensão jan–fev/2027 e início em 01/03/2027 pela Resolução CGSN nº 200/2026) e monitoramento de CBS_EST_PEND_05.',
    checklist: [
      'Livro de Inventário escriturado na data-base padrão de 28/02/2027 (ou opção comparativa 31/12/2026 — P&R RFB Q1 e ADIs STF 8.053/8.071).',
      'NF-es e DIs/DUIMPs idôneas de compra com comprovação de estoque próprio e novo (art. 605; CST 04 elegível no rol art. 605, II).',
      'Guarda documental mínima de 5 anos contados a partir do 1º período de utilização do crédito (Dec. nº 13.194/2026, art. 606 §§ 3º–4º).',
      'Acompanhar orientação RFB/SPED (CBS_EST_PEND_05) sobre preenchimento do 0110/DESC_EST no Registro F150 por optantes dispensados da EFD em 2026.',
    ],
  };
}

export function detectarConflitoRegimeCumulativo(
  lote: {
    cod_inc_trib_2026?: unknown;
    status_lote?: unknown;
    regime_cbs_2027?: unknown;
    regime_irpj_2026?: unknown;
  } | null | undefined,
  parcelas: Array<Record<string, unknown>>
): ConflitoRegimeCumulativo {
  const alertaComplianceSimplesHibrido = detectarAlertaComplianceSimplesHibrido(lote);
  const codInc = Number(lote?.cod_inc_trib_2026 ?? 1);
  const regimeCbs = String(lote?.regime_cbs_2027 ?? '').trim().toUpperCase();
  const regimeIrpj = String(lote?.regime_irpj_2026 ?? '').trim().toUpperCase();

  if (
    codInc !== 1 ||
    regimeCbs === 'SIMPLES_HIBRIDO_REGULAR' ||
    regimeIrpj === 'SIMPLES_NACIONAL'
  ) {
    return {
      detectado: false,
      codIncTribAtual: codInc,
      parcelasCumulativasCount: 0,
      valorEmRiscoGlosa: '0.00',
      sugestaoCodIncTrib: 2,
      mensagem: '',
      alertaComplianceSimplesHibrido,
    };
  }

  let count = 0;
  let valorRisco = ZERO;
  for (const p of parcelas) {
    const reg = String(p.regime_entrada_pis_cofins ?? '').trim().toUpperCase();
    if (reg === 'CUMULATIVO' || reg === 'CUMULATIVO_2026') {
      count++;
      valorRisco = valorRisco.plus(toDec(p.custo_irpj_parcela));
    }
  }

  if (count === 0) {
    return {
      detectado: false,
      codIncTribAtual: codInc,
      parcelasCumulativasCount: 0,
      valorEmRiscoGlosa: '0.00',
      sugestaoCodIncTrib: 2,
      mensagem: '',
      alertaComplianceSimplesHibrido,
    };
  }

  const valorFmt = valorRisco.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP).toFixed(2);
  return {
    detectado: true,
    codIncTribAtual: codInc,
    parcelasCumulativasCount: count,
    valorEmRiscoGlosa: valorFmt,
    sugestaoCodIncTrib: 2,
    mensagem:
      `Conflito de regime em 2026: lote configurado com COD_INC_TRIB = 1 (Exclusivo Não-Cumulativo), porém ${count} parcela(s) (${valorFmt} em estoque) possuem entrada CUMULATIVO_2026, sujeita(s) à glosa total (GLOSA_INCOMPATIVEL_REGIME). Corrija para COD_INC_TRIB = 2 (Cumulativo/SN) ou 3 (Misto) se aplicável.`,
    alertaComplianceSimplesHibrido,
  };
}

export type StatusConsolidadoProduto =
  | 'ELEGIVEL'
  | 'ELEGIVEL_PARCIAL'
  | 'INELEGIVEL'
  | 'PENDENTE_ANALISE';

export interface ResumoProdutoEstoqueCbs {
  cnpj_estabelecimento: string;
  cod_deposito: string;
  inventario_item_id: string;
  parcelaIds: string[];
  sku: string;
  descricao_item: string;
  ncm: string;
  tipo_item_sped: string;
  unidade_medida: string;
  quantidade: string;
  custo_unitario_irpj: string;
  custo_total_irpj: string;
  modalidade_aliquota: 'AD_VALOREM' | 'AD_REM';
  unidade_calculo: string;
  v_tot: string;
  est_imp: string;
  v_elegivel: string;
  aliquota_ou_regra: string;
  cbs_total_legal: string;
  cbs_mensal_1_12: string;
  credito_potencial_pendente: string;
  cbs_contingente_judicial: string;
  qtd_parcelas: number;
  possui_override: boolean;
  possui_chave_dv_invalido: boolean;
  alertaSemTransito: boolean;
  status_consolidado: StatusConsolidadoProduto;
  motivos: string[];
  regraIds: string[];
}

export function consolidarProdutosEstoqueCbs(
  completo: LoteEstoqueCbsCompleto | null | undefined
): ResumoProdutoEstoqueCbs[] {
  if (!completo) return [];

  const estabsMap = new Map<string, Record<string, unknown>>();
  for (const est of completo.estabelecimentos) {
    estabsMap.set(String(est.id ?? ''), est);
  }

  const memPorParcela = new Map<string, Record<string, unknown>>();
  for (const m of completo.memorias) {
    memPorParcela.set(String(m.parcela_id ?? ''), m);
  }

  const parcelasPorItem = new Map<string, Array<Record<string, unknown>>>();
  for (const p of completo.parcelas) {
    const itemId = String(p.inventario_item_id ?? '');
    const arr = parcelasPorItem.get(itemId) ?? [];
    arr.push(p);
    parcelasPorItem.set(itemId, arr);
  }

  const detalhesImpMap = new Map<string, Record<string, unknown>>();
  for (const d of completo.detalhesImportacao) {
    detalhesImpMap.set(String(d.parcela_id ?? ''), d);
  }

  const saida: ResumoProdutoEstoqueCbs[] = [];

  for (const it of completo.itens) {
    const itemId = String(it.id ?? '');
    const est = estabsMap.get(String(it.estabelecimento_id ?? ''));
    const cnpjEstab = String(
      est?.cnpj_estabelecimento ?? completo.lote.cnpj_matriz ?? ''
    ).trim();
    const codDeposito = String(it.cod_deposito ?? 'PRINCIPAL').trim() || 'PRINCIPAL';
    const sku = String(it.id_item_sku ?? '-');
    const descricao = String(it.descricao_item ?? 'Item sem descrição');
    const ncm = String(it.ncm ?? '-');
    const tipoItem = String(it.tipo_item_sped ?? '00');
    const unidadeMedida = String(it.unidade_medida ?? 'UN');
    const qtdItem = toDec(it.quantidade);
    const custoUnit = toDec(it.custo_unitario_irpj);
    const custoTotal = toDec(it.custo_total_irpj);

    const parcelas = parcelasPorItem.get(itemId) ?? [];
    const parcelaIds: string[] = [];
    const statuses = new Set<StatusConsolidadoProduto>();
    const motivos: string[] = [];
    const regraIds: string[] = [];
    const aliquotasSet: string[] = [];

    let vTotAcc = ZERO;
    let estImpAcc = ZERO;
    let vElegivelAcc = ZERO;
    let cbsTotalAcc = ZERO;
    let potencialAcc = ZERO;
    let contingenteAcc = ZERO;
    let modalidade: 'AD_VALOREM' | 'AD_REM' = 'AD_VALOREM';
    let unidadeCalc = 'BRL';
    let possuiOverride = false;
    let possuiChaveDvInvalido = false;
    let alertaSemTransito = false;

    for (const p of parcelas) {
      const pId = String(p.id ?? '');
      parcelaIds.push(pId);
      const mem = memPorParcela.get(pId);
      const imp = detalhesImpMap.get(pId);
      const meta =
        p.metadata_json && typeof p.metadata_json === 'object'
          ? (p.metadata_json as Record<string, unknown>)
          : {};

      if (Array.isArray(meta.overrides) && meta.overrides.length > 0) {
        possuiOverride = true;
      }
      if (Boolean(meta.chave_dv_invalido) && !Boolean(meta.confirmar_chave_alternativa)) {
        possuiChaveDvInvalido = true;
      }
      if (Boolean(mem?.alerta_processo_sem_transito ?? p.alerta_processo_sem_transito)) {
        alertaSemTransito = true;
      }

      const modalParc = String(p.modalidade_aliquota ?? 'AD_VALOREM').toUpperCase();
      if (modalParc === 'AD_REM') {
        modalidade = 'AD_REM';
        unidadeCalc = String(
          mem?.unidade ?? imp?.unidade_tributacao_imp ?? unidadeMedida ?? 'UN'
        );
      }

      const stRaw = String(
        mem?.status_elegibilidade ?? p.status_elegibilidade ?? 'PENDENTE_ANALISE'
      );
      const st: StatusConsolidadoProduto =
        stRaw === 'ELEGIVEL' || stRaw === 'ELEGIVEL_PARCIAL' || stRaw === 'INELEGIVEL'
          ? stRaw
          : 'PENDENTE_ANALISE';
      statuses.add(st);

      const mot = String(
        mem?.motivo_detalhado ??
          p.motivo_classificacao ??
          (possuiChaveDvInvalido ? 'PENDENTE_CHAVE_DV_INVALIDO' : 'AGUARDANDO_APURACAO')
      ).trim();
      if (mot && !motivos.includes(mot)) motivos.push(mot);

      const regId = String(mem?.regra_id ?? p.regra_id_aplicada ?? '').trim();
      if (regId && !regraIds.includes(regId)) regraIds.push(regId);

      let vTotP: InstanceType<typeof DecimalHalfUp>;
      if (modalParc === 'AD_REM') {
        if (imp && imp.quantidade_saldo_elegivel !== undefined && imp.quantidade_saldo_elegivel !== null) {
          const saldo = toDec(imp.quantidade_saldo_elegivel);
          const fator = toDec(imp.fator_conversao_unid ?? '1', '1');
          vTotP = saldo.times(fator);
        } else {
          vTotP = toDec(p.qtd_parcela ?? '0');
        }
      } else {
        vTotP = toDec(mem?.v_tot ?? p.custo_irpj_parcela ?? '0');
      }
      const estImpP =
        mem?.est_imp !== undefined && mem?.est_imp !== null
          ? toDec(mem.est_imp)
          : st === 'INELEGIVEL' || st === 'PENDENTE_ANALISE'
            ? vTotP
            : ZERO;
      const vElegP = toDec(mem?.v_elegivel ?? '0');
      const cbsP = toDec(mem?.cbs_total_legal ?? '0');
      const contP = toDec(mem?.cbs_contingente_judicial ?? '0');

      vTotAcc = vTotAcc.plus(vTotP);
      estImpAcc = estImpAcc.plus(estImpP);
      vElegivelAcc = vElegivelAcc.plus(vElegP);
      cbsTotalAcc = cbsTotalAcc.plus(cbsP);
      contingenteAcc = contingenteAcc.plus(contP);

      if (st === 'PENDENTE_ANALISE') {
        const pct = toDec(p.pct_elegivel_abertura ?? '1', '1');
        potencialAcc = potencialAcc.plus(vTotP.times(pct).times(ALIQUOTA_POTENCIAL));
      }

      const origemP = String(p.origem_aquisicao ?? 'NACIONAL').toUpperCase();
      const rotuloAliq =
        modalParc === 'AD_REM'
          ? `AD_REM (${unidadeCalc})`
          : origemP === 'IMPORTADO'
            ? 'Valor Efetivo DI'
            : '9,25% (1,65% + 7,60%)';
      if (!aliquotasSet.includes(rotuloAliq)) aliquotasSet.push(rotuloAliq);
    }

    let statusConsolidado: StatusConsolidadoProduto = 'PENDENTE_ANALISE';
    if (statuses.size > 0) {
      if (statuses.size === 1) {
        statusConsolidado = Array.from(statuses)[0];
      } else if (statuses.has('ELEGIVEL') || statuses.has('ELEGIVEL_PARCIAL')) {
        statusConsolidado = 'ELEGIVEL_PARCIAL';
      } else if (statuses.has('PENDENTE_ANALISE')) {
        statusConsolidado = 'PENDENTE_ANALISE';
      } else {
        statusConsolidado = 'INELEGIVEL';
      }
    }

    const cbsMensal = cbsTotalAcc
      .div(DOZE)
      .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
      .toFixed(2);

    saida.push({
      cnpj_estabelecimento: cnpjEstab,
      cod_deposito: codDeposito,
      inventario_item_id: itemId,
      parcelaIds,
      sku,
      descricao_item: descricao,
      ncm,
      tipo_item_sped: tipoItem,
      unidade_medida: unidadeMedida,
      quantidade: qtdItem.toString(),
      custo_unitario_irpj: custoUnit.toString(),
      custo_total_irpj: custoTotal.toString(),
      modalidade_aliquota: modalidade,
      unidade_calculo: unidadeCalc,
      v_tot: vTotAcc.toString(),
      est_imp: estImpAcc.toString(),
      v_elegivel: vElegivelAcc.toString(),
      aliquota_ou_regra: aliquotasSet.join(' | ') || '9,25% (1,65% + 7,60%)',
      cbs_total_legal: cbsTotalAcc.toString(),
      cbs_mensal_1_12: cbsMensal,
      credito_potencial_pendente: potencialAcc
        .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
        .toFixed(2),
      cbs_contingente_judicial: contingenteAcc
        .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
        .toFixed(2),
      qtd_parcelas: parcelas.length,
      possui_override: possuiOverride,
      possui_chave_dv_invalido: possuiChaveDvInvalido,
      alertaSemTransito,
      status_consolidado: statusConsolidado,
      motivos: motivos.sort((a, b) => a.localeCompare(b)),
      regraIds,
    });
  }

  return saida.sort((a, b) => a.sku.localeCompare(b.sku));
}

export interface RegistroOverrideSaneamento {
  timestamp: string;
  acao: string;
  sku: string;
  parcela_id: string | null;
  campo: string;
  antes: string;
  depois: string;
  justificativa: string;
  responsavel: string;
}

function formatarValorCampoDiff(v: unknown): string {
  if (v === null || v === undefined || v === '') return '-';
  if (typeof v === 'boolean') return v ? 'SIM' : 'NÃO';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function extrairTrilhaOverridesLote(
  completo: LoteEstoqueCbsCompleto | null | undefined
): RegistroOverrideSaneamento[] {
  if (!completo) return [];
  const registros: RegistroOverrideSaneamento[] = [];
  const chavesVistas = new Set<string>();
  const chavesComplementares = new Set<string>();

  for (const log of completo.auditoriaLog) {
    const acao = String(log.acao ?? '');
    if (
      acao !== 'SANEAMENTO_FINO_PARCELA' &&
      acao !== 'SANEAMENTO_EM_LOTE_PARCELAS' &&
      acao !== 'CABECALHO_LOTE_ATUALIZADO'
    ) {
      continue;
    }

    const detalhes =
      log.detalhes_json && typeof log.detalhes_json === 'object'
        ? (log.detalhes_json as Record<string, unknown>)
        : {};
    const ts = String(log.created_at ?? detalhes.timestamp ?? '');
    const responsavel = String(detalhes.responsavel ?? log.usuario_responsavel ?? '-');
    const justificativa = String(detalhes.justificativa ?? '-');
    const sku = String(detalhes.sku ?? (acao === 'CABECALHO_LOTE_ATUALIZADO' ? 'LOTE_CABECALHO' : 'LOTE_PARCELAS'));
    const parcelaId = detalhes.parcelaId ? String(detalhes.parcelaId) : null;

    const antes =
      detalhes.antes && typeof detalhes.antes === 'object'
        ? (detalhes.antes as Record<string, unknown>)
        : {};
    const depois =
      detalhes.depois && typeof detalhes.depois === 'object'
        ? (detalhes.depois as Record<string, unknown>)
        : {};

    const campos = new Set([...Object.keys(antes), ...Object.keys(depois)]);
    if (campos.size === 0) {
      const chave = `${ts}|${acao}|${sku}|${parcelaId ?? ''}|geral`;
      if (!chavesVistas.has(chave)) {
        chavesVistas.add(chave);
        registros.push({
          timestamp: ts,
          acao,
          sku,
          parcela_id: parcelaId,
          campo: 'alteracao_em_lote',
          antes: '-',
          depois: JSON.stringify(depois),
          justificativa,
          responsavel,
        });
      }
      continue;
    }

    for (const campo of campos) {
      const valAntes = formatarValorCampoDiff(antes[campo]);
      const valDepois = formatarValorCampoDiff(depois[campo]);
      if (valAntes === valDepois) continue;
      const chave = `${ts}|${acao}|${sku}|${parcelaId ?? ''}|${campo}`;
      if (chavesVistas.has(chave)) continue;
      chavesVistas.add(chave);
      chavesComplementares.add(`${parcelaId ?? ''}|${campo}|${justificativa}|${responsavel}`);
      registros.push({
        timestamp: ts,
        acao,
        sku,
        parcela_id: parcelaId,
        campo,
        antes: valAntes,
        depois: valDepois,
        justificativa,
        responsavel,
      });
    }
  }

  // Fallback complementar caso metadata_json.overrides possua registros ainda não refletidos no log
  const itensMap = new Map<string, Record<string, unknown>>();
  for (const it of completo.itens) {
    itensMap.set(String(it.id ?? ''), it);
  }
  for (const p of completo.parcelas) {
    const meta =
      p.metadata_json && typeof p.metadata_json === 'object'
        ? (p.metadata_json as Record<string, unknown>)
        : null;
    if (!meta || !Array.isArray(meta.overrides)) continue;
    const it = itensMap.get(String(p.inventario_item_id ?? ''));
    const sku = String(it?.id_item_sku ?? '-');
    const pId = String(p.id ?? '');

    for (const ovRaw of meta.overrides) {
      if (!ovRaw || typeof ovRaw !== 'object') continue;
      const ov = ovRaw as Record<string, unknown>;
      const ts = String(ov.timestamp ?? '');
      const acao = String(ov.acao ?? 'SANEAMENTO_FINO_PARCELA');
      const responsavel = String(ov.responsavel ?? '-');
      const justificativa = String(ov.justificativa ?? '-');
      const alteracoes =
        ov.alteracoes && typeof ov.alteracoes === 'object'
          ? (ov.alteracoes as Record<string, unknown>)
          : {};
      for (const [campo, diffObj] of Object.entries(alteracoes)) {
        const diff =
          diffObj && typeof diffObj === 'object' ? (diffObj as Record<string, unknown>) : {};
        const chaveComp = `${pId}|${campo}|${justificativa}|${responsavel}`;
        if (chavesComplementares.has(chaveComp)) continue;
        chavesComplementares.add(chaveComp);
        registros.push({
          timestamp: ts,
          acao,
          sku,
          parcela_id: pId,
          campo,
          antes: formatarValorCampoDiff(diff.antes),
          depois: formatarValorCampoDiff(diff.depois),
          justificativa,
          responsavel,
        });
      }
    }
  }

  return registros.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
