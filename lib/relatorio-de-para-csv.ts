/**
 * Geradores CSV do Relatório De-Para Unificado:
 *  - gerarCsvDeParaAuditoria: visão completa DE x PARA + alíquotas + ocorrências + plano de conformidade
 *  - gerarCsvCargaErpDePara: layout operacional limpo para importação em ERP
 *
 * UTF-8 BOM (\uFEFF), delimitador `;`, quebra CRLF (\r\n) e proteção contra CSV Formula Injection.
 * 100% isomórfico.
 */

import type {
  CampoComparativoDePara,
  EspelhoProjecaoRelatorioConsolidado,
  RelatorioDeParaConsolidado,
  ResultadoGuardaCoerenciaRelatorio,
} from './types/de-para-fiscal';
import type { ContextoTemporalRegimeFiscal } from './fiscal/contexto-temporal-regime';
import {
  avaliarGuardasCoerenciaRelatorio,
  ErroBloqueioCoerenciaFiscal,
  projetarEspelhoItemRelatorio,
  projetarEspelhoRelatorioConsolidado,
} from './fiscal/de-para/builder-de-para';

const PREFIXO_FORMULA = /^\s*[=+\-@\t\r|]/;

export function sanitizarCelulaCsv(val: unknown, isNumerico = false): string {
  let texto = String(val ?? '').replace(/\r?\n|\r/g, ' ');
  if (!isNumerico && PREFIXO_FORMULA.test(texto)) {
    texto = `'${texto}`;
  }
  if (texto.includes(';') || texto.includes('"') || texto.includes('\n') || texto.includes('\r')) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

function getComp(campos: CampoComparativoDePara[], nome: string): { de: string; para: string } {
  const f = campos.find((c) => c.campo === nome);
  return {
    de: f?.valorAtual || '—',
    para: f?.valorRecomendado || '—',
  };
}

function resolverCClassTribParaExport(relatorioItem: RelatorioDeParaConsolidado['itens'][number]): string {
  const ref = relatorioItem.aliquotasVigentes.reformaTributaria;
  if (ref.cClassTrib) return ref.cClassTrib;
  return ref.requerConferenciaAnexoIX ? 'ANEXO_IX_PENDENTE' : 'A_CONFIRMAR';
}

function resolverCstIbsCbsParaExport(relatorioItem: RelatorioDeParaConsolidado['itens'][number]): string {
  const ref = relatorioItem.aliquotasVigentes.reformaTributaria;
  if (ref.cstIbsCbs) return ref.cstIbsCbs;
  return ref.enquadramentoPendente ? 'A_CONFIRMAR' : '';
}

export function gerarCsvDeParaAuditoria(relatorio: RelatorioDeParaConsolidado): string {
  const cabecalho = [
    'CODIGO',
    'DESCRICAO',
    'TRILHA',
    'SEVERIDADE',
    'NCM_DE',
    'NCM_PARA',
    'CEST_DE',
    'CEST_PARA',
    'CFOP_DE',
    'CFOP_PARA',
    'CST_CSOSN_DE',
    'CST_CSOSN_PARA',
    'CBENEF_DE',
    'CBENEF_PARA',
    'CST_IBS_CBS_PARA',
    'CCLASSTRIB_PARA',
    'ALIQ_ICMS_PR_BASE',
    'FECOP_PCT',
    'MARCACAO_FECOP',
    'ST_MVA_STATUS',
    'DIFAL_STATUS',
    'ALIQ_IBS_CBS_VIGENTE',
    'CONSULTA_SEFA_PR_48_2026',
    'CODIGOS_OCORRENCIAS',
    'PLANO_CONFORMIDADE',
  ].join(';');

  const linhas = relatorio.itens.map((it) => {
    const ncm = getComp(it.camposComparativos, 'NCM');
    const cest = getComp(it.camposComparativos, 'CEST');
    const cfop = getComp(it.camposComparativos, 'CFOP');
    const cst = getComp(it.camposComparativos, 'CST/CSOSN');
    const cb = getComp(it.camposComparativos, 'cBenef');
    const esp = projetarEspelhoItemRelatorio(it, {
      ufOrigem: relatorio.operacao?.ufOrigem,
      ufDestino: relatorio.operacao?.ufDestino,
    });
    const a = it.aliquotasVigentes;
    const r = a.reformaTributaria;

    const stStatus = `${a.stStatus} (MVA ${a.mvaOriginalPct}%${a.mvaAjustadaPct !== undefined ? `/Efet ${a.mvaAjustadaPct}%` : ''})`;
    const difalStatus = a.difalAplicavel
      ? `APLICAVEL (${a.difalAliquotaPct ?? 0}% ${a.difalBaseCalculoTipo || ''})`
      : 'NAO_APLICAVEL';
    const aliqIbsCbs = `CBS ${esp.aliqCbsPct}% / IBS ${esp.aliqIbsPct}%${esp.sujeitoIs ? ` / IS ${esp.aliqIsPct}%` : ''}`;
    const codigosOc = it.ocorrencias.map((o) => o.codigo).join(' | ') || 'SEM_OCORRENCIAS';
    const plano = it.playbookConformidade
      .map(
        (p) =>
          `${p.ordem}. [${p.responsavel}]${p.codigoAjusteEfd ? ` (${p.codigoAjusteEfd})` : ''} ${p.acao}`
      )
      .join(' | ');

    return [
      sanitizarCelulaCsv(esp.codigoProduto),
      sanitizarCelulaCsv(esp.xProd),
      sanitizarCelulaCsv(esp.trilha),
      sanitizarCelulaCsv(esp.severidade),
      sanitizarCelulaCsv(it.trilha === 'ENTRADA_XML' && it.ncmEscrituradoEntrada ? it.ncmEscrituradoEntrada : ncm.de),
      sanitizarCelulaCsv(esp.ncm || ncm.para),
      sanitizarCelulaCsv(cest.de),
      sanitizarCelulaCsv(esp.cest || cest.para),
      sanitizarCelulaCsv(cfop.de),
      sanitizarCelulaCsv(esp.cfop || cfop.para),
      sanitizarCelulaCsv(cst.de),
      sanitizarCelulaCsv(esp.cstOuCsosn || cst.para),
      sanitizarCelulaCsv(cb.de),
      sanitizarCelulaCsv(esp.cBenef || cb.para),
      sanitizarCelulaCsv(esp.cstIbsCbs || resolverCstIbsCbsParaExport(it)),
      sanitizarCelulaCsv(esp.cClassTrib || resolverCClassTribParaExport(it)),
      sanitizarCelulaCsv(esp.aliqIcmsBasePrPct),
      sanitizarCelulaCsv(esp.fecopPrPct),
      sanitizarCelulaCsv(esp.marcacaoFecopErp || ''),
      sanitizarCelulaCsv(stStatus),
      sanitizarCelulaCsv(difalStatus),
      sanitizarCelulaCsv(aliqIbsCbs),
      sanitizarCelulaCsv(a.consultaSefaPr48_2026Aplicavel ? 'SIM' : 'NAO'),
      sanitizarCelulaCsv(codigosOc),
      sanitizarCelulaCsv(plano),
    ].join(';');
  });

  return '\uFEFF' + [cabecalho, ...linhas].join('\r\n');
}

export interface OpcoesCsvCargaErpDePara {
  apenasHomologados?: boolean;
  motivoSemItens?: string;
  bloquearIncoerencia?: boolean;
}

export function gerarCsvCargaErpDePara(
  relatorio: RelatorioDeParaConsolidado,
  opcoes?: OpcoesCsvCargaErpDePara
): string {
  const coerencia = avaliarGuardasCoerenciaRelatorio(relatorio);
  if (opcoes?.bloquearIncoerencia && coerencia.bloqueiaExportacao) {
    throw new ErroBloqueioCoerenciaFiscal(coerencia);
  }

  const cabecalho = [
    'CODIGO',
    'DESCRICAO',
    'NCM_PARA',
    'CEST_PARA',
    'CFOP_PARA',
    'CST_CSOSN_PARA',
    'CBENEF_PARA',
    'ALIQ_ICMS_PR_BASE',
    'FECOP_PCT',
    'MARCACAO_FECOP',
    'MVA_ORIGINAL_PCT',
    'MVA_AJUSTADA_PCT',
    'CST_PIS_COFINS',
    'ALIQ_PIS_PCT',
    'ALIQ_COFINS_PCT',
    'CST_IBS_CBS_PARA',
    'CCLASSTRIB_PARA',
    'ALIQ_CBS_PCT',
    'ALIQ_IBS_PCT',
    'SEVERIDADE',
    'STATUS_CARGA',
  ].join(';');

  const itensBase = Array.isArray(relatorio?.itens) ? relatorio.itens : [];
  const projetados = itensBase.map((it) => ({
    it,
    esp: projetarEspelhoItemRelatorio(it, {
      ufOrigem: relatorio.operacao?.ufOrigem,
      ufDestino: relatorio.operacao?.ufDestino,
    }),
  }));
  const itensParaCarga = opcoes?.apenasHomologados
    ? projetados.filter(({ it, esp }) => it.severidade === 'CONFORME' && esp.coerente)
    : projetados;

  const linhas =
    itensParaCarga.length > 0
      ? itensParaCarga.map(({ it, esp }) => {
          const cest = getComp(it.camposComparativos, 'CEST');
          const cfop = getComp(it.camposComparativos, 'CFOP');
          const cst = getComp(it.camposComparativos, 'CST/CSOSN');
          const cb = getComp(it.camposComparativos, 'cBenef');
          const a = it.aliquotasVigentes;
          const statusCarga = !esp.coerente
            ? 'BLOQUEADO_COERENCIA'
            : it.severidade === 'CONFORME'
              ? 'HOMOLOGADO'
              : 'PENDENTE_REVISAO';

          return [
            sanitizarCelulaCsv(esp.codigoProduto),
            sanitizarCelulaCsv(esp.xProd),
            sanitizarCelulaCsv(esp.ncm),
            sanitizarCelulaCsv(esp.cest || (cest.para === '—' ? '' : cest.para)),
            sanitizarCelulaCsv(esp.cfop || (cfop.para === '—' ? '' : cfop.para)),
            sanitizarCelulaCsv(esp.cstOuCsosn || (cst.para === '—' ? '' : cst.para)),
            sanitizarCelulaCsv(esp.cBenef || (cb.para === '—' ? 'SEM_CBENEF' : cb.para)),
            sanitizarCelulaCsv(esp.aliqIcmsBasePrPct),
            sanitizarCelulaCsv(esp.fecopPrPct),
            sanitizarCelulaCsv(esp.marcacaoFecopErp || ''),
            sanitizarCelulaCsv(a.mvaOriginalPct),
            sanitizarCelulaCsv(a.mvaAjustadaPct ?? 0),
            sanitizarCelulaCsv(esp.cstPisCofins || a.pisCofinsOuSimples.cstPisCofins),
            sanitizarCelulaCsv(a.pisCofinsOuSimples.aliqPisPct),
            sanitizarCelulaCsv(a.pisCofinsOuSimples.aliqCofinsPct),
            sanitizarCelulaCsv(esp.cstIbsCbs || resolverCstIbsCbsParaExport(it)),
            sanitizarCelulaCsv(esp.cClassTrib || resolverCClassTribParaExport(it)),
            sanitizarCelulaCsv(esp.aliqCbsPct),
            sanitizarCelulaCsv(esp.aliqIbsPct),
            sanitizarCelulaCsv(esp.severidade),
            sanitizarCelulaCsv(statusCarga),
          ].join(';');
        })
      : [
          [
            sanitizarCelulaCsv('—'),
            sanitizarCelulaCsv(
              opcoes?.motivoSemItens ||
                (itensBase.length > 0
                  ? `Nenhum dos ${itensBase.length} item(ns) homologado para carga imediata no ERP.`
                  : 'Nenhum item homologado disponível para carga imediata no ERP.')
            ),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(''),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv(0),
            sanitizarCelulaCsv('SEM_ITENS'),
            sanitizarCelulaCsv('SEM_ITENS_HOMOLOGADOS_PARA_CARGA'),
          ].join(';'),
        ];

  return '\uFEFF' + [cabecalho, ...linhas].join('\r\n');
}

export interface RelatorioDeParaJsonCanonica {
  versaoContrato: string;
  geradoEm: string;
  trilha: RelatorioDeParaConsolidado['trilha'];
  contextoTemporal: ContextoTemporalRegimeFiscal;
  coerencia: ResultadoGuardaCoerenciaRelatorio;
  resumoKpis: RelatorioDeParaConsolidado['resumoKpis'];
  rastreabilidadeSnapshot: RelatorioDeParaConsolidado['rastreabilidadeSnapshot'];
  espelhoRelatorio: EspelhoProjecaoRelatorioConsolidado;
  itens: RelatorioDeParaConsolidado['itens'];
}

/**
 * Serializa o relatório canônico JSON consumindo a fonte única `projetarEspelhoRelatorioConsolidado`.
 */
export function gerarJsonRelatorioDePara(
  relatorio: RelatorioDeParaConsolidado
): RelatorioDeParaJsonCanonica {
  const espelhoRelatorio = projetarEspelhoRelatorioConsolidado(relatorio);
  return {
    versaoContrato: relatorio.versaoContrato || '1.0.0',
    geradoEm: relatorio.geradoEm || new Date().toISOString(),
    trilha: relatorio.trilha,
    contextoTemporal: espelhoRelatorio.contextoTemporal,
    coerencia: espelhoRelatorio.coerencia,
    resumoKpis: relatorio.resumoKpis,
    rastreabilidadeSnapshot: relatorio.rastreabilidadeSnapshot,
    espelhoRelatorio,
    itens: relatorio.itens,
  };
}
