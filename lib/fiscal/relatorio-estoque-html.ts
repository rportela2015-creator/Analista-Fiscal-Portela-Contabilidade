/**
 * Gerador Determinístico de Relatório Executivo Narrativo (HTML / Print PDF)
 * Crédito Presumido de CBS sobre Estoque de Abertura em 31/12/2026 (v2.0)
 *
 * REGRA ARQUITETURAL (DEP-1): 100% isomórfico, ZERO imports `node:*`.
 * SEGURANÇA XSS & CSP: Todas as interpolações dinâmicas utilizam `esc()` de `lib/html.ts`;
 * compatível com `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`.
 */

import { esc } from '../html';
import { DecimalHalfUp } from '../math/decimal-fiscal';
import {
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderHeaderPortela,
} from '../relatorio-header';
import { normalizarCnpjAlfanumerico, type LoteEstoqueCbsCompleto } from '../types/credito-estoque';
import { getDescEstPorCodigo, getRegraFiscalPorId } from './estoque-cbs-normas';
import {
  consolidarProdutosEstoqueCbs,
  extrairTrilhaOverridesLote,
} from './estoque-cbs-consolidacao';
import { adaptarLoteCompletoParaSped, gerarIntegracaoSpedF150 } from './exportador-efd-f150';

function renderSecaoConciliacaoSpedHtml(
  conciliacao: LoteEstoqueCbsCompleto['ultimaConciliacaoSped']
): string {
  if (!conciliacao) {
    return `<section class="section">
      <h2 class="section-title">6D. Conciliação SPED/ECD & Radar Preventivo PUC (Bloco H / K / ECD I155 / 1950–1959)</h2>
      <div class="alerta-info">Nenhuma conciliação SPED/ECD executada para este lote até o momento.</div>
    </section>`;
  }

  const divergenciasBlocoH = conciliacao.blocoH.itens.slice(0, 80);
  const contasEcd = conciliacao.ecd.contas.slice(0, 80);
  const alertasAntiDuplo = conciliacao.antiDuploCredito.itens.slice(0, 80);
  const sugestoesBlocoK = conciliacao.blocoK.sugestoes.slice(0, 80);
  const previas1950 = conciliacao.radarPuc.previas1950.slice(0, 80);

  return `<section class="section">
      <h2 class="section-title">6D. Conciliação SPED/ECD & Radar Preventivo PUC (Bloco H / K / ECD I155 / 1950–1959)</h2>
      <p style="font-size:8.5pt; color:#475569; margin:0 0 8px;">
        Executada em <span class="mono">${esc(conciliacao.executadoEm)}</span> por <strong>${esc(conciliacao.responsavel)}</strong> ·
        Arquivos lidos: <strong>${conciliacao.arquivosProcessados.length}</strong>
        (${conciliacao.arquivosProcessados.map((a) => esc(a.nomeArquivo ?? a.tipo)).join(', ')})
      </p>

      ${
        conciliacao.avisosGlobais.length > 0
          ? `<div class="alerta-legal">${conciliacao.avisosGlobais.map((av) => `<div>• ${esc(av)}</div>`).join('')}</div>`
          : ''
      }

      <div class="kpi-grid" style="margin-bottom:10px;">
        <div class="kpi-card">
          <div class="kpi-label">Bloco H × ERP (Dif.)</div>
          <div class="kpi-value">${esc(fmtBrl(conciliacao.blocoH.diferencaTotal))}</div>
          <div class="kpi-sub">${conciliacao.blocoH.disponivel ? `${conciliacao.blocoH.qtdItensConciliados} conc. / ${conciliacao.blocoH.qtdDivergencias} div.` : 'Não enviado'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">ECD I155 × COD_CTA (Dif.)</div>
          <div class="kpi-value">${esc(fmtBrl(conciliacao.ecd.diferencaTotal))}</div>
          <div class="kpi-sub">${conciliacao.ecd.disponivel ? `${conciliacao.ecd.qtdContasAnalisadas} contas / ${esc(fmtNum(conciliacao.ecd.itensSemCodCtaPercentual))}% sem COD_CTA` : 'Não enviada'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Anti-Duplo Crédito (CST 50..56)</div>
          <div class="kpi-value">${conciliacao.antiDuploCredito.qtdAlertasBloqueio} alerta(s)</div>
          <div class="kpi-sub">CBS exposta: ${esc(fmtBrl(conciliacao.antiDuploCredito.valorTotalExpostoCbs))}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Radar PUC 1950/1959 (12/2026)</div>
          <div class="kpi-value">${esc(fmtBrl(toDec(conciliacao.radarPuc.saldoPisRemanescente1100).plus(toDec(conciliacao.radarPuc.saldoCofinsRemanescente1500))))}</div>
          <div class="kpi-sub">Grupo 100: ${esc(fmtBrl(conciliacao.radarPuc.saldoTotalGrupo100))} · 200/300: ${esc(fmtBrl(conciliacao.radarPuc.saldoTotalGrupo200_300))}</div>
        </div>
      </div>

      ${
        conciliacao.blocoH.disponivel
          ? `<h3 style="margin:8px 0 4px; font-size:9.5pt; color:#334155;">Bloco H (H010) × Planilha ERP (${conciliacao.blocoH.itens.length} itens analisados)</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">SKU</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">Qtd ERP</th>
            <th scope="col" class="num">Qtd H010</th>
            <th scope="col" class="num">Valor ERP</th>
            <th scope="col" class="num">Valor H010</th>
            <th scope="col">IND_PROP (ERP/H)</th>
            <th scope="col">Ação Recomendada</th>
          </tr>
        </thead>
        <tbody>
          ${divergenciasBlocoH
            .map(
              (d) => `<tr>
            <td class="mono">${esc(d.codItem)}</td>
            <td><span class="badge">${esc(d.status)}</span></td>
            <td class="num">${esc(fmtNum(d.qtdErp, 4))}</td>
            <td class="num">${esc(fmtNum(d.qtdBlocoH, 4))}</td>
            <td class="num">${esc(fmtBrl(d.vlErp))}</td>
            <td class="num">${esc(fmtBrl(d.vlBlocoH))}</td>
            <td class="mono">${esc(d.indPropErp ?? '-')} / ${esc(d.indPropBlocoH ?? '-')}</td>
            <td>${esc(d.acaoRecomendada)}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>${conciliacao.blocoH.itens.length > 80 ? `<p style="font-size:8pt; color:#475569;">Nota: exibidos 80 de ${conciliacao.blocoH.itens.length} itens; consulte divergencias_inventario.xlsx no Dossiê ZIP.</p>` : ''}`
          : ''
      }

      ${
        conciliacao.ecd.disponivel
          ? `<h3 style="margin:10px 0 4px; font-size:9.5pt; color:#334155;">Conciliação Contábil ECD (I155 × COD_CTA)</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">COD_CTA</th>
            <th scope="col">Conta Contábil</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">Saldo ECD I155</th>
            <th scope="col" class="num">Soma Lote ERP</th>
            <th scope="col" class="num">Diferença</th>
          </tr>
        </thead>
        <tbody>
          ${contasEcd
            .map(
              (c) => `<tr>
            <td class="mono">${esc(c.codCta)}</td>
            <td>${esc(c.ctaNome ?? '-')}</td>
            <td><span class="badge">${esc(c.status)}</span></td>
            <td class="num">${esc(fmtBrl(c.saldoEcdI155))}</td>
            <td class="num">${esc(fmtBrl(c.saldoLoteErp))}</td>
            <td class="num">${esc(fmtBrl(c.diferencaValor))}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : ''
      }

      ${
        alertasAntiDuplo.length > 0
          ? `<h3 style="margin:10px 0 4px; font-size:9.5pt; color:#991b1b;">Alertas Anti-Duplo Crédito (EFD-Contribuições C170 2024–2026)</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">SKU</th>
            <th scope="col">Chave NF-e</th>
            <th scope="col">CST PIS/COFINS</th>
            <th scope="col" class="num">CBS Exposta</th>
            <th scope="col">Diagnóstico</th>
          </tr>
        </thead>
        <tbody>
          ${alertasAntiDuplo
            .map(
              (a) => `<tr>
            <td class="mono">${esc(a.codItem)}</td>
            <td class="mono">${esc(a.chaveDocNfe ?? '-')}</td>
            <td class="mono">${esc(a.cstPisEncontrado ?? '-')}/${esc(a.cstCofinsEncontrado ?? '-')}</td>
            <td class="num">${esc(fmtBrl(a.vlSaldoCbsLote))}</td>
            <td>${esc(a.justificativa)}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : ''
      }

      ${
        conciliacao.blocoK.disponivel && sugestoesBlocoK.length > 0
          ? `<h3 style="margin:10px 0 4px; font-size:9.5pt; color:#334155;">Sugestões de Composição Industrial Bloco K (0210/K230/K235 — Art. 609)</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Acabado</th>
            <th scope="col">Insumo</th>
            <th scope="col">Tipo SPED</th>
            <th scope="col" class="num">Fator (%)</th>
            <th scope="col">Origem</th>
            <th scope="col">Elegibilidade Art. 609</th>
          </tr>
        </thead>
        <tbody>
          ${sugestoesBlocoK
            .map(
              (s) => `<tr>
            <td class="mono">${esc(s.codItemAcabado)}</td>
            <td class="mono">${esc(s.codItemMp)}</td>
            <td class="mono">${esc(s.tipoItemMp ?? '-')}</td>
            <td class="num">${esc(fmtNum(s.fatorSugeridoPct, 4))}%</td>
            <td>${esc(s.origemRegistro)}</td>
            <td>${esc(s.aplicavelDiretamente ? 'MP/Embalagem Válida' : s.motivoDescarte ?? '-')}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : ''
      }

      ${
        conciliacao.radarPuc.disponivel
          ? `<h3 style="margin:10px 0 4px; font-size:9.5pt; color:#334155;">Radar Preventivo PUC (1100/1500 → Prévia 1950/1959 — IN RFB nº 2.355/2026)</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Tributo</th>
            <th scope="col">Período Origem</th>
            <th scope="col">COD_CRED</th>
            <th scope="col">Natureza</th>
            <th scope="col" class="num">Saldo Disponível</th>
            <th scope="col">Observação Normativa</th>
          </tr>
        </thead>
        <tbody>
          ${previas1950
            .map(
              (p) => `<tr>
            <td class="mono">${esc(p.tributo)}</td>
            <td class="mono">${esc(p.perApuCred)}</td>
            <td class="mono">${esc(p.codCred)}</td>
            <td>${esc(p.grupoNatureza)}</td>
            <td class="num">${esc(fmtBrl(p.vlCredDisp))}</td>
            <td>${esc(p.alertaNormativo ?? '-')}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : ''
      }
    </section>`;
}

const ZERO = new DecimalHalfUp(0);
const ALIQUOTA_POTENCIAL_PADRAO = new DecimalHalfUp('0.0925');

function formatarCnpjAlfanumerico(cnpj: string): string {
  const bruto = String(cnpj ?? '').trim();
  if (!bruto) return '-';
  try {
    const c = normalizarCnpjAlfanumerico(bruto);
    if (c.length !== 14) return c || '-';
    return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12, 14)}`;
  } catch {
    return bruto;
  }
}

function toDec(val: unknown, fallback = '0'): InstanceType<typeof DecimalHalfUp> {
  if (val === null || val === undefined || val === '') return new DecimalHalfUp(fallback);
  const str = String(val).trim().replace(',', '.');
  const d = new DecimalHalfUp(str);
  return d.isFinite() ? d : new DecimalHalfUp(fallback);
}

function fmtBrl(val: unknown): string {
  const d = val instanceof DecimalHalfUp ? val : toDec(val);
  const arred = d.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP);
  const sinal = arred.isNegative() ? '-' : '';
  const absStr = arred.abs().toFixed(2);
  const [intPart, decPart] = absStr.split('.');
  const intMilhar = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sinal}R$ ${intMilhar},${decPart}`;
}

function fmtNum(val: unknown, casas = 2): string {
  const d = val instanceof DecimalHalfUp ? val : toDec(val);
  const arred = d.toDecimalPlaces(casas, DecimalHalfUp.ROUND_HALF_UP);
  const sinal = arred.isNegative() ? '-' : '';
  const [intPart, decPart] = arred.abs().toFixed(casas).split('.');
  const intMilhar = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decPart ? `${sinal}${intMilhar},${decPart}` : `${sinal}${intMilhar}`;
}

function fmtPct(num: number, den: number): string {
  if (den <= 0) return '0,0%';
  const pct = new DecimalHalfUp(num).times(100).div(den).toDecimalPlaces(1, DecimalHalfUp.ROUND_HALF_UP);
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

export interface OpcoesRelatorioEstoqueHtml {
  responsavelTecnico?: string;
  crcResponsavel?: string;
  dataEmissao?: string;
}

const RELATORIO_ESTOQUE_CSS = `
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 18px 22px;
  font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 9.5pt;
  line-height: 1.45;
  color: #0f172a;
  background: #ffffff;
}
.container { max-width: 1080px; margin: 0 auto; }
.section { margin-top: 18px; page-break-inside: avoid; }
.section-title {
  margin: 0 0 8px 0;
  padding: 5px 10px;
  font-size: 11pt;
  font-weight: 700;
  color: #3A4A1E;
  background: #f1f5f9;
  border-left: 4px solid #5B7B35;
  border-radius: 3px;
}
.kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 10px; }
.kpi-card {
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 10px 12px;
  background: #f8fafc;
}
.kpi-card--destaque { border-color: #3A4A1E; background: #f4f7ef; }
.kpi-label { font-size: 8pt; font-weight: 600; color: #475569; text-transform: uppercase; letter-spacing: 0.03em; }
.kpi-value { margin-top: 4px; font-size: 13pt; font-weight: 700; color: #0f172a; }
.kpi-sub { margin-top: 3px; font-size: 7.5pt; color: #475569; }
.meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; font-size: 8.5pt; }
.meta-box { border: 1px solid #e2e8f0; border-radius: 4px; padding: 6px 8px; background: #ffffff; word-break: break-all; }
.meta-box strong { color: #334155; display: block; font-size: 7.5pt; text-transform: uppercase; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 8.5pt; }
th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; }
th { background: #3A4A1E; color: #ffffff; font-weight: 600; font-size: 8pt; }
tr:nth-child(even) td { background: #f8fafc; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 8pt; }
.alerta-legal {
  margin-top: 10px;
  padding: 9px 12px;
  border: 1px solid #d97706;
  border-left: 4px solid #b45309;
  background: #fffbeb;
  border-radius: 4px;
  font-size: 8.5pt;
  color: #78350f;
}
.alerta-info {
  margin-top: 10px;
  padding: 9px 12px;
  border: 1px solid #cbd5e1;
  border-left: 4px solid #3A4A1E;
  background: #f8fafc;
  border-radius: 4px;
  font-size: 8.5pt;
  color: #1e293b;
}
.badge {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 7.5pt;
  font-weight: 600;
  border: 1px solid #cbd5e1;
  background: #f1f5f9;
  color: #334155;
}
.assinatura-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-top: 22px; }
.assinatura-box { border-top: 1px solid #475569; padding-top: 6px; font-size: 8.5pt; color: #334155; }
@media print {
  body { padding: 0; font-size: 8.5pt; }
  .kpi-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .section { page-break-inside: avoid; }
}
`;

export function gerarRelatorioExecutivoEstoqueHtml(
  completo: LoteEstoqueCbsCompleto,
  opcoes: OpcoesRelatorioEstoqueHtml = {}
): string {
  const lote = completo.lote;
  const spedResultado = gerarIntegracaoSpedF150(adaptarLoteCompletoParaSped(completo), {
    permitirSnapshotHistorico: true,
  });

  const itemPorId = new Map<string, Record<string, unknown>>();
  for (const it of completo.itens) {
    itemPorId.set(String(it.id ?? ''), it);
  }

  const parcelasPorItem = new Map<string, Record<string, unknown>[]>();
  for (const p of completo.parcelas) {
    const itemId = String(p.inventario_item_id ?? '');
    const arr = parcelasPorItem.get(itemId) ?? [];
    arr.push(p);
    parcelasPorItem.set(itemId, arr);
  }

  const memoriaPorParcelaId = new Map<string, Record<string, unknown>>();
  for (const m of completo.memorias) {
    memoriaPorParcelaId.set(String(m.parcela_id ?? ''), m);
  }

  // Indicadores de qualidade
  const totalItens = completo.itens.length;
  const totalParcelas = completo.parcelas.length;
  let parcelasIdoneas = 0;
  let contElegivel = 0;
  let contParcial = 0;
  let contInelegivel = 0;
  let contPendente = 0;

  for (const p of completo.parcelas) {
    if (Boolean(p.doc_fiscal_idoneo)) parcelasIdoneas++;
    const mem = memoriaPorParcelaId.get(String(p.id ?? ''));
    const st = String(mem?.status_elegibilidade ?? p.status_elegibilidade ?? 'PENDENTE_ANALISE');
    if (st === 'ELEGIVEL') contElegivel++;
    else if (st === 'ELEGIVEL_PARCIAL') contParcial++;
    else if (st === 'INELEGIVEL') contInelegivel++;
    else contPendente++;
  }

  // Segregação Bloco A (AD_VALOREM em R$) vs Bloco B (AD_REM por unidade física)
  const blocoAdValorem = {
    vTot: ZERO,
    estImp: ZERO,
    vlBcEst: ZERO,
    vlCredPis: ZERO,
    vlCredCofins: ZERO,
    creditoLegal: ZERO,
    creditoEscriturado: ZERO,
    grupos: 0,
  };

  interface BucketAdRem {
    unidade: string;
    qtdTotal: InstanceType<typeof DecimalHalfUp>;
    estImp: InstanceType<typeof DecimalHalfUp>;
    qtdElegivel: InstanceType<typeof DecimalHalfUp>;
    vlCredPis: InstanceType<typeof DecimalHalfUp>;
    vlCredCofins: InstanceType<typeof DecimalHalfUp>;
    creditoLegal: InstanceType<typeof DecimalHalfUp>;
    creditoEscriturado: InstanceType<typeof DecimalHalfUp>;
    grupos: number;
  }
  const blocoAdRemMap = new Map<string, BucketAdRem>();

  for (const agr of completo.agrupamentosF150) {
    const modalidade = String(agr.modalidade_aliquota ?? 'AD_VALOREM').toUpperCase();
    const unidade = String(agr.unidade_medida_grupo ?? 'BRL').trim() || 'UN';
    const vlTot = toDec(agr.vl_tot_est);
    const estImp = toDec(agr.est_imp);
    const vlBc = toDec(agr.vl_bc_est);
    const vlCredPis = toDec(agr.vl_cred_pis);
    const vlCredCofins = toDec(agr.vl_cred_cofins);
    const credLegal = toDec(agr.credito_legal_apurado);
    const credEscr = toDec(agr.credito_escriturado);

    if (modalidade === 'AD_REM') {
      const bucket = blocoAdRemMap.get(unidade) ?? {
        unidade,
        qtdTotal: ZERO,
        estImp: ZERO,
        qtdElegivel: ZERO,
        vlCredPis: ZERO,
        vlCredCofins: ZERO,
        creditoLegal: ZERO,
        creditoEscriturado: ZERO,
        grupos: 0,
      };
      bucket.qtdTotal = bucket.qtdTotal.plus(vlTot);
      bucket.estImp = bucket.estImp.plus(estImp);
      bucket.qtdElegivel = bucket.qtdElegivel.plus(vlBc);
      bucket.vlCredPis = bucket.vlCredPis.plus(vlCredPis);
      bucket.vlCredCofins = bucket.vlCredCofins.plus(vlCredCofins);
      bucket.creditoLegal = bucket.creditoLegal.plus(credLegal);
      bucket.creditoEscriturado = bucket.creditoEscriturado.plus(credEscr);
      bucket.grupos++;
      blocoAdRemMap.set(unidade, bucket);
    } else {
      blocoAdValorem.vTot = blocoAdValorem.vTot.plus(vlTot);
      blocoAdValorem.estImp = blocoAdValorem.estImp.plus(estImp);
      blocoAdValorem.vlBcEst = blocoAdValorem.vlBcEst.plus(vlBc);
      blocoAdValorem.vlCredPis = blocoAdValorem.vlCredPis.plus(vlCredPis);
      blocoAdValorem.vlCredCofins = blocoAdValorem.vlCredCofins.plus(vlCredCofins);
      blocoAdValorem.creditoLegal = blocoAdValorem.creditoLegal.plus(credLegal);
      blocoAdValorem.creditoEscriturado = blocoAdValorem.creditoEscriturado.plus(credEscr);
      blocoAdValorem.grupos++;
    }
  }

  // Demonstrativo de Glosas (INELEGIVEL e ELEGIVEL_PARCIAL com est_imp > 0)
  interface GlosaMotivo {
    motivo: string;
    regraId: string;
    fundamentoLegal: string;
    qtdParcelas: number;
    valorExcluido: InstanceType<typeof DecimalHalfUp>;
  }
  const glosasMap = new Map<string, GlosaMotivo>();
  const pendenciasList: Array<{
    sku: string;
    descricao: string;
    motivo: string;
    vTot: InstanceType<typeof DecimalHalfUp>;
    potencial: InstanceType<typeof DecimalHalfUp>;
  }> = [];
  let creditoPotencialTotal = ZERO;

  for (const p of completo.parcelas) {
    const pId = String(p.id ?? '');
    const mem = memoriaPorParcelaId.get(pId);
    const it = itemPorId.get(String(p.inventario_item_id ?? ''));
    const st = String(mem?.status_elegibilidade ?? p.status_elegibilidade ?? 'PENDENTE_ANALISE');
    const motivo = String(mem?.motivo_detalhado ?? p.motivo_classificacao ?? 'SEM_CLASSIFICACAO');
    const regraId = String(mem?.regra_id ?? p.regra_id_aplicada ?? '');
    const vTot = toDec(mem?.v_tot ?? p.custo_irpj_parcela);
    const estImp = toDec(mem?.est_imp ?? (st === 'INELEGIVEL' || st === 'PENDENTE_ANALISE' ? vTot : '0'));

    if (st === 'PENDENTE_ANALISE') {
      const pctEl = toDec(p.pct_elegivel_abertura ?? '1', '1');
      const potencialExato = vTot.times(pctEl).times(ALIQUOTA_POTENCIAL_PADRAO);
      const potencialItem = potencialExato.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP);
      creditoPotencialTotal = creditoPotencialTotal.plus(potencialExato);
      pendenciasList.push({
        sku: String(it?.id_item_sku ?? '-'),
        descricao: String(it?.descricao_item ?? 'Item sem descrição'),
        motivo,
        vTot,
        potencial: potencialItem,
      });
    } else if ((st === 'INELEGIVEL' || st === 'ELEGIVEL_PARCIAL') && estImp.gt(ZERO)) {
      const key = `${motivo}|${regraId}`;
      const regraNorm = regraId ? getRegraFiscalPorId(regraId) : null;
      const existente = glosasMap.get(key) ?? {
        motivo,
        regraId: regraId || '-',
        fundamentoLegal: regraNorm?.fundamento_legal ?? 'Decreto nº 12.955/2026 (art. 605 a 610)',
        qtdParcelas: 0,
        valorExcluido: ZERO,
      };
      existente.qtdParcelas++;
      existente.valorExcluido = existente.valorExcluido.plus(estImp);
      glosasMap.set(key, existente);
    }
  }

  const creditoPotencialConsolidado = creditoPotencialTotal.toDecimalPlaces(
    2,
    DecimalHalfUp.ROUND_HALF_UP
  );

  // Divergência contábil entre soma dos itens do inventário e parcelas
  let somaInventario = ZERO;
  for (const it of completo.itens) {
    somaInventario = somaInventario.plus(toDec(it.custo_total_irpj));
  }
  let somaParcelas = ZERO;
  for (const p of completo.parcelas) {
    somaParcelas = somaParcelas.plus(toDec(p.custo_irpj_parcela));
  }
  const divergenciaContabil = somaInventario.minus(somaParcelas).abs();

  const creditoLegalTotal = toDec(lote.credito_legal_total ?? '0');
  const creditoEscrituradoTotal = toDec(lote.credito_escriturado_total ?? '0');
  const diferencaArred = toDec(lote.diferenca_arredondamento ?? '0');
  const creditoContingente = toDec(lote.credito_contingente_judicial ?? '0');

  const processosSemTransito = completo.processos.filter(
    (pr) => String(pr.ind_proc ?? '') === '1' && !Boolean(pr.transito_em_julgado)
  );
  const eventosPos = completo.eventos.filter(
    (ev) => String(ev.momento_corte ?? '').toUpperCase() === 'POS_TRANSMISSAO'
  );

  const dataBaseIso = lote.data_base_inventario ?? lote.dt_inventario ?? '2027-02-28';
  const partesDataBase = dataBaseIso.split('-');
  const dataBaseBr =
    partesDataBase.length === 3
      ? `${partesDataBase[2]}/${partesDataBase[1]}/${partesDataBase[0]}`
      : dataBaseIso;

  const headerHtml = renderHeaderPortela({
    titulo: `Relatório Executivo — Crédito Presumido de CBS sobre Estoque de Abertura (${dataBaseBr})`,
    subtitulo: 'Memória Técnica, Escrituração F150/F159 (NT 013/2026) e Controle de Aproveitamento 12x',
    dataHora: opcoes.dataEmissao,
    documentoRef: `Lote ${lote.id.slice(0, 8)} · PA ${lote.pa_competencia}`,
    empresaCnpj: formatarCnpjAlfanumerico(lote.cnpj_matriz),
    empresaRegime: `CBS 2027: ${lote.regime_cbs_2027} | IRPJ 2026: ${lote.regime_irpj_2026} (${lote.metodo_custeio})`,
  });

  const responsavel = opcoes.responsavelTecnico ?? lote.aprovado_por ?? 'Responsável Fiscal Designado';
  const crc = opcoes.crcResponsavel ?? 'Registro CRC a informar na assinatura';

  const adRemRowsHtml = Array.from(blocoAdRemMap.values())
    .sort((a, b) => a.unidade.localeCompare(b.unidade))
    .map(
      (b) => `
      <tr>
        <td>${esc(b.unidade)}</td>
        <td class="num">${esc(fmtNum(b.qtdTotal, 4))}</td>
        <td class="num">${esc(fmtNum(b.estImp, 4))}</td>
        <td class="num">${esc(fmtNum(b.qtdElegivel, 4))}</td>
        <td class="num">${esc(fmtBrl(b.vlCredPis))}</td>
        <td class="num">${esc(fmtBrl(b.vlCredCofins))}</td>
        <td class="num"><strong>${esc(fmtBrl(b.creditoEscriturado))}</strong></td>
      </tr>`
    )
    .join('');

  const glosasRowsHtml = Array.from(glosasMap.values())
    .sort((a, b) => b.valorExcluido.cmp(a.valorExcluido))
    .map(
      (g) => `
      <tr>
        <td class="mono">${esc(g.motivo)}</td>
        <td class="mono">${esc(g.regraId)}</td>
        <td>${esc(g.fundamentoLegal)}</td>
        <td class="num">${esc(g.qtdParcelas)}</td>
        <td class="num">${esc(fmtBrl(g.valorExcluido))}</td>
      </tr>`
    )
    .join('');

  const pendenciasRowsHtml = pendenciasList
    .slice(0, 150)
    .map(
      (pend) => `
      <tr>
        <td class="mono">${esc(pend.sku)}</td>
        <td>${esc(pend.descricao)}</td>
        <td class="mono">${esc(pend.motivo)}</td>
        <td class="num">${esc(fmtBrl(pend.vTot))}</td>
        <td class="num"><strong>${esc(fmtBrl(pend.potencial))}</strong></td>
      </tr>`
    )
    .join('');

  const produtosConsolidados = consolidarProdutosEstoqueCbs(completo);
  const trilhaOverrides = extrairTrilhaOverridesLote(completo);

  const itensMemoriaRowsHtml = produtosConsolidados
    .slice(0, 200)
    .map((prod) => {
      const ehAdRem = prod.modalidade_aliquota === 'AD_REM';
      const qtdDisplay = `${fmtNum(prod.quantidade, 2)} ${prod.unidade_medida}`;
      const exclDisplay = ehAdRem
        ? `${fmtNum(prod.est_imp, 4)} ${prod.unidade_calculo}`
        : fmtBrl(prod.est_imp);
      const baseDisplay = ehAdRem
        ? `${fmtNum(prod.v_elegivel, 4)} ${prod.unidade_calculo}`
        : fmtBrl(prod.v_elegivel);
      const motivoTxt = prod.motivos.length > 0 ? prod.motivos.join(', ') : '-';

      return `
      <tr>
        <td class="mono">${esc(prod.sku)}</td>
        <td>${esc(prod.descricao_item)}</td>
        <td class="mono">${esc(prod.ncm || '-')}</td>
        <td class="mono">${esc(prod.tipo_item_sped)}</td>
        <td class="num">${esc(qtdDisplay)}</td>
        <td class="num">${esc(fmtBrl(prod.custo_unitario_irpj))}</td>
        <td class="num">${esc(fmtBrl(prod.custo_total_irpj))}</td>
        <td class="num">${esc(exclDisplay)}</td>
        <td class="num">${esc(baseDisplay)}</td>
        <td>${esc(prod.aliquota_ou_regra)}</td>
        <td class="num"><strong>${esc(fmtBrl(prod.cbs_total_legal))}</strong></td>
        <td class="num">${esc(fmtBrl(prod.cbs_mensal_1_12))}</td>
        <td><span class="badge">${esc(prod.status_consolidado)}</span><div class="mono" style="font-size:7pt; margin-top:2px;">${esc(motivoTxt)}</div></td>
      </tr>`;
    })
    .join('');

  const trilhaOverridesRowsHtml = trilhaOverrides
    .slice(0, 200)
    .map(
      (ov) => `
      <tr>
        <td class="mono">${esc(ov.timestamp || '-')}</td>
        <td class="mono">${esc(ov.sku)}</td>
        <td class="mono">${esc(ov.campo)}</td>
        <td class="mono">${esc(ov.antes)} → ${esc(ov.depois)}</td>
        <td>${esc(ov.justificativa)}</td>
        <td>${esc(ov.responsavel)}</td>
      </tr>`
    )
    .join('');

  const cronogramaRowsHtml = completo.cronograma12x
    .map(
      (c) => `
      <tr>
        <td class="num">${esc(c.numero_parcela)} / 12</td>
        <td class="mono">${esc(c.competencia)}</td>
        <td class="num">${esc(fmtBrl(c.valor_parcela))}</td>
        <td class="num">${esc(fmtBrl(c.valor_utilizado ?? '0'))}</td>
        <td class="num">${esc(fmtBrl(c.valor_estornado ?? '0'))}</td>
        <td class="num">${esc(fmtBrl(c.saldo_disponivel_acumulado ?? '0'))}</td>
        <td><span class="badge">${esc(c.status_parcela)}</span></td>
      </tr>`
    )
    .join('');

  const descEstExemploHtml = completo.agrupamentosF150
    .map((a) => {
      const code = String(a.desc_est ?? '');
      const desc = getDescEstPorCodigo(code);
      return desc ? `DESC_EST ${code}: ${desc.descricao} (${desc.forma_tributacao})` : `DESC_EST ${code}`;
    })
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .map((txt) => `<li>${esc(txt)}</li>`)
    .join('');

  const ehSimplesHibridoAdi10 =
    String(lote.regime_cbs_2027 ?? '').trim().toUpperCase() === 'SIMPLES_HIBRIDO_REGULAR' ||
    completo.memorias.some((m) => String(m.regra_id ?? '').trim().toUpperCase() === 'CBS_EST_010') ||
    completo.parcelas.some(
      (p) =>
        String(p.regra_id_aplicada ?? '').trim().toUpperCase() === 'CBS_EST_010' ||
        String(p.regime_entrada_pis_cofins ?? '').trim().toUpperCase() === 'SIMPLES_NACIONAL_2026'
    );

  const secaoAdiRfb10Html = ehSimplesHibridoAdi10
    ? `<section class="section">
      <h2 class="section-title">0B. Enquadramento Simples Nacional no Regime Regular da CBS (ADI RFB nº 10/2026)</h2>
      <div class="alerta-info">
        <strong>Fundamento Normativo Interpretativo Vinculante:</strong> nos termos do <strong>Ato Declaratório Interpretativo RFB nº 10, de 15/12/2026 (DOU 16/12/2026, Seção 1, p. 66)</strong>, c/c <strong>Resolução CGSN nº 200/2026</strong> (suspensão jan–fev/2027 e vigência CBS a partir de 01/03/2027), LC nº 214/2025 (arts. 381 a 383) e Decreto nº 12.955/2026 (art. 41, § 3º e arts. 605 a 613), os optantes pelo Simples Nacional que exercerem a opção pela apuração e recolhimento da CBS pelo regime regular (Simples Híbrido — <code>${esc(lote.regime_cbs_2027)}</code>) têm assegurado o direito ao crédito presumido sobre o estoque de abertura em ${esc(dataBaseBr)} (<code>9,25%</code> no mercado interno e PIS/Cofins-Importação efetivamente pago sem adicional do § 21 nas importações).
      </div>
      <div class="alerta-legal">
        <strong>Checklist Obrigatório de Conformidade do Simples Híbrido (Arts. 605 a 613 do Dec. 12.955/2026 &amp; CBS_EST_PEND_05):</strong>
        <ul style="margin:6px 0 0 18px; padding:0;">
          <li>Levantamento único e escrituração do <strong>Livro de Inventário em ${esc(dataBaseBr)}</strong> (art. 608 e art. 610; opcional 31/12/2026 apenas para referência IRPJ/ECF/Bloco H).</li>
          <li>Lastro integral em <strong>NF-es e DIs/DUIMPs idôneas</strong>, com exclusão automática de aquisições de Pessoa Física, bens usados, desonerados, imobilizado/uso e consumo (tipos 07–10/99) e ST/Monofásico fora do art. 605, II.</li>
          <li><strong>Guarda mínima obrigatória de 5 (cinco) anos</strong> contados a partir do 1º período de utilização do crédito (Dec. nº 13.194/2026, art. 606, §§ 3º e 4º).</li>
          <li><strong>Atenção Operacional (<code>CBS_EST_PEND_05</code>):</strong> confirmar orientação operacional da RFB/SPED quanto ao preenchimento do Registro <code>0110</code> e código <code>DESC_EST</code> na EFD-Contribuições para optantes anteriormente dispensados da obrigação em 2026.</li>
        </ul>
      </div>
    </section>`
    : '';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Relatório Executivo Estoque CBS ${esc(dataBaseBr)} — ${esc(formatarCnpjAlfanumerico(lote.cnpj_matriz))}</title>
  <style>
${PORTELA_HEADER_CSS}
${PORTELA_FOOTER_CSS}
${RELATORIO_ESTOQUE_CSS}
  </style>
</head>
<body>
  <main class="container">
    ${headerHtml}
    ${secaoAdiRfb10Html}

    <section class="section">
      <div class="kpi-grid">
        <div class="kpi-card kpi-card--destaque">
          <div class="kpi-label">Crédito Total Apurado/Declarado (sujeito à homologação — CTN Art. 150)</div>
          <div class="kpi-value">${esc(fmtBrl(creditoEscrituradoTotal))}</div>
          <div class="kpi-sub">Total escriturado no Bloco F150 (12 parcelas mensais)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Crédito Legal Apurado (Precisão Exata)</div>
          <div class="kpi-value">${esc(fmtBrl(creditoLegalTotal))}</div>
          <div class="kpi-sub">Diferença arred.: ${esc(fmtBrl(diferencaArred))}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Crédito Potencial Recuperável</div>
          <div class="kpi-value">${esc(fmtBrl(creditoPotencialConsolidado))}</div>
          <div class="kpi-sub">${esc(contPendente)} parcela(s) em PENDENTE_ANALISE</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Créditos Contingentes Judiciais</div>
          <div class="kpi-value">${esc(fmtBrl(creditoContingente))}</div>
          <div class="kpi-sub">${esc(processosSemTransito.length)} processo(s) sem trânsito em julgado</div>
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-box">
          <strong>CNPJ Matriz (Alfanumérico)</strong>
          <span class="mono">${esc(formatarCnpjAlfanumerico(lote.cnpj_matriz))}</span>
        </div>
        <div class="meta-box">
          <strong>Competência PA / Método de Custeio</strong>
          <span class="mono">${esc(lote.pa_competencia)} · ${esc(lote.metodo_custeio)} (${esc(lote.dt_inventario)})</span>
        </div>
        <div class="meta-box">
          <strong>Status do Lote & Versão Normas</strong>
          <span class="mono">${esc(lote.status_lote)} · ${esc(lote.versao_normas ?? '2.0.0-normativo')}</span>
        </div>
        <div class="meta-box">
          <strong>Content Hash SHA-256 (Lote)</strong>
          <span class="mono">${esc(lote.content_hash_sha256 ?? 'PENDENTE_APURACAO')}</span>
        </div>
        <div class="meta-box">
          <strong>RFB SQLite SHA-256</strong>
          <span class="mono">${esc(lote.rfb_sqlite_sha256 ?? 'INDISPONIVEL_NO_LOTE')}</span>
        </div>
        <div class="meta-box">
          <strong>Aprovação Técnica</strong>
          <span>${esc(lote.aprovado_por ? `${lote.aprovado_por} (${lote.aprovado_em ?? ''})` : 'Aguardando aprovação formal')}</span>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">1. Quadro Resumo Segregado — Bloco A (AD_VALOREM R$) × Bloco B (AD_REM Unidade Física)</h2>
      <p>Em conformidade com a NT EFD-Contribuições 013/2026 e o Decreto nº 12.955/2026, valores monetários em reais (R$) e quantidades físicas tributadas por alíquota específica (<em>ad rem</em>) são mantidos em blocos estritamente segregados, consolidando em R$ apenas os créditos apurados.</p>

      <h3 style="margin:10px 0 4px; font-size:9.5pt; color:#334155;">Bloco A — Estoque AD_VALOREM (Valores em R$)</h3>
      <table>
        <thead>
          <tr>
            <th>Agrupamentos F150</th>
            <th class="num">VL_TOT_EST (R$)</th>
            <th class="num">EST_IMP (R$)</th>
            <th class="num">VL_BC_EST (R$)</th>
            <th class="num">PIS Mensal (R$)</th>
            <th class="num">COFINS Mensal (R$)</th>
            <th class="num">Crédito Escriturado (R$)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${esc(blocoAdValorem.grupos)} grupo(s)</td>
            <td class="num">${esc(fmtBrl(blocoAdValorem.vTot))}</td>
            <td class="num">${esc(fmtBrl(blocoAdValorem.estImp))}</td>
            <td class="num">${esc(fmtBrl(blocoAdValorem.vlBcEst))}</td>
            <td class="num">${esc(fmtBrl(blocoAdValorem.vlCredPis))}</td>
            <td class="num">${esc(fmtBrl(blocoAdValorem.vlCredCofins))}</td>
            <td class="num"><strong>${esc(fmtBrl(blocoAdValorem.creditoEscriturado))}</strong></td>
          </tr>
        </tbody>
      </table>

      ${
        blocoAdRemMap.size > 0
          ? `<h3 style="margin:12px 0 4px; font-size:9.5pt; color:#334155;">Bloco B — Importações AD_REM (Agrupadas por Unidade Física)</h3>
      <table>
        <thead>
          <tr>
            <th>Unidade Física</th>
            <th class="num">Quantidade Total</th>
            <th class="num">Exclusões / IMP</th>
            <th class="num">Base Física Elegível</th>
            <th class="num">PIS Mensal (R$)</th>
            <th class="num">COFINS Mensal (R$)</th>
            <th class="num">Crédito Escriturado (R$)</th>
          </tr>
        </thead>
        <tbody>${adRemRowsHtml}</tbody>
      </table>`
          : `<div class="alerta-info">Bloco B (Importações <em>ad rem</em>): nenhuma parcela enquadrada em DESC_EST 21/41 neste lote.</div>`
      }

      ${
        descEstExemploHtml
          ? `<ul style="margin:8px 0 0 18px; padding:0; font-size:8.5pt; color:#334155;">${descEstExemploHtml}</ul>`
          : ''
      }
    </section>

    <section class="section">
      <h2 class="section-title">2. Indicadores de Qualidade da Apuração e Conciliação Contábil</h2>
      <table>
        <thead>
          <tr>
            <th>Indicador</th>
            <th class="num">Valor</th>
            <th>Observação Normativa</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Itens de Inventário em ${esc(dataBaseBr)} / Parcelas Rastreadas</td>
            <td class="num">${esc(totalItens)} itens / ${esc(totalParcelas)} parcelas</td>
            <td>Levantamento único em ${esc(dataBaseIso)} (Decreto nº 12.955/2026, art. 608${dataBaseIso === '2026-12-31' ? ' — data-base opcional IRPJ/ECF/Bloco H' : ' c/c ADIs STF 8.053/8.071 e P&amp;R RFB Q1'})</td>
          </tr>
          <tr>
            <td>Cobertura Documental Idônea (NF-e / DI / DUIMP)</td>
            <td class="num">${esc(fmtPct(parcelasIdoneas, totalParcelas))} (${esc(parcelasIdoneas)}/${esc(totalParcelas)})</td>
            <td>Guarda mínima obrigatória de 5 anos contados a partir do 1º período de utilização do crédito (Decreto nº 12.955/2026 c/c Dec. nº 13.194/2026, art. 606 §§ 3º–4º e art. 610)</td>
          </tr>
          <tr>
            <td>Distribuição de Elegibilidade</td>
            <td class="num">E: ${esc(contElegivel)} | P: ${esc(contParcial)} | I: ${esc(contInelegivel)} | Pend: ${esc(contPendente)}</td>
            <td>Elegível / Elegível Parcial / Inelegível / Pendente de Análise</td>
          </tr>
          <tr>
            <td>Conciliação Inventário × Soma das Parcelas</td>
            <td class="num">${esc(fmtBrl(somaInventario))} × ${esc(fmtBrl(somaParcelas))} (Dif: ${esc(fmtBrl(divergenciaContabil))})</td>
            <td>${divergenciaContabil.eq(ZERO) ? 'Batimento contábil exato sem divergência' : 'Divergência identificada — revisar parcelas'}</td>
          </tr>
          <tr>
            <td>Status de Aprovação e Escrituração</td>
            <td class="num">${esc(lote.status_lote)}</td>
            <td>${esc(lote.ja_transmitiu_f150 ? `Transmitido (Recibo ant.: ${lote.num_rec_anterior ?? 'N/I'})` : 'Pré-transmissão EFD-Contribuições F150')}</td>
          </tr>
        </tbody>
      </table>
    </section>

    ${
      glosasMap.size > 0
        ? `<section class="section">
      <h2 class="section-title">3. Demonstrativo de Glosas por Motivo Legal e Regulamentar</h2>
      <table>
        <thead>
          <tr>
            <th>Motivo</th>
            <th>Regra</th>
            <th>Fundamento Legal (rules/estoque-cbs-regras.json)</th>
            <th class="num">Parcelas</th>
            <th class="num">Base / Parcela Excluída</th>
          </tr>
        </thead>
        <tbody>${glosasRowsHtml}</tbody>
      </table>
    </section>`
        : ''
    }

    ${
      pendenciasList.length > 0
        ? `<section class="section">
      <h2 class="section-title">4. Quadro de Pendências Documentais (PENDENTE_ANALISE) — Crédito Potencial Recuperável</h2>
      <p>Itens classificados como <code>PENDENTE_ANALISE</code> não compõem a escrituração F150 enquanto não saneada a lastro documental. Caso regularizados antes da transmissão, estima-se <strong>Crédito Potencial Recuperável de ${esc(fmtBrl(creditoPotencialConsolidado))}</strong> (9,25% estimado).</p>
      <table>
        <thead>
          <tr>
            <th>SKU</th>
            <th>Descrição do Item</th>
            <th>Motivo</th>
            <th class="num">Valor Inventário (R$)</th>
            <th class="num">Crédito Potencial Recuperável (R$)</th>
          </tr>
        </thead>
        <tbody>${pendenciasRowsHtml}</tbody>
      </table>
      ${pendenciasList.length > 150 ? `<div class="alerta-info">Exibindo os primeiros 150 de ${esc(pendenciasList.length)} itens pendentes (listagem integral em 04_EXCLUSOES_E_PENDENCIAS/pendencias_documentais.xlsx).</div>` : ''}
    </section>`
        : ''
    }

    ${
      processosSemTransito.length > 0 || creditoContingente.gt(ZERO)
        ? `<section class="section">
      <h2 class="section-title">5. Créditos Contingentes em Discussão Judicial (Sem Trânsito em Julgado)</h2>
      <div class="alerta-info">
        <strong>Tratamento Escritural Obrigatório:</strong> Para processos judiciais (<code>IND_PROC = 1</code>) sem trânsito em julgado, a escrituração do Registro <code>F150</code> utilizou estritamente a regra legal padrão e <strong>omitiu o Registro <code>F159</code></strong> (conforme NT EFD-Contribuições 013/2026). Valor contingente em discussão: <strong>${esc(fmtBrl(creditoContingente))}</strong>.
      </div>
      <table>
        <thead>
          <tr>
            <th>Nº Processo (CNJ)</th>
            <th>Indicador</th>
            <th>Trânsito em Julgado</th>
            <th>Descrição / Decisão</th>
          </tr>
        </thead>
        <tbody>
          ${processosSemTransito
            .map(
              (pr) => `
          <tr>
            <td class="mono">${esc(pr.num_proc)}</td>
            <td class="mono">IND_PROC=${esc(pr.ind_proc)}</td>
            <td>NÃO</td>
            <td>${esc(pr.desc_dec_jud ?? 'Aguardando trânsito em julgado para eventual retificação F150/F159')}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </section>`
        : ''
    }

    <section class="section">
      <h2 class="section-title">6. Conciliação de Arredondamento e Espelho do Registro 1980 (PGE)</h2>
      <table>
        <thead>
          <tr>
            <th>Crédito Legal Apurado</th>
            <th>Crédito Escriturado (F150)</th>
            <th>Diferença de Arredondamento</th>
            <th>Espelho Registro 1980 (Gerado pelo PGE — Omitido no TXT)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="num">${esc(fmtBrl(creditoLegalTotal))}</td>
            <td class="num"><strong>${esc(fmtBrl(creditoEscrituradoTotal))}</strong></td>
            <td class="num">${esc(fmtBrl(diferencaArred))}</td>
            <td class="mono">${esc(spedResultado.espelho1980.linhaEspelho)}</td>
          </tr>
        </tbody>
      </table>
      <div class="alerta-info">${esc(spedResultado.espelho1980.avisoPge)}</div>
    </section>

    ${
      itensMemoriaRowsHtml
        ? `<section class="section">
      <h2 class="section-title">6B. Demonstrativo Analítico de Cálculo por Produto (SKU) (Art. 606/610)</h2>
      <table>
        <thead>
          <tr>
            <th>SKU</th>
            <th>Descrição</th>
            <th>NCM</th>
            <th>Tipo</th>
            <th class="num">Qtd</th>
            <th class="num">Custo Unit.</th>
            <th class="num">Custo Total IRPJ</th>
            <th class="num">Exclusões (EST_IMP)</th>
            <th class="num">Base Elegível</th>
            <th>Alíquota / Regra</th>
            <th class="num">Crédito CBS Total</th>
            <th class="num">Parcela 1/12</th>
            <th>Status / Motivo</th>
          </tr>
        </thead>
        <tbody>${itensMemoriaRowsHtml}</tbody>
      </table>
      ${
        produtosConsolidados.length > 200
          ? `<div class="alerta-info">Exibindo os primeiros 200 de ${esc(produtosConsolidados.length)} produtos consolidados (listagem integral sem truncamento em 03_MEMORIA_CALCULO/calculo_por_produto.xlsx no Dossiê ZIP).</div>`
          : ''
      }
    </section>`
        : ''
    }

    ${
      trilhaOverridesRowsHtml
        ? `<section class="section">
      <h2 class="section-title">6C. Trilha de Overrides e Decisões de Saneamento Fino (Art. 606 §§ 3º–4º)</h2>
      <table>
        <thead>
          <tr>
            <th>Data/Hora</th>
            <th>SKU</th>
            <th>Campo</th>
            <th>Antes → Depois</th>
            <th>Justificativa</th>
            <th>Responsável</th>
          </tr>
        </thead>
        <tbody>${trilhaOverridesRowsHtml}</tbody>
      </table>
    </section>`
        : `<section class="section">
      <h2 class="section-title">6C. Trilha de Overrides e Decisões de Saneamento Fino (Art. 606 §§ 3º–4º)</h2>
      <div class="alerta-info">Nenhum override manual de saneamento fino registrado neste lote até o momento.</div>
    </section>`
    }

    ${renderSecaoConciliacaoSpedHtml(completo.ultimaConciliacaoSped)}

    <section class="section">
      <h2 class="section-title">7. Cronograma de Aproveitamento (12 Parcelas Mensais) e Fila de Estornos Pós-Envio (Art. 611)</h2>
      <div class="alerta-legal">
        <strong>Restrição Legal de Utilização (LC nº 214/2025, art. 381, § 4º; Decreto nº 12.955/2026, art. 607, § 4º):</strong> O crédito presumido de CBS sobre estoque de abertura somente pode ser utilizado em 12 parcelas mensais iguais e sucessivas, mediante <strong>compensação exclusiva com débitos da própria CBS</strong>, sendo expressamente <strong>vedado o ressarcimento em espécie</strong> ou compensação com outros tributos. Parcelas não absorvidas no mês acumulam saldo para períodos subsequentes.
      </div>
      <table>
        <thead>
          <tr>
            <th class="num">Parcela</th>
            <th>Competência</th>
            <th class="num">Valor da Parcela</th>
            <th class="num">Utilizado</th>
            <th class="num">Estornado</th>
            <th class="num">Saldo Acumulado</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${cronogramaRowsHtml}</tbody>
      </table>

      ${
        eventosPos.length > 0
          ? `<h3 style="margin:12px 0 4px; font-size:9.5pt; color:#334155;">Fila de Estornos Pós-Envio (Decreto nº 12.955/2026, art. 611)</h3>
      <table>
        <thead>
          <tr>
            <th>Tipo Evento</th>
            <th>Data/Hora</th>
            <th>Chave Doc. Evento</th>
            <th class="num">Valor Fiscal</th>
            <th class="num">Crédito Afetado</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${eventosPos
            .map(
              (ev) => `
          <tr>
            <td class="mono">${esc(ev.tipo_evento)}</td>
            <td class="mono">${esc(ev.dt_hora_evento)}</td>
            <td class="mono">${esc(ev.chave_doc_evento ?? '-')}</td>
            <td class="num">${esc(fmtBrl(ev.valor_fiscal_evento))}</td>
            <td class="num">${esc(fmtBrl(ev.credito_afetado))}</td>
            <td><span class="badge">${esc(ev.status_processamento)}</span></td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>`
          : `<div class="alerta-info">Nenhum evento subsequente pós-transmissão (Art. 611) registrado até a emissão deste relatório.</div>`
      }
    </section>

    <section class="section">
      <h2 class="section-title">8. Termo de Responsabilidade Técnica e Integridade</h2>
      <p>A apuração retratada neste documento foi executada de forma integralmente determinística sobre os documentos e registros de inventário em ${esc(dataBaseBr)} fornecidos pelo contribuinte. Os valores declarados permanecem sujeitos à homologação fiscal pela Administração Tributária nos termos do art. 150 do Código Tributário Nacional (CTN). Documentação suporte e memória individualizada devem ser mantidas em guarda mínima obrigatória de 5 (cinco) anos contados a partir do 1º período de utilização do crédito (Dec. nº 13.194/2026, art. 606, §§ 3º–4º).</p>
      <div class="assinatura-grid">
        <div class="assinatura-box">
          <strong>${esc(responsavel)}</strong><br />
          ${esc(crc)}<br />
          Lote ID: <span class="mono">${esc(lote.id)}</span>
        </div>
        <div class="assinatura-box">
          <strong>Integridade Criptográfica (WORM)</strong><br />
          Content Hash: <span class="mono">${esc(lote.content_hash_sha256 ?? 'PENDENTE')}</span><br />
          Motor Portela ${esc(PORTELA_VERSION)}
        </div>
      </div>
    </section>

    <footer class="rel-footer">
      <div class="rel-footer__row">
        <span class="rel-footer__brand">Contabilidade Portela · Engenharia Tributária</span>
        <span class="rel-footer__copy">${esc(PORTELA_VERSION)} · Estoque de Abertura CBS (LC 214/2025)</span>
      </div>
      <div class="rel-footer__hash">SHA-256 Apuração: ${esc(lote.content_hash_sha256 ?? 'N/A')}</div>
    </footer>
  </main>
</body>
</html>`;
}
