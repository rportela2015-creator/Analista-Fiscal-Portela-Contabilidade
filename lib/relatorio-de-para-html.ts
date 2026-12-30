/**
 * Gerador HTML5 Autônomo do Relatório De-Para Unificado (Tela + Impressão/PDF A4 Paisagem).
 * 100% isomórfico; TODAS as interpolações dinâmicas passam obrigatoriamente por `esc()`.
 */

import { esc } from './html';
import {
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from './relatorio-header';
import { projetarEspelhoRelatorioConsolidado } from './fiscal/de-para/builder-de-para';
import type {
  ItemDeParaFiscal,
  RelatorioDeParaConsolidado,
  SeveridadeDePara,
} from './types/de-para-fiscal';
import type {
  DemonstrativoIncidenciasNfe,
  ItemDemonstrativoIncidencia,
} from './types/demonstrativo-incidencias';

export interface OpcoesRelatorioDeParaHtml {
  rascunhoHardcoded?: boolean;
  titulo?: string;
  empresaNome?: string;
  empresaCnpj?: string;
  demonstrativoIncidencias?: DemonstrativoIncidenciasNfe | null;
}

const BADGE_SEVERIDADE: Record<SeveridadeDePara, { cls: string; rotulo: string }> = {
  BLOQUEANTE: { cls: 'sev-bloq', rotulo: 'BLOQUEANTE' },
  ALERTA: { cls: 'sev-alerta', rotulo: 'ALERTA' },
  PENDENCIA_COBERTURA: { cls: 'sev-cob', rotulo: 'PENDÊNCIA COBERTURA PR' },
  CONFORME: { cls: 'sev-ok', rotulo: 'CONFORME' },
};

function fmtMoedaOuPct(val: number): string {
  return `${Number(val || 0).toFixed(2).replace('.', ',')}%`;
}

function renderTabelaDeParaItem(item: ItemDeParaFiscal): string {
  const linhas = item.camposComparativos
    .map((c) => {
      const rowCls = c.divergente ? 'row-div' : 'row-ok';
      const badge = c.divergente
        ? '<span class="pill pill-div">DIVERGENTE</span>'
        : '<span class="pill pill-ok">ALINHADO</span>';
      return `
        <tr class="${rowCls}">
          <td><strong>${esc(c.campo)}</strong></td>
          <td class="mono">${esc(c.valorAtual)}</td>
          <td class="mono"><strong>${esc(c.valorRecomendado)}</strong></td>
          <td>${badge}</td>
          <td>${esc(c.justificativa)}</td>
        </tr>`;
    })
    .join('');

  return `
    <table class="tbl-depara">
      <thead>
        <tr>
          <th>Campo Fiscal</th>
          <th>DE (Atual / Escriturado)</th>
          <th>PARA (Recomendado Vigente)</th>
          <th>Status</th>
          <th>Justificativa Técnica</th>
        </tr>
      </thead>
      <tbody>${linhas}</tbody>
    </table>`;
}

function renderBlocoAliquotas(item: ItemDeParaFiscal): string {
  const a = item.aliquotasVigentes;
  const r = a.reformaTributaria;
  const cClassExibicao = r.cClassTrib
    ? `${r.cClassTrib} (CST ${r.cstIbsCbs || '—'})`
    : r.requerConferenciaAnexoIX
    ? 'ANEXO_IX_PENDENTE'
    : 'A_CONFIRMAR';

  const stTxt =
    a.stStatus === 'EXCLUIDO_ST_PR'
      ? `Excluído ST (${a.decretoExclusaoSt || 'Dec. PR'})${a.stRetidaIndevidamente ? ' · ST RETIDA INDEVIDAMENTE (risco bitributação)' : ''}`
      : a.stStatus === 'SUJEITO_ST'
      ? `Sujeito ST · MVA Orig ${fmtMoedaOuPct(a.mvaOriginalPct)}${a.mvaAjustadaPct !== undefined ? ` / Efet. ${fmtMoedaOuPct(a.mvaAjustadaPct)}` : ''}${a.protocoloRevogado ? ` · ${a.protocoloRevogado}` : ''}`
      : a.stStatus === 'PENDENTE_CONFERENCIA_ANEXO_IX'
      ? `PENDENTE_CONFERENCIA_ANEXO_IX${a.valorRiscoStEstimado !== undefined ? ` · Risco estimado R$ ${a.valorRiscoStEstimado.toFixed(2).replace('.', ',')}` : ''}${a.segmentosConflitantes?.length ? ` · Seg.: ${a.segmentosConflitantes.join(', ')}` : ''}`
      : a.stStatus === 'MONOFASICO_AD_REM'
      ? 'Monofásico Ad Rem'
      : a.stStatus === 'NAO_LISTADO_TABELA_PARCIAL'
      ? 'Não listado na amostra MVA-ST PR (conferir Anexo IX)'
      : a.cestDivergente
      ? 'CEST divergente do Anexo IX/PR (conferir item)'
      : 'Não aplicável';

  return `
    <div class="aliq-box">
      <div class="aliq-title">Quadro Consolidado de Alíquotas Vigentes (Competência ${esc(String(a.anoCalendario))})</div>
      <div class="aliq-grid">
        <div>
          <span class="lbl">ICMS Interno Base PR</span>
          <strong class="mono">${esc(fmtMoedaOuPct(a.icmsInternoBasePrPct))}</strong>
        </div>
        <div>
          <span class="lbl">FECOP Anexo XII (Separado)</span>
          <strong class="mono">${esc(fmtMoedaOuPct(a.fecopPct))}${a.marcacaoFecopErp ? ` · <code>${esc(a.marcacaoFecopErp)}</code>` : ''}</strong>
        </div>
        <div>
          <span class="lbl">ICMS Total PR / Interestadual</span>
          <strong class="mono">${esc(fmtMoedaOuPct(a.icmsTotalPrPct))}${a.icmsInterestadualEsperadoPct !== undefined ? ` · Inter ${esc(fmtMoedaOuPct(a.icmsInterestadualEsperadoPct))}` : ''}</strong>
        </div>
        <div>
          <span class="lbl">ICMS-ST / MVA</span>
          <strong>${esc(stTxt)}</strong>
        </div>
        <div>
          <span class="lbl">DIFAL</span>
          <strong>${a.difalAplicavel ? `Aplicável (${esc(fmtMoedaOuPct(a.difalAliquotaPct ?? 0))} · ${esc(a.difalBaseCalculoTipo || 'base_dupla')})` : 'Não aplicável'}</strong>
        </div>
        <div>
          <span class="lbl">Federal / Simples</span>
          <strong>${esc(a.pisCofinsOuSimples.modalidade)} · CST ${esc(a.pisCofinsOuSimples.cstPisCofins)} (${esc(fmtMoedaOuPct(a.pisCofinsOuSimples.aliqPisPct))} / ${esc(fmtMoedaOuPct(a.pisCofinsOuSimples.aliqCofinsPct))})</strong>
        </div>
        <div>
          <span class="lbl">IBS / CBS / IS (${esc(String(a.anoCalendario))})</span>
          <strong class="mono">${esc(cClassExibicao)} · CBS ${esc(fmtMoedaOuPct(r.aliqCbsPct))} · IBS ${esc(fmtMoedaOuPct(r.aliqIbsPct))}${r.sujeitoIs ? ` · IS ${esc(fmtMoedaOuPct(r.aliqIsPct))}` : ''}</strong>
        </div>
        <div>
          <span class="lbl">Consulta SEFA/PR nº 48/2026</span>
          <strong>${a.consultaSefaPr48_2026Aplicavel ? 'Sim (IBS/CBS inclusos na BC do ICMS/PR)' : 'Não (Excluído — CBS/IBS fora da BC do ICMS/PR)'}</strong>
        </div>
      </div>
    </div>`;
}

function renderOcorrenciasItem(item: ItemDeParaFiscal): string {
  if (!item.ocorrencias.length) {
    return '<div class="ok-note">Nenhuma desconformidade fiscal identificada; cobertura e parametrização validadas.</div>';
  }
  const lis = item.ocorrencias
    .map((o) => {
      const b = BADGE_SEVERIDADE[o.severidade] || BADGE_SEVERIDADE.ALERTA;
      return `
        <li>
          <span class="sev-badge ${esc(b.cls)}">${esc(b.rotulo)}</span>
          <strong>[${esc(o.codigo)}] ${esc(o.titulo)}:</strong> ${esc(o.detalhe)}
          <div class="oc-meta"><strong>Base Legal:</strong> ${esc(o.baseLegal)} &middot; <strong>Impacto:</strong> ${esc(o.impactoEstimado)}</div>
        </li>`;
    })
    .join('');
  return `<ul class="oc-list">${lis}</ul>`;
}

function renderPlaybookItem(item: ItemDeParaFiscal): string {
  const steps = item.playbookConformidade
    .map(
      (p) => `
      <li>
        <span class="step-num">${esc(String(p.ordem))}</span>
        <span class="step-resp">[${esc(p.responsavel)}]</span>
        ${p.codigoAjusteEfd ? `<code class="efd-code">${esc(p.codigoAjusteEfd)}</code> ` : ''}
        <span>${esc(p.acao)}</span>
        ${p.observacao ? `<div class="step-obs">${esc(p.observacao)}</div>` : ''}
      </li>`
    )
    .join('');

  return `
    <div class="playbook-box">
      <div class="playbook-title">Playbook: Como Chegar à Conformidade Fiscal (${esc(item.trilha)})</div>
      <ol class="playbook-list">${steps}</ol>
    </div>`;
}

function renderBlocoSaidaErpDemo(itDemo: ItemDemonstrativoIncidencia): string {
  const erp = itDemo?.parametrizacaoSaidaErp;
  if (!erp) return '';
  const ref = erp.reformaSaida || ({} as any);
  const deb = itDemo?.debitosEntrada || ({} as any);
  const compVal = Number(deb.valorComplementoStEntrada ?? 0);
  const cmvVal = Number(erp.cmvUnitarioCpc16 ?? 0);
  const compTxt =
    compVal > 0
      ? `<div class="oc-meta" style="color:#9a3412; font-weight:700;">Complemento ST devido (retenção a menor): R$ ${esc(compVal.toFixed(2).replace('.', ','))}${deb.formaRecolhimento ? ` · Guia ${esc(deb.formaRecolhimento.guia)} (${esc(deb.formaRecolhimento.statusCodigoReceita)})` : ''}</div>`
      : deb.formaRecolhimento
      ? `<div class="oc-meta">Forma de Recolhimento: <strong>${esc(deb.formaRecolhimento.guia)}</strong> (${esc(deb.formaRecolhimento.statusCodigoReceita)}) · ${esc(deb.formaRecolhimento.declaracao)}</div>`
      : '';
  return `
    <div class="aliq-box" style="background:#eff6ff; border-color:#93c5fd;">
      <div class="aliq-title" style="color:#1e3a8a;">Projeção de Saída ERP (Operações Futuras — Não altera o XML de Entrada)</div>
      <div class="aliq-grid">
        <div><span class="lbl">NCM Entrada (Imutável) / Saída</span><strong class="mono">${esc(itDemo.ncmEntradaXml)} &rarr; ${esc(erp.ncmSaida)}</strong></div>
        <div><span class="lbl">CEST Saída ERP</span><strong class="mono">${esc(erp.cestSaida || '—')}</strong></div>
        <div><span class="lbl">CFOP Interna / Inter B2B / B2C</span><strong class="mono">${esc(erp.cfopSaidaInternaPr)} / ${esc(erp.cfopSaidaInterestadualB2B)} / ${esc(erp.cfopSaidaInterestadualB2C)}</strong></div>
        <div><span class="lbl">CST/CSOSN B2C / B2B</span><strong class="mono">${esc(erp.cstCsosnSaidaInternaB2C)} / ${esc(erp.cstCsosnSaidaInternaB2B)}</strong></div>
        <div><span class="lbl">cBenef PR / B2B</span><strong class="mono">${esc(erp.cBenefSaidaPr || '—')} / ${esc(erp.cBenefSaidaB2B || '—')}</strong></div>
        <div><span class="lbl">PIS/COFINS · IPI</span><strong class="mono">${esc(erp.cstPisCofinsSaida)} · ${esc(erp.cstIpiSaida)}</strong></div>
        <div><span class="lbl">IBS/CBS (${esc(ref.cClassTribSaida)})</span><strong class="mono">${esc(ref.cstIbsCbsSaida)} · IBS ${esc(fmtMoedaOuPct(ref.aliqIbsSaidaPct))} · CBS ${esc(fmtMoedaOuPct(ref.aliqCbsSaidaPct))}</strong></div>
        <div><span class="lbl">CMV Unitário CPC 16</span><strong class="mono">R$ ${esc(cmvVal.toFixed(2).replace('.', ','))}</strong></div>
      </div>
      <div class="oc-meta" style="margin-top:6px;"><strong>Segregação PGDAS-D:</strong> ${esc(erp.segregacaoPgdasD)}</div>
      ${erp.alertaAdrcStInterestadual ? `<div class="oc-meta" style="color:#92400e; font-weight:700;">${esc(erp.alertaAdrcStInterestadual)}</div>` : ''}
      ${compTxt}
    </div>`;
}

export function gerarHtmlRelatorioDePara(
  relatorio: RelatorioDeParaConsolidado,
  opcoes: OpcoesRelatorioDeParaHtml = {}
): string {
  const isRascunho = Boolean(
    opcoes.rascunhoHardcoded || relatorio.rastreabilidadeSnapshot?.rascunhoNaoOficial
  );
  const titulo =
    opcoes.titulo || `Relatório De-Para Unificado — ${relatorio.trilha}`;
  const empresaNome =
    opcoes.empresaNome || relatorio.operacao?.empresaRazaoSocial || undefined;
  const empresaCnpj =
    opcoes.empresaCnpj || relatorio.operacao?.empresaCnpj || undefined;

  const trace = relatorio.rastreabilidadeSnapshot;
  const espelhoConsolidado = projetarEspelhoRelatorioConsolidado(relatorio);
  const ctxTemp = espelhoConsolidado.contextoTemporal;
  const k = relatorio.resumoKpis;
  const pctConf =
    k.percentualConformidade ??
    (k.totalItens > 0 ? Math.round((k.conformes / k.totalItens) * 10000) / 100 : 0);

  const headerHtml = renderHeaderPortela({
    titulo,
    subtitulo: `Trilha ${relatorio.trilha} · Auditoria Comparativa DE → PARA, Alíquotas Vigentes e Playbook de Conformidade`,
    dataHora: new Date(relatorio.geradoEm || Date.now()).toLocaleString('pt-BR'),
    empresaNome,
    empresaCnpj,
    empresaRegime: relatorio.operacao?.regimeTributario,
    contextoTemporal: ctxTemp,
  });

  const footerHtml = renderFooterPortela({
    versao: PORTELA_VERSION,
    sha256: trace?.snapshotSha256,
    rastreabilidade: {
      mode: trace?.rtcMode || trace?.mode || 'snapshot',
      updatedAt: trace?.updatedAt,
      snapshotSha256: trace?.snapshotSha256 || 'N/A',
      normasVigentes: trace?.normasVigentes || [],
      rascunhoNaoOficial: isRascunho,
    },
    notaLegal:
      'Relatório determinístico auditável segundo RGI 1–6 (NESH / IN RFB nº 2.169/2023), RICMS/PR (Decreto nº 7.871/2017), Decretos PR nº 6.048/2024 e nº 12.828/2026, Consulta SEFA/PR nº 48/2026 e Reforma Tributária (EC 132/2023, LC 214/2025 e LC 227/2026).',
  });

  const bannerRascunho = isRascunho
    ? `<div class="banner-rascunho">⛔ RASCUNHO NÃO OFICIAL (MODO HARDCODED) — Snapshot RFB/Reforma oficial ausente ou corrompido. Sincronize via <code>npm run rfb:refresh</code> antes do fechamento fiscal definitivo.</div>`
    : '';
  const divCnpj = relatorio.operacao?.divergenciaCnpjDestinatario;
  const bannerDivergenciaCnpj = divCnpj
    ? `<div class="banner-rascunho" role="alert">⚠️ <strong>DIVERGÊNCIA DE CNPJ:</strong> Destinatário real do XML <span class="mono">${esc(divCnpj.cnpjDestinatarioXml)}</span>${divCnpj.razaoSocialDestinatarioXml ? ` (${esc(divCnpj.razaoSocialDestinatarioXml)})` : ''} diverge da Empresa Ativa no seletor <span class="mono">${esc(divCnpj.cnpjEmpresaAtiva)}</span>${divCnpj.razaoSocialEmpresaAtiva ? ` (${esc(divCnpj.razaoSocialEmpresaAtiva)})` : ''}. ${esc(divCnpj.mensagem)}</div>`
    : '';

  const bannerCoerencia = espelhoConsolidado.coerencia.bloqueiaExportacao
    ? `<div class="banner-rascunho" role="alert">⛔ <strong>BLOQUEIO DE COERÊNCIA FISCAL (${espelhoConsolidado.coerencia.violacoes.length}):</strong> ${esc(espelhoConsolidado.coerencia.violacoes.map((v) => `${v.codigo}: ${v.detalhe}`).join(' | '))}</div>`
    : '';

  const demoItens = opcoes.demonstrativoIncidencias?.itens || [];
  const demoByCod = new Map(demoItens.map((d) => [String(d.cProd), d]));

  const itensHtml = relatorio.itens
    .map((item, idx) => {
      const espItem = espelhoConsolidado.itens[idx];
      const b = BADGE_SEVERIDADE[espItem?.severidade || item.severidade] || BADGE_SEVERIDADE.ALERTA;
      const itDemo = demoByCod.get(String(item.codigoProduto)) || demoItens[idx];
      const entradaImutavelHtml =
        item.trilha === 'ENTRADA_XML' && item.ncmEscrituradoEntrada
          ? `<div class="imutavel-nota">🔒 <strong>NCM Escriturado na Entrada XML (Imutável EFD C100/C170):</strong> <span class="mono">${esc(item.ncmEscrituradoEntrada)}</span>${item.ncmRecomendado !== item.ncmEscrituradoEntrada ? ` &rarr; <strong>NCM Saneado p/ Futuras Saídas:</strong> <span class="mono">${esc(item.ncmRecomendado)}</span>` : ''}</div>`
          : '';
      const custoEspelhoHtml =
        espItem && (espItem.cmvTotal !== undefined || espItem.creditosRecuperaveisTotal !== undefined)
          ? `<div class="imutavel-nota" style="background:#f0fdf4; border-color:#86efac; border-left-color:#15803d; color:#14532d;"><strong>CPC 16 (Espelho Único):</strong> CMV Total <span class="mono">R$ ${esc(Number(espItem.cmvTotal ?? 0).toFixed(2).replace('.', ','))}</span> · CMV Unit. <span class="mono">R$ ${esc(Number(espItem.cmvUnitario ?? 0).toFixed(2).replace('.', ','))}</span> · Créditos Recup. <span class="mono">R$ ${esc(Number(espItem.creditosRecuperaveisTotal ?? 0).toFixed(2).replace('.', ','))}</span></div>`
          : '';

      return `
        <section class="item-card">
          <div class="item-head">
            <div>
              <span class="item-idx">#${esc(String(idx + 1))}</span>
              <span class="mono item-code">${esc(espItem?.codigoProduto || item.codigoProduto)}</span>
              <strong class="item-desc">${esc(espItem?.xProd || item.descricaoProduto)}</strong>
            </div>
            <span class="sev-badge ${esc(b.cls)}">${esc(b.rotulo)}</span>
          </div>
          ${entradaImutavelHtml}
          ${custoEspelhoHtml}
          ${renderTabelaDeParaItem(item)}
          ${renderBlocoAliquotas(item)}
          ${itDemo ? renderBlocoSaidaErpDemo(itDemo) : ''}
          <div class="oc-wrap">
            <div class="sub-title">Ocorrências &amp; Fundamento Normativo</div>
            ${renderOcorrenciasItem(item)}
          </div>
          ${renderPlaybookItem(item)}
        </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(titulo)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #ffffff; margin: 0; padding: 18px 24px; line-height: 1.45; font-size: 9.5pt; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    .banner-rascunho { background: #fef2f2; border: 2px solid #dc2626; color: #991b1b; padding: 10px 14px; border-radius: 6px; font-weight: 700; margin-bottom: 14px; }
    .ctx-bar { display: flex; flex-wrap: wrap; gap: 10px 20px; padding: 8px 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; margin-bottom: 14px; font-size: 8.5pt; overflow-wrap: anywhere; word-break: break-word; }
    .kpi-grid { display: grid; grid-template-columns: repeat(6, minmax(110px, 1fr)); gap: 8px; margin-bottom: 16px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; background: #ffffff; }
    .kpi .k { display: block; font-size: 7.5pt; text-transform: uppercase; color: #475569; font-weight: 600; }
    .kpi .v { font-size: 14pt; font-weight: 700; color: #0f172a; }
    .kpi.k-ok { border-left: 4px solid #10b981; }
    .kpi.k-bloq { border-left: 4px solid #ef4444; }
    .kpi.k-alerta { border-left: 4px solid #f59e0b; }
    .kpi.k-cob { border-left: 4px solid #3b82f6; }
    .item-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; background: #ffffff; }
    .item-head { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 10px; }
    .item-idx { font-weight: 700; color: #475569; margin-right: 6px; }
    .item-code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 8.5pt; margin-right: 8px; overflow-wrap: anywhere; word-break: break-word; white-space: normal; }
    .item-desc { font-size: 10pt; color: #0f172a; overflow-wrap: anywhere; word-break: break-word; white-space: normal; }
    .sev-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 7.5pt; font-weight: 700; text-transform: uppercase; }
    .sev-bloq { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .sev-alerta { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .sev-cob { background: #dbeafe; color: #1e40af; border: 1px solid #93c5fd; }
    .sev-ok { background: #d1fae5; color: #065f46; border: 1px solid #6ee7b7; }
    .imutavel-nota { padding: 6px 10px; margin-bottom: 10px; background: #eff6ff; border: 1px solid #bfdbfe; border-left: 4px solid #2563eb; border-radius: 4px; font-size: 8.5pt; color: #1e3a8a; overflow-wrap: anywhere; word-break: break-word; }
    .tbl-depara { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 8.3pt; table-layout: auto; }
    .tbl-depara th, .tbl-depara td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
    .tbl-depara th { background: #f1f5f9; font-weight: 700; color: #334155; }
    .row-div { background: #fffbeb; }
    .pill { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 7pt; font-weight: 700; }
    .pill-div { background: #fef3c7; color: #92400e; }
    .pill-ok { background: #d1fae5; color: #065f46; }
    .aliq-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; }
    .aliq-title, .sub-title, .playbook-title { font-size: 8.5pt; font-weight: 700; color: #1e293b; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.03em; }
    .aliq-grid { display: grid; grid-template-columns: repeat(4, minmax(150px, 1fr)); gap: 8px; font-size: 8pt; }
    .aliq-grid > div { min-width: 0; overflow-wrap: anywhere; word-break: break-word; }
    .aliq-grid .lbl { display: block; color: #475569; font-size: 7.2pt; }
    .oc-wrap { margin-bottom: 10px; }
    .oc-list { margin: 0; padding-left: 16px; }
    .oc-list li { margin-bottom: 6px; font-size: 8.3pt; overflow-wrap: anywhere; word-break: break-word; }
    .oc-meta { font-size: 7.6pt; color: #475569; margin-top: 2px; }
    .ok-note { padding: 6px 10px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 4px; font-size: 8.2pt; }
    .playbook-box { background: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #10b981; border-radius: 6px; padding: 8px 12px; }
    .playbook-list { margin: 0; padding-left: 0; list-style: none; }
    .playbook-list li { margin-bottom: 5px; font-size: 8.3pt; overflow-wrap: anywhere; word-break: break-word; }
    .step-num { display: inline-block; width: 18px; height: 18px; line-height: 18px; text-align: center; background: #065f46; color: #fff; border-radius: 999px; font-size: 7pt; font-weight: 700; margin-right: 6px; }
    .step-resp { font-weight: 700; color: #065f46; margin-right: 4px; }
    .efd-code { background: #dcfce7; color: #14532d; padding: 1px 5px; border-radius: 3px; font-weight: 700; }
    .step-obs { margin-left: 26px; font-size: 7.6pt; color: #334155; }
    @media print {
      @page { size: A4 landscape; margin: 10mm; }
      body { padding: 0; font-size: 8.5pt; }
      .item-head, .tbl-depara tr, .aliq-box, .playbook-box { break-inside: avoid; page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  ${bannerRascunho}
  ${bannerCoerencia}
  ${bannerDivergenciaCnpj}
  ${headerHtml}
  <div class="ctx-bar">
    <span><strong>Trilha:</strong> ${esc(relatorio.trilha)}</span>
    ${ctxTemp.empresaId ? `<span><strong>Empresa ID:</strong> <span class="mono">${esc(ctxTemp.empresaId)}</span></span>` : ''}
    <span><strong>Regime:</strong> ${esc(ctxTemp.regimeTributario)}${ctxTemp.regApIBSCBSSN !== '' ? ` (regApIBSCBSSN=${esc(ctxTemp.regApIBSCBSSN)})` : ''}</span>
    <span><strong>Fluxo UF:</strong> ${esc(relatorio.operacao.ufOrigem)} &rarr; ${esc(relatorio.operacao.ufDestino)}</span>
    <span><strong>Competência / Fato Gerador:</strong> ${esc(String(relatorio.operacao.anoCalendario))} (${esc(ctxTemp.dataFatoGerador)}) · <strong>Vigência:</strong> <span class="mono">${esc(ctxTemp.vigencia)}</span></span>
    ${relatorio.operacao.chaveNfe ? `<span><strong>Chave NF-e:</strong> <span class="mono">${esc(relatorio.operacao.chaveNfe)}</span></span>` : ''}
    <span><strong>Snapshot:</strong> <span class="mono">${esc(trace?.metaVersao || 'N/A')}</span> &middot; <span class="mono">${esc(trace?.rtcMode || trace?.mode || 'snapshot')}</span> &middot; SHA-256 <span class="mono">${esc(ctxTemp.snapshotSha256)}</span></span>
  </div>

  <div class="kpi-grid">
    <div class="kpi"><span class="k">Total Itens</span><span class="v">${esc(String(k.totalItens))}</span></div>
    <div class="kpi k-ok"><span class="k">Conformes</span><span class="v">${esc(String(k.conformes))}</span></div>
    <div class="kpi k-bloq"><span class="k">Bloqueantes</span><span class="v">${esc(String(k.bloqueantes))}</span></div>
    <div class="kpi k-alerta"><span class="k">Alertas</span><span class="v">${esc(String(k.alertas))}</span></div>
    <div class="kpi k-cob"><span class="k">Pend. Cobertura PR</span><span class="v">${esc(String(k.pendenciasCobertura))}</span></div>
    <div class="kpi"><span class="k">% Conformidade</span><span class="v">${esc(String(pctConf))}%</span></div>
  </div>

  ${itensHtml}
  ${footerHtml}
</body>
</html>`;
}
