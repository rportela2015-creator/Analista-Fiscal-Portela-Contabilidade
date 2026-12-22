/**
 * Gerador TXT Pericial do Relatório De-Para Unificado.
 * 100% isomórfico.
 */

import type { RelatorioDeParaConsolidado } from './types/de-para-fiscal';

export interface OpcoesRelatorioDeParaTxt {
  rascunhoHardcoded?: boolean;
  titulo?: string;
  empresaNome?: string;
  empresaCnpj?: string;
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
  lines.push(titulo);
  lines.push(`Empresa / Destinatário do Documento: ${empresaNome} | CNPJ: ${empresaCnpj}`);
  const limparLinhaTxt = (v?: string | null) => String(v ?? '').replace(/\r?\n|\r/g, ' ').trim();
  const divCnpjTxt = relatorio.operacao?.divergenciaCnpjDestinatario;
  if (divCnpjTxt) {
    lines.push(
      `[ALERTA DE DIVERGÊNCIA DE CNPJ] Destinatário XML: ${limparLinhaTxt(divCnpjTxt.cnpjDestinatarioXml)}${divCnpjTxt.razaoSocialDestinatarioXml ? ` (${limparLinhaTxt(divCnpjTxt.razaoSocialDestinatarioXml)})` : ''} != Empresa Ativa no Seletor: ${limparLinhaTxt(divCnpjTxt.cnpjEmpresaAtiva)}${divCnpjTxt.razaoSocialEmpresaAtiva ? ` (${limparLinhaTxt(divCnpjTxt.razaoSocialEmpresaAtiva)})` : ''}. ${limparLinhaTxt(divCnpjTxt.mensagem)}`
    );
  }
  lines.push(
    `Trilha: ${relatorio.trilha} | Regime: ${relatorio.operacao.regimeTributario} | UF: ${relatorio.operacao.ufOrigem} -> ${relatorio.operacao.ufDestino} | Ano: ${relatorio.operacao.anoCalendario} (${relatorio.operacao.dataFatoGerador})`
  );
  if (relatorio.operacao.chaveNfe) {
    lines.push(`Chave NF-e: ${relatorio.operacao.chaveNfe}`);
  }
  lines.push(
    `Rastreabilidade Snapshot: rtcMode=${trace?.rtcMode || trace?.mode || 'snapshot'} | metaVersao=${trace?.metaVersao || 'N/A'} | updatedAt=${trace?.updatedAt || 'N/A'} | snapshotSha256=${trace?.snapshotSha256 || 'N/A'}`
  );
  lines.push(`Normas Vigentes: ${(trace?.normasVigentes || []).join(' | ')}`);
  lines.push('================================================================================\n');

  lines.push('[RESUMO DE KPIS]');
  lines.push(
    `Total: ${k.totalItens} | Conformes: ${k.conformes} | Bloqueantes: ${k.bloqueantes} | Alertas: ${k.alertas} | Pendência Cobertura PR: ${k.pendenciasCobertura} | % Conformidade: ${pctConf}%\n`
  );

  relatorio.itens.forEach((item, idx) => {
    lines.push(`--------------------------------------------------------------------------------`);
    lines.push(
      `ITEM #${idx + 1} [${item.severidade}] ${item.codigoProduto} - ${item.descricaoProduto}`
    );
    if (item.trilha === 'ENTRADA_XML' && item.ncmEscrituradoEntrada) {
      lines.push(
        `  NCM Escriturado Entrada XML (Imutável): ${item.ncmEscrituradoEntrada} -> Recomendado Saída: ${item.ncmRecomendado}`
      );
    }

    lines.push('  [COMPARATIVO DE -> PARA]');
    for (const c of item.camposComparativos) {
      lines.push(
        `    - ${c.campo}: ${c.valorAtual} -> ${c.valorRecomendado} [${c.divergente ? 'DIVERGENTE' : 'ALINHADO'}] (${c.justificativa})`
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
      `    - ST/MVA: ${a.stStatus} (MVA Orig: ${a.mvaOriginalPct.toFixed(2)}%${a.mvaAjustadaPct !== undefined ? ` / Efet: ${a.mvaAjustadaPct.toFixed(2)}%` : ''}) | DIFAL: ${a.difalAplicavel ? `Sim (${(a.difalAliquotaPct ?? 0).toFixed(2)}% · ${a.difalBaseCalculoTipo})` : 'Não'}`
    );
    lines.push(
      `    - Federal/SN: ${a.pisCofinsOuSimples.modalidade} CST ${a.pisCofinsOuSimples.cstPisCofins} (${a.pisCofinsOuSimples.aliqPisPct}% / ${a.pisCofinsOuSimples.aliqCofinsPct}%)`
    );
    lines.push(
      `    - IBS/CBS/IS (${a.anoCalendario}): ${cClassTxt} | CBS ${r.aliqCbsPct}% | IBS ${r.aliqIbsPct}% | Consulta SEFA/PR nº 48/2026: ${a.consultaSefaPr48_2026Aplicavel ? 'Sim' : 'Não'}`
    );

    lines.push('  [OCORRÊNCIAS]');
    if (!item.ocorrencias.length) {
      lines.push('    - Nenhuma desconformidade encontrada.');
    } else {
      for (const o of item.ocorrencias) {
        lines.push(`    - [${o.severidade}] ${o.codigo} - ${o.titulo}: ${o.detalhe}`);
        lines.push(`      Base Legal: ${o.baseLegal} | Impacto: ${o.impactoEstimado}`);
      }
    }

    lines.push('  [PLAYBOOK: COMO CHEGAR À CONFORMIDADE FISCAL]');
    for (const p of item.playbookConformidade) {
      lines.push(
        `    ${p.ordem}. [${p.responsavel}]${p.codigoAjusteEfd ? ` [${p.codigoAjusteEfd}]` : ''} ${p.acao}${p.observacao ? ` (${p.observacao})` : ''}`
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
