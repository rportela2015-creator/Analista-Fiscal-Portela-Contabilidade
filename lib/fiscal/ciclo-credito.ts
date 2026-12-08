/**
 * Máquina de Estados do Ciclo de Vida do Crédito por Tributo — Etapa E3
 * Separa rigorosamente:
 *   Visão 1 — Declarado pelo fornecedor (XML)
 *   Visão 2 — Enquadramento da aquisição pelo destinatário
 *   Visão 3 — Estado no ciclo de vida do crédito (ICMS, IPI, PIS_COFINS, IBS, CBS)
 * 100% isomórfico (DEP-1): aritmética exata com DecimalHalfEven, zero imports node:*.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import type {
  CicloCreditoTributoV4,
  EstadoCicloCredito,
  MapaCicloCreditoPorTributoV4,
  TipoEventoFiscalCredito,
  TributoCicloCredito,
} from '../types/enquadramento-trivalente';

export interface EntradaCicloCreditoPorTributo {
  regimeAdquirente: string;
  crtAdquirente?: '1' | '2' | '3' | '4';
  simplesHibrido?: boolean;
  destinacao: 'revenda' | 'industrializacao' | 'insumo' | 'uso_consumo' | 'ativo_imobilizado';
  operacaoDoacao?: boolean;
  anoFatoGerador: number;
  documentoValidadoTecnicamente?: boolean;
  debitoFornecedorExtintoSplitOuRad?: boolean;
  valorMercadoriaOuOperacao?: number;
  valoresFornecedorXml: {
    icms?: { cstOuCsosn?: string; valor: number };
    ipi?: { cst?: string; valor: number };
    pisCofins?: { cst?: string; valor: number };
    ibs?: { cst?: string; cClassTrib?: string; valor: number };
    cbs?: { cst?: string; cClassTrib?: string; valor: number };
  };
  timestampIso?: string;
}

function round2(n: number): number {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  return Number(new DecimalHalfEven(safe).toDecimalPlaces(2).toNumber());
}

function extrairAno(ano: number): number {
  return Number.isFinite(ano) && ano >= 2000 ? Math.trunc(ano) : 2027;
}

function avaliarIcms(
  entrada: EntradaCicloCreditoPorTributo,
  valorXml: number,
  ts: string
): CicloCreditoTributoV4 {
  const cstXml = entrada.valoresFornecedorXml.icms?.cstOuCsosn;
  const regime = String(entrada.regimeAdquirente || '').toUpperCase();
  const isCrtNormalOuSublimite =
    entrada.crtAdquirente === '2' ||
    entrada.crtAdquirente === '3' ||
    regime === 'LUCRO_REAL' ||
    regime === 'LUCRO_PRESUMIDO' ||
    regime === 'SN_SUBLIMITE';

  if (entrada.operacaoDoacao) {
    return {
      tributo: 'ICMS',
      visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, valorDestacado: valorXml },
      visao2EnquadramentoAdquirente: {
        regimeAdquirente: regime,
        destinacao: entrada.destinacao,
        operacaoDoacao: true,
        direitoMaterialCredito: false,
        fundamentoLegal: 'Vedação de crédito em doação não onerosa (Art. 6º § 6º Dec. 13.194/2026 / RICMS/PR).',
      },
      visao3EstadoCredito: {
        estado: 'NAO_APLICAVEL',
        valorPotencial: 0,
        valorApropriavel: 0,
        valorAApropriarArt47: 0,
        valorEstornadoGlosado: 0,
        trilhaTransicoes: [
          {
            ordem: 1,
            de: 'POTENCIAL_IDENTIFICADO',
            para: 'NAO_APLICAVEL',
            evento: 'OPERACAO_DOACAO_SEM_CREDITO',
            valorAnterior: valorXml,
            valorAtual: 0,
            fundamentoLegal: 'Art. 6º § 6º Dec. 13.194/2026 / RICMS/PR',
            timestampIso: ts,
          },
        ],
      },
    };
  }

  const destPermitida =
    entrada.destinacao === 'revenda' ||
    entrada.destinacao === 'industrializacao' ||
    entrada.destinacao === 'insumo' ||
    entrada.destinacao === 'ativo_imobilizado';

  const elegivel = isCrtNormalOuSublimite && destPermitida && valorXml > 0;
  const ehAtivo = entrada.destinacao === 'ativo_imobilizado';
  const valorParcelaCiap = elegivel && ehAtivo
    ? round2(new DecimalHalfEven(valorXml).dividedBy(48).toNumber())
    : elegivel
      ? valorXml
      : 0;

  const estado: EstadoCicloCredito = !elegivel
    ? 'NAO_APLICAVEL'
    : entrada.documentoValidadoTecnicamente === false
      ? 'POTENCIAL_IDENTIFICADO'
      : 'ELEGIVEL_APROPRIACAO';

  return {
    tributo: 'ICMS',
    visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, valorDestacado: valorXml },
    visao2EnquadramentoAdquirente: {
      regimeAdquirente: regime,
      destinacao: entrada.destinacao,
      operacaoDoacao: false,
      direitoMaterialCredito: elegivel,
      fatorCiapParcela: ehAtivo && elegivel ? '1/48' : undefined,
      fundamentoLegal: !isCrtNormalOuSublimite
        ? 'CRT 1/4 sem apropriação direta de crédito normal de ICMS.'
        : entrada.destinacao === 'uso_consumo'
          ? 'LC 87/96 art. 33 I: uso/consumo vedado até prazo legal (estorno arts. 45/46 RICMS/PR).'
          : ehAtivo
            ? 'LC 87/96 art. 20 § 5º — CIAP 1/48 ao mês.'
            : 'LC 87/96 art. 20 + RICMS/PR arts. 24 a 46.',
    },
    visao3EstadoCredito: {
      estado,
      valorPotencial: elegivel ? valorXml : 0,
      valorApropriavel: estado === 'ELEGIVEL_APROPRIACAO' ? valorParcelaCiap : 0,
      valorAApropriarArt47: 0,
      valorEstornadoGlosado: 0,
      trilhaTransicoes: [
        {
          ordem: 1,
          de: 'POTENCIAL_IDENTIFICADO',
          para: estado,
          evento: 'AVALIACAO_INICIAL_ICMS',
          valorAnterior: valorXml,
          valorAtual: estado === 'ELEGIVEL_APROPRIACAO' ? valorParcelaCiap : 0,
          fundamentoLegal: ehAtivo ? 'CIAP 1/48 (LC 87/96)' : 'RICMS/PR',
          timestampIso: ts,
        },
      ],
    },
  };
}

function avaliarIpi(
  entrada: EntradaCicloCreditoPorTributo,
  valorXml: number,
  ts: string
): CicloCreditoTributoV4 {
  const cstXml = entrada.valoresFornecedorXml.ipi?.cst;
  const regime = String(entrada.regimeAdquirente || '').toUpperCase();
  const isNormal =
    entrada.crtAdquirente === '3' || regime === 'LUCRO_REAL' || regime === 'LUCRO_PRESUMIDO';
  const elegivel =
    !entrada.operacaoDoacao &&
    isNormal &&
    (entrada.destinacao === 'industrializacao' || entrada.destinacao === 'insumo') &&
    valorXml > 0;

  const estado: EstadoCicloCredito = elegivel ? 'ELEGIVEL_APROPRIACAO' : 'NAO_APLICAVEL';

  return {
    tributo: 'IPI',
    visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, valorDestacado: valorXml },
    visao2EnquadramentoAdquirente: {
      regimeAdquirente: regime,
      destinacao: entrada.destinacao,
      operacaoDoacao: Boolean(entrada.operacaoDoacao),
      direitoMaterialCredito: elegivel,
      fundamentoLegal: elegivel
        ? 'RIPI Dec. 7.212/2010 art. 226 (insumo de industrialização).'
        : 'Comércio varejista, uso/consumo ou Simples sem crédito de IPI.',
    },
    visao3EstadoCredito: {
      estado,
      valorPotencial: elegivel ? valorXml : 0,
      valorApropriavel: elegivel ? valorXml : 0,
      valorAApropriarArt47: 0,
      valorEstornadoGlosado: 0,
      trilhaTransicoes: [
        {
          ordem: 1,
          de: 'POTENCIAL_IDENTIFICADO',
          para: estado,
          evento: 'AVALIACAO_INICIAL_IPI',
          valorAnterior: valorXml,
          valorAtual: elegivel ? valorXml : 0,
          fundamentoLegal: 'RIPI art. 226',
          timestampIso: ts,
        },
      ],
    },
  };
}

function avaliarPisCofins(
  entrada: EntradaCicloCreditoPorTributo,
  valorXml: number,
  ano: number,
  ts: string
): CicloCreditoTributoV4 {
  const cstXml = entrada.valoresFornecedorXml.pisCofins?.cst;
  const regime = String(entrada.regimeAdquirente || '').toUpperCase();

  // Extinção definitiva de PIS/COFINS em 2027+ (LC 214/2025)
  if (ano >= 2027) {
    return {
      tributo: 'PIS_COFINS',
      visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, valorDestacado: valorXml },
      visao2EnquadramentoAdquirente: {
        regimeAdquirente: regime,
        destinacao: entrada.destinacao,
        operacaoDoacao: Boolean(entrada.operacaoDoacao),
        direitoMaterialCredito: false,
        fundamentoLegal: 'PIS/COFINS extintos a partir de 01/01/2027 (substituídos pela CBS — LC 214/2025).',
      },
      visao3EstadoCredito: {
        estado: 'NAO_APLICAVEL',
        valorPotencial: 0,
        valorApropriavel: 0,
        valorAApropriarArt47: 0,
        valorEstornadoGlosado: 0,
        trilhaTransicoes: [
          {
            ordem: 1,
            de: 'POTENCIAL_IDENTIFICADO',
            para: 'NAO_APLICAVEL',
            evento: 'EXTINCAO_PIS_COFINS_2027',
            valorAnterior: valorXml,
            valorAtual: 0,
            fundamentoLegal: 'EC 132/2023 + LC 214/2025',
            timestampIso: ts,
          },
        ],
      },
    };
  }

  const elegivel =
    !entrada.operacaoDoacao &&
    regime === 'LUCRO_REAL' &&
    ['revenda', 'industrializacao', 'insumo', 'ativo_imobilizado'].includes(entrada.destinacao) &&
    valorXml > 0;

  const estado: EstadoCicloCredito = elegivel ? 'ELEGIVEL_APROPRIACAO' : 'NAO_APLICAVEL';
  return {
    tributo: 'PIS_COFINS',
    visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, valorDestacado: valorXml },
    visao2EnquadramentoAdquirente: {
      regimeAdquirente: regime,
      destinacao: entrada.destinacao,
      operacaoDoacao: Boolean(entrada.operacaoDoacao),
      direitoMaterialCredito: elegivel,
      fundamentoLegal: elegivel
        ? 'Leis 10.637/02 e 10.833/03 art. 3º (Lucro Real não cumulativo em 2026).'
        : 'Regime cumulativo/SN/doação/uso-consumo sem crédito de PIS/COFINS.',
    },
    visao3EstadoCredito: {
      estado,
      valorPotencial: elegivel ? valorXml : 0,
      valorApropriavel: elegivel ? valorXml : 0,
      valorAApropriarArt47: 0,
      valorEstornadoGlosado: 0,
      trilhaTransicoes: [
        {
          ordem: 1,
          de: 'POTENCIAL_IDENTIFICADO',
          para: estado,
          evento: 'AVALIACAO_INICIAL_PIS_COFINS',
          valorAnterior: valorXml,
          valorAtual: elegivel ? valorXml : 0,
          fundamentoLegal: 'Leis 10.637/02 e 10.833/03',
          timestampIso: ts,
        },
      ],
    },
  };
}

function avaliarIbsOuCbs(
  tributo: 'IBS' | 'CBS',
  entrada: EntradaCicloCreditoPorTributo,
  valorXml: number,
  cstXml: string | undefined,
  cClassXml: string | undefined,
  ano: number,
  ts: string
): CicloCreditoTributoV4 {
  const regime = String(entrada.regimeAdquirente || '').toUpperCase();
  const isRegimeNaoCumulativoIbsCbs =
    regime === 'LUCRO_REAL' ||
    regime === 'LUCRO_PRESUMIDO' ||
    regime === 'SIMPLES_HIBRIDO' ||
    Boolean(entrada.simplesHibrido);

  // Ano 2026: período de teste sem apropriação efetiva de crédito (OT CFC 01/2026 + LC 214/2025 art. 348)
  if (ano < 2027) {
    return {
      tributo,
      visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, cClassTrib: cClassXml, valorDestacado: valorXml },
      visao2EnquadramentoAdquirente: {
        regimeAdquirente: regime,
        destinacao: entrada.destinacao,
        operacaoDoacao: Boolean(entrada.operacaoDoacao),
        direitoMaterialCredito: false,
        fundamentoLegal: '2026: ano-teste neutro (LC 214/2025 art. 348 e OT CFC 01/2026) sem apropriação financeira.',
      },
      visao3EstadoCredito: {
        estado: 'NAO_APLICAVEL',
        valorPotencial: 0,
        valorApropriavel: 0,
        valorAApropriarArt47: 0,
        valorEstornadoGlosado: 0,
        trilhaTransicoes: [
          {
            ordem: 1,
            de: 'POTENCIAL_IDENTIFICADO',
            para: 'NAO_APLICAVEL',
            evento: 'PERIODO_TESTE_2026_NEUTRO',
            valorAnterior: valorXml,
            valorAtual: 0,
            fundamentoLegal: 'OT CFC 01/2026 + art. 348 LC 214/2025',
            timestampIso: ts,
          },
        ],
      },
    };
  }

  // Vedação expressa em doação não onerosa (Art. 6º § 6º Dec. 13.194/2026) ou uso/consumo pessoal (Art. 57 LC 214/25) ou SN não híbrido
  if (entrada.operacaoDoacao || entrada.destinacao === 'uso_consumo' || !isRegimeNaoCumulativoIbsCbs || valorXml <= 0) {
    const motivoLegal = entrada.operacaoDoacao
      ? 'Art. 6º § 6º Dec. nº 13.194/2026 e LC 214/25: operação de doação sem crédito.'
      : entrada.destinacao === 'uso_consumo'
        ? 'Art. 57 LC 214/2025: bens e serviços de uso e consumo pessoal vedados ao crédito.'
        : !isRegimeNaoCumulativoIbsCbs
          ? 'Optante pelo Simples Nacional tradicional / MEI sem direito a apropriação de crédito IBS/CBS.'
          : 'Sem valor de crédito destacado no DF-e.';

    return {
      tributo,
      visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, cClassTrib: cClassXml, valorDestacado: valorXml },
      visao2EnquadramentoAdquirente: {
        regimeAdquirente: regime,
        destinacao: entrada.destinacao,
        operacaoDoacao: Boolean(entrada.operacaoDoacao),
        direitoMaterialCredito: false,
        fundamentoLegal: motivoLegal,
      },
      visao3EstadoCredito: {
        estado: 'NAO_APLICAVEL',
        valorPotencial: 0,
        valorApropriavel: 0,
        valorAApropriarArt47: 0,
        valorEstornadoGlosado: 0,
        trilhaTransicoes: [
          {
            ordem: 1,
            de: 'POTENCIAL_IDENTIFICADO',
            para: 'NAO_APLICAVEL',
            evento: entrada.operacaoDoacao ? 'VEDACAO_DOACAO_DEC_13194' : 'CREDITO_NAO_APLICAVEL',
            valorAnterior: valorXml,
            valorAtual: 0,
            fundamentoLegal: motivoLegal,
            timestampIso: ts,
          },
        ],
      },
    };
  }

  if (entrada.documentoValidadoTecnicamente === false) {
    return {
      tributo,
      visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, cClassTrib: cClassXml, valorDestacado: valorXml },
      visao2EnquadramentoAdquirente: {
        regimeAdquirente: regime,
        destinacao: entrada.destinacao,
        operacaoDoacao: false,
        direitoMaterialCredito: true,
        fundamentoLegal: 'LC 214/2025 arts. 47 e 57 — crédito condicionado à regularização técnica do DF-e e extinção.',
      },
      visao3EstadoCredito: {
        estado: 'POTENCIAL_IDENTIFICADO',
        valorPotencial: valorXml,
        valorApropriavel: 0,
        valorAApropriarArt47: valorXml,
        valorEstornadoGlosado: 0,
        trilhaTransicoes: [
          {
            ordem: 1,
            de: 'POTENCIAL_IDENTIFICADO',
            para: 'POTENCIAL_IDENTIFICADO',
            evento: 'PENDENTE_VALIDACAO_TECNICA_XML',
            valorAnterior: valorXml,
            valorAtual: 0,
            fundamentoLegal: 'Art. 47 LC 214/2025',
            timestampIso: ts,
          },
        ],
      },
    };
  }

  const extinto = Boolean(entrada.debitoFornecedorExtintoSplitOuRad);
  const estado: EstadoCicloCredito = extinto ? 'ELEGIVEL_APROPRIACAO' : 'AGUARDANDO_EXTINCAO_DEBITO';

  return {
    tributo,
    visao1FornecedorXml: { estado: 'DECLARADO', cstOuCsosn: cstXml, cClassTrib: cClassXml, valorDestacado: valorXml },
    visao2EnquadramentoAdquirente: {
      regimeAdquirente: regime,
      destinacao: entrada.destinacao,
      operacaoDoacao: false,
      direitoMaterialCredito: true,
      fundamentoLegal: extinto
        ? 'Art. 27 LC 214/2025: débito extinto via Split Payment / RAD -> crédito imediatamente apropriável.'
        : 'Art. 47 LC 214/2025 & OT CFC 01/2026: crédito classificado em A Apropriar até extinção pelo fornecedor.',
    },
    visao3EstadoCredito: {
      estado,
      valorPotencial: valorXml,
      valorApropriavel: extinto ? valorXml : 0,
      valorAApropriarArt47: extinto ? 0 : valorXml,
      valorEstornadoGlosado: 0,
      trilhaTransicoes: [
        {
          ordem: 1,
          de: 'POTENCIAL_IDENTIFICADO',
          para: 'REQUISITOS_AVALIADOS',
          evento: 'DOCUMENTO_VALIDADO_E_REQUISITOS_OK',
          valorAnterior: 0,
          valorAtual: valorXml,
          fundamentoLegal: 'Art. 47 LC 214/2025',
          timestampIso: ts,
        },
        {
          ordem: 2,
          de: 'REQUISITOS_AVALIADOS',
          para: estado,
          evento: extinto ? 'EXTINCAO_SPLIT_OU_RAD_CONFIRMADA' : 'AGUARDANDO_EXTINCAO_FORNECEDOR',
          valorAnterior: valorXml,
          valorAtual: extinto ? valorXml : 0,
          fundamentoLegal: extinto ? 'Art. 27 LC 214/2025' : 'Art. 47 LC 214/2025 / OT CFC 01/2026',
          timestampIso: ts,
        },
      ],
    },
  };
}

/**
 * Avalia simultaneamente os 5 tributos (ICMS, IPI, PIS_COFINS, IBS, CBS) nas 3 visões separadas.
 */
export function avaliarCicloCreditoPorTributo(
  entrada: EntradaCicloCreditoPorTributo
): MapaCicloCreditoPorTributoV4 {
  const ano = extrairAno(entrada.anoFatoGerador);
  const ts = entrada.timestampIso || new Date().toISOString();

  const vIcms = round2(entrada.valoresFornecedorXml.icms?.valor ?? 0);
  const vIpi = round2(entrada.valoresFornecedorXml.ipi?.valor ?? 0);
  const vPisCof = round2(entrada.valoresFornecedorXml.pisCofins?.valor ?? 0);
  const vIbs = round2(entrada.valoresFornecedorXml.ibs?.valor ?? 0);
  const vCbs = round2(entrada.valoresFornecedorXml.cbs?.valor ?? 0);

  return {
    ICMS: avaliarIcms(entrada, vIcms, ts),
    IPI: avaliarIpi(entrada, vIpi, ts),
    PIS_COFINS: avaliarPisCofins(entrada, vPisCof, ano, ts),
    IBS: avaliarIbsOuCbs(
      'IBS',
      entrada,
      vIbs,
      entrada.valoresFornecedorXml.ibs?.cst,
      entrada.valoresFornecedorXml.ibs?.cClassTrib,
      ano,
      ts
    ),
    CBS: avaliarIbsOuCbs(
      'CBS',
      entrada,
      vCbs,
      entrada.valoresFornecedorXml.cbs?.cst,
      entrada.valoresFornecedorXml.cbs?.cClassTrib,
      ano,
      ts
    ),
  };
}

export interface EventoFiscalCicloCredito {
  tipo: TipoEventoFiscalCredito;
  tributo?: TributoCicloCredito;
  proporcaoDevolucao?: number; // 0..1 para DEVOLUCAO_PARCIAL
  valorDelta?: number; // valor monetário para COMPLEMENTAR / AJUSTE_DEBITO / AJUSTE_CREDITO / ESTORNO_REGRA
  motivo?: string;
  fundamentoLegal?: string;
  timestampIso?: string;
}

function aplicarEventoEmTributo(
  atual: CicloCreditoTributoV4,
  evento: EventoFiscalCicloCredito
): CicloCreditoTributoV4 {
  const ts = evento.timestampIso || new Date().toISOString();
  const v3 = atual.visao3EstadoCredito;
  const proxOrdem = v3.trilhaTransicoes.length + 1;

  if (v3.estado === 'NAO_APLICAVEL' && evento.tipo !== 'AJUSTE_CREDITO' && evento.tipo !== 'COMPLEMENTAR') {
    return atual;
  }

  let novoEstado: EstadoCicloCredito = v3.estado;
  let novoPotencial = v3.valorPotencial;
  let novoApropriavel = v3.valorApropriavel;
  let novoAApropriar = v3.valorAApropriarArt47;
  let novoEstornado = v3.valorEstornadoGlosado;
  const fund = evento.fundamentoLegal || `Evento ${evento.tipo}`;

  switch (evento.tipo) {
    case 'CANCELAMENTO':
    case 'DEVOLUCAO_TOTAL':
    case 'ESTORNO_REGRA': {
      novoEstornado = round2(
        new DecimalHalfEven(v3.valorEstornadoGlosado)
          .plus(new DecimalHalfEven(v3.valorPotencial))
          .toNumber()
      );
      novoApropriavel = 0;
      novoAApropriar = 0;
      novoEstado = 'ESTORNADO_GLOSADO';
      break;
    }

    case 'DEVOLUCAO_PARCIAL': {
      const prop = Math.min(1, Math.max(0, evento.proporcaoDevolucao ?? 0));
      const estornoAprop = new DecimalHalfEven(v3.valorApropriavel).times(prop);
      const estornoAAprop = new DecimalHalfEven(v3.valorAApropriarArt47).times(prop);
      const estornoPot = new DecimalHalfEven(v3.valorPotencial).times(prop);

      novoApropriavel = round2(new DecimalHalfEven(v3.valorApropriavel).minus(estornoAprop).toNumber());
      novoAApropriar = round2(new DecimalHalfEven(v3.valorAApropriarArt47).minus(estornoAAprop).toNumber());
      novoPotencial = round2(new DecimalHalfEven(v3.valorPotencial).minus(estornoPot).toNumber());
      novoEstornado = round2(new DecimalHalfEven(v3.valorEstornadoGlosado).plus(estornoPot).toNumber());

      if (prop >= 1 || (novoApropriavel === 0 && novoAApropriar === 0)) {
        novoEstado = 'ESTORNADO_GLOSADO';
      }
      break;
    }

    case 'COMPLEMENTAR':
    case 'AJUSTE_CREDITO': {
      const delta = new DecimalHalfEven(Math.max(0, evento.valorDelta ?? 0));
      novoPotencial = round2(new DecimalHalfEven(v3.valorPotencial).plus(delta).toNumber());
      if (v3.estado === 'AGUARDANDO_EXTINCAO_DEBITO') {
        novoAApropriar = round2(new DecimalHalfEven(v3.valorAApropriarArt47).plus(delta).toNumber());
      } else {
        novoApropriavel = round2(new DecimalHalfEven(v3.valorApropriavel).plus(delta).toNumber());
        if (v3.estado === 'NAO_APLICAVEL' && delta.gt(0)) {
          novoEstado = 'ELEGIVEL_APROPRIACAO';
        }
      }
      break;
    }

    case 'AJUSTE_DEBITO': {
      const delta = new DecimalHalfEven(Math.max(0, evento.valorDelta ?? 0));
      const redAprop = DecimalHalfEven.min(new DecimalHalfEven(v3.valorApropriavel), delta);
      const sobra = delta.minus(redAprop);
      const redAAprop = DecimalHalfEven.min(new DecimalHalfEven(v3.valorAApropriarArt47), sobra);
      novoApropriavel = round2(new DecimalHalfEven(v3.valorApropriavel).minus(redAprop).toNumber());
      novoAApropriar = round2(new DecimalHalfEven(v3.valorAApropriarArt47).minus(redAAprop).toNumber());
      novoEstornado = round2(new DecimalHalfEven(v3.valorEstornadoGlosado).plus(redAprop).plus(redAAprop).toNumber());
      if (novoApropriavel === 0 && novoAApropriar === 0) {
        novoEstado = 'ESTORNADO_GLOSADO';
      }
      break;
    }
  }

  return {
    ...atual,
    visao3EstadoCredito: {
      estado: novoEstado,
      valorPotencial: novoPotencial,
      valorApropriavel: novoApropriavel,
      valorAApropriarArt47: novoAApropriar,
      valorEstornadoGlosado: novoEstornado,
      trilhaTransicoes: [
        ...v3.trilhaTransicoes,
        {
          ordem: proxOrdem,
          de: v3.estado,
          para: novoEstado,
          evento: evento.motivo ? `${evento.tipo}: ${evento.motivo}` : evento.tipo,
          valorAnterior: v3.valorApropriavel,
          valorAtual: novoApropriavel,
          fundamentoLegal: fund,
          timestampIso: ts,
        },
      ],
    },
  };
}

/**
 * Aplica eventos fiscais (cancelamento, devolução total/parcial, complementar, ajuste, estorno)
 * sobre o mapa de ciclo de crédito, mantendo trilha append-only sem mutar o objeto original.
 */
export function aplicarEventoFiscalNoCicloCredito(
  estadoAtual: MapaCicloCreditoPorTributoV4,
  evento: EventoFiscalCicloCredito
): MapaCicloCreditoPorTributoV4 {
  const alvos: TributoCicloCredito[] = evento.tributo
    ? [evento.tributo]
    : ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS'];

  const novo: MapaCicloCreditoPorTributoV4 = { ...estadoAtual };
  for (const trib of alvos) {
    novo[trib] = aplicarEventoEmTributo(estadoAtual[trib], evento);
  }
  return novo;
}
