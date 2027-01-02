import {
  executarChamadaRfb,
  getRfbConfig,
  normalizarBaseUrlSidecar,
  ErroIntegracaoRfb,
} from '../rfb-health';
import {
  OperacaoInputSchema,
  type OperacaoInputRfb,
  type ROCDomainRfb,
} from './schema';
import {
  normalizarRespostaRoc,
  type ResultadoCalculoRegimeRegularNormalizado,
} from './normalizer';
import {
  DecimalHalfEven,
  arredondarMoedaRfb,
} from '../../math/decimal-fiscal';
import { calcularParidadeLocalRegimeRegular } from '../../fiscal/aliquota-paridade-rtc';

/**
 * Invoca o endpoint oficial de cálculo do Regime Geral na Calculadora RTC.
 * Endpoint confirmado: POST /api/calculadora/regime-geral
 */
export async function calcularRegimeRegularRfb(
  payload: OperacaoInputRfb
): Promise<ResultadoCalculoRegimeRegularNormalizado> {
  const parsedPayload = OperacaoInputSchema.parse(payload);
  const cfg = getRfbConfig();
  const baseUrl = normalizarBaseUrlSidecar(cfg.regimeRegularUrl, 'http://rtc-regime-regular:8080');

  const url = `${baseUrl}/api/calculadora/regime-geral`;

  const { data, duracaoMs, headers } = await executarChamadaRfb<ROCDomainRfb>(
    'rtc-regime-regular',
    (signal) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(parsedPayload),
        signal,
      })
  );

  return normalizarRespostaRoc(data, duracaoMs, headers);
}

/**
 * Invoca o gerador oficial de XML de grupos tributários do RTC.
 * Endpoint confirmado: POST /api/calculadora/xml/generate?tipo={tipo}
 */
export async function gerarXmlGruposRtcRfb(
  resultadoCalculo: any,
  tipo: string = 'nfe'
): Promise<{ xml: string; duracaoMs: number }> {
  const cfg = getRfbConfig();
  const baseUrl = normalizarBaseUrlSidecar(cfg.regimeRegularUrl, 'http://rtc-regime-regular:8080');
  const tipoParam = tipo.toLowerCase();
  const url = `${baseUrl}/api/calculadora/xml/generate?tipo=${encodeURIComponent(tipoParam)}`;

  const { data, duracaoMs } = await executarChamadaRfb<string>(
    'rtc-regime-regular',
    (signal) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/xml',
        },
        body: JSON.stringify(resultadoCalculo),
        signal,
      }),
    (res) => res.text()
  );

  return { xml: data, duracaoMs };
}

export type SubtipoXmlRfb = 'grupo' | 'nota';

/**
 * Normaliza o parâmetro `subtipo` para os valores exatos do enum Java `TipoXml`
 * (`grupo` | `nota`), aceitando aliases legados como `'documento'` -> `'nota'`.
 */
export function normalizarSubtipoXmlRfb(subtipo?: string): SubtipoXmlRfb {
  const norm = String(subtipo ?? '')
    .trim()
    .toLowerCase();
  if (norm === 'nota' || norm === 'documento' || norm === 'completo' || norm === 'nota.xsd') {
    return 'nota';
  }
  return 'grupo';
}

/**
 * Invoca o validador oficial de XML contra os schemas XSD da Receita Federal.
 * Endpoint confirmado: POST /api/calculadora/xml/validate?tipo={tipo}&subtipo={subtipo}
 */
export async function validarXmlRtcRfb(
  xmlContent: string,
  tipo: string = 'nfe',
  subtipo: string = 'grupo'
): Promise<{ valido: boolean; duracaoMs: number }> {
  const cfg = getRfbConfig();
  const baseUrl = normalizarBaseUrlSidecar(cfg.regimeRegularUrl, 'http://rtc-regime-regular:8080');
  const tipoParam = tipo.trim().toLowerCase();
  const subtipoParam = normalizarSubtipoXmlRfb(subtipo);
  const url = `${baseUrl}/api/calculadora/xml/validate?tipo=${encodeURIComponent(tipoParam)}&subtipo=${encodeURIComponent(subtipoParam)}`;

  const { data, duracaoMs } = await executarChamadaRfb<boolean>(
    'rtc-regime-regular',
    (signal) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/xml',
          Accept: 'application/json',
        },
        body: xmlContent,
        signal,
      })
  );

  return { valido: Boolean(data), duracaoMs };
}

/**
 * Executa o motor local determinístico do Regime Regular (IBS/CBS via DecimalHalfEven)
 * para cálculo offline e confrontação de paridade contra o sidecar oficial RFB.
 */
export function calcularRegimeRegularLocal(
  payload: OperacaoInputRfb
): ResultadoCalculoRegimeRegularNormalizado {
  const parsedPayload = OperacaoInputSchema.parse(payload);
  const inicio = performance.now();
  const ano = parseInt(parsedPayload.dhFatoGerador.slice(0, 4), 10);

  let totalBc = new DecimalHalfEven(0);
  let totalCbs = new DecimalHalfEven(0);
  let totalIbsEst = new DecimalHalfEven(0);
  let totalIbsMun = new DecimalHalfEven(0);

  const itens = parsedPayload.itens.map((it) => {
    const calc = calcularParidadeLocalRegimeRegular({
      baseCalculo: it.baseCalculo,
      ano,
      cst: it.cst,
      cClassTrib: it.cClassTrib,
      valorIs: 0,
    });

    totalBc = totalBc.plus(calc.baseCalculo);
    totalCbs = totalCbs.plus(calc.valorCbs);
    totalIbsEst = totalIbsEst.plus(calc.valorIbsEstadual);
    totalIbsMun = totalIbsMun.plus(calc.valorIbsMunicipal);

    return {
      numero: it.numero,
      estadoItem: 'CALCULADO',
      cst: it.cst,
      cClassTrib: it.cClassTrib,
      baseCalculo: calc.baseCalculo,
      aliquotaIbsEstadual: calc.aliquotaIbsEstadual,
      valorIbsEstadual: calc.valorIbsEstadual,
      aliquotaIbsMunicipal: calc.aliquotaIbsMunicipal,
      valorIbsMunicipal: calc.valorIbsMunicipal,
      valorIbsTotal: calc.valorIbsTotal,
      aliquotaCbs: calc.aliquotaCbs,
      valorCbs: calc.valorCbs,
      valorImpostoSeletivo: calc.valorImpostoSeletivo,
    };
  });

  const totalIbs = totalIbsEst.plus(totalIbsMun);
  const totalTributos = totalCbs.plus(totalIbs);
  const duracaoMs = Math.round(performance.now() - inicio);

  return {
    origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
    versaoMotor: 'motor-local-estimado-v2',
    duracaoMs,
    totais: {
      baseCalculoTotal: arredondarMoedaRfb(totalBc.toNumber()),
      valorIbsEstadualTotal: arredondarMoedaRfb(totalIbsEst.toNumber()),
      valorIbsMunicipalTotal: arredondarMoedaRfb(totalIbsMun.toNumber()),
      valorIbsTotal: arredondarMoedaRfb(totalIbs.toNumber()),
      valorCbsTotal: arredondarMoedaRfb(totalCbs.toNumber()),
      valorImpostoSeletivoTotal: '0.00',
      valorTributosTotal: arredondarMoedaRfb(totalTributos.toNumber()),
    },
    itens,
  };
}

/**
 * Executa o cálculo com tolerância a falhas baseada em RTC_MODE ('hybrid_fallback' vs 'strict_rfb').
 * Se o sidecar falhar ou circuit breaker estiver aberto:
 * - Em strict_rfb: repassa erro HTTP 503/504
 * - Em hybrid_fallback: executa cálculo local determinístico via decimal.js (HALF_EVEN)
 */
export async function calcularRegimeRegularComFallback(
  payload: OperacaoInputRfb
): Promise<ResultadoCalculoRegimeRegularNormalizado> {
  const cfg = getRfbConfig();

  try {
    return await calcularRegimeRegularRfb(payload);
  } catch (err: any) {
    if (cfg.modoOperacao === 'strict_rfb') {
      throw err;
    }

    const local = calcularRegimeRegularLocal(payload);
    return {
      ...local,
      aviso: `Sidecar rtc-regime-regular indisponível (${err.message || 'offline'}). Cálculo executado via fallback local estimado.`,
    };
  }
}
