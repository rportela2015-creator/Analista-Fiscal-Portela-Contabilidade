/**
 * Motor determinístico de conciliação cruzada SPED/ECD × Estoque CBS e Radar Preventivo PUC (1950/1959).
 *
 * Arquitetura DEP-1: 100% isomórfico (zero imports `node:*`), precisão `DecimalHalfEven`,
 * 100% determinístico (zero dependência de IA externa).
 */

import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';

type Dec = InstanceType<typeof DecimalHalfEven>;
import type {
  AlertaAntiDuploCreditoItem,
  DivergenciaBlocoHErp,
  DivergenciaEcdConta,
  LoteEstoqueCbsCompleto,
  PreviaRegistro1950,
  PreviaRegistro1959,
  ResultadoAntiDuploCredito,
  ResultadoBlocoH,
  ResultadoBlocoK,
  ResultadoConciliacaoBlocoH,
  ResultadoConciliacaoEcd,
  ResultadoConciliacaoSpedLote,
  ResultadoEcd,
  ResultadoEfdContribuicoes,
  ResultadoRadarPuc1950_1959,
  ResultadoSugestoesBlocoK,
  SaldoCreditoPeriodoContrib,
  SpedIdentificacaoArquivo,
  StatusDivergenciaBlocoH,
  SugestaoComposicaoBlocoKItem,
} from '@/lib/types/credito-estoque';

const CSTS_COM_CREDITO_PIS_COFINS = new Set(['50', '51', '52', '53', '54', '55', '56']);
const TOLERANCIA_QTD = new DecimalHalfEven('0.0001');
const TOLERANCIA_MOEDA = new DecimalHalfEven('0.01');

function strVal(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined && val !== null) {
      const s = String(val).trim();
      if (s !== '') return s;
    }
  }
  return '';
}

function decVal(obj: Record<string, unknown>, keys: string[]): Dec {
  for (const key of keys) {
    const raw = obj[key];
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      try {
        return new DecimalHalfEven(String(raw).trim());
      } catch {
        // Ignora campo malformado e tenta próximo alias
      }
    }
  }
  return new DecimalHalfEven(0);
}

function normalizarCnpj(valor: string | null | undefined): string {
  return String(valor ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 14);
}

function normalizarChaveNfe(valor: string | null | undefined): string {
  return String(valor ?? '').replace(/\D/g, '').trim();
}

export function conciliarBlocoH(
  loteCompleto: LoteEstoqueCbsCompleto,
  blocoH: ResultadoBlocoH | null | undefined
): ResultadoConciliacaoBlocoH {
  if (!blocoH) {
    return {
      disponivel: false,
      totalErp: '0.00',
      totalBlocoH: '0.00',
      diferencaTotal: '0.00',
      qtdItensConciliados: 0,
      qtdDivergencias: 0,
      qtdSoNoBlocoH: 0,
      qtdSoNoErp: 0,
      itens: [],
    };
  }

  interface AggErp {
    codItem: string;
    descricao: string | null;
    qtd: Dec;
    vl: Dec;
    indProps: Set<string>;
    ncms: Set<string>;
  }

  interface AggH {
    codItem: string;
    descricao: string | null;
    qtd: Dec;
    vl: Dec;
    indProps: Set<string>;
    codCtas: Set<string>;
    ncms: Set<string>;
  }

  const mapaErp = new Map<string, AggErp>();
  const itemMetaPorId = new Map<string, Record<string, unknown>>();

  for (const item of loteCompleto.itens) {
    const itemId = strVal(item, ['id']);
    if (itemId) itemMetaPorId.set(itemId, item);
    const codItem = strVal(item, ['id_item_sku', 'cod_item', 'codItem']);
    if (!codItem) continue;
    const qtd = decVal(item, ['quantidade', 'qtd']);
    const custoUnit = decVal(item, ['custo_unitario_irpj', 'custo_unitario', 'custoUnitario', 'vl_unit']);
    let vl = decVal(item, ['custo_total_irpj', 'vl_item', 'valor_estoque_total']);
    if (vl.isZero() && !qtd.isZero() && !custoUnit.isZero()) {
      vl = qtd.times(custoUnit);
    }
    const atual = mapaErp.get(codItem) ?? {
      codItem,
      descricao: strVal(item, ['descricao_item', 'descricao', 'descr_item']) || null,
      qtd: new DecimalHalfEven(0),
      vl: new DecimalHalfEven(0),
      indProps: new Set<string>(),
      ncms: new Set<string>(),
    };
    atual.qtd = atual.qtd.plus(qtd);
    atual.vl = atual.vl.plus(vl);
    const indProp = strVal(item, ['ind_prop', 'indProp']);
    if (indProp) atual.indProps.add(indProp);
    const ncm = strVal(item, ['ncm', 'cod_ncm']).replace(/\D/g, '');
    if (ncm) atual.ncms.add(ncm);
    mapaErp.set(codItem, atual);
  }

  // Caso algum registro tenha apenas parcelas sem valor preenchido no item, complementa ind_prop
  for (const parcela of loteCompleto.parcelas) {
    const itemPai = itemMetaPorId.get(strVal(parcela, ['inventario_item_id', 'item_id', 'itemId']));
    const codItem =
      strVal(parcela, ['id_item_sku', 'cod_item', 'codItem']) ||
      (itemPai ? strVal(itemPai, ['id_item_sku', 'cod_item', 'codItem']) : '');
    if (!codItem) continue;
    const atual = mapaErp.get(codItem);
    if (!atual) continue;
    const indProp = strVal(parcela, ['ind_prop', 'indProp']);
    if (indProp) atual.indProps.add(indProp);
  }

  const mapaH = new Map<string, AggH>();
  for (const h of blocoH.itensH010) {
    const codItem = h.codItem.trim();
    if (!codItem) continue;
    const atual = mapaH.get(codItem) ?? {
      codItem,
      descricao: h.descrItem ?? null,
      qtd: new DecimalHalfEven(0),
      vl: new DecimalHalfEven(0),
      indProps: new Set<string>(),
      codCtas: new Set<string>(),
      ncms: new Set<string>(),
    };
    atual.qtd = atual.qtd.plus(new DecimalHalfEven(h.qtd || '0'));
    atual.vl = atual.vl.plus(new DecimalHalfEven(h.vlItem || '0'));
    if (h.indProp) atual.indProps.add(h.indProp);
    if (h.codCta) atual.codCtas.add(h.codCta);
    const ncm = String(h.codNcm ?? '').replace(/\D/g, '');
    if (ncm) atual.ncms.add(ncm);
    if (!atual.descricao && h.descrItem) atual.descricao = h.descrItem;
    mapaH.set(codItem, atual);
  }

  const todosCodigos = Array.from(new Set([...mapaErp.keys(), ...mapaH.keys()])).sort();
  let totalErp = new DecimalHalfEven(0);
  let totalBlocoH = new DecimalHalfEven(0);
  let qtdItensConciliados = 0;
  let qtdDivergencias = 0;
  let qtdSoNoBlocoH = 0;
  let qtdSoNoErp = 0;
  const itens: DivergenciaBlocoHErp[] = [];

  for (const codItem of todosCodigos) {
    const erp = mapaErp.get(codItem);
    const h = mapaH.get(codItem);

    const qtdErp = erp?.qtd ?? new DecimalHalfEven(0);
    const vlErp = erp?.vl ?? new DecimalHalfEven(0);
    const qtdH = h?.qtd ?? new DecimalHalfEven(0);
    const vlH = h?.vl ?? new DecimalHalfEven(0);

    totalErp = totalErp.plus(vlErp);
    totalBlocoH = totalBlocoH.plus(vlH);

    const diffQtd = qtdH.minus(qtdErp);
    const diffVl = vlH.minus(vlErp);
    const indPropErp = erp && erp.indProps.size > 0 ? Array.from(erp.indProps).join(',') : null;
    const indPropBlocoH = h && h.indProps.size > 0 ? Array.from(h.indProps).join(',') : null;
    const codCtaBlocoH = h && h.codCtas.size > 0 ? Array.from(h.codCtas).join(',') : null;
    const ncmErp = erp && erp.ncms.size > 0 ? Array.from(erp.ncms)[0] : null;
    const ncmBlocoH = h && h.ncms.size > 0 ? Array.from(h.ncms)[0] : null;

    let status: StatusDivergenciaBlocoH = 'CONCILIADO';
    let acaoRecomendada = 'Item conciliado entre ERP e Bloco H (H010).';

    if (!erp && h) {
      status = 'SO_NO_BLOCO_H';
      qtdSoNoBlocoH += 1;
      acaoRecomendada =
        'Item inventariado no Bloco H (H010) ausente na planilha ERP. Verificar se faltou na carga do lote.';
    } else if (erp && !h) {
      status = 'SO_NO_ERP';
      qtdSoNoErp += 1;
      acaoRecomendada =
        'Item da planilha ERP ausente no Bloco H (H010). Dec. 12.955/2026 art. 608 exige comprovação de posse em 31/12/2026.';
    } else if (indPropErp && indPropBlocoH && indPropErp !== indPropBlocoH) {
      status = 'DIVERGENCIA_IND_PROP';
      qtdDivergencias += 1;
      if (indPropBlocoH.split(',').some((v) => v.trim() === '2')) {
        acaoRecomendada =
          'Bloco H indica estoque de terceiros em poder do informante (IND_PROP=2). Enriquecer lote como INELEGÍVEL (Dec. 12.955/2026, art. 605).';
      } else if (indPropBlocoH.split(',').some((v) => v.trim() === '1')) {
        acaoRecomendada =
          'Bloco H indica estoque próprio em poder de terceiros (IND_PROP=1). Atualizar IND_PROP mantendo elegibilidade sob conferência documental.';
      } else {
        acaoRecomendada = 'Atualizar IND_PROP do lote conforme Bloco H (H010).';
      }
    } else if (diffQtd.abs().greaterThan(TOLERANCIA_QTD)) {
      status = 'DIVERGENCIA_QUANTIDADE';
      qtdDivergencias += 1;
      acaoRecomendada =
        'Ajustar quantidade inventariada no ERP ou retificar EFD ICMS/IPI antes da transmissão do F150.';
    } else if (diffVl.abs().greaterThan(TOLERANCIA_MOEDA)) {
      status = 'DIVERGENCIA_VALOR';
      qtdDivergencias += 1;
      acaoRecomendada =
        'Conferir valorização unitária/total entre custo IRPJ no ERP e H010 (VL_ITEM / VL_ITEM_IR).';
    } else if (ncmErp && ncmBlocoH && ncmErp !== ncmBlocoH) {
      status = 'DIVERGENCIA_NCM';
      qtdDivergencias += 1;
      acaoRecomendada = `Divergência de NCM entre ERP (${ncmErp}) e 0200 (${ncmBlocoH}). Saneamento fiscal recomendado.`;
    } else {
      qtdItensConciliados += 1;
    }

    itens.push({
      codItem,
      descricao: erp?.descricao ?? h?.descricao ?? null,
      status,
      qtdErp: qtdErp.toFixed(6),
      qtdBlocoH: qtdH.toFixed(6),
      diferencaQtd: diffQtd.toFixed(6),
      vlErp: vlErp.toFixed(2),
      vlBlocoH: vlH.toFixed(2),
      diferencaValor: diffVl.toFixed(2),
      indPropErp,
      indPropBlocoH,
      codCtaBlocoH,
      ncmErp,
      ncmBlocoH,
      acaoRecomendada,
    });
  }

  let alertaDataInventario: string | null = null;
  if (blocoH.dtInv && blocoH.dtInv !== '2026-12-31') {
    alertaDataInventario = `H005 DT_INV=${blocoH.dtInv} diverge de 2026-12-31 (Dec. 12.955/2026, art. 608).`;
  } else if (blocoH.motInv && blocoH.motInv !== '01') {
    alertaDataInventario = `H005 MOT_INV=${blocoH.motInv} difere de 01 (inventário de encerramento).`;
  }

  return {
    disponivel: true,
    dtInvArquivo: blocoH.dtInv ?? null,
    motInvArquivo: blocoH.motInv ?? null,
    alertaDataInventario,
    totalErp: totalErp.toFixed(2),
    totalBlocoH: totalBlocoH.toFixed(2),
    diferencaTotal: totalBlocoH.minus(totalErp).toFixed(2),
    qtdItensConciliados,
    qtdDivergencias,
    qtdSoNoBlocoH,
    qtdSoNoErp,
    itens,
  };
}

function contaEcdEhDeEstoque(codNat?: string | null, ctaNome?: string | null): boolean {
  const nomeUpper = String(ctaNome ?? '').toUpperCase();
  const isAtivo = !codNat || codNat === '01';
  if (!isAtivo) return false;
  return (
    nomeUpper.includes('ESTOQUE') ||
    nomeUpper.includes('MERCADORIA') ||
    nomeUpper.includes('ALMOXARIFADO') ||
    nomeUpper.includes('INSUMO') ||
    nomeUpper.includes('PRODUTO') ||
    nomeUpper.includes('INVENT')
  );
}

export function conciliarEcdI155(
  loteCompleto: LoteEstoqueCbsCompleto,
  ecd: ResultadoEcd | null | undefined
): ResultadoConciliacaoEcd {
  if (!ecd) {
    return {
      disponivel: false,
      totalEcdEstoque: '0.00',
      totalLoteComCodCta: '0.00',
      totalLoteSemCodCta: '0.00',
      diferencaTotal: '0.00',
      qtdContasAnalisadas: 0,
      qtdContasDivergentes: 0,
      itensSemCodCtaPercentual: '0.00',
      contas: [],
    };
  }

  const saldoLotePorConta = new Map<string, Dec>();
  const codCtasReferenciadasNoLote = new Set<string>();
  let totalLoteComCodCta = new DecimalHalfEven(0);
  let totalLoteSemCodCta = new DecimalHalfEven(0);
  let qtdItensSemCodCta = 0;

  for (const item of loteCompleto.itens) {
    const codCta = strVal(item, ['cod_cta', 'codCta']);
    const qtd = decVal(item, ['quantidade', 'qtd']);
    const custoUnit = decVal(item, ['custo_unitario_irpj', 'custo_unitario', 'custoUnitario']);
    let vl = decVal(item, ['custo_total_irpj', 'vl_item', 'valor_estoque_total']);
    if (vl.isZero() && !qtd.isZero() && !custoUnit.isZero()) {
      vl = qtd.times(custoUnit);
    }

    if (!codCta) {
      qtdItensSemCodCta += 1;
      totalLoteSemCodCta = totalLoteSemCodCta.plus(vl);
      continue;
    }

    codCtasReferenciadasNoLote.add(codCta);
    totalLoteComCodCta = totalLoteComCodCta.plus(vl);
    const anterior = saldoLotePorConta.get(codCta) ?? new DecimalHalfEven(0);
    saldoLotePorConta.set(codCta, anterior.plus(vl));
  }

  const saldoEcdPorConta = new Map<
    string,
    { saldo: Dec; indDcFin: 'D' | 'C'; ctaNome: string | null }
  >();

  // Em ECD anual há vários períodos I150/I155 (ex.: jan..dez); seleciona apenas o período de fechamento
  // (preferencialmente 2026-12-31, ou a maior dtFin) para não multiplicar o saldo em ~12x.
  const dtFinsDisponiveis = ecd.saldosI155
    .map((s) => s.dtFin ?? '')
    .filter((d) => d !== '');
  const targetDtFin = dtFinsDisponiveis.includes('2026-12-31')
    ? '2026-12-31'
    : dtFinsDisponiveis.sort().slice(-1)[0] ?? '';

  for (const s of ecd.saldosI155) {
    if (targetDtFin && (s.dtFin ?? '') !== targetDtFin) continue;
    const contaMeta = ecd.contasI050[s.codCta];
    const ehSintetica = contaMeta?.indCta?.toUpperCase() === 'S';
    const referenciadaNoLote = codCtasReferenciadasNoLote.has(s.codCta);
    const ehContaEstoque = contaEcdEhDeEstoque(contaMeta?.codNat, s.ctaNome ?? contaMeta?.ctaNome);

    // Evita dupla contagem de contas sintéticas ('S') caso não tenham sido apontadas diretamente pelo lote.
    if (ehSintetica && !referenciadaNoLote) continue;
    if (!referenciadaNoLote && !ehContaEstoque) continue;

    const atual = saldoEcdPorConta.get(s.codCta) ?? {
      saldo: new DecimalHalfEven(0),
      indDcFin: s.indDcFin,
      ctaNome: s.ctaNome ?? contaMeta?.ctaNome ?? null,
    };
    atual.saldo = atual.saldo.plus(new DecimalHalfEven(s.vlSldFinAssinado || '0'));
    atual.indDcFin = atual.saldo.isNegative() ? 'C' : 'D';
    saldoEcdPorConta.set(s.codCta, atual);
  }

  const contasUnificadas = Array.from(
    new Set([...saldoLotePorConta.keys(), ...saldoEcdPorConta.keys()])
  ).sort();

  const contas: DivergenciaEcdConta[] = [];
  let totalEcdEstoque = new DecimalHalfEven(0);
  let qtdContasDivergentes = 0;

  for (const codCta of contasUnificadas) {
    const ecdInfo = saldoEcdPorConta.get(codCta);
    const saldoEcd = ecdInfo?.saldo ?? new DecimalHalfEven(0);
    const saldoLote = saldoLotePorConta.get(codCta) ?? new DecimalHalfEven(0);
    totalEcdEstoque = totalEcdEstoque.plus(saldoEcd);

    const diff = saldoEcd.minus(saldoLote);
    const basePct = saldoEcd.abs().greaterThan(0)
      ? saldoEcd.abs()
      : saldoLote.abs().greaterThan(0)
        ? saldoLote.abs()
        : new DecimalHalfEven(1);
    const diffPct = diff.abs().dividedBy(basePct).times(100);

    let status: DivergenciaEcdConta['status'] = 'CONCILIADO';
    let acaoRecomendada = 'Saldo contábil da conta ECD I155 alinhado ao lote.';

    if (ecdInfo && !saldoLotePorConta.has(codCta) && !saldoEcd.isZero()) {
      status = 'SO_NA_ECD';
      qtdContasDivergentes += 1;
      acaoRecomendada =
        'Conta de estoque presente na ECD I155 sem itens vinculados no lote. Verificar COD_CTA no ERP/Bloco H.';
    } else if (diff.abs().greaterThan(TOLERANCIA_MOEDA)) {
      status = 'DIVERGENCIA_CONTA';
      qtdContasDivergentes += 1;
      acaoRecomendada =
        'Diferença contábil entre ECD I155 e soma dos itens por COD_CTA. Verificar itens sem vínculo ou baixas contábeis.';
    }

    contas.push({
      codCta,
      ctaNome: ecdInfo?.ctaNome ?? ecd.contasI050[codCta]?.ctaNome ?? null,
      saldoEcdI155: saldoEcd.toFixed(2),
      indDcFin: ecdInfo?.indDcFin ?? null,
      saldoLoteErp: saldoLote.toFixed(2),
      diferencaValor: diff.toFixed(2),
      diferencaPercentual: diffPct.toFixed(2),
      status,
      qtdItensSemCodCta: 0,
      acaoRecomendada,
    });
  }

  if (qtdItensSemCodCta > 0 || totalLoteSemCodCta.greaterThan(0)) {
    qtdContasDivergentes += 1;
    contas.push({
      codCta: '(SEM COD_CTA)',
      ctaNome: 'Itens sem conta contábil vinculada no lote',
      saldoEcdI155: '0.00',
      indDcFin: null,
      saldoLoteErp: totalLoteSemCodCta.toFixed(2),
      diferencaValor: totalLoteSemCodCta.negated().toFixed(2),
      diferencaPercentual: '100.00',
      status: 'SEM_VINCULO_COD_CTA',
      qtdItensSemCodCta,
      acaoRecomendada:
        'Vincular COD_CTA via Bloco H (H010) ou saneamento fino para fechamento contábil com a ECD.',
    });
  }

  const totalItensLote = loteCompleto.itens.length;
  const pctSemCodCta =
    totalItensLote > 0
      ? new DecimalHalfEven(qtdItensSemCodCta).dividedBy(totalItensLote).times(100).toFixed(2)
      : '0.00';

  const totalLoteGeral = totalLoteComCodCta.plus(totalLoteSemCodCta);

  return {
    disponivel: true,
    totalEcdEstoque: totalEcdEstoque.toFixed(2),
    totalLoteComCodCta: totalLoteComCodCta.toFixed(2),
    totalLoteSemCodCta: totalLoteSemCodCta.toFixed(2),
    diferencaTotal: totalEcdEstoque.minus(totalLoteGeral).toFixed(2),
    qtdContasAnalisadas: contas.length,
    qtdContasDivergentes,
    itensSemCodCtaPercentual: pctSemCodCta,
    contas,
  };
}

export function cruzarAntiDuploCreditoEfds(
  loteCompleto: LoteEstoqueCbsCompleto,
  efdsContribuicoes: ResultadoEfdContribuicoes[]
): ResultadoAntiDuploCredito {
  const regimeLote = strVal(loteCompleto.lote as unknown as Record<string, unknown>, [
    'regime_cbs_2027',
    'regimeCbs2027',
  ]);
  const simplesHibridoAdi10Aplicavel = regimeLote === 'SIMPLES_HIBRIDO_REGULAR';

  if (efdsContribuicoes.length === 0) {
    return {
      disponivel: false,
      regimeLote: regimeLote || null,
      simplesHibridoAdi10Aplicavel,
      qtdParcelasAvaliadas: loteCompleto.parcelas.length,
      qtdAlertasBloqueio: 0,
      valorTotalExpostoCbs: '0.00',
      itens: [],
    };
  }

  const porChaveNfe = new Map<
    string,
    {
      cstPis: string | null;
      cstCofins: string | null;
      vlPis: Dec;
      vlCofins: Dec;
      codItem: string;
    }
  >();
  const porCodItem = new Map<
    string,
    {
      cstPis: string | null;
      cstCofins: string | null;
      vlPis: Dec;
      vlCofins: Dec;
      chaveDoc: string | null;
    }
  >();

  for (const efd of efdsContribuicoes) {
    for (const c170 of efd.itensC170) {
      const temCredPis = c170.cstPis && CSTS_COM_CREDITO_PIS_COFINS.has(c170.cstPis);
      const temCredCofins = c170.cstCofins && CSTS_COM_CREDITO_PIS_COFINS.has(c170.cstCofins);
      if (!temCredPis && !temCredCofins) continue;

      const vlPis = new DecimalHalfEven(c170.vlPis || '0');
      const vlCofins = new DecimalHalfEven(c170.vlCofins || '0');
      const codItem = c170.codItem.trim();
      const chv = normalizarChaveNfe(c170.chvNfe);

      if (chv && codItem) {
        const key = `${chv}::${codItem}`;
        const prev = porChaveNfe.get(key) ?? {
          cstPis: c170.cstPis ?? null,
          cstCofins: c170.cstCofins ?? null,
          vlPis: new DecimalHalfEven(0),
          vlCofins: new DecimalHalfEven(0),
          codItem,
        };
        prev.vlPis = prev.vlPis.plus(vlPis);
        prev.vlCofins = prev.vlCofins.plus(vlCofins);
        porChaveNfe.set(key, prev);
      }

      if (codItem) {
        const prevItem = porCodItem.get(codItem) ?? {
          cstPis: c170.cstPis ?? null,
          cstCofins: c170.cstCofins ?? null,
          vlPis: new DecimalHalfEven(0),
          vlCofins: new DecimalHalfEven(0),
          chaveDoc: chv || null,
        };
        prevItem.vlPis = prevItem.vlPis.plus(vlPis);
        prevItem.vlCofins = prevItem.vlCofins.plus(vlCofins);
        porCodItem.set(codItem, prevItem);
      }
    }
  }

  const itemPorId = new Map<string, Record<string, unknown>>();
  for (const item of loteCompleto.itens) {
    const id = strVal(item, ['id']);
    if (id) itemPorId.set(id, item);
  }

  const itensAlerta: AlertaAntiDuploCreditoItem[] = [];
  let qtdAlertasBloqueio = 0;
  let valorTotalExposto = new DecimalHalfEven(0);

  for (const parcela of loteCompleto.parcelas) {
    const parcelaId = strVal(parcela, ['id']) || null;
    const itemPai = itemPorId.get(strVal(parcela, ['inventario_item_id', 'item_id', 'itemId']));
    const codItem =
      strVal(parcela, ['id_item_sku', 'cod_item', 'codItem']) ||
      (itemPai ? strVal(itemPai, ['id_item_sku', 'cod_item', 'codItem']) : '');
    if (!codItem) continue;

    const descricao =
      strVal(parcela, ['descricao_item', 'descricao']) ||
      (itemPai ? strVal(itemPai, ['descricao_item', 'descricao', 'descr_item']) : '') ||
      null;
    const chaveDoc = normalizarChaveNfe(strVal(parcela, ['chave_doc', 'chaveDoc']));
    const statusEleg = strVal(parcela, ['status_elegibilidade', 'statusElegibilidade']);
    const regimeEntrada = strVal(parcela, [
      'regime_entrada_pis_cofins',
      'regimeEntradaPisCofins',
    ]);
    const apropriouAnterior = Boolean(parcela.apropriou_cred_2024_2026);
    const vlBase = decVal(parcela, ['custo_irpj_parcela', 'vl_base_elegivel', 'vlBaseElegivel']);
    let pctEleg = new DecimalHalfEven(1);
    if (
      parcela.pct_elegivel_abertura !== undefined &&
      parcela.pct_elegivel_abertura !== null &&
      String(parcela.pct_elegivel_abertura).trim() !== ''
    ) {
      try {
        pctEleg = new DecimalHalfEven(String(parcela.pct_elegivel_abertura).trim());
      } catch {
        pctEleg = new DecimalHalfEven(1);
      }
    }
    const saldoCbs = vlBase.times(pctEleg).times('0.0925');

    const matchChave = chaveDoc ? porChaveNfe.get(`${chaveDoc}::${codItem}`) : undefined;
    const matchItem = !matchChave ? porCodItem.get(codItem) : undefined;
    const encontrado = matchChave ?? matchItem;
    if (!encontrado) continue;

    const jaBloqueadaComoNaoCumulativo =
      apropriouAnterior ||
      (['NAO_CUMULATIVO', 'NAO_CUMULATIVO_COM_CREDITO', 'TRIBUTADO_INTEGRAL_NC'].includes(
        regimeEntrada
      ) &&
        statusEleg === 'INELEGIVEL');

    if (jaBloqueadaComoNaoCumulativo) {
      continue;
    }

    const tipoRisco: AlertaAntiDuploCreditoItem['tipoRisco'] = matchChave
      ? 'DUPLO_CREDITO_DIRECTO'
      : 'SUSPEITA_ITEM_NAO_CUMULATIVO';
    // Só bloqueia automaticamente se casou pela chave exata OU se a parcela não possui chave própria distinta
    const bloqueioRecomendado = Boolean(matchChave || !chaveDoc);

    if (bloqueioRecomendado) {
      qtdAlertasBloqueio += 1;
      valorTotalExposto = valorTotalExposto.plus(saldoCbs);
    }

    itensAlerta.push({
      parcelaId,
      codItem,
      descricao,
      chaveDocNfe: chaveDoc || (matchItem?.chaveDoc ?? null),
      cstPisEncontrado: encontrado.cstPis,
      cstCofinsEncontrado: encontrado.cstCofins,
      vlPisCreditadoAnterior: encontrado.vlPis.toFixed(2),
      vlCofinsCreditadoAnterior: encontrado.vlCofins.toFixed(2),
      vlSaldoCbsLote: saldoCbs.toFixed(2),
      tipoRisco,
      bloqueioRecomendado,
      justificativa: matchChave
        ? `Chave NF-e ${chaveDoc} escriturada no C170 da EFD-Contribuições com CST ${encontrado.cstPis ?? encontrado.cstCofins}. Vedado duplo crédito na abertura CBS (LC 214/2025, art. 381; Dec. 12.955/2026, art. 605, I).`
        : chaveDoc
          ? `Item ${codItem} aparece em outro C170 com CST ${encontrado.cstPis ?? encontrado.cstCofins}, mas esta parcela possui chave NF-e distinta (${chaveDoc}). Alerta meramente informativo (sem bloqueio automático).`
          : `Item ${codItem} aparece no C170 com CST ${encontrado.cstPis ?? encontrado.cstCofins} em EFD-Contribuições 2024–2026 e parcela sem chave NF-e vinculada. Bloqueio preventivo recomendado contra duplo aproveitamento.`,
    });
  }

  return {
    disponivel: true,
    regimeLote: regimeLote || null,
    simplesHibridoAdi10Aplicavel,
    qtdParcelasAvaliadas: loteCompleto.parcelas.length,
    qtdAlertasBloqueio,
    valorTotalExpostoCbs: valorTotalExposto.toFixed(2),
    itens: itensAlerta,
  };
}

export function gerarSugestoesComposicaoBlocoK(
  loteCompleto: LoteEstoqueCbsCompleto,
  blocoK: ResultadoBlocoK | null | undefined
): ResultadoSugestoesBlocoK {
  if (!blocoK) {
    return {
      disponivel: false,
      qtdSugestoesValidas: 0,
      qtdDescartadasNaoMpEmbalagem: 0,
      sugestoes: [],
    };
  }

  const itensAcabadosNoLote = new Map<
    string,
    { descricao: string | null; custoTotalIrpj: Dec | null; quantidadeAcabado: Dec; tipoItem: string }
  >();
  const custoPorCodItemNoLote = new Map<
    string,
    { tipoItem: string | null; custoUnitario: Dec | null; descricao: string | null; ncm: string | null }
  >();

  for (const item of loteCompleto.itens) {
    const codItem = strVal(item, ['id_item_sku', 'cod_item', 'codItem']);
    if (!codItem) continue;
    const tipoItem = strVal(item, ['tipo_item_sped', 'tipo_item', 'tipoItem']);
    const descricao = strVal(item, ['descricao_item', 'descricao', 'descr_item']) || null;
    const qtdItem = decVal(item, ['quantidade', 'qtd']);
    const custoIrpj = decVal(item, ['custo_total_irpj', 'vl_item', 'valor_estoque_total']);
    const custoUnit = decVal(item, ['custo_unitario_irpj', 'custo_unitario', 'custoUnitario']);
    const ncm = strVal(item, ['ncm', 'cod_ncm']) || null;

    custoPorCodItemNoLote.set(codItem, {
      tipoItem: tipoItem || null,
      custoUnitario: custoUnit.greaterThan(0) ? custoUnit : null,
      descricao,
      ncm,
    });

    if (tipoItem === '03' || tipoItem === '04') {
      itensAcabadosNoLote.set(codItem, {
        descricao,
        custoTotalIrpj: custoIrpj.greaterThan(0) ? custoIrpj : null,
        quantidadeAcabado: qtdItem.greaterThan(0) ? qtdItem : new DecimalHalfEven(1),
        tipoItem,
      });
    }
  }

  const sugestoes: SugestaoComposicaoBlocoKItem[] = [];
  const chavesVistas = new Set<string>();
  const somaCustoPorAcabado = new Map<string, Dec>();

  const registrarCandidato = (params: {
    codAcabado: string;
    codMp: string;
    qtdConsumo: Dec;
    tipoItemMpRaw: string | null;
    descrMp: string | null;
    ncmMp: string | null;
    origem: '0210' | 'K230/K235';
  }) => {
    const acabado = itensAcabadosNoLote.get(params.codAcabado);
    if (!acabado) return;
    const chave = `${params.codAcabado}::${params.codMp}`;
    if (chavesVistas.has(chave)) return;
    chavesVistas.add(chave);

    const infoMpLote = custoPorCodItemNoLote.get(params.codMp);
    const tipoItemMp = (params.tipoItemMpRaw ?? infoMpLote?.tipoItem ?? '').trim() || null;
    const ehMpOuEmbalagem = tipoItemMp === '01' || tipoItemMp === '02';

    const custoUnitMp = infoMpLote?.custoUnitario ?? null;
    const custoTotalAcabado = acabado.custoTotalIrpj;

    let fatorPct = new DecimalHalfEven(0);
    if (custoUnitMp && custoTotalAcabado && custoTotalAcabado.greaterThan(0)) {
      // Escala total: consumo unitário do 0210/BOM * quantidade em estoque do acabado * custo unitário da MP
      const parcelaCustoMpTotal = params.qtdConsumo
        .times(acabado.quantidadeAcabado)
        .times(custoUnitMp);
      const acumuladoAtual = somaCustoPorAcabado.get(params.codAcabado) ?? new DecimalHalfEven(0);
      if (ehMpOuEmbalagem) {
        somaCustoPorAcabado.set(params.codAcabado, acumuladoAtual.plus(parcelaCustoMpTotal));
      }
      fatorPct = parcelaCustoMpTotal.dividedBy(custoTotalAcabado).times(100);
    } else if (ehMpOuEmbalagem) {
      // Sem custo unitário da MP no lote, mantém fração técnica positiva sinalizada para revisão.
      fatorPct = params.qtdConsumo.lessThanOrEqualTo(1)
        ? params.qtdConsumo.times(100)
        : new DecimalHalfEven('100');
    }

    const somaAtualAcabado = somaCustoPorAcabado.get(params.codAcabado) ?? new DecimalHalfEven(0);
    const excedeLimiteIrpj = Boolean(
      custoTotalAcabado &&
        custoTotalAcabado.greaterThan(0) &&
        somaAtualAcabado.greaterThan(custoTotalAcabado.plus(TOLERANCIA_MOEDA))
    );

    sugestoes.push({
      codItemAcabado: params.codAcabado,
      descrAcabado: acabado.descricao ?? blocoK.itens0200[params.codAcabado]?.descrItem ?? null,
      codItemMp: params.codMp,
      descrMp: params.descrMp ?? infoMpLote?.descricao ?? null,
      codNcmMp: params.ncmMp ?? infoMpLote?.ncm ?? null,
      tipoItemMp,
      qtdConsumoPorUnidade: params.qtdConsumo.toFixed(6),
      fatorSugeridoPct: fatorPct.toFixed(4),
      custoUnitarioMpEstimado: custoUnitMp ? custoUnitMp.toFixed(6) : null,
      custoTotalIrpjAcabado: custoTotalAcabado ? custoTotalAcabado.toFixed(2) : null,
      excedeLimiteIrpj,
      origemRegistro: params.origem,
      aplicavelDiretamente: ehMpOuEmbalagem && !excedeLimiteIrpj,
      motivoDescarte: !ehMpOuEmbalagem
        ? `Tipo de item "${tipoItemMp ?? 'N/I'}" não é 01 (Matéria-prima) nem 02 (Embalagem). Vedado pelo Dec. 12.955/2026, art. 609, § 2º.`
        : excedeLimiteIrpj
          ? 'Soma de insumos sugeridos excede o custo total IRPJ do acabado (trava art. 609, § 2º).'
          : null,
    });
  };

  for (const ins of blocoK.insumos0210) {
    registrarCandidato({
      codAcabado: ins.codItemAcabado,
      codMp: ins.codItemComp,
      qtdConsumo: new DecimalHalfEven(ins.qtdCompPorUnidade || '0'),
      tipoItemMpRaw: ins.tipoItemComp ?? null,
      descrMp: ins.descrComp ?? null,
      ncmMp: ins.codNcmComp ?? null,
      origem: '0210',
    });
  }

  for (const k235 of blocoK.consumosK235) {
    if (!k235.codItemAcabado || !k235.qtdAcabadaOp) continue;
    const qtdOp = new DecimalHalfEven(k235.qtdAcabadaOp || '0');
    if (qtdOp.lessThanOrEqualTo(0)) continue;
    const qtdMp = new DecimalHalfEven(k235.qtd || '0');
    const metaMp = blocoK.itens0200[k235.codItem];
    registrarCandidato({
      codAcabado: k235.codItemAcabado,
      codMp: k235.codItem,
      qtdConsumo: qtdMp.dividedBy(qtdOp),
      tipoItemMpRaw: metaMp?.tipoItem ?? null,
      descrMp: metaMp?.descrItem ?? null,
      ncmMp: metaMp?.codNcm ?? null,
      origem: 'K230/K235',
    });
  }

  const qtdSugestoesValidas = sugestoes.filter((s) => s.aplicavelDiretamente).length;
  const qtdDescartadasNaoMpEmbalagem = sugestoes.filter((s) => !s.aplicavelDiretamente).length;

  return {
    disponivel: true,
    qtdSugestoesValidas,
    qtdDescartadasNaoMpEmbalagem,
    sugestoes,
  };
}

function classificarGrupoNaturezaCodCred(
  codCred: string
): PreviaRegistro1950['grupoNatureza'] {
  const limpo = codCred.trim();
  if (limpo.startsWith('2') || limpo.startsWith('3')) {
    return 'GRUPO_200_300_DESONERADO_EXP';
  }
  return 'GRUPO_100_TRIBUTADO_NAO_DESONERADO';
}

export function analisarRadarPuc1950_1959(
  efdsContribuicoes: ResultadoEfdContribuicoes[]
): ResultadoRadarPuc1950_1959 {
  const fundamentoLegal =
    'IN RFB nº 2.355/2026 (arts. 56-A a 56-F) e NT EFD-Contribuições 013/2026 — Blocos PUC 1950/1959 (saldos remanescentes 1100/1500 em 31/12/2026).';

  if (efdsContribuicoes.length === 0) {
    return {
      disponivel: false,
      fundamentoLegal,
      saldoPisRemanescente1100: '0.00',
      saldoCofinsRemanescente1500: '0.00',
      saldoTotalGrupo100: '0.00',
      saldoTotalGrupo200_300: '0.00',
      previas1950: [],
      previas1959: [],
      avisosPreventivos: [],
    };
  }

  // Deduplica saldos por chave (tributo, perApuCred, origCred, codCred) preservando o arquivo de período mais recente.
  const ordenados = [...efdsContribuicoes].sort((a, b) =>
    String(a.identificacao.dtFin ?? '').localeCompare(String(b.identificacao.dtFin ?? ''))
  );

  const saldosDeduplicados = new Map<string, SaldoCreditoPeriodoContrib>();
  for (const efd of ordenados) {
    for (const s of [...efd.saldos1100, ...efd.saldos1500]) {
      const chave = `${s.tributo}::${s.perApuCred}::${s.origCred}::${s.codCred}`;
      saldosDeduplicados.set(chave, s);
    }
  }

  let saldoPis = new DecimalHalfEven(0);
  let saldoCofins = new DecimalHalfEven(0);
  let totalGrupo100 = new DecimalHalfEven(0);
  let totalGrupo200_300 = new DecimalHalfEven(0);

  const previas1950: PreviaRegistro1950[] = [];
  const agregado1959 = new Map<
    string,
    { tributo: 'PIS' | 'COFINS'; codCred: string; grupo: PreviaRegistro1950['grupoNatureza']; vl: Dec }
  >();

  for (const s of saldosDeduplicados.values()) {
    const sldFim = new DecimalHalfEven(s.sldCredFim || '0');
    if (sldFim.lessThanOrEqualTo(0)) continue;

    if (s.tributo === 'PIS') saldoPis = saldoPis.plus(sldFim);
    else saldoCofins = saldoCofins.plus(sldFim);

    const grupo = classificarGrupoNaturezaCodCred(s.codCred);
    if (grupo === 'GRUPO_100_TRIBUTADO_NAO_DESONERADO') {
      totalGrupo100 = totalGrupo100.plus(sldFim);
    } else {
      totalGrupo200_300 = totalGrupo200_300.plus(sldFim);
    }

    const origNorm: '01' | '02' | '03' =
      s.origCred === '02' || s.origCred === '2'
        ? '02'
        : s.origCred === '03' || s.origCred === '3'
          ? '03'
          : '01';

    previas1950.push({
      registro: '1950',
      indOri: origNorm,
      tributo: s.tributo,
      perApuCred: s.perApuCred,
      codCred: s.codCred,
      vlCredOrig: s.vlTotCredApu,
      vlCredDisp: sldFim.toFixed(2),
      grupoNatureza: grupo,
      alertaNormativo:
        grupo === 'GRUPO_100_TRIBUTADO_NAO_DESONERADO'
          ? 'Crédito Grupo 100 (receita tributada): vedada compensação cruzada com outros tributos federais; elegível apenas para dedução de CBS ou ressarcimento nos termos da transição (IN 2.355/2026).'
          : 'Crédito Grupo 200/300 (desonerada/exportação): elegível para compensação com CBS, outros tributos ou pedido de ressarcimento.',
    });

    const k1959 = `${s.tributo}::${s.codCred}::${grupo}`;
    const prev = agregado1959.get(k1959) ?? {
      tributo: s.tributo,
      codCred: s.codCred,
      grupo,
      vl: new DecimalHalfEven(0),
    };
    prev.vl = prev.vl.plus(sldFim);
    agregado1959.set(k1959, prev);
  }

  const previas1959: PreviaRegistro1959[] = Array.from(agregado1959.values()).map((a) => ({
    registro: '1959',
    codCred: a.codCred,
    tributo: a.tributo,
    tipoUso:
      a.grupo === 'GRUPO_100_TRIBUTADO_NAO_DESONERADO'
        ? 'COMPENSACAO_CBS_2027'
        : 'RESSARCIMENTO',
    vlUtil: a.vl.toFixed(2),
    observacao:
      a.grupo === 'GRUPO_100_TRIBUTADO_NAO_DESONERADO'
        ? 'Prévia 1959: controle específico para compensação futura com CBS a partir de 01/2027 (IN RFB nº 2.355/2026, art. 56-C).'
        : 'Prévia 1959: saldo passível de ressarcimento ou compensação ampla via PER/DCOMP (Grupo 200/300).',
  }));

  const avisosPreventivos: string[] = [
    'IN RFB nº 2.355/2026, art. 56-D: divergências entre saldos finais 1100/1500 de 12/2026 e saldos iniciais 1950 podem bloquear PER/DCOMP Web.',
    'O aproveitamento do saldo remanescente de PIS/Cofins (PUC 1950/1959) é segregado e não se confunde com o crédito presumido sobre estoque de abertura (F150/F159).',
  ];

  if (totalGrupo100.greaterThan(0)) {
    avisosPreventivos.push(
      `Identificados R$ ${totalGrupo100.toFixed(2)} em créditos Grupo 100 (não desonerado): exigirá vinculação estrita no 1959 antes da compensação com CBS em 2027.`
    );
  }

  return {
    disponivel: previas1950.length > 0,
    fundamentoLegal,
    saldoPisRemanescente1100: saldoPis.toFixed(2),
    saldoCofinsRemanescente1500: saldoCofins.toFixed(2),
    saldoTotalGrupo100: totalGrupo100.toFixed(2),
    saldoTotalGrupo200_300: totalGrupo200_300.toFixed(2),
    previas1950,
    previas1959,
    avisosPreventivos,
  };
}

export interface EntradaConciliacaoSpedCompleta {
  conciliacaoId: string;
  executadoEm: string;
  responsavel: string;
  loteCompleto: LoteEstoqueCbsCompleto;
  arquivosProcessados: SpedIdentificacaoArquivo[];
  blocoH?: ResultadoBlocoH | null;
  blocoK?: ResultadoBlocoK | null;
  ecd?: ResultadoEcd | null;
  efdsContribuicoes: ResultadoEfdContribuicoes[];
}

export function executarConciliacaoSpedCompleta(
  entrada: EntradaConciliacaoSpedCompleta
): ResultadoConciliacaoSpedLote {
  const cnpjLote = normalizarCnpj(entrada.loteCompleto.lote.cnpj_matriz);
  const cnpjsPermitidos = new Set<string>();
  if (cnpjLote) cnpjsPermitidos.add(cnpjLote);
  for (const est of entrada.loteCompleto.estabelecimentos) {
    const cnpjEst = normalizarCnpj(strVal(est, ['cnpj_estabelecimento', 'cnpjEstabelecimento']));
    if (cnpjEst) cnpjsPermitidos.add(cnpjEst);
  }
  const avisosGlobais: string[] = [];

  for (const arq of entrada.arquivosProcessados) {
    const cnpjArq = normalizarCnpj(arq.cnpj);
    if (cnpjsPermitidos.size > 0 && cnpjArq && !cnpjsPermitidos.has(cnpjArq)) {
      avisosGlobais.push(
        `CNPJ do arquivo ${arq.nomeArquivo ?? arq.tipo} (${cnpjArq}) difere do CNPJ da matriz/estabelecimentos do lote (${Array.from(cnpjsPermitidos).join(', ')}).`
      );
    }
  }

  if (entrada.blocoH?.alertas?.length) {
    avisosGlobais.push(...entrada.blocoH.alertas);
  }
  if (entrada.ecd?.alertas?.length) {
    avisosGlobais.push(...entrada.ecd.alertas);
  }
  if (entrada.blocoK?.alertas?.length) {
    avisosGlobais.push(...entrada.blocoK.alertas);
  }

  const blocoH = conciliarBlocoH(entrada.loteCompleto, entrada.blocoH);
  const ecd = conciliarEcdI155(entrada.loteCompleto, entrada.ecd);
  const antiDuploCredito = cruzarAntiDuploCreditoEfds(
    entrada.loteCompleto,
    entrada.efdsContribuicoes
  );
  const blocoK = gerarSugestoesComposicaoBlocoK(entrada.loteCompleto, entrada.blocoK);
  const radarPuc = analisarRadarPuc1950_1959(entrada.efdsContribuicoes);

  return {
    conciliacaoId: entrada.conciliacaoId,
    loteId: entrada.loteCompleto.lote.id,
    executadoEm: entrada.executadoEm,
    responsavel: entrada.responsavel,
    cnpjLote,
    arquivosProcessados: entrada.arquivosProcessados,
    avisosGlobais: Array.from(new Set(avisosGlobais)),
    blocoH,
    ecd,
    antiDuploCredito,
    blocoK,
    radarPuc,
    aplicacoes: {
      bloqueiosAntiDuploCreditoAplicados: 0,
      parcelasEnriquecidasBlocoH: 0,
      composicoesBlocoKAplicadas: 0,
      reapuracaoExecutada: false,
    },
  };
}
