/**
 * Playbooks de Conformidade Tributária e Operacional (Dual-Track: ENTRADA_XML vs. SAIDA_ERP/LOTE_CADASTRO).
 * 100% isomórfico.
 */

import type {
  AliquotasVigentesDePara,
  CampoComparativoDePara,
  OcorrenciaDePara,
  PassoConformidade,
  TrilhaDePara,
} from '../../types/de-para-fiscal';

export interface ParametrosPlaybookConformidade {
  trilha: TrilhaDePara;
  ncmEscrituradoEntrada?: string;
  ncmAtual: string;
  ncmRecomendado: string;
  ocorrencias: OcorrenciaDePara[];
  aliquotasVigentes: AliquotasVigentesDePara;
  camposComparativos?: CampoComparativoDePara[];
  operacaoInterestadual?: boolean;
  cBenefEfdPr?: {
    codigo: string;
    registro: string;
    instrucao: string;
  };
}

export function gerarPlaybookConformidade(
  params: ParametrosPlaybookConformidade
): PassoConformidade[] {
  const passos: PassoConformidade[] = [];
  let ordem = 1;
  const pushPasso = (p: Omit<PassoConformidade, 'ordem'>) => {
    passos.push({ ordem: ordem++, ...p });
  };

  const adicionarPassoEfdCbenef = () => {
    if (!params.cBenefEfdPr) return;
    pushPasso({
      acao: `Escriturar Registro ${params.cBenefEfdPr.registro} na EFD ICMS/IPI PR para o benefício ${params.cBenefEfdPr.codigo}: campo 02 (COD_INF_ADIC=${params.cBenefEfdPr.codigo}), campo 03 (VL_INF_ADIC = valor do ICMS dispensado/desonerado) e campo 04 (DESCR_COMPL_AJ = descrição/dispositivo legal).`,
      responsavel: 'CONTABIL',
      codigoAjusteEfd: params.cBenefEfdPr.codigo,
      observacao: params.cBenefEfdPr.instrucao,
    });
  };

  const codigosOcorrencias = new Set(params.ocorrencias.map((o) => o.codigo));
  const temDivergenciaEntrada =
    codigosOcorrencias.has('NCM_ENTRADA_DIVERGENTE_NATUREZA') ||
    codigosOcorrencias.has('NCM_INVALIDO_SISCOMEX') ||
    codigosOcorrencias.has('ORIGEM_IMPORTADA_ALIQ_DIFERENTE_4') ||
    codigosOcorrencias.has('INCOMPATIBILIDADE_CST_CSOSN_REGIME') ||
    codigosOcorrencias.has('INCOMPATIBILIDADE_CFOP_OPERACAO_UF');
  const temStIndevida = codigosOcorrencias.has('ST_APLICADA_NCM_EXCLUIDO_PR');

  if (params.ocorrencias.length === 0) {
    pushPasso({
      acao: `Manter parametrização vigente homologada (NCM ${params.ncmRecomendado || params.ncmAtual}).`,
      responsavel: 'FISCAL',
      observacao: params.aliquotasVigentes.marcacaoFecopErp
        ? `Conferir manutenção da marcação ${params.aliquotasVigentes.marcacaoFecopErp} no cadastro ERP.`
        : undefined,
    });
    adicionarPassoEfdCbenef();
    return passos;
  }

  if (params.trilha === 'ENTRADA_XML') {
    const ncmPreservado = params.ncmEscrituradoEntrada || params.ncmAtual;
    pushPasso({
      acao: `Preservar o NCM escriturado na entrada XML (${ncmPreservado}) intacto e imutável na EFD-ICMS/IPI (Registros C100/C170).`,
      responsavel: 'FISCAL',
      observacao: 'Jamais sobrescrever retroativamente o documento fiscal recebido do fornecedor.',
    });

    if (params.ocorrencias.some((o) => o.severidade === 'BLOQUEANTE')) {
      pushPasso({
        acao: 'Vedação de CC-e: não utilizar Carta de Correção Eletrônica para alterar NCM com reflexo tributário, alíquota, base de cálculo ou valor do imposto (Art. 299 RICMS/PR).',
        responsavel: 'FISCAL',
        observacao: 'Ajuste SINIEF nº 07/2005 Cl. 14ª-A veda correção por CC-e em variáveis que determinam o valor do imposto.',
      });

      pushPasso({
        acao: 'Promover regularização documental: recusa na entrada, emissão de NF-e de devolução ou solicitação de nota complementar ao fornecedor, ou autorregularização espontânea (Art. 79-C da Lei nº 11.580/1996).',
        responsavel: 'FORNECEDOR',
      });
    }

    if (temStIndevida) {
      pushPasso({
        acao: 'Regularizar apuração de ICMS-ST / ADRC-ST por aplicação indevida de ST em NCM excluído no PR.',
        responsavel: 'CONTABIL',
        codigoAjusteEfd: 'PR000092',
        observacao: 'Ajuste de débito/apuração de ICMS-ST na EFD-ICMS/IPI PR.',
      });
      pushPasso({
        acao: 'Registrar ajuste de recuperação/restituição ou estorno de ICMS-ST retida na EFD-ICMS/IPI PR conforme enquadramento em ADRC-ST.',
        responsavel: 'CONTABIL',
        codigoAjusteEfd: 'PR020021',
      });
    }

    if (temDivergenciaEntrada) {
      pushPasso({
        acao: 'Lançar ajuste de estorno/regularização de crédito na EFD-ICMS/IPI PR caso o crédito escriturado divirja do devido pela classificação real.',
        responsavel: 'CONTABIL',
        codigoAjusteEfd: 'PR020216',
      });
    }

    if (
      params.aliquotasVigentes.difalAplicavel ||
      (params.operacaoInterestadual && codigosOcorrencias.has('ORIGEM_IMPORTADA_ALIQ_DIFERENTE_4'))
    ) {
      pushPasso({
        acao: 'Apurar e lançar ajuste complementar de DIFAL na EFD-ICMS/IPI PR considerando alíquota interestadual correta e alíquota interna/FECOP vigentes.',
        responsavel: 'CONTABIL',
        codigoAjusteEfd: 'PR020170',
      });
    }

    pushPasso({
      acao: `Separar o saneamento cadastral para futuras saídas: cadastrar NCM recomendado (${params.ncmRecomendado || params.ncmAtual}) exclusivamente no cadastro de produtos do ERP sem alterar a entrada histórica.`,
      responsavel: 'ERP',
    });

    adicionarPassoEfdCbenef();
    return passos;
  }

  // Trilhas SAIDA_ERP e LOTE_CADASTRO
  const divergentes = (params.camposComparativos || []).filter((c) => c.divergente);
  const listaCampos =
    divergentes.length > 0
      ? divergentes.map((c) => `${c.campo} (${c.valorAtual} → ${c.valorRecomendado})`).join('; ')
      : `NCM ${params.ncmRecomendado || params.ncmAtual}, CFOP, CST/CSOSN e CEST`;

  pushPasso({
    acao: `Atualizar campos cadastrais divergentes no ERP para futuras operações de saída: ${listaCampos}.`,
    responsavel: 'ERP',
    observacao: temStIndevida
      ? 'Remover CEST e parametrizar saída sem MVA-ST devido à exclusão vigente no RICMS/PR.'
      : undefined,
  });

  if (codigosOcorrencias.has('CONFLITO_CBENEF_REJEICAO_928')) {
    pushPasso({
      acao: 'Corrigir vínculo cBenef PR × CST conforme Tabela 5.2 SEFA/PR, removendo cBenef em CST 10/00/60/61 para impedir Rejeição 928.',
      responsavel: 'ERP',
    });
  }

  if (params.aliquotasVigentes.marcacaoFecopErp) {
    pushPasso({
      acao: `Configurar destaque separado de FECOP (${params.aliquotasVigentes.fecopPct.toFixed(2)}%) com marcação obrigatória ${params.aliquotasVigentes.marcacaoFecopErp} no produto do ERP (Anexo XII RICMS/PR).`,
      responsavel: 'ERP',
      observacao: `ICMS base ${params.aliquotasVigentes.icmsInternoBasePrPct}% + FECOP ${params.aliquotasVigentes.fecopPct}% = ${params.aliquotasVigentes.icmsTotalPrPct}%.`,
    });
  }

  const ref = params.aliquotasVigentes.reformaTributaria;
  pushPasso({
    acao: ref.enquadramentoPendente
      ? 'Conferir e preencher os grupos IBS/CBS (CST_IBS_CBS e cClassTrib oficial na Calculadora RFB) antes da emissão; manter pendente de conferência sem presumir 000001.'
      : `Parametrizar grupos IBS/CBS no ERP com CST ${ref.cstIbsCbs || '000'} e cClassTrib ${ref.cClassTrib}.`,
    responsavel: 'FISCAL',
    observacao: params.aliquotasVigentes.observacaoConsultaSefaPr48_2026,
  });

  if (codigosOcorrencias.has('COBERTURA_PARCIAL_TABELAS_PR')) {
    pushPasso({
      acao: 'Validar manualmente Anexo IX (MVA-ST/CEST) e Tabela 5.2 (cBenef) do RICMS/PR antes da homologação final devido à cobertura parcial local.',
      responsavel: 'FISCAL',
    });
  }

  adicionarPassoEfdCbenef();
  return passos;
}
