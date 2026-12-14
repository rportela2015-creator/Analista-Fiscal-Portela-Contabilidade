/**
 * Motor de Classificação Tripartida de Créditos Tributários na Entrada
 *
 * Segregação em 3 camadas:
 *  1. destacadoXml: Espelho fiel e imutável dos tributos destacados no documento fiscal (XML)
 *  2. creditoAdmitidoRegra: Créditos que o ordenamento fiscal brasileiro e paranaense autorizam
 *     conforme regime tributário, destinação da mercadoria e regras bitemporais
 *  3. creditoEfetivadoCusto: Créditos que efetivamente reduzem o custo de aquisição (CMV)
 *     segundo o CPC 16 (NBC TG 16) e regras de split payment / extinção da LC nº 214/2025
 */

import { DecimalHalfEven, arredondarMoedaRfbNum } from '../math/decimal-fiscal';
import {
  detectarAliquotaZeroCestaPisCofins,
  detectarMonofasiaPisCofins,
} from './matriz-tributaria-saida';

export type RegimeAdquirente =
  | 'LUCRO_REAL'
  | 'LUCRO_PRESUMIDO'
  | 'SIMPLES_NACIONAL'
  | 'SN_SUBLIMITE'
  | 'SIMPLES_EXCESSO_SUBLIMITE'
  | 'SIMPLES_HIBRIDO'
  | 'MEI';

export type DestinacaoItem =
  | 'comercializacao'
  | 'revenda'
  | 'industrializacao'
  | 'insumo'
  | 'ativo_imobilizado'
  | 'uso_consumo';

export type StatusExtincaoDebitoFornecedor =
  | 'EXTINTO_SPLIT'
  | 'EXTINTO_PAGAMENTO'
  | 'AGUARDANDO_EXTINCAO'
  | 'SIMULACAO_PROJETADA';

export type ModalidadeApropriacaoIcms =
  | 'INTEGRAL'
  | 'CIAP_48_AVOS'
  | 'ESTORNO_PARCIAL_ANEXO_VI'
  | 'VEDADO';

export interface EntradaItemCreditoTributario {
  // Valores destacados no XML
  vProd: number;
  vFrete?: number;
  vSeg?: number;
  vOutro?: number;
  vDesc?: number;
  vIPI?: number;
  vICMS?: number;
  vICMSST?: number;
  vPIS?: number;
  vCOFINS?: number;
  vIBS?: number;
  vCBS?: number;
  vCredICMSSN?: number;
  pCredSN?: number;

  // Parâmetros do Emitente e Mercadoria
  crtEmitente?: '1' | '2' | '3' | '4' | number | string;
  emitenteSnIsentoPr?: boolean; // Faixa até R$ 360k PR (Art. 26, § 15, III, "a" RICMS/PR)
  temSt?: boolean; // Sujeito à Substituição Tributária
  percentualEstornoAnexoVI?: number; // Estorno do Anexo VI RICMS/PR (Art. 45, IV)

  // Parâmetros do Adquirente e Destinação
  regimeAdquirente: RegimeAdquirente;
  destinacao: DestinacaoItem;
  ehIndustria?: boolean;
  usoPessoal?: boolean; // Art. 57 LC 214/2025 (veículos recreativos, alimentação particular, etc.)
  statusExtincaoFornecedor?: StatusExtincaoDebitoFornecedor;

  // Parâmetros adicionais
  recalcularPisCofinsTema69?: boolean;
  anoBase?: number;
  cfop?: string;
  ehDoacaoOuBonificacaoGratuita?: boolean;
  valorRecolhidoSplitOuRad?: number;
  valorIbsRecolhidoSplitOuRad?: number;
  valorCbsRecolhidoSplitOuRad?: number;
  /** Acréscimos moratórios devidos pelo fornecedor em atraso — nunca reduzem o crédito do adquirente (Dec. 13.194/26 art. 27 § 4º II). */
  acrescimosMoratoriosFornecedor?: number;
  ncm?: string;
  cstPis?: string;
  cstCofins?: string;
  pisCofinsMonofasicoOuZero?: boolean;
  vDifal?: number;
}

export interface MemoriaCreditoPisCofins {
  baseCalculoPisCofins: number;
  icmsExcluidoTema69: number;
  ipiNaoRecuperavelIncluido: number;
  aliquotaPisPct: number;
  aliquotaCofinsPct: number;
  emitenteSimplesAdi15: boolean;
  bloqueadoMotivo?: string;
}

export interface CiapInformativoCredito {
  codigoAjusteEfd: 'PR020021';
  totalParcelas: 48;
  creditoTotalBaseCiap: number;
  parcelaMensalCiap: number;
}

export interface CamadaCreditoFiscal {
  icmsProprio: number;
  icmsSt: number;
  pis: number;
  cofins: number;
  ipi: number;
  ibs: number;
  cbs: number;
  credSnInformado: number;
  total: number;
}

export interface ClassificacaoTripartidaCreditos {
  destacadoXml: CamadaCreditoFiscal;
  creditoAdmitidoRegra: CamadaCreditoFiscal;
  creditoEfetivadoCusto: CamadaCreditoFiscal;
  modalidadeApropriacaoIcms: ModalidadeApropriacaoIcms;
  statusExtincaoFornecedor: StatusExtincaoDebitoFornecedor;
  memoriaPisCofins?: MemoriaCreditoPisCofins;
  ciapInformativo?: CiapInformativoCredito;
  justificativas: string[];
  alertasGlosa: string[];
}

/**
 * Classifica os créditos tributários de um item de entrada em três camadas independentes.
 */
export function classificarCreditosItemEntrada(
  input: EntradaItemCreditoTributario
): ClassificacaoTripartidaCreditos {
  const justificativas: string[] = [];
  const alertasGlosa: string[] = [];

  const vICMS = arredondarMoedaRfbNum(input.vICMS || 0);
  const vICMSST = arredondarMoedaRfbNum(input.vICMSST || 0);
  const vPIS = arredondarMoedaRfbNum(input.vPIS || 0);
  const vCOFINS = arredondarMoedaRfbNum(input.vCOFINS || 0);
  const vIPI = arredondarMoedaRfbNum(input.vIPI || 0);
  const vIBS = arredondarMoedaRfbNum(input.vIBS || 0);
  const vCBS = arredondarMoedaRfbNum(input.vCBS || 0);
  const vCredICMSSN = arredondarMoedaRfbNum(input.vCredICMSSN || 0);

  // -------------------------------------------------------------------------
  // CAMADA 1: DESTACADO XML (ESPELHO FIEL E IMUTÁVEL DO XML)
  // -------------------------------------------------------------------------
  const totalXml = new DecimalHalfEven(vICMS)
    .plus(vICMSST)
    .plus(vPIS)
    .plus(vCOFINS)
    .plus(vIPI)
    .plus(vIBS)
    .plus(vCBS)
    .plus(vCredICMSSN)
    .toDecimalPlaces(2)
    .toNumber();

  const destacadoXml: CamadaCreditoFiscal = {
    icmsProprio: vICMS,
    icmsSt: vICMSST,
    pis: vPIS,
    cofins: vCOFINS,
    ipi: vIPI,
    ibs: vIBS,
    cbs: vCBS,
    credSnInformado: vCredICMSSN,
    total: totalXml,
  };

  // -------------------------------------------------------------------------
  // CAMADA 2: CRÉDITO ADMITIDO PELA REGRA TRIBUTÁRIA VIGENTE
  // -------------------------------------------------------------------------
  const crtE = String(input.crtEmitente ?? '3').trim();
  const ehEmitenteMei = crtE === '4';
  const ehEmitenteSnCrt1 = crtE === '1' || crtE === 'simples_hibrido';
  const regimeAdq = input.regimeAdquirente;
  const ehAdquirenteSnSublimite =
    regimeAdq === 'SN_SUBLIMITE' || regimeAdq === 'SIMPLES_EXCESSO_SUBLIMITE';
  const dest = input.destinacao;

  const pCredSNNum = Number(input.pCredSN || 0);
  const baseProdLiqDec = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(input.vProd || 0).minus(input.vDesc || 0)
  );
  const credSnCalculado =
    vCredICMSSN > 0
      ? vCredICMSSN
      : pCredSNNum > 0
      ? baseProdLiqDec.mul(pCredSNNum).div(100).toDecimalPlaces(2).toNumber()
      : 0;

  let admitidoIcms = 0;
  let modalidadeIcms: ModalidadeApropriacaoIcms = 'INTEGRAL';
  let ciapInformativo: CiapInformativoCredito | undefined;

  // 2.1 ICMS PRÓPRIO (CRT 1/4 segregados estritamente de CRT 2/3; Simples Híbrido mantém vedação de ICMS/CIAP)
  if (regimeAdq === 'SIMPLES_NACIONAL' || regimeAdq === 'SIMPLES_HIBRIDO' || regimeAdq === 'MEI') {
    admitidoIcms = 0;
    modalidadeIcms = 'VEDADO';
    justificativas.push('Adquirente optante pelo Simples Nacional/MEI: vedada apropriação de crédito individualizado de ICMS ou CIAP (Art. 23 LC 123/2006).');
  } else if (dest === 'uso_consumo') {
    admitidoIcms = 0;
    modalidadeIcms = 'VEDADO';
    alertasGlosa.push('Entrada para Uso e Consumo: crédito de ICMS vedado até 01/01/2033 (Art. 33, I da LC 87/1996 e Art. 24, § 1º, I da Lei PR 11.580/1996).');
  } else if (input.temSt && (dest === 'revenda' || dest === 'comercializacao')) {
    admitidoIcms = 0;
    modalidadeIcms = 'VEDADO';
    justificativas.push('Mercadoria sujeita à Substituição Tributária (ST) na revenda: imposto já retido/antecipado encerra a fase de tributação; crédito próprio de ICMS vedado.');
  } else if (ehEmitenteMei) {
    admitidoIcms = 0;
    modalidadeIcms = 'VEDADO';
    alertasGlosa.push('Emitente MEI (CRT 4): vedada transferência de crédito de ICMS pelo adquirente (Art. 23 LC 123/2006).');
  } else if (dest === 'ativo_imobilizado') {
    modalidadeIcms = 'CIAP_48_AVOS';
    if (ehEmitenteSnCrt1) {
      admitidoIcms = input.emitenteSnIsentoPr ? 0 : credSnCalculado;
      if (input.emitenteSnIsentoPr) {
        alertasGlosa.push('Fornecedor Simples Nacional PR na faixa de isenção estadual (RBT12 <= R$ 360.000,00): vedado o aproveitamento de crédito de ICMS pelo adquirente (Art. 26, § 15, III, "a" do RICMS/PR).');
      }
    } else {
      // CRT 2 (SN Sublimite) e CRT 3 (Regime Normal) transferem ICMS regular
      admitidoIcms = vICMS;
    }
    if (admitidoIcms > 0) {
      const creditoTotalBaseCiap = new DecimalHalfEven(admitidoIcms)
        .plus(input.vDifal || 0)
        .toDecimalPlaces(2)
        .toNumber();
      const parcelaMensalCiap = new DecimalHalfEven(creditoTotalBaseCiap)
        .div(48)
        .toDecimalPlaces(2)
        .toNumber();
      ciapInformativo = {
        codigoAjusteEfd: 'PR020021',
        totalParcelas: 48,
        creditoTotalBaseCiap,
        parcelaMensalCiap,
      };
      justificativas.push(
        `Ativo Imobilizado: crédito total base CIAP R$ ${creditoTotalBaseCiap.toFixed(2)} apropriado à razão de 1/48 avos/mês (R$ ${parcelaMensalCiap.toFixed(2)}/mês) no Bloco G da EFD (código PR020021 — Art. 20, § 5º LC 87/1996).`
      );
    } else {
      justificativas.push('Ativo Imobilizado: controle em CIAP Bloco G (PR020021) sem crédito de ICMS destacado.');
    }
  } else {
    // Revenda / Insumo tributado (inclusive adquirente SN Sublimite CRT 2)
    if (ehEmitenteSnCrt1) {
      if (input.emitenteSnIsentoPr) {
        admitidoIcms = 0;
        alertasGlosa.push('Fornecedor Simples Nacional PR na faixa de isenção estadual (RBT12 <= R$ 360.000,00): vedado o aproveitamento de crédito de ICMS pelo adquirente (Art. 26, § 15, III, "a" do RICMS/PR).');
      } else {
        admitidoIcms = credSnCalculado;
        justificativas.push(`Crédito de ICMS Simples Nacional admitido conforme alíquota informada na NF-e (R$ ${admitidoIcms.toFixed(2)}).`);
      }
    } else {
      admitidoIcms = vICMS;
      if (ehAdquirenteSnSublimite && admitidoIcms > 0) {
        justificativas.push(`Adquirente Simples Nacional (Excesso Sublimite CRT 2): não cumulatividade estadual de ICMS ativa (Art. 20 LC 123/2006).`);
      }
    }

    // Aplicação de estorno proporcional Anexo VI (Art. 45, IV RICMS/PR)
    const estornoPct = Number(input.percentualEstornoAnexoVI || 0);
    if (estornoPct > 0 && admitidoIcms > 0) {
      modalidadeIcms = 'ESTORNO_PARCIAL_ANEXO_VI';
      const admitidoDec = new DecimalHalfEven(admitidoIcms);
      const valorEstornoDec = admitidoDec.mul(estornoPct).div(100).toDecimalPlaces(2);
      admitidoIcms = admitidoDec.minus(valorEstornoDec).toDecimalPlaces(2).toNumber();
      justificativas.push(`Redução de Base de Cálculo na saída subsequente: estorno obrigatório de ${estornoPct}% do crédito de entrada (Art. 45, IV do RICMS/PR) no valor de R$ ${valorEstornoDec.toFixed(2)}.`);
    }
  }

  // 2.2 IPI (calculado antes de PIS/COFINS para refletir IPI não recuperável na revenda)
  let admitidoIpi = 0;
  if (
    input.ehIndustria &&
    (dest === 'industrializacao' || dest === 'insumo') &&
    (regimeAdq === 'LUCRO_REAL' || regimeAdq === 'LUCRO_PRESUMIDO')
  ) {
    admitidoIpi = vIPI;
    if (vIPI > 0) {
      justificativas.push(`Estabelecimento Industrial: crédito de IPI admitido para matéria-prima/insumo industrializável (R$ ${vIPI.toFixed(2)}).`);
    }
  } else {
    admitidoIpi = 0;
    if (vIPI > 0) {
      justificativas.push('IPI não recuperável: adquirente comercial ou mercadoria não destinada à industrialização (incorpora ao custo do estoque).');
    }
  }
  const ipiNaoRecuperavel = DecimalHalfEven.max(0, new DecimalHalfEven(vIPI).minus(admitidoIpi))
    .toDecimalPlaces(2)
    .toNumber();

  // 2.3 PIS E COFINS (Lei 14.592/2023 + IN RFB 2.121/2022 arts. 169-171 + ADI RFB 15/2007)
  let admitidoPis = 0;
  let admitidoCofins = 0;
  let memoriaPisCofins: MemoriaCreditoPisCofins | undefined;

  const cstPisNorm = input.cstPis ? String(input.cstPis).padStart(2, '0') : '';
  const cstCofinsNorm = input.cstCofins ? String(input.cstCofins).padStart(2, '0') : '';
  const cstMonoOuZero =
    ['04', '05', '06', '07', '08', '09'].includes(cstPisNorm) ||
    ['04', '05', '06', '07', '08', '09'].includes(cstCofinsNorm);
  const ncmMono = input.ncm ? detectarMonofasiaPisCofins(input.ncm).ehMonofasico : false;
  const ncmCestaZero = input.ncm ? detectarAliquotaZeroCestaPisCofins(input.ncm) : false;
  const bloqueadoMonoOuZero = Boolean(input.pisCofinsMonofasicoOuZero) || cstMonoOuZero || ncmMono || ncmCestaZero;

  const pisCofinsExtinto2027 =
    (input.anoBase !== undefined && input.anoBase >= 2027) ||
    (input.anoBase === undefined &&
      vCBS > 0 &&
      vPIS === 0 &&
      vCOFINS === 0 &&
      (input.vProd || 0) > 0 &&
      vCBS / input.vProd >= 0.05);

  if (regimeAdq === 'LUCRO_REAL') {
    if (dest === 'uso_consumo') {
      admitidoPis = 0;
      admitidoCofins = 0;
      memoriaPisCofins = {
        baseCalculoPisCofins: 0,
        icmsExcluidoTema69: 0,
        ipiNaoRecuperavelIncluido: 0,
        aliquotaPisPct: 1.65,
        aliquotaCofinsPct: 7.6,
        emitenteSimplesAdi15: ehEmitenteSnCrt1 || crtE === '2',
        bloqueadoMotivo: 'Uso e Consumo: crédito de PIS/COFINS vedado (Art. 3º Leis 10.637/02 e 10.833/03).',
      };
      alertasGlosa.push('Entrada para Uso e Consumo: mercadoria não gera direito a crédito de PIS/COFINS (Art. 3º das Leis 10.637/2002 e 10.833/2003).');
    } else if (pisCofinsExtinto2027) {
      admitidoPis = 0;
      admitidoCofins = 0;
      memoriaPisCofins = {
        baseCalculoPisCofins: 0,
        icmsExcluidoTema69: 0,
        ipiNaoRecuperavelIncluido: 0,
        aliquotaPisPct: 0,
        aliquotaCofinsPct: 0,
        emitenteSimplesAdi15: ehEmitenteSnCrt1 || crtE === '2',
        bloqueadoMotivo: 'PIS/COFINS extintos a partir de 2027 com vigência plena da CBS (LC nº 214/2025).',
      };
      justificativas.push('Lucro Real (2027+): PIS/COFINS extintos com vigência da CBS (LC nº 214/2025).');
    } else if (ehEmitenteMei) {
      admitidoPis = 0;
      admitidoCofins = 0;
      memoriaPisCofins = {
        baseCalculoPisCofins: 0,
        icmsExcluidoTema69: 0,
        ipiNaoRecuperavelIncluido: 0,
        aliquotaPisPct: 0,
        aliquotaCofinsPct: 0,
        emitenteSimplesAdi15: false,
        bloqueadoMotivo: 'Emitente MEI (CRT 4): crédito de PIS/COFINS bloqueado por cautela normativa.',
      };
      alertasGlosa.push('Emitente MEI (CRT 4): não gera direito a crédito de PIS/COFINS na entrada (cautela normativa — IN RFB nº 2.121/2022).');
    } else if (bloqueadoMonoOuZero) {
      admitidoPis = 0;
      admitidoCofins = 0;
      memoriaPisCofins = {
        baseCalculoPisCofins: 0,
        icmsExcluidoTema69: 0,
        ipiNaoRecuperavelIncluido: 0,
        aliquotaPisPct: 0,
        aliquotaCofinsPct: 0,
        emitenteSimplesAdi15: ehEmitenteSnCrt1 || crtE === '2',
        bloqueadoMotivo: 'Mercadoria monofásica, alíquota zero ou com substituição de PIS/COFINS — crédito vedado.',
      };
      justificativas.push('Lucro Real: crédito de PIS/COFINS vedado para item monofásico, alíquota zero ou CST 04–09.');
    } else {
      const aplicarTema69 = input.recalcularPisCofinsTema69 !== false;
      const emitenteSnAdi15 = ehEmitenteSnCrt1 || crtE === '2';
      if (aplicarTema69) {
        const icmsExcluidoTema69 = ehEmitenteSnCrt1 ? 0 : vICMS;
        const ipiNaoRecuperavelIncluido =
          dest === 'revenda' || dest === 'comercializacao' ? ipiNaoRecuperavel : 0;

        const baseLiquidaDec = DecimalHalfEven.max(
          0,
          new DecimalHalfEven(input.vProd || 0)
            .plus(input.vFrete || 0)
            .plus(input.vSeg || 0)
            .plus(input.vOutro || 0)
            .minus(input.vDesc || 0)
            .minus(icmsExcluidoTema69)
            .plus(ipiNaoRecuperavelIncluido)
        ).toDecimalPlaces(2);

        admitidoPis = baseLiquidaDec.mul('0.0165').toDecimalPlaces(2).toNumber();
        admitidoCofins = baseLiquidaDec.mul('0.076').toDecimalPlaces(2).toNumber();
        const baseLiquidaNum = baseLiquidaDec.toNumber();

        memoriaPisCofins = {
          baseCalculoPisCofins: baseLiquidaNum,
          icmsExcluidoTema69,
          ipiNaoRecuperavelIncluido,
          aliquotaPisPct: 1.65,
          aliquotaCofinsPct: 7.6,
          emitenteSimplesAdi15: emitenteSnAdi15,
        };

        justificativas.push(
          `Lucro Real: crédito de PIS (1,65% = R$ ${admitidoPis.toFixed(2)}) e COFINS (7,60% = R$ ${admitidoCofins.toFixed(2)}) sobre Base R$ ${baseLiquidaNum.toFixed(2)} (ICMS excluído R$ ${icmsExcluidoTema69.toFixed(2)} — Lei nº 14.592/2023; IPI n/rec incluído R$ ${ipiNaoRecuperavelIncluido.toFixed(2)} — IN RFB nº 2.121/2022, arts. 170 §1º e 171 II).`
        );
        if (emitenteSnAdi15) {
          justificativas.push(
            'Fornecedor Simples Nacional: crédito de PIS/COFINS (9,25%) admitido ao adquirente no Lucro Real (ADI RFB nº 15/2007 c/c IN RFB nº 2.121/2022, art. 169).'
          );
        }
      } else {
        admitidoPis = vPIS;
        admitidoCofins = vCOFINS;
        justificativas.push('Lucro Real: crédito de PIS/COFINS não cumulativo admitido conforme escrituração XML.');
      }
    }
  } else {
    // Lucro Presumido, Simples Nacional (inclusive Sublimite), MEI
    admitidoPis = 0;
    admitidoCofins = 0;
    if (vPIS > 0 || vCOFINS > 0) {
      justificativas.push(`${regimeAdq}: regime cumulativo / unificado; créditos de PIS e COFINS na entrada não são aproveitáveis.`);
    }
  }

  // 2.4 IBS E CBS (LC Nº 214/2025 e Decreto nº 13.194/2026)
  let admitidoIbs = 0;
  let admitidoCbs = 0;

  const cfopLimpoCredito = String(input.cfop || '').replace(/\D/g, '');
  const ehDoacaoOuBonif =
    Boolean(input.ehDoacaoOuBonificacaoGratuita) ||
    ['5910', '6910', '1910', '2910', '5911', '6911', '1911', '2911'].includes(cfopLimpoCredito);

  const regimePermiteIbsCbs =
    regimeAdq === 'LUCRO_REAL' ||
    regimeAdq === 'LUCRO_PRESUMIDO' ||
    regimeAdq === 'SIMPLES_HIBRIDO';

  if (regimePermiteIbsCbs) {
    if (ehDoacaoOuBonif) {
      admitidoIbs = 0;
      admitidoCbs = 0;
      alertasGlosa.push(
        'Operação de doação ou bonificação gratuita (CFOP 5910/6910): crédito de IBS e CBS expressamente vedado ao donatário mesmo quando houver destaque no documento fiscal (art. 6º, § 6º do Decreto nº 13.194/2026).'
      );
    } else if (input.usoPessoal) {
      admitidoIbs = 0;
      admitidoCbs = 0;
      alertasGlosa.push('Bens ou serviços para uso pessoal de sócios/diretores: vedação expressa de crédito de IBS e CBS (Art. 57 da LC nº 214/2025).');
    } else {
      // Art. 47 e 57: Não cumulatividade plena para quaisquer insumos, bens e despesas operacionais
      admitidoIbs = vIBS;
      admitidoCbs = vCBS;
      if (vIBS > 0 || vCBS > 0) {
        justificativas.push(`IBS/CBS: Não cumulatividade ampla autorizada para a atividade econômica (Art. 47 da LC nº 214/2025): IBS R$ ${vIBS.toFixed(2)}, CBS R$ ${vCBS.toFixed(2)}.`);
      }
    }
  } else {
    admitidoIbs = 0;
    admitidoCbs = 0;
    if (vIBS > 0 || vCBS > 0) {
      justificativas.push('Simples Nacional tradicional: IBS e CBS recolhidos no DAS unificado; créditos da entrada vedados (Art. 41 LC 214/2025).');
    }
  }

  const totalAdmitido = new DecimalHalfEven(admitidoIcms)
    .plus(admitidoPis)
    .plus(admitidoCofins)
    .plus(admitidoIpi)
    .plus(admitidoIbs)
    .plus(admitidoCbs)
    .toDecimalPlaces(2)
    .toNumber();

  const credSnAdmitido =
    ehEmitenteSnCrt1 && !input.emitenteSnIsentoPr && !ehEmitenteMei && admitidoIcms > 0
      ? credSnCalculado
      : 0;

  const creditoAdmitidoRegra: CamadaCreditoFiscal = {
    icmsProprio: admitidoIcms,
    icmsSt: 0, // ICMS-ST de entrada não é crédito em conta gráfica, é antecipação
    pis: admitidoPis,
    cofins: admitidoCofins,
    ipi: admitidoIpi,
    ibs: admitidoIbs,
    cbs: admitidoCbs,
    credSnInformado: credSnAdmitido,
    total: totalAdmitido,
  };

  // -------------------------------------------------------------------------
  // CAMADA 3: CRÉDITO EFETIVADO NO CUSTO (CPC 16 / NBC TG 16)
  // -------------------------------------------------------------------------
  const statusExtincao = input.statusExtincaoFornecedor || 'SIMULACAO_PROJETADA';

  let efetivadoIbs = 0;
  let efetivadoCbs = 0;

  if (admitidoIbs > 0 || admitidoCbs > 0) {
    const recIbsInf = input.valorIbsRecolhidoSplitOuRad;
    const recCbsInf = input.valorCbsRecolhidoSplitOuRad;
    const recTotalInf = input.valorRecolhidoSplitOuRad;
    const temExtincaoParcialSplitRad =
      (recTotalInf !== undefined && recTotalInf > 0) ||
      (recIbsInf !== undefined && recIbsInf > 0) ||
      (recCbsInf !== undefined && recCbsInf > 0);

    if (
      statusExtincao === 'EXTINTO_SPLIT' ||
      statusExtincao === 'EXTINTO_PAGAMENTO' ||
      statusExtincao === 'SIMULACAO_PROJETADA'
    ) {
      efetivadoIbs = admitidoIbs;
      efetivadoCbs = admitidoCbs;
      justificativas.push(`IBS/CBS efetivado no CMV: extinção do débito pelo fornecedor confirmada (${statusExtincao}).`);
    } else if (temExtincaoParcialSplitRad) {
      // Decreto nº 13.194/2026, art. 27, § 4º, II: extinção parcial via Split Payment ou RAD assegura
      // crédito integral equivalente ao montante efetivamente recolhido, sem desconto proporcional de acréscimos moratórios do fornecedor.
      const totalAdmitidoIbsCbs = new DecimalHalfEven(admitidoIbs).plus(admitidoCbs);
      if (recIbsInf !== undefined || recCbsInf !== undefined) {
        efetivadoIbs = DecimalHalfEven.min(admitidoIbs, DecimalHalfEven.max(0, recIbsInf || 0))
          .toDecimalPlaces(2)
          .toNumber();
        efetivadoCbs = DecimalHalfEven.min(admitidoCbs, DecimalHalfEven.max(0, recCbsInf || 0))
          .toDecimalPlaces(2)
          .toNumber();
      } else {
        const valorEfetivoDec = DecimalHalfEven.min(
          totalAdmitidoIbsCbs,
          DecimalHalfEven.max(0, recTotalInf || 0)
        ).toDecimalPlaces(2);
        if (totalAdmitidoIbsCbs.gt(0)) {
          efetivadoIbs = valorEfetivoDec
            .mul(admitidoIbs)
            .div(totalAdmitidoIbsCbs)
            .toDecimalPlaces(2)
            .toNumber();
          efetivadoCbs = valorEfetivoDec.minus(efetivadoIbs).toDecimalPlaces(2).toNumber();
        }
      }
      justificativas.push(
        `Extinção parcial via Split Payment / RAD (art. 27, § 4º, II do Decreto nº 13.194/2026): crédito integral apropriado sobre o valor efetivamente recolhido (IBS R$ ${efetivadoIbs.toFixed(2)} + CBS R$ ${efetivadoCbs.toFixed(2)}), sem abatimento por eventuais acréscimos moratórios do fornecedor.`
      );
    } else {
      // AGUARDANDO_EXTINCAO
      efetivadoIbs = 0;
      efetivadoCbs = 0;
      alertasGlosa.push('Crédito potencial de IBS/CBS retido aguardando extinção do débito pelo fornecedor (Art. 47 LC 214/2025).');
    }
  }

  // No ativo imobilizado (CIAP 1/48), apenas a parcela mensal 1/48 é aproveitável no mês da entrada
  const efetivadoIcms =
    dest === 'ativo_imobilizado' && ciapInformativo
      ? ciapInformativo.parcelaMensalCiap
      : admitidoIcms;

  const totalEfetivado = new DecimalHalfEven(efetivadoIcms)
    .plus(admitidoPis)
    .plus(admitidoCofins)
    .plus(admitidoIpi)
    .plus(efetivadoIbs)
    .plus(efetivadoCbs)
    .toDecimalPlaces(2)
    .toNumber();

  const creditoEfetivadoCusto: CamadaCreditoFiscal = {
    icmsProprio: efetivadoIcms,
    icmsSt: 0,
    pis: admitidoPis,
    cofins: admitidoCofins,
    ipi: admitidoIpi,
    ibs: efetivadoIbs,
    cbs: efetivadoCbs,
    credSnInformado: creditoAdmitidoRegra.credSnInformado,
    total: totalEfetivado,
  };

  return {
    destacadoXml,
    creditoAdmitidoRegra,
    creditoEfetivadoCusto,
    modalidadeApropriacaoIcms: modalidadeIcms,
    statusExtincaoFornecedor: statusExtincao,
    ...(memoriaPisCofins ? { memoriaPisCofins } : {}),
    ...(ciapInformativo ? { ciapInformativo } : {}),
    justificativas,
    alertasGlosa,
  };
}
