/**
 * Exportador ADRC-ST PR v1.3 (Arquivo Digital da Recuperação, do Ressarcimento
 * e da Complementação do ICMS-ST — SEFA/PR, Decreto PR nº 3.886/2020).
 *
 * Blocos emitidos:
 * - Bloco 0 (`0000`): abertura e identificação do contribuinte
 * - Bloco 1 (`1000`, `1100`/`1110`, `1200`/`1210`, `1300`/`1310`, `1500`/`1510`)
 * - Bloco 9 (`9000` consolidado + `9999` encerramento exato)
 *
 * Regras SPED/ADRC-ST:
 * - Sem UTF-8 BOM (\uFEFF)
 * - Quebra de linha estrita CRLF (\r\n)
 * - Delimitador pipe `|` no início e fim de linha
 * - Todos os cálculos em DecimalHalfEven (ADR003 RFB)
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import { sanitizarCnpj } from './perfil-tributario';
import {
  criarAjusteE111Pr020211,
  formatarDecimalSped,
  sanitizarCampoSped,
  type AjusteE111PrInput,
} from './exportador-efd-pr';

export interface EntradaItemAdrcst1110 {
  dtDocDDMMAAAA: string;
  codRespRet?: '1' | '2' | '3';
  cstCsosn?: string;
  chaveNfe?: string;
  nNf: string;
  cnpjEmit: string;
  ufEmit: string;
  qtd: number;
  vlBcIcmsStUnit: number;
  vlIcmsSuportadoTotal: number;
}

export interface SaidaB2cItemAdrcst1210 {
  dtDocDDMMAAAA: string;
  chaveDfe?: string;
  nDoc: string;
  qtd: number;
  vlUnitEfetivo: number;
}

export interface SaidaInterestadualAdrcst1310 {
  dtDocDDMMAAAA: string;
  chaveNfe?: string;
  cfop?: '6404' | '6102' | string;
  qtd: number;
}

export interface PerdaItemAdrcst1510 {
  dtDocDDMMAAAA: string;
  chaveNfe?: string;
  cfop?: '5927' | string;
  qtd: number;
}

export interface ItemAdrcstInput {
  codItem: string;
  codBarras?: string;
  codAnp?: string;
  ncm: string;
  cest?: string;
  descrItem: string;
  unidItem?: string;
  indFecop: '0' | '1';
  aliqIcmsItemPct: number;
  aliqFecopItemPct?: number;
  entradas1110: EntradaItemAdrcst1110[];
  saidasB2c1210?: SaidaB2cItemAdrcst1210[];
  saidasInter1310?: SaidaInterestadualAdrcst1310[];
  perdas1510?: PerdaItemAdrcst1510[];
}

export interface EntradaAdrcstPr {
  codVersao?: string;
  competencia: string; // 'YYYY-MM', 'YYYYMM' ou 'MMAAAA'
  cnpj: string;
  ie: string;
  nome: string;
  cdFin?: '0' | '1';
  nRegEspecial?: string;
  cnpjCd?: string;
  ieCd?: string;
  itens: ItemAdrcstInput[];
}

export interface ResumoItemAdrcst {
  codItem: string;
  indFecop: '0' | '1';
  qtdTotEntrada: number;
  qtdTotSaida: number;
  vlTotIcmsSuportEntr: number;
  vlUnitMedIcmsSuportEntr: number;
  stRecuperar1200: number;
  stComplementar1200: number;
  fecopRecuperar1200: number;
  fecopComplementar1200: number;
  stRessarcir1300: number;
  fecopRessarcir1300: number;
  stRecuperar1500: number;
  fecopRecuperar1500: number;
}

export interface ResumoBloco9000Adrcst {
  vlTotIcmsStRecuperar: number;
  vlTotIcmsStRessarcir: number;
  vlTotIcmsStComplementar: number;
  vlTotFecopRecuperar: number;
  vlTotFecopComplementar: number;
  saldoLiquidoStPr: number;
}

export interface ErroValidacaoAdrcstPr {
  linha: number;
  codigo: string;
  mensagem: string;
}

export interface ResultadoValidacaoAdrcstPr {
  valido: boolean;
  erros: ErroValidacaoAdrcstPr[];
  totalLinhas: number;
  linhasInformadas9999: number | null;
}

export interface ResultadoGeracaoAdrcstPr {
  mesAnoMMAAAA: string;
  competenciaYYYYMM: string;
  conteudoTxt: string;
  linhas: string[];
  totalLinhas: number;
  resumo9000: ResumoBloco9000Adrcst;
  itensApurados: ResumoItemAdrcst[];
  sugestaoE111Pr020211: AjusteE111PrInput | null;
  sugestaoE111Pr000092: AjusteE111PrInput | null;
  nomeArquivoSugerido: string;
  validacao: ResultadoValidacaoAdrcstPr;
}

const REGEX_CHAVE_44 = /^\d{44}$/;

/**
 * Converte competência `'YYYY-MM'`, `'YYYYMM'` ou `'MMAAAA'` para `'MMAAAA'` (Manual ADRC-ST).
 */
export function normalizarMesAnoAdrcst(valor: string): string {
  const dig = String(valor ?? '').replace(/\D/g, '');
  if (dig.length === 6) {
    const p4 = Number(dig.slice(0, 4));
    if (p4 >= 1900 && p4 <= 2100) {
      return `${dig.slice(4, 6)}${dig.slice(0, 4)}`;
    }
    return dig;
  }
  return '072026';
}

function competenciaYYYYMMDeMesAno(mesAno: string): string {
  const mm = mesAno.slice(0, 2);
  const aaaa = mesAno.slice(2, 6);
  return `${aaaa}${mm}`;
}

function limparDigitos(v?: string | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

function dNonNeg(v: number | string | undefined | null): InstanceType<typeof DecimalHalfEven> {
  try {
    const d = new DecimalHalfEven(v ?? 0);
    if (!d.isFinite() || d.lte(0)) return new DecimalHalfEven(0);
    return d;
  } catch {
    return new DecimalHalfEven(0);
  }
}

function parseSpedVirgula(v?: string): InstanceType<typeof DecimalHalfEven> {
  if (!v) return new DecimalHalfEven(0);
  try {
    const d = new DecimalHalfEven(v.trim().replace(',', '.'));
    return d.isFinite() ? d : new DecimalHalfEven(0);
  } catch {
    return new DecimalHalfEven(0);
  }
}

function dividirFecopESt(
  total: InstanceType<typeof DecimalHalfEven>,
  indFecop: '0' | '1',
  aliqIcmsBase: InstanceType<typeof DecimalHalfEven>,
  aliqFecop: InstanceType<typeof DecimalHalfEven>
): { st: InstanceType<typeof DecimalHalfEven>; fecop: InstanceType<typeof DecimalHalfEven> } {
  const dTotal = total.toDecimalPlaces(2);
  if (dTotal.lte(0)) {
    return { st: new DecimalHalfEven(0), fecop: new DecimalHalfEven(0) };
  }
  if (indFecop !== '1' || aliqFecop.lte(0)) {
    return { st: dTotal, fecop: new DecimalHalfEven(0) };
  }
  const aliqEfetivaTotal = aliqIcmsBase.plus(aliqFecop);
  if (aliqEfetivaTotal.lte(0)) {
    return { st: dTotal, fecop: new DecimalHalfEven(0) };
  }
  const fecop = dTotal.times(aliqFecop).dividedBy(aliqEfetivaTotal).toDecimalPlaces(2);
  const st = dTotal.minus(fecop).toDecimalPlaces(2);
  return { st, fecop };
}

/**
 * Valida integralmente um arquivo ADRC-ST PR v1.3 quanto à estrutura SPED,
 * ausência de BOM, terminação CRLF, fechamento de blocos, CNPJ, chaves 44 dígitos
 * e fechamento aritmético em DecimalHalfEven (1100 = soma 1110; 9000 = soma 1200/1300/1500; 9999 = linhas).
 */
export function validarArquivoAdrcstPr(conteudoTxt: string): ResultadoValidacaoAdrcstPr {
  const erros: ErroValidacaoAdrcstPr[] = [];
  if (!conteudoTxt || !conteudoTxt.trim()) {
    return {
      valido: false,
      erros: [{ linha: 0, codigo: 'ERRO_ARQUIVO_VAZIO', mensagem: 'Conteúdo ADRC-ST vazio.' }],
      totalLinhas: 0,
      linhasInformadas9999: null,
    };
  }

  if (conteudoTxt.includes('\uFEFF')) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_BOM_PROIBIDO',
      mensagem: 'Arquivo ADRC-ST não pode conter UTF-8 BOM (\\uFEFF).',
    });
  }

  if (/(^|[^\r])\n/.test(conteudoTxt) || /\r(?!\n)/.test(conteudoTxt)) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_QUEBRA_LINHA_CRLF',
      mensagem: 'Arquivo ADRC-ST exige terminação CRLF (\\r\\n) estrita em todas as linhas.',
    });
  } else if (!conteudoTxt.endsWith('\r\n')) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_TERMINACAO_CRLF',
      mensagem: 'Arquivo ADRC-ST deve terminar com CRLF (\\r\\n).',
    });
  }

  const corpo = conteudoTxt.replace(/^\uFEFF/, '');
  const semFim = corpo.endsWith('\r\n') ? corpo.slice(0, -2) : corpo;
  const linhas = semFim.split(/\r\n|\n|\r/);

  let encontrou0000 = false;
  let encontrou9000 = false;
  let linhasInformadas9999: number | null = null;

  // Acumuladores para checagem aritmética 1100 == sum(1110)
  let r1100Atual: {
    linha: number;
    qtd: InstanceType<typeof DecimalHalfEven>;
    vlTotSuport: InstanceType<typeof DecimalHalfEven>;
    qtd1110Sum: InstanceType<typeof DecimalHalfEven>;
    vl1110Sum: InstanceType<typeof DecimalHalfEven>;
  } | null = null;

  const fechar1100Pendente = () => {
    if (!r1100Atual) return;
    if (!r1100Atual.qtd.toDecimalPlaces(3).equals(r1100Atual.qtd1110Sum.toDecimalPlaces(3))) {
      erros.push({
        linha: r1100Atual.linha,
        codigo: 'ERRO_ARITMETICA_1100_QTD',
        mensagem: `Registro 1100 QTD_TOT_ENTRADA (${r1100Atual.qtd.toFixed(3)}) diverge da soma dos registros 1110 (${r1100Atual.qtd1110Sum.toFixed(3)}).`,
      });
    }
    if (
      !r1100Atual.vlTotSuport
        .toDecimalPlaces(2)
        .equals(r1100Atual.vl1110Sum.toDecimalPlaces(2))
    ) {
      erros.push({
        linha: r1100Atual.linha,
        codigo: 'ERRO_ARITMETICA_1100_VALOR',
        mensagem: `Registro 1100 VL_TOT_ICMS_SUPORT_ENTR (${r1100Atual.vlTotSuport.toFixed(2)}) diverge da soma dos registros 1110 (${r1100Atual.vl1110Sum.toFixed(2)}).`,
      });
    }
    r1100Atual = null;
  };

  let somaStRec = new DecimalHalfEven(0);
  let somaStRess = new DecimalHalfEven(0);
  let somaStComp = new DecimalHalfEven(0);
  let somaFecopRec = new DecimalHalfEven(0);
  let somaFecopComp = new DecimalHalfEven(0);

  linhas.forEach((linha, idx) => {
    const numLinha = idx + 1;
    if (!linha.startsWith('|') || !linha.endsWith('|')) {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_DELIMITADOR_PIPE',
        mensagem: `Linha ${numLinha} deve iniciar e terminar com "|".`,
      });
      return;
    }

    const campos = linha.slice(1, -1).split('|');
    const reg = campos[0] ?? '';

    if (idx === 0 && reg !== '0000') {
      erros.push({
        linha: 1,
        codigo: 'ERRO_ORDEM_0000',
        mensagem: 'Primeira linha do ADRC-ST deve ser obrigatoriamente o registro 0000.',
      });
    }

    if (reg === '0000') {
      encontrou0000 = true;
      if (campos.length !== 10) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_0000',
          mensagem: `Registro 0000 deve ter 10 campos (encontrados ${campos.length}).`,
        });
      } else {
        const mesAno = campos[2] ?? '';
        const cnpj = campos[3] ?? '';
        if (!/^\d{6}$/.test(mesAno)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_MES_ANO_0000',
            mensagem: `MES_ANO "${mesAno}" no registro 0000 deve seguir MMAAAA (6 dígitos).`,
          });
        }
        if (!/^\d{14}$/.test(cnpj)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CNPJ_0000',
            mensagem: `CNPJ "${cnpj}" no registro 0000 deve ter exatamente 14 dígitos numéricos.`,
          });
        }
      }
    } else if (reg === '1000') {
      fechar1100Pendente();
      if (campos.length !== 13) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1000',
          mensagem: `Registro 1000 deve ter 13 campos (encontrados ${campos.length}).`,
        });
      }
    } else if (reg === '1100') {
      fechar1100Pendente();
      if (campos.length !== 6) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1100',
          mensagem: `Registro 1100 deve ter 6 campos (encontrados ${campos.length}).`,
        });
      } else {
        r1100Atual = {
          linha: numLinha,
          qtd: parseSpedVirgula(campos[1]),
          vlTotSuport: parseSpedVirgula(campos[4]),
          qtd1110Sum: new DecimalHalfEven(0),
          vl1110Sum: new DecimalHalfEven(0),
        };
      }
    } else if (reg === '1110') {
      if (campos.length !== 11) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1110',
          mensagem: `Registro 1110 deve ter 11 campos (encontrados ${campos.length}).`,
        });
      } else {
        const chave = campos[4] ?? '';
        if (chave && !REGEX_CHAVE_44.test(chave)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CHAVE_NFE_INVALIDA',
            mensagem: `Chave NF-e "${chave}" no registro 1110 deve possuir 44 dígitos.`,
          });
        }
        if (r1100Atual) {
          r1100Atual.qtd1110Sum = r1100Atual.qtd1110Sum.plus(parseSpedVirgula(campos[8]));
          r1100Atual.vl1110Sum = r1100Atual.vl1110Sum.plus(parseSpedVirgula(campos[10]));
        }
      }
    } else if (reg === '1200') {
      fechar1100Pendente();
      if (campos.length !== 10) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1200',
          mensagem: `Registro 1200 deve ter 10 campos (encontrados ${campos.length}).`,
        });
      } else {
        somaStRec = somaStRec.plus(parseSpedVirgula(campos[6]));
        somaStComp = somaStComp.plus(parseSpedVirgula(campos[7]));
        somaFecopRec = somaFecopRec.plus(parseSpedVirgula(campos[8]));
        somaFecopComp = somaFecopComp.plus(parseSpedVirgula(campos[9]));
      }
    } else if (reg === '1210') {
      if (campos.length !== 7) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1210',
          mensagem: `Registro 1210 deve ter 7 campos (encontrados ${campos.length}).`,
        });
      } else {
        const chave = campos[2] ?? '';
        if (chave && !REGEX_CHAVE_44.test(chave)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CHAVE_DFE_INVALIDA',
            mensagem: `Chave DF-e "${chave}" no registro 1210 deve possuir 44 dígitos.`,
          });
        }
      }
    } else if (reg === '1300') {
      fechar1100Pendente();
      if (campos.length !== 7) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1300',
          mensagem: `Registro 1300 deve ter 7 campos (encontrados ${campos.length}).`,
        });
      } else {
        somaStRess = somaStRess.plus(parseSpedVirgula(campos[4]));
        somaFecopRec = somaFecopRec.plus(parseSpedVirgula(campos[5]));
      }
    } else if (reg === '1310') {
      if (campos.length !== 7) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1310',
          mensagem: `Registro 1310 deve ter 7 campos (encontrados ${campos.length}).`,
        });
      } else {
        const chave = campos[2] ?? '';
        if (chave && !REGEX_CHAVE_44.test(chave)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CHAVE_NFE_INVALIDA',
            mensagem: `Chave NF-e "${chave}" no registro 1310 deve possuir 44 dígitos.`,
          });
        }
      }
    } else if (reg === '1500') {
      fechar1100Pendente();
      if (campos.length !== 6) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1500',
          mensagem: `Registro 1500 deve ter 6 campos (encontrados ${campos.length}).`,
        });
      } else {
        somaStRec = somaStRec.plus(parseSpedVirgula(campos[3]));
        somaFecopRec = somaFecopRec.plus(parseSpedVirgula(campos[4]));
      }
    } else if (reg === '1510') {
      if (campos.length !== 7) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_1510',
          mensagem: `Registro 1510 deve ter 7 campos (encontrados ${campos.length}).`,
        });
      } else {
        const chave = campos[2] ?? '';
        if (chave && !REGEX_CHAVE_44.test(chave)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CHAVE_NFE_INVALIDA',
            mensagem: `Chave NF-e "${chave}" no registro 1510 deve possuir 44 dígitos.`,
          });
        }
      }
    } else if (reg === '9000') {
      fechar1100Pendente();
      encontrou9000 = true;
      if (campos.length !== 7) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_9000',
          mensagem: `Registro 9000 deve ter 7 campos (encontrados ${campos.length}).`,
        });
      } else {
        const r9StRec = parseSpedVirgula(campos[1]).toDecimalPlaces(2);
        const r9StRess = parseSpedVirgula(campos[2]).toDecimalPlaces(2);
        const r9StComp = parseSpedVirgula(campos[3]).toDecimalPlaces(2);
        const r9FecopRec = parseSpedVirgula(campos[4]).toDecimalPlaces(2);
        const r9FecopComp = parseSpedVirgula(campos[5]).toDecimalPlaces(2);
        const r9SaldoLiq = parseSpedVirgula(campos[6]).toDecimalPlaces(2);
        const saldoEsperado = somaStRec
          .plus(somaStRess)
          .plus(somaFecopRec)
          .minus(somaStComp)
          .minus(somaFecopComp)
          .toDecimalPlaces(2);

        if (!r9SaldoLiq.equals(saldoEsperado)) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_SALDO',
            mensagem: `9000 SALDO_LIQUIDO_ST_PR (${r9SaldoLiq.toFixed(2)}) diverge do saldo apurado (${saldoEsperado.toFixed(2)}).`,
          });
        }

        if (!r9StRec.equals(somaStRec.toDecimalPlaces(2))) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_ST_REC',
            mensagem: `9000 VL_TOT_ICMS_ST_RECUPERAR (${r9StRec.toFixed(2)}) diverge da soma dos itens (${somaStRec.toFixed(2)}).`,
          });
        }
        if (!r9StRess.equals(somaStRess.toDecimalPlaces(2))) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_ST_RESS',
            mensagem: `9000 VL_TOT_ICMS_ST_RESSARCIR (${r9StRess.toFixed(2)}) diverge da soma dos itens (${somaStRess.toFixed(2)}).`,
          });
        }
        if (!r9StComp.equals(somaStComp.toDecimalPlaces(2))) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_ST_COMP',
            mensagem: `9000 VL_TOT_ICMS_ST_COMPLEMENTAR (${r9StComp.toFixed(2)}) diverge da soma dos itens (${somaStComp.toFixed(2)}).`,
          });
        }
        if (!r9FecopRec.equals(somaFecopRec.toDecimalPlaces(2))) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_FECOP_REC',
            mensagem: `9000 VL_TOT_FECOP_RECUPERAR (${r9FecopRec.toFixed(2)}) diverge da soma dos itens (${somaFecopRec.toFixed(2)}).`,
          });
        }
        if (!r9FecopComp.equals(somaFecopComp.toDecimalPlaces(2))) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_ARITMETICA_9000_FECOP_COMP',
            mensagem: `9000 VL_TOT_FECOP_COMPLEMENTAR (${r9FecopComp.toFixed(2)}) diverge da soma dos itens (${somaFecopComp.toFixed(2)}).`,
          });
        }
      }
    } else if (reg === '9999') {
      fechar1100Pendente();
      if (idx !== linhas.length - 1) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_ORDEM_9999',
          mensagem: 'Registro 9999 deve ser obrigatoriamente a última linha do arquivo.',
        });
      }
      if (campos.length !== 2) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_CAMPOS_9999',
          mensagem: `Registro 9999 deve ter 2 campos (encontrados ${campos.length}).`,
        });
      } else {
        const q = Number(campos[1]);
        linhasInformadas9999 = Number.isInteger(q) ? q : null;
        if (linhasInformadas9999 !== linhas.length) {
          erros.push({
            linha: numLinha,
            codigo: 'ERRO_CONTAGEM_9999',
            mensagem: `QTD_LIN no 9999 (${campos[1]}) diverge do total real de linhas (${linhas.length}).`,
          });
        }
      }
    }
  });

  fechar1100Pendente();

  if (!encontrou0000) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_AUSENCIA_0000',
      mensagem: 'Registro obrigatório 0000 não encontrado.',
    });
  }
  if (!encontrou9000) {
    erros.push({
      linha: linhas.length,
      codigo: 'ERRO_AUSENCIA_9000',
      mensagem: 'Registro obrigatório 9000 não encontrado.',
    });
  }
  if (linhasInformadas9999 === null) {
    erros.push({
      linha: linhas.length,
      codigo: 'ERRO_AUSENCIA_9999',
      mensagem: 'Registro obrigatório 9999 não encontrado.',
    });
  }

  return {
    valido: erros.length === 0,
    erros,
    totalLinhas: linhas.length,
    linhasInformadas9999,
  };
}

/**
 * Gera e valida arquivo completo ADRC-ST PR v1.3 (`0000`, `1000..1510`, `9000`, `9999`)
 * usando DecimalHalfEven e preservando separação estrita de FECOP-ST quando `IND_FECOP === '1'`.
 */
export function gerarArquivoAdrcstPr(entrada: EntradaAdrcstPr): ResultadoGeracaoAdrcstPr {
  const codVersao = sanitizarCampoSped(entrada.codVersao || '130', 3) || '130';
  const mesAno = normalizarMesAnoAdrcst(entrada.competencia);
  const competenciaYYYYMM = competenciaYYYYMMDeMesAno(mesAno);
  const cnpj = sanitizarCnpj(entrada.cnpj).padStart(14, '0').slice(0, 14);
  const ie = limparDigitos(entrada.ie);
  const nome = sanitizarCampoSped(entrada.nome || 'CONTRIBUINTE PARANAENSE', 100);
  const cdFin = entrada.cdFin === '1' ? '1' : '0';
  const nRegEspecial = sanitizarCampoSped(entrada.nRegEspecial || '', 30);
  const cnpjCd = entrada.cnpjCd ? sanitizarCnpj(entrada.cnpjCd) : '';
  const ieCd = entrada.ieCd ? limparDigitos(entrada.ieCd) : '';

  const linhas: string[] = [];
  linhas.push(`|0000|${codVersao}|${mesAno}|${cnpj}|${ie}|${nome}|${cdFin}|${nRegEspecial}|${cnpjCd}|${ieCd}|`);

  const itensApurados: ResumoItemAdrcst[] = [];

  let totStRec = new DecimalHalfEven(0);
  let totStRess = new DecimalHalfEven(0);
  let totStComp = new DecimalHalfEven(0);
  let totFecopRec = new DecimalHalfEven(0);
  let totFecopComp = new DecimalHalfEven(0);

  for (const item of entrada.itens ?? []) {
    const indFecop: '0' | '1' = item.indFecop === '1' ? '1' : '0';
    const aliqIcms = dNonNeg(item.aliqIcmsItemPct).toDecimalPlaces(2);
    const aliqFecop = indFecop === '1' ? dNonNeg(item.aliqFecopItemPct).toDecimalPlaces(2) : new DecimalHalfEven(0);
    const aliqTotal = aliqIcms.plus(aliqFecop);

    // 1. Entradas (1110 -> 1100)
    let qtdTotEntrada = new DecimalHalfEven(0);
    let vlTotIcmsSuportEntr = new DecimalHalfEven(0);
    let ponderadoBc = new DecimalHalfEven(0);
    let menorVlUnit = new DecimalHalfEven(0);
    let temMenorUnit = false;

    const linhas1110: string[] = [];
    for (const ent of item.entradas1110 ?? []) {
      const qtd = dNonNeg(ent.qtd).toDecimalPlaces(3);
      const bcUnit = dNonNeg(ent.vlBcIcmsStUnit).toDecimalPlaces(4);
      const vlSuport = dNonNeg(ent.vlIcmsSuportadoTotal).toDecimalPlaces(2);

      qtdTotEntrada = qtdTotEntrada.plus(qtd);
      vlTotIcmsSuportEntr = vlTotIcmsSuportEntr.plus(vlSuport);
      ponderadoBc = ponderadoBc.plus(qtd.times(bcUnit));

      const vlUnitItemEnt = qtd.gt(0) ? bcUnit : new DecimalHalfEven(0);
      if (vlUnitItemEnt.gt(0) && (!temMenorUnit || vlUnitItemEnt.lt(menorVlUnit))) {
        menorVlUnit = vlUnitItemEnt;
        temMenorUnit = true;
      }

      linhas1110.push(
        `|1110|${sanitizarCampoSped(ent.dtDocDDMMAAAA, 8)}|${sanitizarCampoSped(ent.codRespRet || '1', 1)}|${limparDigitos(ent.cstCsosn || '60')}|${limparDigitos(ent.chaveNfe)}|${sanitizarCampoSped(ent.nNf, 20)}|${sanitizarCnpj(ent.cnpjEmit)}|${sanitizarCampoSped(ent.ufEmit, 2).toUpperCase()}|${formatarDecimalSped(qtd.toFixed(3), 3)}|${formatarDecimalSped(bcUnit.toFixed(4), 4)}|${formatarDecimalSped(vlSuport.toFixed(2), 2)}|`
      );
    }

    const vlBcIcmsStUnitMed = qtdTotEntrada.gt(0)
      ? ponderadoBc.dividedBy(qtdTotEntrada).toDecimalPlaces(4)
      : new DecimalHalfEven(0);
    const vlUnitMedSuportEntr = qtdTotEntrada.gt(0)
      ? vlTotIcmsSuportEntr.dividedBy(qtdTotEntrada).toDecimalPlaces(4)
      : new DecimalHalfEven(0);

    // 2. Saídas B2C (1210 -> 1200)
    const saidasB2c = item.saidasB2c1210 ?? [];
    const linhas1210: string[] = [];
    let qtdB2c = new DecimalHalfEven(0);
    let vlTotIcmsEfetivoB2c = new DecimalHalfEven(0);
    for (const s of saidasB2c) {
      const qtd = dNonNeg(s.qtd).toDecimalPlaces(3);
      const vlUnit = dNonNeg(s.vlUnitEfetivo).toDecimalPlaces(4);
      const icmsEfetivo = qtd.times(vlUnit).times(aliqTotal).dividedBy(100).toDecimalPlaces(2);
      qtdB2c = qtdB2c.plus(qtd);
      vlTotIcmsEfetivoB2c = vlTotIcmsEfetivoB2c.plus(icmsEfetivo);
      linhas1210.push(
        `|1210|${sanitizarCampoSped(s.dtDocDDMMAAAA, 8)}|${limparDigitos(s.chaveDfe)}|${sanitizarCampoSped(s.nDoc, 20)}|${formatarDecimalSped(qtd.toFixed(3), 3)}|${formatarDecimalSped(vlUnit.toFixed(4), 4)}|${formatarDecimalSped(icmsEfetivo.toFixed(2), 2)}|`
      );
    }

    const vlConfrontoB2c = qtdB2c.times(vlUnitMedSuportEntr).toDecimalPlaces(2);
    const brutoRecB2c = vlConfrontoB2c.gt(vlTotIcmsEfetivoB2c)
      ? vlConfrontoB2c.minus(vlTotIcmsEfetivoB2c).toDecimalPlaces(2)
      : new DecimalHalfEven(0);
    const brutoCompB2c = vlTotIcmsEfetivoB2c.gt(vlConfrontoB2c)
      ? vlTotIcmsEfetivoB2c.minus(vlConfrontoB2c).toDecimalPlaces(2)
      : new DecimalHalfEven(0);

    const divRecB2c = dividirFecopESt(brutoRecB2c, indFecop, aliqIcms, aliqFecop);
    const divCompB2c = dividirFecopESt(brutoCompB2c, indFecop, aliqIcms, aliqFecop);

    // 3. Saídas Interestaduais (1310 -> 1300)
    const saidasInter = item.saidasInter1310 ?? [];
    const linhas1310: string[] = [];
    let qtdInter = new DecimalHalfEven(0);
    let vlConfrontoInter = new DecimalHalfEven(0);
    for (const s of saidasInter) {
      const qtd = dNonNeg(s.qtd).toDecimalPlaces(3);
      const vlSuportSaida = qtd.times(vlUnitMedSuportEntr).toDecimalPlaces(2);
      qtdInter = qtdInter.plus(qtd);
      vlConfrontoInter = vlConfrontoInter.plus(vlSuportSaida);
      linhas1310.push(
        `|1310|${sanitizarCampoSped(s.dtDocDDMMAAAA, 8)}|${limparDigitos(s.chaveNfe)}|${sanitizarCampoSped(s.cfop || '6404', 4)}|${formatarDecimalSped(qtd.toFixed(3), 3)}|${formatarDecimalSped(vlUnitMedSuportEntr.toFixed(4), 4)}|${formatarDecimalSped(vlSuportSaida.toFixed(2), 2)}|`
      );
    }
    const divRessInter = dividirFecopESt(vlConfrontoInter, indFecop, aliqIcms, aliqFecop);

    // 4. Perda / roubo / deterioração (1510 -> 1500)
    const perdas = item.perdas1510 ?? [];
    const linhas1510: string[] = [];
    let qtdPerda = new DecimalHalfEven(0);
    let vlConfrontoPerda = new DecimalHalfEven(0);
    for (const p of perdas) {
      const qtd = dNonNeg(p.qtd).toDecimalPlaces(3);
      const vlPerda = qtd.times(vlUnitMedSuportEntr).toDecimalPlaces(2);
      qtdPerda = qtdPerda.plus(qtd);
      vlConfrontoPerda = vlConfrontoPerda.plus(vlPerda);
      linhas1510.push(
        `|1510|${sanitizarCampoSped(p.dtDocDDMMAAAA, 8)}|${limparDigitos(p.chaveNfe)}|${sanitizarCampoSped(p.cfop || '5927', 4)}|${formatarDecimalSped(qtd.toFixed(3), 3)}|${formatarDecimalSped(vlUnitMedSuportEntr.toFixed(4), 4)}|${formatarDecimalSped(vlPerda.toFixed(2), 2)}|`
      );
    }
    const divRecPerda = dividirFecopESt(vlConfrontoPerda, indFecop, aliqIcms, aliqFecop);

    const qtdTotSaida = qtdB2c.plus(qtdInter).plus(qtdPerda).toDecimalPlaces(3);

    // Emitir Bloco 1 do item na ordem canônica: 1000 -> 1100/1110 -> 1200/1210 -> 1300/1310 -> 1500/1510
    linhas.push(
      `|1000|${indFecop}|${sanitizarCampoSped(item.codItem, 60)}|${sanitizarCampoSped(item.codBarras || '', 30)}|${sanitizarCampoSped(item.codAnp || '', 15)}|${limparDigitos(item.ncm).slice(0, 8)}|${limparDigitos(item.cest || '').slice(0, 7)}|${sanitizarCampoSped(item.descrItem, 120)}|${sanitizarCampoSped(item.unidItem || 'UN', 6)}|${formatarDecimalSped(aliqIcms.toFixed(2), 2)}|${formatarDecimalSped(aliqFecop.toFixed(2), 2)}|${formatarDecimalSped(qtdTotEntrada.toFixed(3), 3)}|${formatarDecimalSped(qtdTotSaida.toFixed(3), 3)}|`
    );

    linhas.push(
      `|1100|${formatarDecimalSped(qtdTotEntrada.toFixed(3), 3)}|${formatarDecimalSped(menorVlUnit.toFixed(4), 4)}|${formatarDecimalSped(vlBcIcmsStUnitMed.toFixed(4), 4)}|${formatarDecimalSped(vlTotIcmsSuportEntr.toFixed(2), 2)}|${formatarDecimalSped(vlUnitMedSuportEntr.toFixed(4), 4)}|`
    );
    linhas.push(...linhas1110);

    if (saidasB2c.length > 0) {
      linhas.push(
        `|1200|${formatarDecimalSped(qtdB2c.toFixed(3), 3)}|${formatarDecimalSped(vlTotIcmsEfetivoB2c.toFixed(2), 2)}|${formatarDecimalSped(vlConfrontoB2c.toFixed(2), 2)}|${formatarDecimalSped(brutoRecB2c.toFixed(2), 2)}|${formatarDecimalSped(brutoCompB2c.toFixed(2), 2)}|${formatarDecimalSped(divRecB2c.st.toFixed(2), 2)}|${formatarDecimalSped(divCompB2c.st.toFixed(2), 2)}|${formatarDecimalSped(divRecB2c.fecop.toFixed(2), 2)}|${formatarDecimalSped(divCompB2c.fecop.toFixed(2), 2)}|`
      );
      linhas.push(...linhas1210);
    }

    if (saidasInter.length > 0) {
      const cfopPredom = sanitizarCampoSped(saidasInter[0]?.cfop || '6404', 4);
      linhas.push(
        `|1300|${formatarDecimalSped(qtdInter.toFixed(3), 3)}|${formatarDecimalSped(vlConfrontoInter.toFixed(2), 2)}|${formatarDecimalSped(vlConfrontoInter.toFixed(2), 2)}|${formatarDecimalSped(divRessInter.st.toFixed(2), 2)}|${formatarDecimalSped(divRessInter.fecop.toFixed(2), 2)}|${cfopPredom}|`
      );
      linhas.push(...linhas1310);
    }

    if (perdas.length > 0) {
      const cfopPerda = sanitizarCampoSped(perdas[0]?.cfop || '5927', 4);
      linhas.push(
        `|1500|${formatarDecimalSped(qtdPerda.toFixed(3), 3)}|${formatarDecimalSped(vlConfrontoPerda.toFixed(2), 2)}|${formatarDecimalSped(divRecPerda.st.toFixed(2), 2)}|${formatarDecimalSped(divRecPerda.fecop.toFixed(2), 2)}|${cfopPerda}|`
      );
      linhas.push(...linhas1510);
    }

    totStRec = totStRec.plus(divRecB2c.st).plus(divRecPerda.st);
    totStRess = totStRess.plus(divRessInter.st);
    totStComp = totStComp.plus(divCompB2c.st);
    totFecopRec = totFecopRec
      .plus(divRecB2c.fecop)
      .plus(divRessInter.fecop)
      .plus(divRecPerda.fecop);
    totFecopComp = totFecopComp.plus(divCompB2c.fecop);

    itensApurados.push({
      codItem: sanitizarCampoSped(item.codItem, 60),
      indFecop,
      qtdTotEntrada: qtdTotEntrada.toNumber(),
      qtdTotSaida: qtdTotSaida.toNumber(),
      vlTotIcmsSuportEntr: vlTotIcmsSuportEntr.toNumber(),
      vlUnitMedIcmsSuportEntr: vlUnitMedSuportEntr.toNumber(),
      stRecuperar1200: divRecB2c.st.toNumber(),
      stComplementar1200: divCompB2c.st.toNumber(),
      fecopRecuperar1200: divRecB2c.fecop.toNumber(),
      fecopComplementar1200: divCompB2c.fecop.toNumber(),
      stRessarcir1300: divRessInter.st.toNumber(),
      fecopRessarcir1300: divRessInter.fecop.toNumber(),
      stRecuperar1500: divRecPerda.st.toNumber(),
      fecopRecuperar1500: divRecPerda.fecop.toNumber(),
    });
  }

  const saldoLiquido = totStRec
    .plus(totStRess)
    .plus(totFecopRec)
    .minus(totStComp)
    .minus(totFecopComp)
    .toDecimalPlaces(2);

  const saldoNegativo = saldoLiquido.lt(0);
  const saldoFmt = saldoNegativo
    ? `-${formatarDecimalSped(saldoLiquido.abs().toFixed(2), 2)}`
    : formatarDecimalSped(saldoLiquido.toFixed(2), 2);

  linhas.push(
    `|9000|${formatarDecimalSped(totStRec.toFixed(2), 2)}|${formatarDecimalSped(totStRess.toFixed(2), 2)}|${formatarDecimalSped(totStComp.toFixed(2), 2)}|${formatarDecimalSped(totFecopRec.toFixed(2), 2)}|${formatarDecimalSped(totFecopComp.toFixed(2), 2)}|${saldoFmt}|`
  );

  const totalLinhas = linhas.length + 1;
  linhas.push(`|9999|${totalLinhas}|`);

  const conteudoTxt = `${linhas.join('\r\n')}\r\n`;
  const validacao = validarArquivoAdrcstPr(conteudoTxt);

  const vlPr020211 = totStRec.plus(totStRess).toDecimalPlaces(2);
  const sugestaoE111Pr020211 = vlPr020211.gt(0)
    ? criarAjusteE111Pr020211({
        valorRessarcimento: vlPr020211.toNumber(),
        competenciaMMAAAA: mesAno,
        observacao: `Restituicao 1200/1500 R$ ${formatarDecimalSped(totStRec.toFixed(2), 2)} + Ressarcimento 1300 R$ ${formatarDecimalSped(totStRess.toFixed(2), 2)}`,
      })
    : null;

  const sugestaoE111Pr000092: AjusteE111PrInput | null = totStComp.gt(0)
    ? {
        codigoAjuste: 'PR000092',
        descricaoComplementar: sanitizarCampoSped(
          `Complemento ICMS-ST ADRC-ST PR v1.3 competencia ${mesAno} (Registro 1200 B2C)`,
          255
        ),
        valor: totStComp.toDecimalPlaces(2).toNumber(),
      }
    : null;

  return {
    mesAnoMMAAAA: mesAno,
    competenciaYYYYMM,
    conteudoTxt,
    linhas,
    totalLinhas,
    resumo9000: {
      vlTotIcmsStRecuperar: totStRec.toDecimalPlaces(2).toNumber(),
      vlTotIcmsStRessarcir: totStRess.toDecimalPlaces(2).toNumber(),
      vlTotIcmsStComplementar: totStComp.toDecimalPlaces(2).toNumber(),
      vlTotFecopRecuperar: totFecopRec.toDecimalPlaces(2).toNumber(),
      vlTotFecopComplementar: totFecopComp.toDecimalPlaces(2).toNumber(),
      saldoLiquidoStPr: saldoLiquido.toNumber(),
    },
    itensApurados,
    sugestaoE111Pr020211,
    sugestaoE111Pr000092,
    nomeArquivoSugerido: `adrcst_pr_v13_${competenciaYYYYMM}.txt`,
    validacao,
  };
}

/**
 * Gera cenário demonstrativo realista do PR para pré-visualização imediata na UI:
 * - Item 1 (IND_FECOP='0', 19,5%): múltiplas entradas 1110 + B2C com restituição + interestadual 6404 + perda 5927
 * - Item 2 (IND_FECOP='1', 27% + 2% FECOP): cerveja/bebida quente com B2C + interestadual separando FECOP-ST
 */
export function criarCenarioDemonstrativoAdrcstPr(
  empresa?: { cnpj?: string | null; inscricaoEstadual?: string | null; razaoSocial?: string | null } | null,
  competencia = '2026-07'
): EntradaAdrcstPr {
  const cnpj = sanitizarCnpj(empresa?.cnpj || '') || '12345678000195';
  const ie = limparDigitos(empresa?.inscricaoEstadual) || '9012345678';
  const nome = sanitizarCampoSped(empresa?.razaoSocial || 'EMPRESA COMERCIAL PARANAENSE LTDA', 100);

  return {
    codVersao: '130',
    competencia,
    cnpj,
    ie,
    nome,
    cdFin: '0',
    itens: [
      {
        codItem: 'SKU-PR-001',
        codBarras: '7891000100103',
        ncm: '85395200',
        cest: '0900500',
        descrItem: 'Lampada LED Bulbo 9W (SEFA/PR ST 19,5%)',
        unidItem: 'UN',
        indFecop: '0',
        aliqIcmsItemPct: 19.5,
        aliqFecopItemPct: 0,
        entradas1110: [
          {
            dtDocDDMMAAAA: '05072026',
            codRespRet: '1',
            cstCsosn: '60',
            chaveNfe: '41260712345678000195550010000010011000010015',
            nNf: '1001',
            cnpjEmit: '76543210000188',
            ufEmit: 'PR',
            qtd: 100,
            vlBcIcmsStUnit: 20.0,
            vlIcmsSuportadoTotal: 390.0,
          },
          {
            dtDocDDMMAAAA: '18072026',
            codRespRet: '1',
            cstCsosn: '60',
            chaveNfe: '41260712345678000195550010000010021000010022',
            nNf: '1002',
            cnpjEmit: '76543210000188',
            ufEmit: 'SP',
            qtd: 100,
            vlBcIcmsStUnit: 22.0,
            vlIcmsSuportadoTotal: 429.0,
          },
        ],
        saidasB2c1210: [
          {
            dtDocDDMMAAAA: '20072026',
            chaveDfe: '41260712345678000195650010000020011000020018',
            nDoc: '2001',
            qtd: 80,
            vlUnitEfetivo: 18.0,
          },
        ],
        saidasInter1310: [
          {
            dtDocDDMMAAAA: '22072026',
            chaveNfe: '41260712345678000195550010000030011000030011',
            cfop: '6404',
            qtd: 30,
          },
        ],
        perdas1510: [
          {
            dtDocDDMMAAAA: '28072026',
            chaveNfe: '41260712345678000195550010000040011000040017',
            cfop: '5927',
            qtd: 5,
          },
        ],
      },
      {
        codItem: 'SKU-PR-FECOP-002',
        codBarras: '7894900011517',
        ncm: '22084000',
        cest: '0200300',
        descrItem: 'Aguardente de cana 1L (PR 27% + 2% FECOP Anexo XII)',
        unidItem: 'UN',
        indFecop: '1',
        aliqIcmsItemPct: 27.0,
        aliqFecopItemPct: 2.0,
        entradas1110: [
          {
            dtDocDDMMAAAA: '10072026',
            codRespRet: '1',
            cstCsosn: '60',
            chaveNfe: '41260712345678000195550010000050011000050019',
            nNf: '5001',
            cnpjEmit: '65432109000144',
            ufEmit: 'PR',
            qtd: 50,
            vlBcIcmsStUnit: 40.0,
            vlIcmsSuportadoTotal: 580.0,
          },
        ],
        saidasB2c1210: [
          {
            dtDocDDMMAAAA: '25072026',
            chaveDfe: '41260712345678000195650010000060011000060014',
            nDoc: '6001',
            qtd: 20,
            vlUnitEfetivo: 35.0,
          },
        ],
        saidasInter1310: [
          {
            dtDocDDMMAAAA: '26072026',
            chaveNfe: '41260712345678000195550010000070011000070010',
            cfop: '6404',
            qtd: 10,
          },
        ],
      },
    ],
  };
}
