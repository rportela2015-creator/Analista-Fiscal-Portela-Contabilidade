/**
 * Motor Determinístico Isomórfico ADRC-ST vs. ROT-ST (Paraná).
 * Fiel ao Manual do Arquivo Digital da Substituição Tributária (SEFA/PR v1.3, Decreto PR nº 3.886/2020),
 * ao Registro 1500 (Manual v1.2) e ao ROT-ST (Decreto PR nº 5.799/2020).
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 */

export type RegimeEmpresaAdrcSt = 'SIMPLES_NACIONAL' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL';

export type OpcaoRegistro1200 = '0_CONTA_GRAFICA' | '1_RESSARCIMENTO' | '2_COMPLEMENTO';
export type OpcaoRegistro1300 = '0_CONTA_GRAFICA' | '1_RESSARCIMENTO';
export type OpcaoRegistro1400 = '0_CONTA_GRAFICA' | '1_RESSARCIMENTO';

export type RecomendacaoAdrcStRotSt =
  | 'ADERIR_ROT_ST'
  | 'APURAR_ADRC_ST_RECUPERAR'
  | 'ADRC_ST_OBRIGATORIO_FORA_LIMITE';

export interface EntradaSimulacaoAdrcStPr {
  regimeEmpresa: RegimeEmpresaAdrcSt;
  enquadradoLimiteRotSt: boolean;
  /** B10 — Alíquota interna total do item no PR (%) já incluindo FECOP (ex.: 19.5 ou 21.5). */
  aliquotaIcmsItemPct: number;
  /** B11 — Alíquota do FECOP (%) aplicável ao item no PR (ex.: 2 ou 0). */
  aliquotaFecopPct?: number;
  /** D04 — Base de cálculo unitária média da entrada (R$). */
  bcIcmsStUnitMediaEntrada: number;
  /** D06 — ICMS suportado unitário médio na entrada (R$), incluindo parcela ST + FECOP. */
  icmsStSuportadoUnitMedioEntrada: number;
  /** Registro 1200 — Saídas internas a consumidor final (B2C PR). */
  qtdSaidaB2c?: number;
  precoVendaUnitarioB2c?: number;
  opcaoR1200?: OpcaoRegistro1200;
  /** Registro 1300 — Saídas interestaduais. */
  qtdSaidaInterestadual?: number;
  icmsEfetivoInterestadualTotal?: number;
  opcaoR1300?: OpcaoRegistro1300;
  /** Registro 1400 — Saídas internas art. 119 do Anexo IX do RICMS/PR. */
  qtdSaidaArt119?: number;
  icmsEfetivoArt119Total?: number;
  opcaoR1400?: OpcaoRegistro1400;
  /** Registro 1500 — Saídas internas destinadas a contribuinte do Simples Nacional. */
  qtdSaidaSimplesNacional?: number;
  mvaOriginalPct?: number;
  percentualReducaoBcPct?: number;
}

export interface ResultadoRegistro1200 {
  opcaoR1200: OpcaoRegistro1200;
  qtdSaidaB2c: number;
  precoVendaUnitarioB2c: number;
  vlTotIcmsEfetivoF03: number;
  vlConfrontoEntradaF04: number;
  resultRecuperarRessarcirF05: number;
  resultComplementarF06: number;
  apurIcmsStRecuperarRessarcirF07: number;
  apurIcmsStComplementarF08: number;
  apurFecopRessarcirF09: number;
  apurFecopComplementarF10: number;
}

export interface ResultadoRegistro1300 {
  opcaoR1300: OpcaoRegistro1300;
  qtdSaidaInterestadual: number;
  icmsEfetivoInterestadualTotalH03: number;
  vlConfrontoEntradaH04: number;
  resultRecuperarRessarcirH05: number;
  apurIcmsStRecuperarRessarcirH06: number;
  apurFecopRessarcirH07: number;
}

export interface ResultadoRegistro1400 {
  opcaoR1400: OpcaoRegistro1400;
  qtdSaidaArt119: number;
  icmsEfetivoArt119TotalJ03: number;
  vlConfrontoEntradaJ04: number;
  resultRecuperarRessarcirJ05: number;
}

export interface ResultadoRegistro1500 {
  qtdSaidaSimplesNacional: number;
  mvaOriginalPct: number;
  percentualReducaoBcPct: number;
  apurIcmsStRecuperarL03: number;
}

export interface ResultadoRegistro9000 {
  reg1200IcmsStRecuperarRessarcirX02: number;
  reg1200IcmsStComplementarX03: number;
  reg1300IcmsStRecuperarRessarcirX04: number;
  reg1400IcmsStRecuperarRessarcirX05: number;
  reg1500IcmsStRecuperarX06: number;
  reg9000FecopRessarcirX07: number;
  reg9000FecopComplementarX08: number;
}

export interface CodigoEfdAdrcSt {
  codigo: 'PR020211' | 'PR000092' | 'PR020081';
  registroEfd: string;
  titulo: string;
  aplicavel: boolean;
  valorReferencia: number;
  fundamentoLegal: string;
}

export interface ResultadoSimulacaoAdrcStPr {
  regimeEmpresa: RegimeEmpresaAdrcSt;
  enquadradoLimiteRotSt: boolean;
  aliquotaIcmsItemPctB10: number;
  aliquotaFecopPctB11: number;
  bcIcmsStUnitMediaEntradaD04: number;
  icmsStSuportadoUnitMedioEntradaD06: number;
  registro1200: ResultadoRegistro1200;
  registro1300: ResultadoRegistro1300;
  registro1400: ResultadoRegistro1400;
  registro1500: ResultadoRegistro1500;
  registro9000: ResultadoRegistro9000;
  totalRecuperarRessarcirAdrcSt: number;
  totalComplementarAdrcSt: number;
  saldoLiquidoAdrcSt: number;
  saldoLiquidoRotSt: number;
  diferencaAdrcVsRotSt: number;
  recomendacao: RecomendacaoAdrcStRotSt;
  resumoRecomendacao: string;
  codigosEfd: CodigoEfdAdrcSt[];
  baseLegal: string[];
  memoriaCalculo: string[];
}

function r2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function nonNeg(v: number | undefined | null): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

/**
 * Executa simulação determinística do ADRC-ST (Registros 1200, 1300, 1400, 1500 e 9000)
 * versus adesão ao ROT-ST (Decreto PR nº 5.799/2020).
 */
export function simularAdrcStVsRotStPr(
  entrada: EntradaSimulacaoAdrcStPr
): ResultadoSimulacaoAdrcStPr {
  const b10 = nonNeg(entrada.aliquotaIcmsItemPct);
  const b11 = Math.min(b10, nonNeg(entrada.aliquotaFecopPct));
  const d04 = nonNeg(entrada.bcIcmsStUnitMediaEntrada);
  const d06 = nonNeg(entrada.icmsStSuportadoUnitMedioEntrada);

  const propIcms = b10 > 0 ? (b10 - b11) / b10 : 1;
  const propFecop = b10 > 0 ? b11 / b10 : 0;

  // Registro 1200: Saídas internas B2C PR
  const qtdB2c = nonNeg(entrada.qtdSaidaB2c);
  const precoB2c = nonNeg(entrada.precoVendaUnitarioB2c);
  const opcaoR1200: OpcaoRegistro1200 = entrada.opcaoR1200 ?? '0_CONTA_GRAFICA';

  const f03 = r2(qtdB2c * precoB2c * (b10 / 100));
  const f04 = r2(qtdB2c * d06);
  const f05 = r2(Math.max(0, f04 - f03));
  const f06 = r2(Math.max(0, f03 - f04));
  const f07 = r2(f05 * propIcms);
  const f08 = r2(f06 * propIcms);
  const f09 = r2(f05 * propFecop);
  const f10 = r2(f06 * propFecop);

  // Registro 1300: Saídas interestaduais
  const qtdInter = nonNeg(entrada.qtdSaidaInterestadual);
  const h03 = r2(nonNeg(entrada.icmsEfetivoInterestadualTotal));
  const opcaoR1300: OpcaoRegistro1300 = entrada.opcaoR1300 ?? '0_CONTA_GRAFICA';
  const h04 = r2(qtdInter * d06);
  const h05 = opcaoR1300 === '0_CONTA_GRAFICA' ? h04 : r2(Math.max(0, h04 - h03));
  const h07 = r2(d04 * (b11 / 100) * qtdInter);
  const h06 = r2(Math.max(0, h05 - h07));

  // Registro 1400: Saídas internas art. 119 Anexo IX RICMS/PR
  const qtdArt119 = nonNeg(entrada.qtdSaidaArt119);
  const j03 = r2(nonNeg(entrada.icmsEfetivoArt119Total));
  const opcaoR1400: OpcaoRegistro1400 = entrada.opcaoR1400 ?? '0_CONTA_GRAFICA';
  const j04 = r2(qtdArt119 * d06);
  const j05 = opcaoR1400 === '0_CONTA_GRAFICA' ? j04 : r2(Math.max(0, j04 - j03));

  // Registro 1500 (Manual v1.2 — campo L03): Saídas para Simples Nacional
  const qtdSn = nonNeg(entrada.qtdSaidaSimplesNacional);
  const mvaOriginalPct = nonNeg(entrada.mvaOriginalPct);
  const reducaoBcPct = Math.min(100, nonNeg(entrada.percentualReducaoBcPct));
  const mvaDecimal = mvaOriginalPct / 100;
  const reducaoBcDecimal = reducaoBcPct / 100;
  const l03 = r2(
    (d04 / (1 + mvaDecimal)) *
      (mvaDecimal * (1 - reducaoBcDecimal)) *
      (b10 / 100) *
      qtdSn
  );

  // Registro 9000: Consolidação X02..X08
  const x02 = r2(Math.max(0, f07 - f08));
  const x03 = r2(Math.max(0, f08 - f07));
  const x04 = h06;
  const x05 = j05;
  const x06 = l03;
  const x07 = r2(Math.max(0, f09 + h07 - f10));
  const x08 = r2(Math.max(0, f10 - (f09 + h07)));

  const totalRecuperarRessarcirAdrcSt = r2(x02 + x04 + x05 + x06 + x07);
  const totalComplementarAdrcSt = r2(x03 + x08);
  const saldoLiquidoAdrcSt = r2(totalRecuperarRessarcirAdrcSt - totalComplementarAdrcSt);
  const saldoLiquidoRotSt = 0;
  const diferencaAdrcVsRotSt = saldoLiquidoAdrcSt;

  let recomendacao: RecomendacaoAdrcStRotSt;
  let resumoRecomendacao: string;
  if (!entrada.enquadradoLimiteRotSt) {
    recomendacao = 'ADRC_ST_OBRIGATORIO_FORA_LIMITE';
    resumoRecomendacao =
      'Contribuinte fora do limite facultativo do ROT-ST: entrega do ADRC-ST obrigatória com apuração efetiva da ST (Manual SEFA/PR v1.3).';
  } else if (saldoLiquidoAdrcSt < 0) {
    recomendacao = 'ADERIR_ROT_ST';
    resumoRecomendacao = `ROT-ST é vantajoso: evita complemento líquido de R$ ${Math.abs(saldoLiquidoAdrcSt).toFixed(2)} mediante renúncia expressa à restituição no B2C (Decreto PR nº 5.799/2020).`;
  } else {
    recomendacao = 'APURAR_ADRC_ST_RECUPERAR';
    resumoRecomendacao = `ADRC-ST é vantajoso: saldo líquido a recuperar/ressarcir de R$ ${saldoLiquidoAdrcSt.toFixed(2)} supera o cenário neutro do ROT-ST (R$ 0,00).`;
  }

  const codigosEfd: CodigoEfdAdrcSt[] = [
    {
      codigo: 'PR020211',
      registroEfd: 'E111',
      titulo: 'Recuperação de ICMS-ST em conta gráfica (ADRC-ST)',
      aplicavel: x02 + x04 + x05 + x06 > 0 && recomendacao !== 'ADERIR_ROT_ST',
      valorReferencia: r2(x02 + x04 + x05 + x06),
      fundamentoLegal: 'Art. 15 e Art. 6º-A Anexo IX RICMS/PR; Manual ADRC-ST v1.3.',
    },
    {
      codigo: 'PR000092',
      registroEfd: 'E111',
      titulo: 'Complemento de ICMS-ST por saída B2C superior à base presumida',
      aplicavel: x03 > 0 && recomendacao !== 'ADERIR_ROT_ST',
      valorReferencia: x03,
      fundamentoLegal: 'Decreto PR nº 3.886/2020 (Registro 1200/9000 campo X03).',
    },
    {
      codigo: 'PR020081',
      registroEfd: 'E111',
      titulo: 'Crédito de ICMS sobre estoque por exclusão de mercadoria da ST',
      aplicavel: false,
      valorReferencia: 0,
      fundamentoLegal: 'Decretos PR nº 6.048/2024 e nº 12.828/2026 (Anexo IX RICMS/PR).',
    },
  ];

  const memoriaCalculo: string[] = [
    `Parâmetros base: Regime=${entrada.regimeEmpresa} | B10=${b10.toFixed(2)}% | B11(FECOP)=${b11.toFixed(2)}% | D04=R$ ${d04.toFixed(2)} | D06=R$ ${d06.toFixed(2)}.`,
    `Reg. 1200 (B2C): Qtd=${qtdB2c} x PV=R$ ${precoB2c.toFixed(2)} -> F03=R$ ${f03.toFixed(2)} vs F04=R$ ${f04.toFixed(2)} | F05=R$ ${f05.toFixed(2)} (F07 ST=R$ ${f07.toFixed(2)}; F09 FECOP=R$ ${f09.toFixed(2)}) | F06=R$ ${f06.toFixed(2)} (F08 ST=R$ ${f08.toFixed(2)}; F10 FECOP=R$ ${f10.toFixed(2)}).`,
    `Reg. 1300 (Inter.): Opção=${opcaoR1300} | Qtd=${qtdInter} | H04=R$ ${h04.toFixed(2)} | H05=R$ ${h05.toFixed(2)} | H06(ST)=R$ ${h06.toFixed(2)} | H07(FECOP)=R$ ${h07.toFixed(2)}.`,
    `Reg. 1400 (Art. 119): Opção=${opcaoR1400} | Qtd=${qtdArt119} | J04=R$ ${j04.toFixed(2)} | J05=R$ ${j05.toFixed(2)}.`,
    `Reg. 1500 (Simples Nac.): Qtd=${qtdSn} | MVA=${mvaOriginalPct.toFixed(2)}% | RedBC=${reducaoBcPct.toFixed(2)}% | L03=R$ ${l03.toFixed(2)}.`,
    `Reg. 9000: X02=R$ ${x02.toFixed(2)} | X03=R$ ${x03.toFixed(2)} | X04=R$ ${x04.toFixed(2)} | X05=R$ ${x05.toFixed(2)} | X06=R$ ${x06.toFixed(2)} | X07=R$ ${x07.toFixed(2)} | X08=R$ ${x08.toFixed(2)} -> Saldo Líquido ADRC-ST=R$ ${saldoLiquidoAdrcSt.toFixed(2)}.`,
  ];

  return {
    regimeEmpresa: entrada.regimeEmpresa,
    enquadradoLimiteRotSt: Boolean(entrada.enquadradoLimiteRotSt),
    aliquotaIcmsItemPctB10: b10,
    aliquotaFecopPctB11: b11,
    bcIcmsStUnitMediaEntradaD04: d04,
    icmsStSuportadoUnitMedioEntradaD06: d06,
    registro1200: {
      opcaoR1200,
      qtdSaidaB2c: qtdB2c,
      precoVendaUnitarioB2c: precoB2c,
      vlTotIcmsEfetivoF03: f03,
      vlConfrontoEntradaF04: f04,
      resultRecuperarRessarcirF05: f05,
      resultComplementarF06: f06,
      apurIcmsStRecuperarRessarcirF07: f07,
      apurIcmsStComplementarF08: f08,
      apurFecopRessarcirF09: f09,
      apurFecopComplementarF10: f10,
    },
    registro1300: {
      opcaoR1300,
      qtdSaidaInterestadual: qtdInter,
      icmsEfetivoInterestadualTotalH03: h03,
      vlConfrontoEntradaH04: h04,
      resultRecuperarRessarcirH05: h05,
      apurIcmsStRecuperarRessarcirH06: h06,
      apurFecopRessarcirH07: h07,
    },
    registro1400: {
      opcaoR1400,
      qtdSaidaArt119: qtdArt119,
      icmsEfetivoArt119TotalJ03: j03,
      vlConfrontoEntradaJ04: j04,
      resultRecuperarRessarcirJ05: j05,
    },
    registro1500: {
      qtdSaidaSimplesNacional: qtdSn,
      mvaOriginalPct,
      percentualReducaoBcPct: reducaoBcPct,
      apurIcmsStRecuperarL03: l03,
    },
    registro9000: {
      reg1200IcmsStRecuperarRessarcirX02: x02,
      reg1200IcmsStComplementarX03: x03,
      reg1300IcmsStRecuperarRessarcirX04: x04,
      reg1400IcmsStRecuperarRessarcirX05: x05,
      reg1500IcmsStRecuperarX06: x06,
      reg9000FecopRessarcirX07: x07,
      reg9000FecopComplementarX08: x08,
    },
    totalRecuperarRessarcirAdrcSt,
    totalComplementarAdrcSt,
    saldoLiquidoAdrcSt,
    saldoLiquidoRotSt,
    diferencaAdrcVsRotSt,
    recomendacao,
    resumoRecomendacao,
    codigosEfd,
    baseLegal: [
      'Decreto PR nº 3.886/2020 — ADRC-ST (Anexo IX do RICMS/PR)',
      'Manual do Arquivo Digital da ST (SEFA/PR v1.3 e Registro 1500 v1.2)',
      'Decreto PR nº 5.799/2020 — ROT-ST (Regime Optativo de Tributação da ST)',
    ],
    memoriaCalculo,
  };
}
