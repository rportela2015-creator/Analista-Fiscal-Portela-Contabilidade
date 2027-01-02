/**
 * Helper isomórfico (DEP-1, zero imports `node:*`) para:
 *  1) Detecção de operações casadas entre NF-es (ex.: venda + bonificação do mesmo emitente/destinatário)
 *     com cálculo de custo médio unitário combinado (diluído) com e sem ICMS-ST Entrada em `DecimalHalfEven`.
 *  2) Detecção estruturada de alertas operacionais em `<infCpl>` e decisões judiciais em `<infAdFisco>`.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';

export interface ItemOperacaoCasadaEntrada {
  cProd?: string;
  cEAN?: string;
  xProd?: string;
  cfop?: string;
  qCom: number;
  vProd: number;
  vIpi?: number;
  vFreteFob?: number;
  vIcmsStRetido?: number;
  vIcmsStEntrada?: number;
}

export interface NotaOperacaoCasadaEntrada {
  numero?: string;
  chaveAcesso?: string;
  dataEmissao?: string;
  emitenteCnpj?: string;
  destinatarioCnpj?: string;
  itens: ItemOperacaoCasadaEntrada[];
}

export interface ItemEanOperacaoCasada {
  cEAN: string;
  codigosProduto: string[];
  descricao: string;
  notasVenda: string[];
  notasBonificacao: string[];
  quantidadeVenda: number;
  quantidadeBonificacao: number;
  quantidadeCombinada: number;
  custoVendaSemSt: number;
  custoVendaComSt: number;
  custoBonificacaoSt: number;
  custoUnitarioVendaIsoladaSemSt: number;
  custoUnitarioVendaIsoladaComSt: number;
  custoMedioCombinadoSemSt: number;
  custoMedioCombinadoComSt: number;
  economiaUnitariaComSt: number;
}

export interface ItemExclusivoBonificacao {
  cProd?: string;
  cEAN?: string;
  descricao: string;
  nota: string;
  quantidade: number;
  custoStOuFrete: number;
  recomendacaoPrecificacao: string;
}

export interface ResultadoOperacaoCasadaNotas {
  possuiOperacaoCasada: boolean;
  eansCombinados: ItemEanOperacaoCasada[];
  itensExclusivosBonificacao: ItemExclusivoBonificacao[];
  alertas: string[];
}

export interface AlertaOperacionalXml {
  codigo: string;
  severidade: 'ALTA' | 'MEDIA' | 'INFO';
  origem: 'infCpl' | 'infAdFisco';
  titulo: string;
  detalhe: string;
  trechoOriginal: string;
}

const CFOPS_BONIFICACAO_OU_AMOSTRA = new Set([
  '5910', '6910', '1910', '2910',
  '5911', '6911', '1911', '2911',
]);

type DecimalVal = InstanceType<typeof DecimalHalfEven>;

const d2 = (val: number | DecimalVal): DecimalVal =>
  new DecimalHalfEven(val).toDecimalPlaces(2);

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarEan(raw?: string | null): string | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s || s === 'SEM GTIN') return null;
  const d = limparDigitos(s);
  return d.length >= 8 ? d : null;
}

function normalizarTexto(raw?: string | null): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function ehItemBonificacao(cfop?: string): boolean {
  const d = limparDigitos(cfop);
  return CFOPS_BONIFICACAO_OU_AMOSTRA.has(d);
}

/**
 * Cruza 2+ NF-es (mesmo emitente/destinatário quando CNPJs forem informados) e identifica:
 * - EANs idênticos presentes em venda + bonificação, com diluição do custo unitário médio (DecimalHalfEven).
 * - Itens exclusivos de bonificação, alertando para formação de preço pelo custo de reposição + margem.
 */
export function detectarOperacaoCasadaNotas(
  notas: NotaOperacaoCasadaEntrada[]
): ResultadoOperacaoCasadaNotas {
  if (!Array.isArray(notas) || notas.length < 2) {
    return {
      possuiOperacaoCasada: false,
      eansCombinados: [],
      itensExclusivosBonificacao: [],
      alertas: [],
    };
  }

  // Agrupa por par emitente|destinatário quando disponível; notas sem CNPJ caem no mesmo grupo genérico
  const grupos = new Map<string, NotaOperacaoCasadaEntrada[]>();
  for (const nota of notas) {
    const emit = limparDigitos(nota.emitenteCnpj) || '*';
    const dest = limparDigitos(nota.destinatarioCnpj) || '*';
    const chave = `${emit}|${dest}`;
    const lista = grupos.get(chave) || [];
    lista.push(nota);
    grupos.set(chave, lista);
  }

  const eansCombinados: ItemEanOperacaoCasada[] = [];
  const itensExclusivosBonificacao: ItemExclusivoBonificacao[] = [];
  const alertas: string[] = [];

  for (const grupoNotas of grupos.values()) {
    if (grupoNotas.length < 2) continue;

    interface AcumuladoEan {
      cEAN: string;
      codigosProduto: Set<string>;
      descricao: string;
      notasVenda: Set<string>;
      notasBonificacao: Set<string>;
      qtdVenda: DecimalVal;
      qtdBonif: DecimalVal;
      custoVendaSemSt: DecimalVal;
      custoVendaComSt: DecimalVal;
      custoBonifSt: DecimalVal;
    }

    const porEan = new Map<string, AcumuladoEan>();
    const bonifSemMatch: Array<{ item: ItemOperacaoCasadaEntrada; notaRef: string; ean: string | null }> = [];

    for (const nota of grupoNotas) {
      const notaRef = String(nota.numero || nota.chaveAcesso || 'S/N');
      for (const it of nota.itens || []) {
        const ean = normalizarEan(it.cEAN);
        const bonif = ehItemBonificacao(it.cfop);
        const q = new DecimalHalfEven(it.qCom > 0 ? it.qCom : 0);
        if (q.lte(0)) continue;

        const vProd = d2(it.vProd || 0);
        const vIpi = d2(it.vIpi || 0);
        const vFreteFob = d2(it.vFreteFob || 0);
        const vStTotalItem = d2(it.vIcmsStRetido || 0).plus(d2(it.vIcmsStEntrada || 0));

        if (!ean) {
          if (bonif) {
            bonifSemMatch.push({ item: it, notaRef, ean: null });
          }
          continue;
        }

        let acc = porEan.get(ean);
        if (!acc) {
          acc = {
            cEAN: ean,
            codigosProduto: new Set(),
            descricao: String(it.xProd || 'Mercadoria').trim(),
            notasVenda: new Set(),
            notasBonificacao: new Set(),
            qtdVenda: new DecimalHalfEven(0),
            qtdBonif: new DecimalHalfEven(0),
            custoVendaSemSt: new DecimalHalfEven(0),
            custoVendaComSt: new DecimalHalfEven(0),
            custoBonifSt: new DecimalHalfEven(0),
          };
          porEan.set(ean, acc);
        }
        if (it.cProd) acc.codigosProduto.add(String(it.cProd));

        if (bonif) {
          acc.notasBonificacao.add(notaRef);
          acc.qtdBonif = acc.qtdBonif.plus(q);
          // CPC 16 Item 11: bonificação gratuita não soma vProd, apenas tributos não recuperáveis e frete FOB.
          acc.custoBonifSt = acc.custoBonifSt.plus(vStTotalItem).plus(vFreteFob);
        } else {
          acc.notasVenda.add(notaRef);
          acc.qtdVenda = acc.qtdVenda.plus(q);
          const semSt = vProd.plus(vIpi).plus(vFreteFob);
          acc.custoVendaSemSt = acc.custoVendaSemSt.plus(semSt);
          acc.custoVendaComSt = acc.custoVendaComSt.plus(semSt).plus(vStTotalItem);
        }
      }
    }

    for (const acc of porEan.values()) {
      const temVenda = acc.qtdVenda.gt(0);
      const temBonif = acc.qtdBonif.gt(0);
      if (temVenda && temBonif) {
        const qtdComb = acc.qtdVenda.plus(acc.qtdBonif);
        const unitVendaSemSt = acc.custoVendaSemSt.div(acc.qtdVenda).toDecimalPlaces(2);
        const unitVendaComSt = acc.custoVendaComSt.div(acc.qtdVenda).toDecimalPlaces(2);
        const combSemSt = acc.custoVendaSemSt.div(qtdComb).toDecimalPlaces(2);
        const combComSt = acc.custoVendaComSt.plus(acc.custoBonifSt).div(qtdComb).toDecimalPlaces(2);
        const econComSt = unitVendaComSt.minus(combComSt).toDecimalPlaces(2);

        eansCombinados.push({
          cEAN: acc.cEAN,
          codigosProduto: Array.from(acc.codigosProduto),
          descricao: acc.descricao,
          notasVenda: Array.from(acc.notasVenda),
          notasBonificacao: Array.from(acc.notasBonificacao),
          quantidadeVenda: acc.qtdVenda.toNumber(),
          quantidadeBonificacao: acc.qtdBonif.toNumber(),
          quantidadeCombinada: qtdComb.toNumber(),
          custoVendaSemSt: acc.custoVendaSemSt.toDecimalPlaces(2).toNumber(),
          custoVendaComSt: acc.custoVendaComSt.toDecimalPlaces(2).toNumber(),
          custoBonificacaoSt: acc.custoBonifSt.toDecimalPlaces(2).toNumber(),
          custoUnitarioVendaIsoladaSemSt: unitVendaSemSt.toNumber(),
          custoUnitarioVendaIsoladaComSt: unitVendaComSt.toNumber(),
          custoMedioCombinadoSemSt: combSemSt.toNumber(),
          custoMedioCombinadoComSt: combComSt.toNumber(),
          economiaUnitariaComSt: econComSt.toNumber(),
        });

        alertas.push(
          `Operação casada detectada (EAN ${acc.cEAN} — ${acc.descricao}): venda isolada c/ ST R$ ${unitVendaComSt.toFixed(2)}/un → custo médio diluído (${qtdComb.toNumber()} un) R$ ${combComSt.toFixed(2)}/un.`
        );
      } else if (!temVenda && temBonif) {
        itensExclusivosBonificacao.push({
          cProd: Array.from(acc.codigosProduto)[0],
          cEAN: acc.cEAN,
          descricao: acc.descricao,
          nota: Array.from(acc.notasBonificacao).join(', '),
          quantidade: acc.qtdBonif.toNumber(),
          custoStOuFrete: acc.custoBonifSt.toDecimalPlaces(2).toNumber(),
          recomendacaoPrecificacao:
            'Formar preço de venda pelo custo de reposição + margem (nunca sobre R$ 0,00 ou apenas sobre o valor de ICMS-ST).',
        });
      }
    }

    for (const extra of bonifSemMatch) {
      const custoSt = d2(extra.item.vIcmsStRetido || 0)
        .plus(d2(extra.item.vIcmsStEntrada || 0))
        .plus(d2(extra.item.vFreteFob || 0));
      itensExclusivosBonificacao.push({
        cProd: extra.item.cProd,
        cEAN: extra.ean ?? undefined,
        descricao: String(extra.item.xProd || 'Item bonificado').trim(),
        nota: extra.notaRef,
        quantidade: new DecimalHalfEven(extra.item.qCom || 0).toNumber(),
        custoStOuFrete: custoSt.toNumber(),
        recomendacaoPrecificacao:
          'Formar preço de venda pelo custo de reposição + margem (nunca sobre R$ 0,00 ou apenas sobre o valor de ICMS-ST).',
      });
    }
  }

  if (itensExclusivosBonificacao.length > 0) {
    alertas.push(
      `${itensExclusivosBonificacao.length} item(ns) exclusivo(s) da NF-e de bonificação sem correspondência em venda: formar preço de venda pelo custo de reposição + margem (nunca sobre R$ 0,00 ou apenas sobre o valor de ICMS-ST).`
    );
  }

  return {
    possuiOperacaoCasada: eansCombinados.length > 0,
    eansCombinados,
    itensExclusivosBonificacao,
    alertas,
  };
}

/**
 * Detecta expressões operacionais relevantes em `<infCpl>` (coleta de defeitos, troca, garantia, devolução, avaria)
 * e decisões judiciais em `<infAdFisco>` (explicitando que decisão judicial de outra UF não vincula a SEFA/PR).
 */
export function detectarAlertasOperacionaisInfCpl(
  infCpl?: string | null,
  infAdFisco?: string | null,
  contexto?: {
    ufEmitente?: string;
    ufDestino?: string;
    temStEntradaPr?: boolean;
  }
): AlertaOperacionalXml[] {
  const alertas: AlertaOperacionalXml[] = [];
  const rawCpl = String(infCpl ?? '').trim().slice(0, 10_000);
  const trechoCpl = rawCpl.slice(0, 500);
  const normCpl = normalizarTexto(rawCpl).toUpperCase();

  if (normCpl) {
    // Checagem linear O(n) — evita backtracking quadrático (ReDoS) em XMLs longos.
    const temColetaDefeito =
      /\bCOLETA\w*\b/.test(normCpl) && /\bDEFEIT\w*\b/.test(normCpl);
    if (temColetaDefeito) {
      alertas.push({
        codigo: 'INFCPL_COLETA_DEFEITOS',
        severidade: 'ALTA',
        origem: 'infCpl',
        titulo: 'Instrução operacional de coleta de produtos com defeito',
        detalhe:
          'A NF-e contém instrução em <infCpl> para coleta de produtos com defeitos; conciliar logística reversa, NF-e de devolução/garantia e eventual baixa de estoque.',
        trechoOriginal: trechoCpl,
      });
    }
    if (/\b(?:TROCA|GARANTIA|DEVOLUCAO|DEVOLVER|AVARIA|AVARIAD\w*)\b/.test(normCpl)) {
      alertas.push({
        codigo: 'INFCPL_TROCA_GARANTIA_DEVOLUCAO',
        severidade: 'MEDIA',
        origem: 'infCpl',
        titulo: 'Menção operacional a troca, garantia, devolução ou avaria em <infCpl>',
        detalhe:
          'Validar tratamento fiscal e contábil de remessas/retornos vinculados a troca, garantia, devolução ou avaria antes da apropriação definitiva no estoque.',
        trechoOriginal: trechoCpl,
      });
    }
  }

  const rawFisco = String(infAdFisco ?? '').trim().slice(0, 10_000);
  const trechoFisco = rawFisco.slice(0, 500);
  const normFisco = normalizarTexto(rawFisco).toUpperCase();
  if (normFisco) {
    const ehDecisaoJudicial =
      /\b(?:PROC\.?|PROCESSO|TRANSIT\w*\s+(?:EM\s+)?JULGAD\w*|LIMINAR|MANDADO\s+DE\s+SEGURAN\w*|VFP|TJSP|TRF\d?|JUDICIAL|SENTENCA)\b/.test(
        normFisco
      );
    if (ehDecisaoJudicial) {
      const ufEmit = String(contexto?.ufEmitente || '').trim().toUpperCase();
      const ufDest = String(contexto?.ufDestino || '').trim().toUpperCase();
      const ufMencionadaSp =
        /\bVFP[- ]?SP\b|\bTJSP\b|\bTRF[- ]?3\b|\bJFSP\b/.test(normFisco) || ufEmit === 'SP';
      const envolvePr = ufDest === 'PR' || (!ufDest && Boolean(contexto?.temStEntradaPr));
      const detalhePr =
        envolvePr && (ufMencionadaSp || (ufEmit && ufEmit !== ufDest))
          ? `Decisão judicial do remetente em ${ufMencionadaSp ? 'SP' : ufEmit} registrada em <infAdFisco> NÃO vincula a SEFA/PR e não dispensa o adquirente paranaense do recolhimento de ICMS-ST na entrada (RICMS/PR Anexo IX, Art. 11) quando devido.`
          : 'Decisão judicial informada pelo emitente em <infAdFisco>; confirmar alcance subjetivo e vinculação territorial antes de afastar obrigações na UF de destino.';

      alertas.push({
        codigo: 'INFADFISCO_DECISAO_JUDICIAL_OUTRA_UF',
        severidade: 'ALTA',
        origem: 'infAdFisco',
        titulo: 'Decisão judicial do emitente em <infAdFisco>',
        detalhe: detalhePr,
        trechoOriginal: trechoFisco,
      });
    }
  }

  return alertas;
}
