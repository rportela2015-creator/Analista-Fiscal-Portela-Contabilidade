/**
 * Integração Live + Fallback Determinístico com os Sidecars Oficiais RFB/CGIBS
 * para o Módulo de Crédito Presumido de CBS sobre Estoque de Abertura (v2.0).
 * Server-only (reutiliza rfb-health.ts, rtc-regime-regular, rtc-simples e ncm-server.ts).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { getMapaD8 } from '../ai/ncm-server';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  consultarStatusServicosRfb,
  getRfbConfig,
} from './rfb-health';
import { calcularRegimeRegularComFallback } from './rtc-regime-regular/client';
import { calcularSimplesNacionalComFallback } from './rtc-simples/client';
import type { ResultadoCronograma12x } from '../fiscal/estoque-cbs-motor-bridge';

export interface InfoBaseRfbEstoqueCbs {
  origemRtc: 'LIVE' | 'FALLBACK_LOCAL';
  versaoBaseRfb: string | null;
  rfbSqliteSha256: string | null;
  atualizadoEm: string | null;
}

export interface AlertaRegulatorioNcmEstoque {
  ncm: string;
  encontradoSiscomex: boolean;
  descricaoSiscomex: string | null;
  tratamentoReforma2027: 'PADRAO' | 'REDUCAO_OU_BENEFICIO' | 'NAO_LOCALIZADO';
  observacao: string;
}

export interface ParcelaCronogramaComProjecao extends ResultadoCronograma12x {
  debito_cbs_projetado: string;
  valor_utilizado: string;
  saldo_disponivel_acumulado: string;
}

export interface ComparativoViradaSimplesCbs {
  origemCalculo: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO';
  fundamentoCreditoEstoque: 'ADI RFB nº 10, de 15/12/2026 (DOU 16/12/2026)';
  faturamentoMensal: string;
  debitoCbsRegimeRegularMensal: string;
  creditoPresumidoEstoqueEfetivoTotal: string;
  creditoMensalEstoque1_12: string;
  cbsLiquidaMensalPosCredito: string;
  cbsIbsSimplesNacionalEstimado: string;
  economiaMensalEstimadaVsRegularSemEstoque: string;
  notaJanelaCancelamentoOpcao: string;
  observacao: string;
}

export interface ResultadoProjecaoAbsorcao12x {
  origemRtc: 'LIVE' | 'FALLBACK_LOCAL';
  debitoCbsMensalEstimado: string;
  mesesParaAbsorcaoTotal: number | null;
  saldoAcumuladoMes12: string;
  cronogramaProjetado: ParcelaCronogramaComProjecao[];
  comparativoViradaSimples: ComparativoViradaSimplesCbs | null;
}

let reformaDataCache: Record<string, unknown> | null = null;

async function lerReformaJsonLocal(): Promise<Record<string, unknown> | null> {
  if (reformaDataCache) return reformaDataCache;
  try {
    const fullPath = path.join(process.cwd(), 'public', 'data', 'reforma.json');
    const raw = await fs.readFile(fullPath, 'utf-8');
    reformaDataCache = JSON.parse(raw) as Record<string, unknown>;
    return reformaDataCache;
  } catch {
    return null;
  }
}

export async function consultarBaseRfbEstoqueCbs(): Promise<InfoBaseRfbEstoqueCbs> {
  let origemRtc: 'LIVE' | 'FALLBACK_LOCAL' = 'FALLBACK_LOCAL';
  let versaoBaseRfb: string | null = null;
  let rfbSqliteSha256: string | null = null;
  let atualizadoEm: string | null = null;

  try {
    const statusRfb = await consultarStatusServicosRfb();
    const reg = statusRfb?.servicos?.regimeRegular;
    if (reg?.online) {
      origemRtc = 'LIVE';
      versaoBaseRfb = reg.versaoBaseDados ?? reg.versao ?? null;
    }
  } catch {
    /* fallback local abaixo */
  }

  try {
    const statusPath = path.join(process.cwd(), 'public', 'data', 'rfb-status.json');
    const raw = await fs.readFile(statusPath, 'utf-8');
    const st = JSON.parse(raw) as {
      snapshotSha256?: string;
      updatedAt?: string;
      versao?: string;
    };
    rfbSqliteSha256 = st.snapshotSha256 ?? null;
    atualizadoEm = st.updatedAt ?? null;
    if (!versaoBaseRfb && st.versao) versaoBaseRfb = st.versao;
  } catch {
    /* sem rfb-status.json */
  }

  return {
    origemRtc,
    versaoBaseRfb,
    rfbSqliteSha256,
    atualizadoEm,
  };
}

export async function enriquecerNcmsRegulatorioEstoqueCbs(
  ncms: string[]
): Promise<{
  totalConsultados: number;
  alertas: AlertaRegulatorioNcmEstoque[];
}> {
  const unicos = Array.from(
    new Set(
      ncms
        .map((n) => String(n ?? '').replace(/\D/g, ''))
        .filter((n) => n.length === 8)
    )
  );

  const mapaD8 = getMapaD8();
  const reforma = await lerReformaJsonLocal();
  const classificacoes = Array.isArray(reforma?.classificacoes)
    ? (reforma.classificacoes as Array<Record<string, unknown>>)
    : [];

  const ncmsComBeneficio = new Set<string>();
  for (const cls of classificacoes) {
    const redCbs = Number(cls.pRedAliqCBS ?? 0);
    if (redCbs <= 0) continue;
    const listaNcms = Array.isArray(cls.ncms) ? (cls.ncms as string[]) : [];
    for (const n of listaNcms) {
      const limpo = String(n).replace(/\D/g, '');
      if (limpo.length >= 4) ncmsComBeneficio.add(limpo);
    }
  }

  const alertas: AlertaRegulatorioNcmEstoque[] = [];
  for (const ncm of unicos) {
    const reg = mapaD8.get(ncm);
    if (!reg) {
      alertas.push({
        ncm,
        encontradoSiscomex: false,
        descricaoSiscomex: null,
        tratamentoReforma2027: 'NAO_LOCALIZADO',
        observacao: 'NCM ausente na tabela Siscomex vigente (public/data/ncm.json).',
      });
      continue;
    }

    const temBeneficio =
      ncmsComBeneficio.has(ncm) ||
      ncmsComBeneficio.has(ncm.slice(0, 6)) ||
      ncmsComBeneficio.has(ncm.slice(0, 4));

    alertas.push({
      ncm,
      encontradoSiscomex: true,
      descricaoSiscomex: String(reg.desc ?? ''),
      tratamentoReforma2027: temBeneficio ? 'REDUCAO_OU_BENEFICIO' : 'PADRAO',
      observacao: temBeneficio
        ? 'NCM possui previsão de redução/benefício CBS na LC 214/2025; confirmar impacto nas saídas em 2027.'
        : 'Tributação padrão CBS nas saídas em 2027 (compensação exclusiva com CBS devida).',
    });
  }

  return {
    totalConsultados: unicos.length,
    alertas,
  };
}

function parseDecimalOpcionalBrEn(val: unknown): InstanceType<typeof DecimalHalfEven> | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    return new DecimalHalfEven(String(val));
  }
  let s = String(val).trim().replace(/\s+/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  try {
    const dec = new DecimalHalfEven(s);
    return dec.isFinite() ? dec : null;
  } catch {
    return null;
  }
}

export async function projetarAbsorcao12xESimularVirada(params: {
  cronograma12x: ResultadoCronograma12x[];
  faturamentoMensalEstimado2027?: string | number | null;
  aliqCbsEstimadaPct?: string | number | null;
  regimeIrpj2026?: string | null;
  regimeCbs2027?: string | null;
  creditoEstoqueApuradoTotal?: string | number | null;
  uf?: string;
}): Promise<ResultadoProjecaoAbsorcao12x> {
  const faturamentoDec = parseDecimalOpcionalBrEn(params.faturamentoMensalEstimado2027);
  const temFaturamento = faturamentoDec !== null && faturamentoDec.greaterThan(0);
  const aliqInformadaDec = parseDecimalOpcionalBrEn(params.aliqCbsEstimadaPct);
  const uf = (params.uf || 'PR').toUpperCase().slice(0, 2);

  let origemRtc: 'LIVE' | 'FALLBACK_LOCAL' = 'FALLBACK_LOCAL';
  let debitoCbsMensal = new DecimalHalfEven(0);

  if (temFaturamento && faturamentoDec) {
    const cfg = getRfbConfig();
    if (aliqInformadaDec !== null && aliqInformadaDec.greaterThanOrEqualTo(0)) {
      debitoCbsMensal = faturamentoDec.times(aliqInformadaDec.div(100));
    } else if (cfg.modoOperacao !== 'strict_rfb') {
      try {
        const resReg = await calcularRegimeRegularComFallback({
          id: 'proj-estoque-cbs-12x',
          versao: '1.0.0',
          dhFatoGerador: '2027-02-01T10:00:00-03:00',
          municipio: 4106902,
          uf,
          tpDoc: 55,
          itens: [
            {
              numero: 1,
              ncm: '84821010',
              cst: '000',
              cClassTrib: '000001',
              baseCalculo: faturamentoDec.toDecimalPlaces(2).toNumber(),
            },
          ],
        });
        origemRtc = resReg.origemCalculo === 'OFICIAL_RFB' ? 'LIVE' : 'FALLBACK_LOCAL';
        debitoCbsMensal = new DecimalHalfEven(resReg.totais.valorCbsTotal);
      } catch {
        // Fallback Senado 2027: CBS 10,40%
        debitoCbsMensal = faturamentoDec.times('0.104');
      }
    } else {
      debitoCbsMensal = faturamentoDec.times('0.104');
    }
  }

  let saldoAnterior = new DecimalHalfEven(0);
  let mesesParaAbsorcaoTotal: number | null = null;
  const debitoMensalFixoStr = debitoCbsMensal.toFixed(2);
  const debitoMensalArred = new DecimalHalfEven(debitoMensalFixoStr);

  const cronogramaProjetado: ParcelaCronogramaComProjecao[] = params.cronograma12x.map((parc) => {
    const valParcela = new DecimalHalfEven(parc.valor_parcela);
    const disponivel = saldoAnterior.plus(valParcela);
    const utilizado = disponivel.lessThan(debitoMensalArred) ? disponivel : debitoMensalArred;
    const saldoPos = disponivel.minus(utilizado);
    saldoAnterior = saldoPos;

    if (
      temFaturamento &&
      mesesParaAbsorcaoTotal === null &&
      saldoPos.equals(0) &&
      valParcela.greaterThan(0)
    ) {
      mesesParaAbsorcaoTotal = parc.numero_parcela;
    }

    return {
      ...parc,
      debito_cbs_projetado: debitoMensalFixoStr,
      valor_utilizado: utilizado.toFixed(2),
      saldo_disponivel_acumulado: saldoPos.toFixed(2),
    };
  });

  let comparativoViradaSimples: ComparativoViradaSimplesCbs | null = null;
  const ehSimplesVirada =
    String(params.regimeIrpj2026 || '').toUpperCase().includes('SIMPLES') ||
    String(params.regimeCbs2027 || '').toUpperCase() === 'SIMPLES_HIBRIDO_REGULAR';

  if (temFaturamento && faturamentoDec && ehSimplesVirada) {
    let cbsIbsSn = new DecimalHalfEven(0);
    let origemSn: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO' = 'FALLBACK_LOCAL_ESTIMADO';
    const faturamento2Casas = faturamentoDec.toFixed(2);
    try {
      const resSn = await calcularSimplesNacionalComFallback({
        id: 'virada-simples-estoque-cbs',
        versao: '3.0.0',
        data: '2027-02-01',
        tpDoc: '55',
        CRT: '1',
        regApIBSCBSSN: '1',
        itens: [
          {
            numero: 1,
            cAtivSN: '01',
            cClassTrib: '000001',
            ncm: '84821010',
            baseCalculo: faturamento2Casas,
            valorImpostoSeletivo: '0.00',
          },
        ],
      });
      origemSn = resSn.origemCalculo;
      cbsIbsSn = new DecimalHalfEven(resSn.totais.valorTributosSnTotal);
    } catch {
      cbsIbsSn = new DecimalHalfEven(0);
    }

    const creditoMes1 = new DecimalHalfEven(params.cronograma12x[0]?.valor_parcela ?? '0');
    const creditoTotalSoma12x = params.cronograma12x.reduce(
      (acc, parc) => acc.plus(new DecimalHalfEven(parc.valor_parcela ?? '0')),
      new DecimalHalfEven(0)
    );
    const credInfoDec = parseDecimalOpcionalBrEn(params.creditoEstoqueApuradoTotal);
    const creditoEstoqueTotalEfetivo = credInfoDec ?? creditoTotalSoma12x;

    const cbsLiquidaPosCred = debitoMensalArred.minus(creditoMes1);
    const cbsLiquidaPosCredClamped = cbsLiquidaPosCred.lessThan(0)
      ? new DecimalHalfEven(0)
      : cbsLiquidaPosCred;

    comparativoViradaSimples = {
      origemCalculo: origemSn,
      fundamentoCreditoEstoque: 'ADI RFB nº 10, de 15/12/2026 (DOU 16/12/2026)',
      faturamentoMensal: faturamento2Casas,
      debitoCbsRegimeRegularMensal: debitoMensalFixoStr,
      creditoPresumidoEstoqueEfetivoTotal: creditoEstoqueTotalEfetivo.toFixed(2),
      creditoMensalEstoque1_12: creditoMes1.toFixed(2),
      cbsLiquidaMensalPosCredito: cbsLiquidaPosCredClamped.toFixed(2),
      cbsIbsSimplesNacionalEstimado: cbsIbsSn.toFixed(2),
      economiaMensalEstimadaVsRegularSemEstoque: debitoMensalArred
        .minus(cbsLiquidaPosCredClamped)
        .toFixed(2),
      notaJanelaCancelamentoOpcao:
        'Atenção à janela de cancelamento irretratável da opção pelo Simples Híbrido (CBS/IBS no regime regular) até 20/12/2026 (Resolução CGSN nº 194/2026).',
      observacao:
        `Comparativo elaborado com fundamento no ADI RFB nº 10, de 15/12/2026 (DOU 16/12/2026), considerando crédito presumido efetivo sobre o estoque de abertura de R$ ${creditoEstoqueTotalEfetivo.toFixed(2)} (R$ ${creditoMes1.toFixed(2)}/mês em 12x).`,
    };
  }

  return {
    origemRtc,
    debitoCbsMensalEstimado: debitoMensalFixoStr,
    mesesParaAbsorcaoTotal,
    saldoAcumuladoMes12: saldoAnterior.toFixed(2),
    cronogramaProjetado,
    comparativoViradaSimples,
  };
}
