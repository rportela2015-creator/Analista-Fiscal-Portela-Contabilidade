/**
 * Gerador TXT Pericial do Relatório De-Para Unificado.
 * 100% isomórfico.
 */

import type { RelatorioDeParaConsolidado } from './types/de-para-fiscal';
import type { DemonstrativoIncidenciasNfe } from './types/demonstrativo-incidencias';
import { projetarEspelhoRelatorioConsolidado } from './fiscal/de-para/builder-de-para';
import { formatarSeloContextoTemporal } from './fiscal/contexto-temporal-regime';

export interface OpcoesRelatorioDeParaTxt {
  rascunhoHardcoded?: boolean;
  titulo?: string;
  empresaNome?: string;
  empresaCnpj?: string;
  demonstrativoIncidencias?: DemonstrativoIncidenciasNfe | null;
  criticasEntrada?: DemonstrativoIncidenciasNfe['criticasEntrada'] | null;
}

export function gerarTxtRelatorioDePara(
  relatorio: RelatorioDeParaConsolidado,
  opcoes: OpcoesRelatorioDeParaTxt = {}
): string {
  const isRascunho = Boolean(
    opcoes.rascunhoHardcoded || relatorio.rastreabilidadeSnapshot?.rascunhoNaoOficial
  );
  const titulo =
    opcoes.titulo || `RELATÓRIO DE-PARA UNIFICADO (${relatorio.trilha})`;
  const empresaNome =
    opcoes.empresaNome || relatorio.operacao?.empresaRazaoSocial || 'Não informada';
  const empresaCnpj =
    opcoes.empresaCnpj || relatorio.operacao?.empresaCnpj || 'N/A';

  const trace = relatorio.rastreabilidadeSnapshot;
  const espelhoConsolidado = projetarEspelhoRelatorioConsolidado(relatorio);
  const ctxTemp = espelhoConsolidado.contextoTemporal;
  const k = relatorio.resumoKpis;
  const pctConf =
    k.percentualConformidade ??
    (k.totalItens > 0 ? Math.round((k.conformes / k.totalItens) * 10000) / 100 : 0);

  const lines: string[] = [];
  lines.push('================================================================================');
  if (isRascunho) {
    lines.push('⛔ [AVISO] RASCUNHO NÃO OFICIAL (MODO HARDCODED — SNAPSHOT RFB AUSENTE)');
    lines.push('--------------------------------------------------------------------------------');
  }
  if (espelhoConsolidado.coerencia.bloqueiaExportacao) {
    lines.push(
      `⛔ [BLOQUEIO_COERENCIA_FISCAL] ${espelhoConsolidado.coerencia.violacoes.length} violação(ões): ${espelhoConsolidado.coerencia.violacoes.map((v) => `${v.codigo}`).join(', ')}`
    );
    lines.push('--------------------------------------------------------------------------------');
  }
  const limparLinhaTxt = (v?: string | null) => String(v ?? '').replace(/\r?\n|\r/g, ' ').trim();
  lines.push(limparLinhaTxt(titulo));
  lines.push(`Empresa / Destinatário do Documento: ${limparLinhaTxt(empresaNome)} | CNPJ: ${limparLinhaTxt(empresaCnpj)}`);
  lines.push(`Contexto Temporal: ${formatarSeloContextoTemporal(ctxTemp)}`);
  const divCnpjTxt = relatorio.operacao?.divergenciaCnpjDestinatario;
  if (divCnpjTxt) {
    lines.push(
      `[ALERTA DE DIVERGÊNCIA DE CNPJ] Destinatário XML: ${limparLinhaTxt(divCnpjTxt.cnpjDestinatarioXml)}${divCnpjTxt.razaoSocialDestinatarioXml ? ` (${limparLinhaTxt(divCnpjTxt.razaoSocialDestinatarioXml)})` : ''} != Empresa Ativa no Seletor: ${limparLinhaTxt(divCnpjTxt.cnpjEmpresaAtiva)}${divCnpjTxt.razaoSocialEmpresaAtiva ? ` (${limparLinhaTxt(divCnpjTxt.razaoSocialEmpresaAtiva)})` : ''}. ${limparLinhaTxt(divCnpjTxt.mensagem)}`
    );
  }
  lines.push(
    `Trilha: ${limparLinhaTxt(relatorio.trilha)} | Regime: ${limparLinhaTxt(relatorio.operacao.regimeTributario)} | UF: ${limparLinhaTxt(relatorio.operacao.ufOrigem)} -> ${limparLinhaTxt(relatorio.operacao.ufDestino)} | Ano: ${relatorio.operacao.anoCalendario} (${limparLinhaTxt(relatorio.operacao.dataFatoGerador)})`
  );
  if (relatorio.operacao.chaveNfe) {
    lines.push(`Chave NF-e: ${limparLinhaTxt(relatorio.operacao.chaveNfe)}`);
  }
  lines.push(
    `Rastreabilidade Snapshot: rtcMode=${limparLinhaTxt(trace?.rtcMode || trace?.mode || 'snapshot')} | metaVersao=${limparLinhaTxt(trace?.metaVersao || 'N/A')} | updatedAt=${limparLinhaTxt(trace?.updatedAt || 'N/A')} | snapshotSha256=${limparLinhaTxt(trace?.snapshotSha256 || 'N/A')}`
  );
  lines.push(`Normas Vigentes: ${(trace?.normasVigentes || []).map((n) => limparLinhaTxt(n)).join(' | ')}`);
  lines.push('================================================================================\n');

  lines.push('[RESUMO DE KPIS]');
  lines.push(
    `Total: ${k.totalItens} | Conformes: ${k.conformes} | Bloqueantes: ${k.bloqueantes} | Alertas: ${k.alertas} | Pendência Cobertura PR: ${k.pendenciasCobertura} | % Conformidade: ${pctConf}%\n`
  );

  const criticasTxtLista =
    opcoes.demonstrativoIncidencias?.criticasEntrada &&
    opcoes.demonstrativoIncidencias.criticasEntrada.length > 0
      ? opcoes.demonstrativoIncidencias.criticasEntrada
      : opcoes.criticasEntrada && opcoes.criticasEntrada.length > 0
      ? opcoes.criticasEntrada
      : [];
  if (criticasTxtLista.length > 0) {
    const qtdBloq = criticasTxtLista.filter((c) => c.severidade === 'BLOQUEANTE').length;
    const qtdAlerta = criticasTxtLista.filter((c) => c.severidade === 'ALERTA').length;
    const qtdInfo = criticasTxtLista.length - qtdBloq - qtdAlerta;
    lines.push('[CRÍTICAS DA NF-E DE ENTRADA & IMPACTO EM CRÉDITOS]');
    lines.push(
      `Total: ${criticasTxtLista.length} | Bloqueantes: ${qtdBloq} | Alertas: ${qtdAlerta} | Informativas: ${qtdInfo}`
    );
    for (const c of criticasTxtLista) {
      const escopoRef =
        c.nItem !== undefined && c.nItem !== null
          ? `${limparLinhaTxt(c.escopo)} #${limparLinhaTxt(String(c.nItem))}`
          : limparLinhaTxt(c.escopo);
      lines.push(
        `  - [${limparLinhaTxt(c.severidade)}] (${escopoRef}) ${limparLinhaTxt(c.codigo)} - ${limparLinhaTxt(c.titulo)}`
      );
      lines.push(`    Descrição: ${limparLinhaTxt(c.descricao)}`);
      lines.push(
        `    Impacto: ${limparLinhaTxt(c.impactoCreditosOuDecisao)} | Ação: ${limparLinhaTxt(c.acaoRecomendada)}`
      );
      lines.push(`    Base Legal: ${limparLinhaTxt(c.baseLegal)}`);
    }
    lines.push('');
  }

  const demoItens = opcoes.demonstrativoIncidencias?.itens || [];
  const demoByCod = new Map(demoItens.map((d) => [String(d.cProd), d]));

  relatorio.itens.forEach((item, idx) => {
    const espItem = espelhoConsolidado.itens[idx];
    const itDemo = demoByCod.get(String(item.codigoProduto)) || demoItens[idx];
    lines.push(`--------------------------------------------------------------------------------`);
    lines.push(
      `ITEM #${idx + 1} [${limparLinhaTxt(espItem?.severidade || item.severidade)}] ${limparLinhaTxt(espItem?.codigoProduto || item.codigoProduto)} - ${limparLinhaTxt(espItem?.xProd || item.descricaoProduto)}`
    );
    if (espItem && (espItem.cmvTotal !== undefined || espItem.creditosRecuperaveisTotal !== undefined)) {
      lines.push(
        `  [ESPELHO CPC 16] CMV Total: R$ ${Number(espItem.cmvTotal ?? 0).toFixed(2).replace('.', ',')} | CMV Unit.: R$ ${Number(espItem.cmvUnitario ?? 0).toFixed(2).replace('.', ',')} | Créditos Recup.: R$ ${Number(espItem.creditosRecuperaveisTotal ?? 0).toFixed(2).replace('.', ',')}`
      );
    }
    if (item.trilha === 'ENTRADA_XML' && item.ncmEscrituradoEntrada) {
      lines.push(
        `  NCM Escriturado Entrada XML (Imutável): ${limparLinhaTxt(item.ncmEscrituradoEntrada)} -> Recomendado Saída: ${limparLinhaTxt(item.ncmRecomendado)}`
      );
    }

    lines.push('  [COMPARATIVO DE -> PARA]');
    for (const c of item.camposComparativos) {
      lines.push(
        `    - ${limparLinhaTxt(c.campo)}: ${limparLinhaTxt(c.valorAtual)} -> ${limparLinhaTxt(c.valorRecomendado)} [${c.divergente ? 'DIVERGENTE' : 'ALINHADO'}] (${limparLinhaTxt(c.justificativa)})`
      );
    }

    const a = item.aliquotasVigentes;
    const r = a.reformaTributaria;
    const cClassTxt = r.cClassTrib
      ? `${r.cClassTrib} (CST ${r.cstIbsCbs || '-'})`
      : r.requerConferenciaAnexoIX
      ? 'ANEXO_IX_PENDENTE'
      : 'A_CONFIRMAR';
    lines.push('  [ALÍQUOTAS VIGENTES]');
    lines.push(
      `    - ICMS Base PR: ${a.icmsInternoBasePrPct.toFixed(2)}% | FECOP Anexo XII: ${a.fecopPct.toFixed(2)}%${a.marcacaoFecopErp ? ` (${a.marcacaoFecopErp})` : ''} | Total PR: ${a.icmsTotalPrPct.toFixed(2)}%${a.icmsInterestadualEsperadoPct !== undefined ? ` | Interestadual Esperada: ${a.icmsInterestadualEsperadoPct.toFixed(2)}%` : ''}`
    );
    lines.push(
      `    - ST/MVA: ${limparLinhaTxt(a.stStatus)} (MVA Orig: ${a.mvaOriginalPct.toFixed(2)}%${a.mvaAjustadaPct !== undefined ? ` / Efet: ${a.mvaAjustadaPct.toFixed(2)}%` : ''}) | DIFAL: ${a.difalAplicavel ? `Sim (${(a.difalAliquotaPct ?? 0).toFixed(2)}% · ${limparLinhaTxt(a.difalBaseCalculoTipo)})` : 'Não'}`
    );
    lines.push(
      `    - Federal/SN: ${limparLinhaTxt(a.pisCofinsOuSimples.modalidade)} CST ${limparLinhaTxt(a.pisCofinsOuSimples.cstPisCofins)} (${a.pisCofinsOuSimples.aliqPisPct}% / ${a.pisCofinsOuSimples.aliqCofinsPct}%)`
    );
    lines.push(
      `    - IBS/CBS/IS (${a.anoCalendario}): ${limparLinhaTxt(cClassTxt)} | CBS ${r.aliqCbsPct}% | IBS ${r.aliqIbsPct}% | Consulta SEFA/PR nº 48/2026: ${a.consultaSefaPr48_2026Aplicavel ? 'Sim' : 'Não'}`
    );

    if (itDemo && itDemo.parametrizacaoSaidaErp) {
      const erp = itDemo.parametrizacaoSaidaErp;
      const ref = erp.reformaSaida || ({} as any);
      const deb = itDemo.debitosEntrada || ({} as any);
      const cmvNum = Number(erp.cmvUnitarioCpc16 ?? 0);
      const compNum = Number(deb.valorComplementoStEntrada ?? 0);
      lines.push('  [SAÍDA ERP — OPERAÇÕES FUTURAS (NÃO ALTERA XML DE ENTRADA)]');
      lines.push(
        `    - NCM Entrada (Imutável): ${limparLinhaTxt(itDemo.ncmEntradaXml)} | NCM Saída: ${limparLinhaTxt(erp.ncmSaida)} | CEST Saída: ${limparLinhaTxt(erp.cestSaida || '-')}`
      );
      lines.push(
        `    - CFOP Int PR: ${limparLinhaTxt(erp.cfopSaidaInternaPr)} | Inter B2B/B2C: ${limparLinhaTxt(erp.cfopSaidaInterestadualB2B)} / ${limparLinhaTxt(erp.cfopSaidaInterestadualB2C)} | CST/CSOSN B2C/B2B: ${limparLinhaTxt(erp.cstCsosnSaidaInternaB2C)} / ${limparLinhaTxt(erp.cstCsosnSaidaInternaB2B)}`
      );
      lines.push(
        `    - cBenef PR/B2B: ${limparLinhaTxt(erp.cBenefSaidaPr || '-')} / ${limparLinhaTxt(erp.cBenefSaidaB2B || '-')} | PIS/COFINS: ${limparLinhaTxt(erp.cstPisCofinsSaida)} | IPI: ${limparLinhaTxt(erp.cstIpiSaida)} | CMV Unit: R$ ${cmvNum.toFixed(2).replace('.', ',')}`
      );
      lines.push(
        `    - IBS/CBS Saída: ${limparLinhaTxt(ref.cstIbsCbsSaida)} / ${limparLinhaTxt(ref.cClassTribSaida)} (IBS ${ref.aliqIbsSaidaPct ?? 0}% / CBS ${ref.aliqCbsSaidaPct ?? 0}%) | PGDAS-D: ${limparLinhaTxt(erp.segregacaoPgdasD)}`
      );
      if (erp.alertaAdrcStInterestadual) {
        lines.push(`    - Alerta ADRC-ST: ${limparLinhaTxt(erp.alertaAdrcStInterestadual)}`);
      }
      if (compNum > 0 || deb.formaRecolhimento) {
        lines.push(
          `    - Entrada PR: Compl. ST R$ ${compNum.toFixed(2).replace('.', ',')}${deb.formaRecolhimento ? ` | Forma: ${limparLinhaTxt(deb.formaRecolhimento.guia)} (${limparLinhaTxt(deb.formaRecolhimento.statusCodigoReceita)})` : ''}`
        );
      }
    }

    lines.push('  [OCORRÊNCIAS]');
    if (!item.ocorrencias.length) {
      lines.push('    - Nenhuma desconformidade encontrada.');
    } else {
      for (const o of item.ocorrencias) {
        lines.push(`    - [${limparLinhaTxt(o.severidade)}] ${limparLinhaTxt(o.codigo)} - ${limparLinhaTxt(o.titulo)}: ${limparLinhaTxt(o.detalhe)}`);
        lines.push(`      Base Legal: ${limparLinhaTxt(o.baseLegal)} | Impacto: ${limparLinhaTxt(o.impactoEstimado)}`);
      }
    }

    lines.push('  [PLAYBOOK: COMO CHEGAR À CONFORMIDADE FISCAL]');
    for (const p of item.playbookConformidade) {
      lines.push(
        `    ${p.ordem}. [${limparLinhaTxt(p.responsavel)}]${p.codigoAjusteEfd ? ` [${limparLinhaTxt(p.codigoAjusteEfd)}]` : ''} ${limparLinhaTxt(p.acao)}${p.observacao ? ` (${limparLinhaTxt(p.observacao)})` : ''}`
      );
    }
    lines.push('');
  });

  if (isRascunho) {
    lines.push('⛔ RASCUNHO NÃO OFICIAL (MODO HARDCODED) — Não utilizar como laudo fiscal definitivo.');
  }
  lines.push('================================================================================');

  return lines.join('\n');
}
