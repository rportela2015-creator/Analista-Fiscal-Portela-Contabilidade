/**
 * Motor Independente de Conformidade Técnica XML — Etapa E3
 * 100% isomórfico (DEP-1): ZERO imports de node:fs, node:path ou node:crypto.
 * Separa rigorosamente validade técnica formal do XML/DF-e do mérito jurídico do crédito/benefício.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import type {
  AchadoConformidadeTecnicaXml,
  NivelExigenciaCampoXml,
  ResultadoConformidadeTecnicaXmlV4,
  ResultadoValidacaoChaveDfe,
  StatusConformidadeTecnicaXml,
} from '../types/enquadramento-trivalente';

const UFS_IBGE_VALIDAS = new Set([
  '11', '12', '13', '14', '15', '16', '17',
  '21', '22', '23', '24', '25', '26', '27', '28', '29',
  '31', '32', '33', '35',
  '41', '42', '43',
  '50', '51', '52', '53',
]);

const MODELOS_CHAVE_VALIDOS = new Set(['55', '65', '57', '67']);

/**
 * Valida Chave de Acesso DF-e (44 dígitos):
 * - 44 dígitos numéricos
 * - cUF IBGE válido
 * - AAMM com mês 01..12
 * - CNPJ/CPF estrutural não zerado
 * - Modelo (55, 65, 57, 67)
 * - Dígito Verificador Módulo 11 (pesos cíclicos 2..9 da direita para a esquerda sobre os 43 primeiros dígitos)
 */
export function validarChaveAcessoDfe(chaveRaw: string): ResultadoValidacaoChaveDfe {
  const chaveLimpa = String(chaveRaw ?? '').replace(/\D/g, '');
  if (chaveLimpa.length !== 44) {
    return {
      valida: false,
      chaveLimpa,
      motivoErro: `Chave de acesso deve conter exatamente 44 dígitos numéricos (recebido: ${chaveLimpa.length}).`,
    };
  }

  const cUf = chaveLimpa.slice(0, 2);
  const aamm = chaveLimpa.slice(2, 6);
  const mes = parseInt(aamm.slice(2, 4), 10);
  const cnpjOuCpf = chaveLimpa.slice(6, 20);
  const modelo = chaveLimpa.slice(20, 22);
  const dvInformado = parseInt(chaveLimpa.slice(43, 44), 10);

  if (!UFS_IBGE_VALIDAS.has(cUf)) {
    return {
      valida: false,
      chaveLimpa,
      cUf,
      aamm,
      modelo,
      cnpjOuCpf,
      dvInformado,
      motivoErro: `Código UF IBGE inválido na chave: "${cUf}".`,
    };
  }

  if (Number.isNaN(mes) || mes < 1 || mes > 12) {
    return {
      valida: false,
      chaveLimpa,
      cUf,
      aamm,
      modelo,
      cnpjOuCpf,
      dvInformado,
      motivoErro: `Competência AAMM inválida na chave: "${aamm}".`,
    };
  }

  if (/^0+$/.test(cnpjOuCpf)) {
    return {
      valida: false,
      chaveLimpa,
      cUf,
      aamm,
      modelo,
      cnpjOuCpf,
      dvInformado,
      motivoErro: 'CNPJ/CPF zerado na chave de acesso.',
    };
  }

  if (!MODELOS_CHAVE_VALIDOS.has(modelo)) {
    return {
      valida: false,
      chaveLimpa,
      cUf,
      aamm,
      modelo,
      cnpjOuCpf,
      dvInformado,
      motivoErro: `Modelo DF-e "${modelo}" não suportado na chave de acesso (esperado 55, 65, 57 ou 67).`,
    };
  }

  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += parseInt(chaveLimpa[i], 10) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dvCalculado = resto === 0 || resto === 1 ? 0 : 11 - resto;

  if (dvCalculado !== dvInformado) {
    return {
      valida: false,
      chaveLimpa,
      cUf,
      aamm,
      modelo,
      cnpjOuCpf,
      dvInformado,
      dvCalculado,
      motivoErro: `Dígito Verificador Módulo 11 inválido: informado ${dvInformado}, calculado ${dvCalculado}.`,
    };
  }

  return {
    valida: true,
    chaveLimpa,
    cUf,
    aamm,
    modelo,
    cnpjOuCpf,
    dvInformado,
    dvCalculado,
  };
}

export interface EntradaConformidadeTecnicaXml {
  chaveAcesso?: string;
  chaveDuplicada?: boolean;
  modeloDfe?: string;
  ntVersao?: string;
  dataEmissao?: string;
  cStat?: number | string;
  cstIbsCbs?: string;
  cClassTrib?: string;
  temTagsIbsCbs?: boolean;
  totais?: {
    vProd?: number;
    vDesc?: number;
    vProdLiqInformado?: number;
    somaItensVProd?: number;
    vIbsTotal?: number;
    somaItensVIbs?: number;
    vCbsTotal?: number;
    somaItensVCbs?: number;
  };
}

export interface TabelaOficialReformaLookup {
  classificacoes?: Array<{
    c: string;
    cst: string;
    df?: string[];
    up?: string;
  }>;
}

export interface OpcoesConformidadeTecnicaXml {
  reformaTabela?: TabelaOficialReformaLookup;
  toleranciaCentavos?: number;
}

function resolverNtVigentePorData(modeloDfe: string, dataEmissao: string, ntExplicita?: string): string {
  if (ntExplicita) return ntExplicita;
  const mod = modeloDfe.toUpperCase();
  if (mod === '57' || mod === '67' || mod.includes('CT-E')) {
    return dataEmissao >= '2026-06-01' ? 'NT 2026.004 v1.02' : 'NT 2025.001 CT-e';
  }
  if (mod.includes('NFS')) {
    return 'NT 009 v1.02 (NFS-e Nacional)';
  }
  if (dataEmissao >= '2026-08-01') return 'NT 2026.008 v1.02';
  if (dataEmissao >= '2026-04-01') return 'NT 2026.006 v1.02';
  return 'NT 2025.002 v1.52';
}

function toleranciaMonetariaDiverge(a: number, b: number, tolerancia: number): boolean {
  const diff = new DecimalHalfEven(a).minus(new DecimalHalfEven(b)).abs().toNumber();
  return diff > tolerancia;
}

/**
 * Avalia conformidade técnica estrutural do XML/DF-e independentemente do enquadramento jurídico.
 */
export function avaliarConformidadeTecnicaXml(
  entrada: EntradaConformidadeTecnicaXml,
  opcoes?: OpcoesConformidadeTecnicaXml
): ResultadoConformidadeTecnicaXmlV4 {
  const dataEmissao =
    entrada.dataEmissao && /^\d{4}-\d{2}-\d{2}/.test(entrada.dataEmissao)
      ? entrada.dataEmissao.slice(0, 10)
      : '2027-01-01';
  const modeloRaw = String(entrada.modeloDfe || 'NF-e').trim();
  const modeloLabel =
    modeloRaw === '55' ? 'NF-e' : modeloRaw === '65' ? 'NFC-e' : modeloRaw === '57' ? 'CT-e' : modeloRaw;
  const ntVersao = resolverNtVigentePorData(modeloLabel, dataEmissao, entrada.ntVersao);
  const tolerancia = opcoes?.toleranciaCentavos ?? 0.02;

  const achados: AchadoConformidadeTecnicaXml[] = [];
  let chaveValidacao: ResultadoValidacaoChaveDfe | undefined;

  // 1. Chave de acesso 44 dígitos (se informada)
  if (entrada.chaveAcesso !== undefined) {
    chaveValidacao = validarChaveAcessoDfe(entrada.chaveAcesso);
    if (!chaveValidacao.valida) {
      achados.push({
        codigo: 'XML-CHAVE-44D-INVALIDA',
        campo: 'infNFe/@Id',
        nivel: 'EXIGIDO_REJEICAO',
        mensagem: chaveValidacao.motivoErro || 'Chave de acesso inválida.',
        ntReferencia: ntVersao,
      });
    }
  }

  // 2. Duplicidade de chave no lote/repositório
  if (entrada.chaveDuplicada) {
    achados.push({
      codigo: 'XML-CHAVE-DUPLICADA',
      campo: 'protNFe/chNFe',
      nivel: 'EXIGIDO_REJEICAO',
      mensagem: 'Chave de acesso duplicada detectada no conjunto analisado.',
      ntReferencia: ntVersao,
    });
  }

  // 3. Protocolo / cStat
  if (entrada.cStat !== undefined && entrada.cStat !== '') {
    const cStatNum = Number(entrada.cStat);
    if (![100, 150].includes(cStatNum)) {
      achados.push({
        codigo: 'XML-PROT-CSTAT-NAO-AUTORIZADO',
        campo: 'protNFe/infProt/cStat',
        nivel: 'EXIGIDO_REJEICAO',
        mensagem: `Protocolo SEFAZ não autorizado (cStat=${cStatNum}; aceito apenas 100 ou 150).`,
        ntReferencia: ntVersao,
      });
    }
  }

  // 4. Grupo IBSCBS em fase de transição 2026 vs obrigatoriedade 2027+
  const temIbsCbs = entrada.temTagsIbsCbs ?? Boolean(entrada.cstIbsCbs || entrada.cClassTrib);
  if (!temIbsCbs) {
    const nivelTransicao: NivelExigenciaCampoXml =
      dataEmissao >= '2027-01-01' ? 'ALERTA_TRANSICAO' : 'TOLERADO';
    achados.push({
      codigo: 'XML-IBSCBS-AUSENTE',
      campo: 'det/imposto/IBSCBS',
      nivel: nivelTransicao,
      mensagem:
        dataEmissao >= '2027-01-01'
          ? 'Grupo <IBSCBS> ausente no DF-e em exercício >= 2027.'
          : 'Grupo <IBSCBS> omitido em período de transição 2026 (tolerado conforme cronograma).',
      ntReferencia: ntVersao,
    });
  }

  // 5. Coerência CST === cClassTrib.slice(0, 3) e conferência em tabela oficial
  const cst = String(entrada.cstIbsCbs ?? '').trim();
  const cClass = String(entrada.cClassTrib ?? '').trim();
  if (cst && cClass) {
    if (cClass.length !== 6 || !/^\d{6}$/.test(cClass)) {
      achados.push({
        codigo: 'XML-CCLASSTRIB-FORMATO-INVALIDO',
        campo: 'IBSCBS/cClassTrib',
        nivel: 'EXIGIDO_REJEICAO',
        mensagem: `cClassTrib "${cClass}" deve possuir 6 dígitos numéricos.`,
        ntReferencia: ntVersao,
      });
    } else if (cst !== cClass.slice(0, 3)) {
      achados.push({
        codigo: 'XML-CST-DIVERGENTE-CCLASSTRIB',
        campo: 'IBSCBS/CST',
        nivel: 'EXIGIDO_REJEICAO',
        mensagem: `Inconsistência técnica XML: CST "${cst}" diverge dos 3 primeiros dígitos de cClassTrib "${cClass}".`,
        ntReferencia: ntVersao,
      });
    }

    if (opcoes?.reformaTabela?.classificacoes) {
      const regOficial = opcoes.reformaTabela.classificacoes.find((r) => r.c === cClass);
      if (!regOficial) {
        achados.push({
          codigo: 'XML-CCLASSTRIB-INEXISTENTE-TABELA',
          campo: 'IBSCBS/cClassTrib',
          nivel: 'EXIGIDO_REJEICAO',
          mensagem: `cClassTrib "${cClass}" inexistente na tabela oficial RFB vigente.`,
          ntReferencia: ntVersao,
        });
      } else {
        if (regOficial.up && dataEmissao < regOficial.up) {
          achados.push({
            codigo: 'XML-CCLASSTRIB-FORA-VIGENCIA',
            campo: 'IBSCBS/cClassTrib',
            nivel: 'ALERTA_TRANSICAO',
            mensagem: `cClassTrib "${cClass}" possui vigência iniciando em ${regOficial.up} (emissão em ${dataEmissao}).`,
            ntReferencia: ntVersao,
          });
        }
        if (Array.isArray(regOficial.df) && !regOficial.df.some((d) => d.toLowerCase() === modeloLabel.toLowerCase())) {
          achados.push({
            codigo: 'XML-CCLASSTRIB-MODELO-DFE-INCOMPATIVEL',
            campo: 'ide/mod',
            nivel: 'EXIGIDO_REJEICAO',
            mensagem: `cClassTrib "${cClass}" não admitido para modelo "${modeloLabel}" na tabela RFB.`,
            ntReferencia: ntVersao,
          });
        }
      }
    }
  } else if (temIbsCbs && ((cst && !cClass) || (!cst && cClass))) {
    achados.push({
      codigo: 'XML-IBSCBS-INCOMPLETO',
      campo: 'IBSCBS',
      nivel: 'INSUFICIENTE_ANALISE',
      mensagem: 'Par CST + cClassTrib informado parcialmente no grupo <IBSCBS>.',
      ntReferencia: ntVersao,
    });
  }

  // 6. Consistência de Totais (ICMSTot / IBSCBSTot)
  const tot = entrada.totais;
  if (tot) {
    if (tot.vProd !== undefined && tot.somaItensVProd !== undefined) {
      if (toleranciaMonetariaDiverge(tot.vProd, tot.somaItensVProd, tolerancia)) {
        achados.push({
          codigo: 'XML-TOTAL-VPROD-DIVERGENTE',
          campo: 'total/ICMSTot/vProd',
          nivel: 'EXIGIDO_REJEICAO',
          mensagem: `Total vProd (${tot.vProd}) diverge da soma dos itens (${tot.somaItensVProd}).`,
          ntReferencia: ntVersao,
        });
      }
    }
    if (tot.vProd !== undefined && tot.vDesc !== undefined && tot.vProdLiqInformado !== undefined) {
      const liqEsperado = new DecimalHalfEven(tot.vProd).minus(new DecimalHalfEven(tot.vDesc)).toNumber();
      if (toleranciaMonetariaDiverge(tot.vProdLiqInformado, liqEsperado, tolerancia)) {
        achados.push({
          codigo: 'XML-TOTAL-VLIQ-DIVERGENTE',
          campo: 'total/vProdLiq',
          nivel: 'EXIGIDO_REJEICAO',
          mensagem: `Valor líquido informado (${tot.vProdLiqInformado}) diverge de vProd - vDesc (${liqEsperado}).`,
          ntReferencia: ntVersao,
        });
      }
    }
    if (tot.vIbsTotal !== undefined && tot.somaItensVIbs !== undefined) {
      if (toleranciaMonetariaDiverge(tot.vIbsTotal, tot.somaItensVIbs, tolerancia)) {
        achados.push({
          codigo: 'XML-TOTAL-VIBS-DIVERGENTE',
          campo: 'total/IBSCBSTot/vIBS',
          nivel: 'EXIGIDO_REJEICAO',
          mensagem: `Total vIBS (${tot.vIbsTotal}) diverge da soma dos itens (${tot.somaItensVIbs}).`,
          ntReferencia: ntVersao,
        });
      }
    }
    if (tot.vCbsTotal !== undefined && tot.somaItensVCbs !== undefined) {
      if (toleranciaMonetariaDiverge(tot.vCbsTotal, tot.somaItensVCbs, tolerancia)) {
        achados.push({
          codigo: 'XML-TOTAL-VCBS-DIVERGENTE',
          campo: 'total/IBSCBSTot/vCBS',
          nivel: 'EXIGIDO_REJEICAO',
          mensagem: `Total vCBS (${tot.vCbsTotal}) diverge da soma dos itens (${tot.somaItensVCbs}).`,
          ntReferencia: ntVersao,
        });
      }
    }
  }

  const rejeicoes = achados.filter((a) => a.nivel === 'EXIGIDO_REJEICAO').length;
  const alertasTransicao = achados.filter((a) => a.nivel === 'ALERTA_TRANSICAO').length;
  const tolerados = achados.filter((a) => a.nivel === 'TOLERADO').length;
  const insuficientes = achados.filter((a) => a.nivel === 'INSUFICIENTE_ANALISE').length;

  let statusTecnico: StatusConformidadeTecnicaXml = 'CONFORME_TECNICO';
  if (rejeicoes > 0) {
    statusTecnico = 'INCONSISTENCIA_TECNICA_XML';
  } else if (insuficientes > 0) {
    statusTecnico = 'INSUFICIENTE_ANALISE';
  } else if (alertasTransicao > 0) {
    statusTecnico = 'ALERTA_TRANSICAO';
  }

  return {
    statusTecnico,
    modeloDfe: modeloLabel,
    ntVersao,
    dataEmissao,
    chaveValidacao,
    achados,
    resumo: {
      rejeicoes,
      alertasTransicao,
      tolerados,
      insuficientes,
    },
  };
}
