import { ExtractedItem } from './extrator-nfe-types';
import { RegimeTributario, DestinacaoMercadoria } from './marco-legal';
import { esc } from './html';
import { DecimalHalfEven, r2HalfEven, ratearProporcionalRfb } from './math/decimal-fiscal';
import {
  classificarCreditosItemEntrada,
  type RegimeAdquirente,
  type StatusExtincaoDebitoFornecedor,
} from './fiscal/credito-tributario';
import {
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from './relatorio-header';

export type PoliticaContabilIbsCbs2026 = 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';

export interface ParametrosCalculoCustoItem {
  regime: RegimeTributario;
  destinacao?: DestinacaoMercadoria;
  tipoEstabelecimento?: 'comercio' | 'industria';
  ufOrigem?: string;
  ufDestino?: string;
  anoBase?: number;
  dataFatoGerador?: string;
  politicaContabilIbsCbs2026?: PoliticaContabilIbsCbs2026;
  statusExtincaoFornecedor?: StatusExtincaoDebitoFornecedor;
  vprodIncluiIbsCbs?: boolean;
  baseReduzidaSaidaPct?: number;
  percentualEstornoAnexoVI?: number;
  dispensaEstornoEntrada?: boolean;
  emitenteSnIsentoPr?: boolean;
  vFreteCteFob?: number;
  vIcmsCteFob?: number;
  cteVinculado?: boolean;
  modFreteNfe?: '0' | '1' | '2' | '3' | '4' | '9';
  vDifalNaoRecuperavel?: number;
  recalcularPisCofinsTema69?: boolean;
}

export interface ComposicaoCustoItemIndividual {
  index: number;
  cProd: string;
  xProd: string;
  ncm: string;
  cest?: string;
  quantidade: number;
  unidade: string;
  valorBruto: number;
  descontoIncondicional: number;
  freteSeguroOutros: number;
  tributosNaoRecuperaveis: {
    ipi: number;
    icmsSt: number;
    fcpSt?: number;
    ii: number;
    impostoSeletivo: number;
    difal?: number;
    ibsCbsPorForaNaoRecuperavel?: number;
    tributosNaoAproveitados: number;
    total: number;
  };
  impostosRecuperaveis: {
    creditoIcms: number;
    creditoPisCofins: number;
    creditoIpi?: number;
    creditoCbs: number;
    creditoIbs: number;
    total: number;
  };
  custoTotalReal: number;
  custoUnitarioReal: number;
  custoUnitarioPrecisao4?: number;
  tributosPorDentroSemCreditoInformativo?: number;
  creditoAApropriarArt47?: number;
  alertasFiscais?: string[];
  glosado: boolean;
  motivoGlosa?: string;
  fundamentacaoLegal: {
    norma: string;
    artigo: string;
    explicacao: string;
  }[];
}

export interface RelatorioCustoEntradaConsolidado {
  parametros: ParametrosCalculoCustoItem;
  totalItens: number;
  valorTotalBruto: number;
  descontosTotais: number;
  freteSeguroTotais: number;
  tributosNaoRecuperaveisTotais: number;
  impostosRecuperaveisTotais: number;
  custoTotalRealConsolidado: number;
  itens: ComposicaoCustoItemIndividual[];
}

function r2(val: number): number {
  return r2HalfEven(val);
}

function mapearRegimeAdquirenteCustos(regime: RegimeTributario): RegimeAdquirente {
  if (regime === 'real') return 'LUCRO_REAL';
  if (regime === 'presumido') return 'LUCRO_PRESUMIDO';
  if (regime === 'simples_hibrido') return 'SIMPLES_HIBRIDO';
  return 'SIMPLES_NACIONAL';
}

/**
 * Calcula a composição do custo de aquisição do item segundo o Item 11 do CPC 16 (R1):
 * Custo = (Preço Líq + Frete/Seguro/Outras + Frete CT-e FOB válido + Tributos POR FORA) - Créditos efetivamente recuperáveis.
 * Tributos "por dentro" (ICMS, PIS, COFINS) não são somados em cima de vProd nem duplicados em estorno.
 */
export function calcularCustoItemCPC16(
  item: ExtractedItem,
  params: ParametrosCalculoCustoItem
): ComposicaoCustoItemIndividual {
  const q = item.qCom > 0 ? item.qCom : 1;
  const t = (item.tributos || {}) as any;
  const vProd = Number(item.vProdLiq ?? t.vProdLiq ?? item.vProd ?? 0);
  const vDesc = Number(item.vDesc || 0);
  const freteNfeBase = Number(item.vFrete || 0) + Number(item.vSeg || 0) + Number(item.vOutro || 0);

  const alertasFiscais: string[] = [];
  const modFreteNfe = params.modFreteNfe ?? item.modFrete;
  const vFreteCteSolicitado = Number(params.vFreteCteFob || 0);
  const vIcmsCteSolicitado = Number(params.vIcmsCteFob || 0);
  const ehCifComFreteDestacado = modFreteNfe === '0' && Number(item.vFrete || 0) > 0;
  const cteDuplicadoEmCif = ehCifComFreteDestacado && (Boolean(params.cteVinculado) || vFreteCteSolicitado > 0);

  let freteCteAplicado = 0;
  let icmsCteAplicado = 0;
  if (cteDuplicadoEmCif) {
    alertasFiscais.push(
      'FRETE_CIF_CTE_DUPLICADO: NF-e com frete CIF (modFrete=0) e vFrete destacado na nota; frete externo do CT-e bloqueado para evitar duplicação no CMV.'
    );
  } else if (vFreteCteSolicitado > 0) {
    freteCteAplicado = vFreteCteSolicitado;
    icmsCteAplicado = vIcmsCteSolicitado;
  }

  const frete = r2(freteNfeBase + freteCteAplicado);

  const ipiTotal = Number(t.vIPI || 0);
  const icmsSt = Number(t.vICMSST || 0); // Nunca incluir vICMSSTRet retido anteriormente
  const fcpSt = Number(t.vFCPST || 0);
  const ii = Number(t.vII || 0);
  const isVal = Number(t.vIS ?? t.vIs ?? 0);
  const difalNaoRecup = r2(Number(params.vDifalNaoRecuperavel || 0));

  const cstIcms = String(t.cstIcms || '');
  const csosn = String(t.csosn || '');
  const cfopLimpo = String(item.cfop || '').replace(/\D/g, '');
  const cfopTemSt = [
    '1401', '1403', '1406', '1407',
    '2401', '2403', '2406', '2407',
    '5401', '5403', '5405',
    '6401', '6403', '6404',
  ].includes(cfopLimpo);
  const temSt =
    icmsSt > 0 ||
    cfopTemSt ||
    ['10', '30', '60', '70'].includes(cstIcms) ||
    ['201', '202', '203', '500'].includes(csosn);

  if (freteCteAplicado > 0 && temSt) {
    alertasFiscais.push(
      'Item sujeito a Substituição Tributária com CT-e FOB: verificar cálculo/complemento de ICMS-ST sobre o frete FOB não incluído na BC-ST do remetente (RICMS/PR Anexo IX § 2º).'
    );
  }

  const anoRef =
    params.anoBase ??
    (params.dataFatoGerador && /^\d{4}/.test(params.dataFatoGerador)
      ? Number(params.dataFatoGerador.slice(0, 4))
      : 2026);
  const politica2026: PoliticaContabilIbsCbs2026 = params.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const statusExtincao: StatusExtincaoDebitoFornecedor = params.statusExtincaoFornecedor ?? 'EXTINTO_SPLIT';
  const glosado = params.destinacao === 'uso_consumo';
  const motivoGlosa = glosado
    ? 'Destinação para Uso e Consumo: apropriação de créditos de ICMS/PIS/COFINS/IPI vedada (CPC 16 item 11 c/c Leis 10.637/02, 10.833/03 e LC 87/96).'
    : undefined;

  const dispensaEstorno = Boolean(params.dispensaEstornoEntrada);
  const pctEstorno = dispensaEstorno
    ? 0
    : params.percentualEstornoAnexoVI !== undefined
    ? Math.max(0, Math.min(100, params.percentualEstornoAnexoVI))
    : params.baseReduzidaSaidaPct !== undefined && params.baseReduzidaSaidaPct < 100
    ? Math.max(0, Math.min(100, 100 - params.baseReduzidaSaidaPct))
    : 0;

  const ehIndustria = params.tipoEstabelecimento === 'industria';
  const classif = classificarCreditosItemEntrada({
    vProd,
    vFrete: Number(item.vFrete || 0),
    vSeg: Number(item.vSeg || 0),
    vOutro: Number(item.vOutro || 0),
    vDesc,
    vIPI: ipiTotal,
    vICMS: Number(t.vICMS || 0),
    vICMSST: icmsSt,
    vPIS: Number(t.vPIS || 0),
    vCOFINS: Number(t.vCOFINS || 0),
    vIBS: Number(t.vIBS ?? t.vIbs ?? 0),
    vCBS: Number(t.vCBS ?? t.vCbs ?? 0),
    vCredICMSSN: Number(t.vCredICMSSN || 0),
    pCredSN: t.pCredSN,
    crtEmitente: item.crtEmitente,
    emitenteSnIsentoPr: params.emitenteSnIsentoPr,
    ncm: item.ncm,
    cstPis: t.cstPis,
    anoBase: anoRef,
    temSt,
    percentualEstornoAnexoVI: pctEstorno,
    regimeAdquirente: mapearRegimeAdquirenteCustos(params.regime),
    destinacao: params.destinacao || 'comercializacao',
    ehIndustria,
    usoPessoal: glosado,
    recalcularPisCofinsTema69: params.recalcularPisCofinsTema69 !== false,
    statusExtincaoFornecedor: statusExtincao,
  });

  // Crédito de IPI apenas para estabelecimento industrial em industrialização (RIPI Art. 225)
  const podeCreditarIpi =
    !glosado &&
    ehIndustria &&
    params.destinacao === 'industrializacao' &&
    (params.regime === 'real' || params.regime === 'presumido');
  const credIpi = podeCreditarIpi ? r2(classif.creditoEfetivadoCusto.ipi) : 0;
  const ipiNaoRecuperavel = r2(Math.max(0, ipiTotal - credIpi));

  const credIcmsCte =
    !glosado &&
    params.destinacao !== 'ativo_imobilizado' &&
    freteCteAplicado > 0 &&
    !temSt &&
    (params.regime === 'real' || params.regime === 'presumido')
      ? r2(icmsCteAplicado)
      : 0;
  const credPisCofinsCte =
    !glosado &&
    params.destinacao !== 'ativo_imobilizado' &&
    freteCteAplicado > 0 &&
    anoRef <= 2026 &&
    params.regime === 'real'
      ? r2(Math.max(0, freteCteAplicado - icmsCteAplicado) * 0.0925)
      : 0;

  const credIcms = r2(classif.creditoEfetivadoCusto.icmsProprio + credIcmsCte);
  const credPisCofins =
    anoRef >= 2027 ? 0 : r2(classif.creditoEfetivadoCusto.pis + classif.creditoEfetivadoCusto.cofins + credPisCofinsCte);

  // Transição 2026 (OT CFC 01/2026) vs 2027+ (NT 2026.008 / LC 214/25)
  const crtEmitStr = String(item.crtEmitente ?? '3').trim();
  const isEmitenteSnOuMei =
    crtEmitStr !== 'simples_hibrido' &&
    (crtEmitStr === '1' || crtEmitStr === '4' || (Boolean(csosn) && !cstIcms));
  const ibsXml = isEmitenteSnOuMei ? 0 : Number(t.vIBS ?? t.vIbs ?? 0);
  const cbsXml = isEmitenteSnOuMei ? 0 : Number(t.vCBS ?? t.vCbs ?? 0);
  const is2026Neutro = anoRef === 2026 && politica2026 === 'NEUTRO_TESTE';
  const ibsPorFora = isEmitenteSnOuMei || is2026Neutro || params.vprodIncluiIbsCbs ? 0 : ibsXml;
  const cbsPorFora = isEmitenteSnOuMei || is2026Neutro || params.vprodIncluiIbsCbs ? 0 : cbsXml;

  const credIbs = isEmitenteSnOuMei || is2026Neutro ? 0 : r2(classif.creditoEfetivadoCusto.ibs);
  const credCbs = isEmitenteSnOuMei || is2026Neutro ? 0 : r2(classif.creditoEfetivadoCusto.cbs);
  const creditoAApropriarArt47 =
    !is2026Neutro && statusExtincao === 'AGUARDANDO_EXTINCAO'
      ? r2(classif.creditoAdmitidoRegra.ibs + classif.creditoAdmitidoRegra.cbs)
      : 0;

  const ibsCbsPorForaNaoRecup = r2(Math.max(0, ibsPorFora - credIbs) + Math.max(0, cbsPorFora - credCbs));

  // Informativo de tributos por dentro sem crédito (NÃO somados ao desembolso bruto)
  const tributosPorDentroSemCreditoInformativo = r2(
    Math.max(0, Number(t.vICMS || 0) - classif.creditoEfetivadoCusto.icmsProprio) +
      Math.max(
        0,
        Number(t.vPIS || 0) +
          Number(t.vCOFINS || 0) -
          (anoRef >= 2027 ? 0 : classif.creditoEfetivadoCusto.pis + classif.creditoEfetivadoCusto.cofins)
      )
  );

  // Exclusivamente tributos POR FORA não recuperáveis
  const tribNaoAprov = r2(difalNaoRecup + ibsCbsPorForaNaoRecup);
  const ehNaoOnerosaCpc16 =
    ['5910', '6910', '1910', '2910', '5911', '6911', '1911', '2911'].includes(cfopLimpo) ||
    /amostra\s*gr[aá]tis/i.test(String(item.xProd || ''));
  const totalTribNaoRecup = ehNaoOnerosaCpc16
    ? 0
    : r2(ipiNaoRecuperavel + icmsSt + fcpSt + ii + isVal + tribNaoAprov);
  const totalImpostosRecup = ehNaoOnerosaCpc16
    ? 0
    : r2(credIcms + credPisCofins + credIpi + credCbs + credIbs);

  const desembolsoBruto = ehNaoOnerosaCpc16
    ? 0
    : r2(
        vProd - vDesc + frete + ipiTotal + icmsSt + fcpSt + ii + isVal + difalNaoRecup + ibsPorFora + cbsPorFora
      );
  const custoTotalReal = ehNaoOnerosaCpc16 ? 0 : r2(desembolsoBruto - totalImpostosRecup);
  const custoUnitarioReal = r2(custoTotalReal / q);
  const custoUnitarioPrecisao4 = new DecimalHalfEven(custoTotalReal).div(q).toDecimalPlaces(4).toNumber();

  const fundLegal: { norma: string; artigo: string; explicacao: string }[] = [
    {
      norma: 'CPC 16 (R1) / NBC TG 16 (R2)',
      artigo: 'Item 11',
      explicacao:
        'Custo de aquisição = Preço líquido + Frete/Seguro/Outras + Tributos POR FORA não recuperáveis - Créditos efetivamente recuperáveis (sem dupla contagem de tributos embutidos).',
    },
  ];
  for (const r of classif.justificativas) {
    fundLegal.push({
      norma: 'Regras Fiscais de Crédito',
      artigo: 'Entrada',
      explicacao: r,
    });
  }

  return {
    index: item.index,
    cProd: item.cProd,
    xProd: item.xProd,
    ncm: item.ncm,
    cest: item.cest,
    quantidade: q,
    unidade: item.uCom || 'UN',
    valorBruto: vProd,
    descontoIncondicional: vDesc,
    freteSeguroOutros: frete,
    tributosNaoRecuperaveis: {
      ipi: ipiNaoRecuperavel,
      icmsSt,
      fcpSt,
      ii,
      impostoSeletivo: isVal,
      difal: difalNaoRecup,
      ibsCbsPorForaNaoRecuperavel: ibsCbsPorForaNaoRecup,
      tributosNaoAproveitados: tribNaoAprov,
      total: totalTribNaoRecup,
    },
    impostosRecuperaveis: {
      creditoIcms: credIcms,
      creditoPisCofins: credPisCofins,
      creditoIpi: credIpi,
      creditoCbs: credCbs,
      creditoIbs: credIbs,
      total: totalImpostosRecup,
    },
    custoTotalReal,
    custoUnitarioReal,
    custoUnitarioPrecisao4,
    tributosPorDentroSemCreditoInformativo,
    ...(creditoAApropriarArt47 > 0 ? { creditoAApropriarArt47 } : {}),
    ...(alertasFiscais.length > 0 ? { alertasFiscais } : {}),
    glosado,
    motivoGlosa,
    fundamentacaoLegal: fundLegal,
  };
}

/**
 * Consolida o cálculo do CPC 16 para todos os itens fornecidos
 */
export function consolidarCustosEntradaCPC16(
  itens: ExtractedItem[],
  params: ParametrosCalculoCustoItem
): RelatorioCustoEntradaConsolidado {
  const itensCalculados = itens.map((it) => calcularCustoItemCPC16(it, params));

  const valorTotalBruto = r2(itensCalculados.reduce((acc, it) => acc + it.valorBruto, 0));
  const descontosTotais = r2(itensCalculados.reduce((acc, it) => acc + it.descontoIncondicional, 0));
  const freteSeguroTotais = r2(itensCalculados.reduce((acc, it) => acc + it.freteSeguroOutros, 0));
  const tributosNaoRecuperaveisTotais = r2(
    itensCalculados.reduce((acc, it) => acc + it.tributosNaoRecuperaveis.total, 0)
  );
  const impostosRecuperaveisTotais = r2(
    itensCalculados.reduce((acc, it) => acc + it.impostosRecuperaveis.total, 0)
  );
  const custoTotalRealConsolidado = r2(
    itensCalculados.reduce((acc, it) => acc + it.custoTotalReal, 0)
  );

  return {
    parametros: params,
    totalItens: itens.length,
    valorTotalBruto,
    descontosTotais,
    freteSeguroTotais,
    tributosNaoRecuperaveisTotais,
    impostosRecuperaveisTotais,
    custoTotalRealConsolidado,
    itens: itensCalculados,
  };
}

export interface OpcoesRelatorioCustosHtml {
  standalone?: boolean;
  empresaNome?: string;
  empresaCnpj?: string;
  empresaRegime?: string;
}

/**
 * Gera relatório HTML de composição de custos segundo o CPC 16 (Modo Resumido ou Detalhado).
 * Por padrão retorna um fragmento encapsulado (.rel-custos-root) seguro para dangerouslySetInnerHTML;
 * quando opcoes.standalone === true (ou via gerarRelatorioCustosDocumentoHtml), retorna documento completo com CSP.
 */
export function gerarRelatorioCustosHtml(
  rel: RelatorioCustoEntradaConsolidado,
  modo: 'resumido' | 'detalhado' = 'resumido',
  opcoes?: OpcoesRelatorioCustosHtml
): string {
  const agora = new Date().toLocaleString('pt-BR');
  const fmtBrl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const modoLabel = modo === 'detalhado' ? 'Visão Detalhada com Citação Legal' : 'Visão Resumida (Tabela de Custos)';
  const headerHtml = renderHeaderPortela({
    titulo: 'Relatório de Custo Real de Entrada — Item 11 do CPC 16 (R1)',
    subtitulo: `Regime do Adquirente: ${rel.parametros.regime.toUpperCase()} · ${modoLabel}`,
    dataHora: agora,
    documentoRef: `${rel.totalItens} item(ns)`,
    empresaNome: opcoes?.empresaNome,
    empresaCnpj: opcoes?.empresaCnpj,
    empresaRegime: opcoes?.empresaRegime || rel.parametros.regime.toUpperCase(),
  });
  const footerHtml = renderFooterPortela({
    versao: PORTELA_VERSION,
    notaLegal: 'Apuração de custo real de aquisição elaborada conforme Item 11 do CPC 16 (R1) / NBC TG 16 (R2) e legislação tributária vigente.',
  });

  const linhasTabela = rel.itens
    .map((it) => {
      const fundHtml =
        modo === 'detalhado'
          ? `
          <tr style="background-color: #f8fafc;">
            <td colspan="9" style="padding: 10px 16px; font-size: 11px; border-bottom: 1.5px solid #cbd5e1;">
              <strong style="color: #3A4A1E; display: block; margin-bottom: 4px;">⚖️ Fundamentação Legal CPC 16 (R1) / Legislação Tributária:</strong>
              ${it.fundamentacaoLegal
                .map(
                  (f) =>
                    `<div style="margin-bottom: 3px;">• <b>${esc(f.norma)} (${esc(f.artigo)}):</b> ${esc(f.explicacao)}</div>`
                )
                .join('')}
              ${it.motivoGlosa ? `<div style="color: #b91c1c; margin-top: 4px;">⚠️ <b>Glosa:</b> ${esc(it.motivoGlosa)}</div>` : ''}
            </td>
          </tr>`
          : '';

      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 12px;">
          <td style="padding: 8px 10px; font-weight: 600;">${it.index}</td>
          <td style="padding: 8px 10px;">
            <div style="font-weight: 600; color: #0f172a;">${esc(it.xProd)}</div>
            <div style="font-size: 10.5px; color: #64748b; font-family: monospace;">Cód: ${esc(it.cProd)} | NCM: ${esc(it.ncm)}</div>
          </td>
          <td style="padding: 8px 10px; text-align: right;">${it.quantidade} ${esc(it.unidade)}</td>
          <td style="padding: 8px 10px; text-align: right;">${fmtBrl(it.valorBruto)}</td>
          <td style="padding: 8px 10px; text-align: right; color: #047857;">- ${fmtBrl(it.descontoIncondicional)}</td>
          <td style="padding: 8px 10px; text-align: right;">+ ${fmtBrl(it.freteSeguroOutros)}</td>
          <td style="padding: 8px 10px; text-align: right; color: #b91c1c;">+ ${fmtBrl(it.tributosNaoRecuperaveis.total)}</td>
          <td style="padding: 8px 10px; text-align: right; color: #1d4ed8;">- ${fmtBrl(it.impostosRecuperaveis.total)}</td>
          <td style="padding: 8px 10px; text-align: right; font-weight: 700; background: #f0fdf4; color: #166534;">
            <div>${fmtBrl(it.custoTotalReal)}</div>
            <div style="font-size: 10px; color: #15803d;">(${fmtBrl(it.custoUnitarioReal)}/un)</div>
          </td>
        </tr>
        ${fundHtml}
      `;
    })
    .join('');

  const scopedStyles = opcoes?.standalone ? '' : `<style>${PORTELA_HEADER_CSS}\n${PORTELA_FOOTER_CSS}</style>`;

  const fragmentHtml = `
  <div class="rel-custos-root" style="max-width: 1100px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b;">
    ${scopedStyles}
    ${headerHtml}
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
      <span style="font-size: 12px; color: #475569;">Regime do Adquirente: <b>${esc(rel.parametros.regime.toUpperCase())}</b> · Emissão: ${esc(agora)}</span>
      <span style="font-size: 11px; background: #ecfccb; color: #365314; padding: 4px 8px; border-radius: 4px; font-weight: 600;">
        ${modoLabel}
      </span>
    </div>

    <!-- Cards de Totais -->
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 20px;">
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #64748b; display: block;">Valor Bruto:</span>
        <strong style="font-size: 13px; color: #1e293b;">${fmtBrl(rel.valorTotalBruto)}</strong>
      </div>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #64748b; display: block;">Frete / Seguro / Outros:</span>
        <strong style="font-size: 13px; color: #1e293b;">+ ${fmtBrl(rel.freteSeguroTotais)}</strong>
      </div>
      <div style="background: #fef2f2; border: 1px solid #fecaca; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #991b1b; display: block;">Tributos Não Recuperáveis:</span>
        <strong style="font-size: 13px; color: #b91c1c;">+ ${fmtBrl(rel.tributosNaoRecuperaveisTotais)}</strong>
      </div>
      <div style="background: #eff6ff; border: 1px solid #bfdbfe; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #1e40af; display: block;">Créditos Fiscais Recuperáveis:</span>
        <strong style="font-size: 13px; color: #1d4ed8;">- ${fmtBrl(rel.impostosRecuperaveisTotais)}</strong>
      </div>
      <div style="background: #dcfce7; border: 1px solid #86efac; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #14532d; display: block; font-weight: 600;">Custo Real Consolidado:</span>
        <strong style="font-size: 14px; color: #166534;">${fmtBrl(rel.custoTotalRealConsolidado)}</strong>
      </div>
    </div>

    <!-- Tabela por Item -->
    <table style="width: 100%; border-collapse: collapse; text-align: left;">
      <thead>
        <tr style="background: #f1f5f9; font-size: 11px; color: #475569; text-transform: uppercase;">
          <th style="padding: 8px 10px;">Item</th>
          <th style="padding: 8px 10px;">Descrição da Mercadoria</th>
          <th style="padding: 8px 10px; text-align: right;">Qtd</th>
          <th style="padding: 8px 10px; text-align: right;">vProd</th>
          <th style="padding: 8px 10px; text-align: right;">Desc (-)</th>
          <th style="padding: 8px 10px; text-align: right;">Frete (+)</th>
          <th style="padding: 8px 10px; text-align: right;">Trib Ñ Rec (+)</th>
          <th style="padding: 8px 10px; text-align: right;">Créditos (-)</th>
          <th style="padding: 8px 10px; text-align: right;">Custo Real</th>
        </tr>
      </thead>
      <tbody>
        ${linhasTabela}
      </tbody>
    </table>

    ${footerHtml}
  </div>
  `.trim();

  if (opcoes?.standalone) {
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <title>Relatório de Custo Real de Entrada — Item 11 do CPC 16 (R1)</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    body { margin: 24px; background: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b; }
  </style>
</head>
<body>
  ${fragmentHtml}
</body>
</html>`;
  }

  return fragmentHtml;
}

/**
 * Gera documento HTML completo e autônomo (com CSP) do relatório de custos CPC 16 (R1) para download/exportação.
 */
export function gerarRelatorioCustosDocumentoHtml(
  rel: RelatorioCustoEntradaConsolidado,
  modo: 'resumido' | 'detalhado' = 'resumido',
  opcoes?: Omit<OpcoesRelatorioCustosHtml, 'standalone'>
): string {
  return gerarRelatorioCustosHtml(rel, modo, { ...opcoes, standalone: true });
}

/**
 * Rateia o frete global da NF-e proporcionalmente aos itens pelo critério Hamilton em centavos (DecimalHalfEven).
 * Só utiliza peso bruto se 100% dos itens possuírem pesoBruto > 0 (evita denominador misto kg + R$).
 */
export function ratearFreteItensCPC16<T extends { vProd: number; pesoBruto?: number; vFrete?: number }>(
  itens: T[],
  freteTotal: number,
  criterio: 'valor' | 'peso' = 'valor'
): T[] {
  if (!itens || itens.length === 0 || freteTotal <= 0) {
    return itens;
  }

  const usarPeso = criterio === 'peso' && itens.every((it) => (it.pesoBruto ?? 0) > 0);
  const pesos = itens.map((it) => (usarPeso ? Math.max(0, it.pesoBruto ?? 0) : Math.max(0, it.vProd || 0)));
  const pesosEfetivos = pesos.some((p) => p > 0) ? pesos : itens.map(() => 1);
  const parcelas = ratearProporcionalRfb(pesosEfetivos, freteTotal);

  return itens.map((it, idx) => ({
    ...it,
    vFrete: parcelas[idx] ?? 0,
  }));
}

// Re-exportação de conveniência do motor de CMV Líquido e Custo Aterrissado PR 2026-2027
export {
  calcularCmvLiquidoPR,
  compararFornecedoresCustoAterrissadoPR,
  type EntradaCmvLiquidoPR,
  type ResultadoCmvLiquidoPR,
  type CotacaoFornecedorPR,
  type EntradaComparativoFornecedoresPR,
  type ResultadoComparativoFornecedoresPR,
} from './engine/precificacao-pr-2027';
