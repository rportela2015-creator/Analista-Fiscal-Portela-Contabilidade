/**
 * Motor de Relatórios Fiscais para Parametrização de ERP
 * Suporta Modo Resumido (somente campo e código) e Modo Detalhado (com citação legal).
 * Totalmente puro, tipado e seguro contra XSS (interpolação via esc()).
 */

import { esc } from './relatorio';
import { consultarMetadadosCbenefPr } from './engine/tabelas-pr';
import { REGEX_CST_IPI_OFICIAL, resolverTributacaoSaida } from './fiscal/matriz-tributaria-saida';
import type { CustoCpc16Segregado } from './types/item-fiscal-auditado';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from './types/persistencia-fiscal';
import {
  formatarStatusReformaSaneamento,
  resolverRastreabilidadeSnapshot,
  type RastreabilidadeSnapshotFiscal,
  type SaneamentoNcmAuditado,
} from './fiscal/saneamento-ncm';
import {
  PORTELA_COPYRIGHT,
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from './relatorio-header';
import {
  formatarSeloContextoTemporal,
  normalizarContextoTemporalRegime,
  type ContextoTemporalRegimeFiscal,
  type VigenciaReformaTributaria,
} from './fiscal/contexto-temporal-regime';
import type { EspelhoProjecaoItemRelatorio } from './types/de-para-fiscal';

export interface ParametrosErpItem {
  cProd?: string;
  xProd?: string;
  ncm?: string;
  descricaoNcm?: string;
  cest?: string;
  cfop?: string;
  cstIcms?: string;
  csosn?: string;
  cBenef?: string;
  aliqIcms?: string;
  cstIpi?: string;
  aliqIpi?: string;
  cstPis?: string;
  aliqPis?: string;
  cstCofins?: string;
  aliqCofins?: string;
  cstIbsCbs?: string;
  cClassTrib?: string;
  descricaoClassTrib?: string;
  fundamentoClassTrib?: string;
  aliqCbs?: string;
  aliqIbsUf?: string;
  aliqIbsMun?: string;
  isTributa?: boolean;
  cstIs?: string;
  cClassTribIs?: string;
  aliqIsAdv?: string;
  aliqIsAre?: string;
  permiteCredito?: boolean;
  instrucao?: string;
  custoCpc16?: CustoCpc16Segregado;
  saneamentoNcm?: SaneamentoNcmAuditado;
  decisaoPersistida?: DecisaoSaneamentoProduto | null;
  espelhoRelatorio?: EspelhoProjecaoItemRelatorio;
  fecopPrPct?: number;
}

function fmtBrlCpc(v?: number): string {
  const n = Number(v || 0);
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderBlocoCustoCpc16Txt(custo?: CustoCpc16Segregado): string {
  if (!custo) return '';
  let s = `  [SEGREGAÇÃO DE CUSTOS CPC 16 (R1)]\n`;
  s += `    - Valor Produtos Líquido (vProd - Desc): ${fmtBrlCpc(custo.valorProdutoLiquido)}\n`;
  s += `    - Frete NF-e + Despesas: ${fmtBrlCpc(custo.freteNfe + custo.seguroNfe + custo.outrasDespesasNfe)} | Frete CT-e FOB Rateado: ${fmtBrlCpc(custo.freteCteFob)}\n`;
  s += `    - Tributos Não Recuperáveis: ${fmtBrlCpc(custo.tributosNaoRecuperaveis.total)} (IPI: ${fmtBrlCpc(custo.tributosNaoRecuperaveis.ipi)}, ST: ${fmtBrlCpc(custo.tributosNaoRecuperaveis.icmsSt)}, DIFAL/Antec.: ${fmtBrlCpc(custo.tributosNaoRecuperaveis.difalOuAntecipacao)})\n`;
  s += `    - Créditos Recuperáveis Deduzidos: -${fmtBrlCpc(custo.creditosRecuperaveis.total)} (ICMS: ${fmtBrlCpc(custo.creditosRecuperaveis.icmsTotal)}, PIS/COFINS: ${fmtBrlCpc(custo.creditosRecuperaveis.pisCofinsTotal)}, IPI: ${fmtBrlCpc(custo.creditosRecuperaveis.ipi)}, IBS/CBS: ${fmtBrlCpc(custo.creditosRecuperaveis.ibs + custo.creditosRecuperaveis.cbs)})\n`;
  s += `    - CMV Líquido Total: ${fmtBrlCpc(custo.cmvLiquidoTotal)} | CMV Líquido Unitário (${esc(String(custo.quantidade))}): ${fmtBrlCpc(custo.cmvLiquidoUnitario)}\n`;
  return s;
}

function renderBlocoCustoCpc16Html(custo?: CustoCpc16Segregado): string {
  if (!custo) return '';
  return `
      <div style="margin: 12px 16px; padding: 10px 14px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px;">
        <div style="font-weight: 700; color: #166534; font-size: 0.88rem; margin-bottom: 6px;">Segregação de Custos de Entrada (CPC 16 R1)</div>
        <table style="width: 100%; border-collapse: collapse; font-size: 0.83rem;">
          <thead>
            <tr>
              <th>vProd Líq.</th>
              <th>Frete NF-e</th>
              <th>Frete CT-e FOB</th>
              <th>Tributos Não Recup.</th>
              <th>Créditos Recup.</th>
              <th>CMV Líquido Unit.</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="mono">${esc(fmtBrlCpc(custo.valorProdutoLiquido))}</td>
              <td class="mono">${esc(fmtBrlCpc(custo.freteNfe + custo.seguroNfe + custo.outrasDespesasNfe))}</td>
              <td class="mono">${esc(fmtBrlCpc(custo.freteCteFob))}</td>
              <td class="mono" style="color: #b91c1c;">+${esc(fmtBrlCpc(custo.tributosNaoRecuperaveis.total))}</td>
              <td class="mono" style="color: #15803d;">-${esc(fmtBrlCpc(custo.creditosRecuperaveis.total))}</td>
              <td class="mono" style="color: #166534;"><strong>${esc(fmtBrlCpc(custo.cmvLiquidoUnitario))}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>`;
}

function renderBlocoSaneamentoNcmTxt(
  san?: SaneamentoNcmAuditado,
  ncmEntradaFallback?: string,
  rastreabilidade?: Partial<RastreabilidadeSnapshotFiscal> | null
): string {
  if (!san) return '';
  if (!san.overrideAtivo && san.aderencia.statusAderencia === 'ADERENTE') return '';
  const orig = ncmEntradaFallback || san.aderencia.ncmInformado || 'N/A';
  const trace = resolverRastreabilidadeSnapshot(rastreabilidade);
  let s = `  [DIVERGÊNCIAS DE CLASSIFICAÇÃO & SANEAMENTO NCM (ENTRADA XML × SAÍDA ERP)]\n`;
  s += `    - Rastreabilidade Snapshot: mode=${trace.mode} | snapshotSha256=${trace.snapshotSha256} | normasVigentes=${trace.normasVigentes.join('; ')}\n`;
  s += `    - Aderência xProd × NCM: ${san.aderencia.statusAderencia} (Score: ${san.aderencia.scoreAderencia}%)\n`;
  s += `    - NCM Entrada XML (Imutável): ${orig} | NCM Saneado Saída: ${san.ncmSaneadoSaida || 'Não aplicado'}\n`;
  if (san.justificativaPericial) {
    s += `    - Justificativa Pericial: ${san.justificativaPericial}\n`;
  }
  if (san.impactoAntesDepois) {
    const imp = san.impactoAntesDepois;
    const refAntes = formatarStatusReformaSaneamento(imp.antes).rotulo;
    const refDepois = formatarStatusReformaSaneamento(imp.depois).rotulo;
    s += `    - Impacto Antes × Depois: Δ ICMS PR ${imp.deltaAliqIcmsPrPct >= 0 ? '+' : ''}${imp.deltaAliqIcmsPrPct}% | Δ DIFAL ${fmtBrlCpc(imp.deltaDifalTotal)} | Δ CMV Unit. ${fmtBrlCpc(imp.deltaCmvUnitario)} | LC 214: ${refAntes} -> ${refDepois}\n`;
  }
  s += `    - Orientação CC-e: ${san.orientacaoOperacional}\n`;
  return s;
}

function renderBlocoSaneamentoNcmHtml(
  san?: SaneamentoNcmAuditado,
  ncmEntradaFallback?: string,
  rastreabilidade?: Partial<RastreabilidadeSnapshotFiscal> | null
): string {
  if (!san) return '';
  if (!san.overrideAtivo && san.aderencia.statusAderencia === 'ADERENTE') return '';
  const orig = ncmEntradaFallback || san.aderencia.ncmInformado || 'N/A';
  const imp = san.impactoAntesDepois;
  const trace = resolverRastreabilidadeSnapshot(rastreabilidade);
  const reformaResumo = imp
    ? `${formatarStatusReformaSaneamento(imp.antes).rotulo} → ${formatarStatusReformaSaneamento(imp.depois).rotulo}`
    : '';
  return `
      <div style="margin: 12px 16px; padding: 12px 14px; background: #fffbeb; border: 1px solid #fcd34d; border-left: 4px solid #d97706; border-radius: 6px; font-size: 0.84rem;">
        <div style="font-weight: 700; color: #92400e; margin-bottom: 6px;">Divergências de Classificação &amp; Saneamento NCM (Entrada XML × Saída ERP)</div>
        <div style="margin-bottom: 6px; padding: 6px 8px; background: #fef3c7; border-radius: 4px; font-size: 0.78rem; color: #78350f;">
          <strong>Rastreabilidade Snapshot:</strong> <code>mode=${esc(trace.mode)}</code> &middot; <strong>snapshotSha256:</strong> <span class="mono">${esc(trace.snapshotSha256)}</span><br/>
          <strong>normasVigentes:</strong> ${esc(trace.normasVigentes.join(' | '))}
        </div>
        <div><strong>Status Aderência:</strong> ${esc(san.aderencia.statusAderencia)} (${esc(String(san.aderencia.scoreAderencia))}%) &middot; <strong>Entrada XML:</strong> <span class="mono">${esc(orig)}</span> &middot; <strong>Saída Saneada:</strong> <span class="mono">${esc(san.ncmSaneadoSaida || 'Pendente')}</span></div>
        ${san.justificativaPericial ? `<div style="margin-top: 4px;"><strong>Justificativa Pericial:</strong> ${esc(san.justificativaPericial)}</div>` : ''}
        ${imp ? `<div style="margin-top: 4px;"><strong>Impacto Antes × Depois:</strong> Δ ICMS PR ${esc(String(imp.deltaAliqIcmsPrPct))}% &middot; Δ DIFAL ${esc(fmtBrlCpc(imp.deltaDifalTotal))} &middot; Δ CMV Unit. ${esc(fmtBrlCpc(imp.deltaCmvUnitario))} &middot; <strong>LC 214:</strong> ${esc(reformaResumo)}</div>` : ''}
        <div style="margin-top: 6px; color: #78350f; font-size: 0.8rem;"><strong>Orientação Legal CC-e:</strong> ${esc(san.orientacaoOperacional)}</div>
      </div>`;
}

export interface ParametrosErpContexto {
  empresaId?: string;
  emitente?: {
    cnpj?: string;
    ie?: string;
    nome?: string;
    municipioIbge?: string;
    uf?: string;
    regime?: string;
    crt?: string;
    regApIBSCBSSN?: string;
  };
  destinatario?: {
    cnpjCpf?: string;
    ie?: string;
    nome?: string;
    uf?: string;
    indIEDest?: string;
  };
  operacao?: {
    tipo?: string;
    finalidade?: string;
    modelo?: string;
    anoReforma?: number;
    dataFatoGerador?: string;
    vigencia?: VigenciaReformaTributaria;
    snapshotSha256?: string;
  };
}

function resolverContextoTemporalErp(
  payload: ParametrosErpPayload,
  traceFooter: RastreabilidadeSnapshotFiscal
): ContextoTemporalRegimeFiscal {
  const ctx = payload.contexto;
  return normalizarContextoTemporalRegime({
    empresaId: ctx.empresaId,
    regimeTributario: ctx.emitente?.regime || 'presumido',
    regApIBSCBSSN: ctx.emitente?.regApIBSCBSSN,
    dataFatoGerador: ctx.operacao?.dataFatoGerador,
    vigencia: ctx.operacao?.vigencia,
    anoCalendario: ctx.operacao?.anoReforma || 2026,
    snapshotSha256: ctx.operacao?.snapshotSha256 || traceFooter.snapshotSha256,
  });
}

export interface ParametrosErpPayload {
  contexto: ParametrosErpContexto;
  itens: ParametrosErpItem[];
  rastreabilidadeSnapshot?: Partial<RastreabilidadeSnapshotFiscal>;
  decisoesPersistidas?: Record<string, DecisaoSaneamentoProduto> | null;
}

function resolverDecisaoItemPayload(
  item: ParametrosErpItem,
  decisoes?: Record<string, DecisaoSaneamentoProduto> | null
): DecisaoSaneamentoProduto | undefined {
  if (item.decisaoPersistida) return item.decisaoPersistida;
  if (!decisoes) return undefined;
  const ncmRef = item.saneamentoNcm?.aderencia?.ncmInformado || item.ncm;
  const chave = gerarChaveProdutoSaneamento({
    codigoProduto: item.cProd,
    ncmOriginal: ncmRef,
    descricao: item.xProd || item.descricaoNcm,
  });
  if (Object.hasOwn(decisoes, chave)) return decisoes[chave];
  if (item.cProd) {
    const chaveSemCod = gerarChaveProdutoSaneamento({
      codigoProduto: '',
      ncmOriginal: ncmRef,
      descricao: item.xProd || item.descricaoNcm,
    });
    if (Object.hasOwn(decisoes, chaveSemCod)) return decisoes[chaveSemCod];
  }
  return undefined;
}

/**
 * Mescla decisões granulares persistidas sobre o item de ERP (DEP-6 preservado).
 */
export function mesclarItemErpComDecisao(
  item: ParametrosErpItem,
  decisao?: DecisaoSaneamentoProduto | null
): ParametrosErpItem {
  if (!decisao) return item;
  const ncmSel = String(decisao.ncmSaneadoSaida || '').replace(/\D/g, '');
  const cestSel = String(decisao.cestSelecionado || '').replace(/\D/g, '');
  const cfopSel = String(decisao.cfopSaidaSelecionado || '').replace(/\D/g, '');
  const cstIcmsSel = String(decisao.cstCsosnSaidaSelecionado || '').replace(/\D/g, '');
  const cBenefSel = String(decisao.cBenefSelecionado || '').trim().toUpperCase();
  const cstIpiSel = String(decisao.cstIpiSelecionado || '').replace(/\D/g, '');
  const cstPisSel = String(decisao.cstPisCofinsSelecionado || '').replace(/\D/g, '');
  const cClassSel = String(decisao.cClassTribSelecionado || '').replace(/\D/g, '');
  const cstIbsSel = String(decisao.cstIbsCbsSelecionado || '').replace(/\D/g, '');

  return {
    ...item,
    ncm: ncmSel.length === 8 ? ncmSel : item.ncm,
    cest: cestSel.length === 7 ? cestSel : item.cest,
    cfop: /^[567]\d{3}$/.test(cfopSel) ? cfopSel : item.cfop,
    ...(cstIcmsSel.length === 3
      ? { csosn: cstIcmsSel, cstIcms: undefined }
      : cstIcmsSel.length === 2
        ? { cstIcms: cstIcmsSel, csosn: undefined }
        : {}),
    ...(cBenefSel ? { cBenef: cBenefSel } : {}),
    ...(cstIpiSel.length === 2 ? { cstIpi: cstIpiSel } : {}),
    ...(cstPisSel.length === 2 ? { cstPis: cstPisSel, cstCofins: cstPisSel } : {}),
    ...(cClassSel.length === 6
      ? {
          cClassTrib: cClassSel,
          cstIbsCbs: cstIbsSel.length === 3 ? cstIbsSel : item.cstIbsCbs,
        }
      : {}),
  };
}

export interface CampoLegalErp {
  campo: string;
  tagXml: string;
  codigo: string;
  descricao?: string;
  normaLegal: string;
  dispositivo: string;
  fundamento: string;
}

const DISPENSA_SIMPLES_2026_TEXTO =
  '— (Apuração no DAS — LC 123/2006; dispensado em 2026 fora da opção híbrida — Ato Conjunto RFB/CGIBS nº 01/2025)';

function sincronizarCfopNaInstrucao(instrucao: string | undefined, cfopSsot: string): string | undefined {
  if (!instrucao) return instrucao;
  const cfopDig = String(cfopSsot || '').replace(/\D/g, '');
  if (cfopDig.length !== 4) return instrucao;
  return instrucao.replace(/\bCFOP\s+(\d\.?\d{3})\b/gi, `CFOP ${cfopDig}`);
}

/** Tabela de fundamentação legal pericial para cada campo de codificação no ERP */
export function mapearCamposLegais(rawItem: ParametrosErpItem, ctx: ParametrosErpContexto): CampoLegalErp[] {
  const itemBase = mesclarItemErpComDecisao(rawItem, rawItem.decisaoPersistida);
  const esp = rawItem.espelhoRelatorio;
  const item: ParametrosErpItem = esp
    ? {
        ...itemBase,
        xProd: itemBase.xProd || esp.xProd,
        ncm: esp.ncm || itemBase.ncm,
        cest: esp.cest || itemBase.cest,
        cfop: esp.cfop || itemBase.cfop,
        ...(esp.csosn
          ? { csosn: esp.csosn, cstIcms: undefined }
          : esp.cstIcms
            ? { cstIcms: esp.cstIcms, csosn: undefined }
            : {}),
        ...(esp.cBenef && esp.cBenef !== 'SEM_CBENEF' ? { cBenef: esp.cBenef } : {}),
        ...(esp.cstIpi ? { cstIpi: esp.cstIpi } : {}),
        ...(esp.cstPisCofins ? { cstPis: esp.cstPisCofins, cstCofins: esp.cstPisCofins } : {}),
        ...(esp.cstIbsCbs ? { cstIbsCbs: esp.cstIbsCbs } : {}),
        ...(esp.cClassTrib && esp.cClassTrib !== 'A_CONFIRMAR' ? { cClassTrib: esp.cClassTrib } : {}),
        fecopPrPct: esp.fecopPrPct,
      }
    : itemBase;
  const ano = ctx.operacao?.anoReforma || 2026;
  const crtNorm = String(ctx.emitente?.crt || '').trim();
  const regApSn = ctx.emitente?.regApIBSCBSSN;
  const regimeNorm = String(ctx.emitente?.regime || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const ehHibrido =
    regimeNorm === 'simples_hibrido' ||
    regimeNorm === 'sn_hibrido' ||
    regApSn === '1';
  const isSimples =
    ehHibrido ||
    regimeNorm === 'simples' ||
    regimeNorm === 'simples_nacional' ||
    regimeNorm === 'sn' ||
    regimeNorm === 'mei' ||
    crtNorm === '1' ||
    crtNorm === '2' ||
    crtNorm === '4';

  const cestNorm = String(item.cest || '').replace(/\D/g, '');
  const cfopLimpo = String(item.cfop || '').replace(/\D/g, '');
  const icmsBruto = String(isSimples ? item.csosn || '' : item.cstIcms || '').replace(/\D/g, '');
  const temSt =
    ['5405', '6405', '5403', '6403', '5401', '6401'].includes(cfopLimpo) ||
    ['500', '201', '202', '60', '10', '70'].includes(icmsBruto) ||
    (Boolean(cestNorm.length === 7) &&
      !['5101', '5102', '6101', '6102', '5910', '6910', '5911', '6911'].includes(cfopLimpo) &&
      !['00', '20', '40', '41', '51', '101', '102', '400'].includes(icmsBruto));

  const ieDestUpper = String(ctx.destinatario?.ie || '').trim().toUpperCase();
  const indIe = String(ctx.destinatario?.indIEDest || '').trim();
  const cnpjDestDig = String(ctx.destinatario?.cnpjCpf || '').replace(/\D/g, '');
  const destinatarioContribuinte =
    indIe === '9' || indIe === '2' || ieDestUpper === 'ISENTO'
      ? false
      : indIe === '1'
      ? true
      : cnpjDestDig.length === 11 && !ieDestUpper
      ? false
      : Boolean(ieDestUpper || !indIe);

  const ssot = resolverTributacaoSaida({
    ncm: item.ncm,
    descricao: item.descricaoNcm || item.xProd,
    regime: ctx.emitente?.regime || (isSimples ? 'simples' : 'presumido'),
    crt: ctx.emitente?.crt,
    ufOrigem: ctx.emitente?.uf,
    ufDestino: ctx.destinatario?.uf,
    operacao:
      ctx.operacao?.tipo === 'interestadual' ||
      ctx.operacao?.tipo === 'exportacao' ||
      ctx.operacao?.tipo === 'importacao'
        ? ctx.operacao.tipo
        : 'interna',
    finalidade: ctx.operacao?.finalidade,
    destinatarioContribuinte,
    temSt,
    anoBase: ano,
    sujeitoImpostoSeletivo: item.isTributa,
    regApIBSCBSSN: regApSn as '' | '0' | '1' | '2' | undefined,
  });

  const cfopResolvido = (() => {
    const tipoOp = ctx.operacao?.tipo || 'interna';
    const prefixoEsperado =
      tipoOp === 'exportacao' ? '7' : tipoOp === 'interestadual' ? '6' : '5';
    const cfopSaidaValido = (cod?: string | null) => {
      const dig = String(cod || '').replace(/\D/g, '');
      return /^[567]\d{3}$/.test(dig) ? dig : '';
    };
    const decDig = cfopSaidaValido(item.decisaoPersistida?.cfopSaidaSelecionado);
    if (decDig && decDig.startsWith(prefixoEsperado)) {
      return decDig;
    }
    const itemDig = cfopSaidaValido(item.cfop);
    if (itemDig && item.cfop) {
      if (itemDig === ssot.cfop) return item.cfop;
      if (
        tipoOp === 'interestadual' &&
        ((itemDig === '6102' && ssot.cfop === '6108') ||
          (itemDig === '6108' && ssot.cfop === '6102'))
      ) {
        return ssot.cfop;
      }
      if (itemDig.startsWith(prefixoEsperado)) {
        return item.cfop;
      }
    }
    return ssot.cfop;
  })();

  const codigoIcmsNormalizado = (() => {
    if (isSimples) {
      return icmsBruto.length === 3 ? icmsBruto : ssot.cstOuCsosnIcms;
    }
    if (icmsBruto.length === 2) return icmsBruto;
    if (icmsBruto.length === 3 && icmsBruto.startsWith('0')) {
      const two = icmsBruto.slice(1, 3);
      return two === '00' && temSt ? ssot.cstOuCsosnIcms : two;
    }
    return ssot.cstOuCsosnIcms;
  })();

  const finNorm = String(ctx.operacao?.finalidade || '').trim().toLowerCase();
  const ehRevendaComercial = !finNorm || /comercial|revenda|varejo/.test(finNorm);

  const codigoIpiNormalizado = (() => {
    const rawIpi = String(item.cstIpi || '').trim();
    const m2 = /\b(\d{2})\b/.exec(rawIpi);
    if (m2 && REGEX_CST_IPI_OFICIAL.test(m2[1])) {
      if (m2[1] === '99' && (ehRevendaComercial || isSimples)) return '53';
      return m2[1];
    }
    return ssot.cstIpi;
  })();

  const codigoPisNormalizado = (() => {
    const rawPis = String(item.cstPis || item.cstCofins || '').replace(/\D/g, '');
    if (rawPis && rawPis !== '13' && rawPis.length === 2) return rawPis;
    return ssot.cstPisCofins;
  })();

  const simplesSemHibrido = isSimples && !ehHibrido;
  const dispensadoSimples2026 = simplesSemHibrido && ano <= 2026;
  const cstIbsBruto = String(item.cstIbsCbs || '').replace(/\D/g, '');
  const cClassBruto = String(item.cClassTrib || '').replace(/\D/g, '');
  const ehDesenqEspurio = simplesSemHibrido && (cstIbsBruto === '811' || cClassBruto === '811003');
  const cstIbsCodigo = dispensadoSimples2026
    ? DISPENSA_SIMPLES_2026_TEXTO
    : simplesSemHibrido && (!cstIbsBruto || ehDesenqEspurio)
    ? '— (Apuração no DAS — LC 123/2006)'
    : !cstIbsBruto || ehDesenqEspurio
    ? 'A_CONFIRMAR (DEP-6)'
    : cstIbsBruto;
  const cClassCodigo = dispensadoSimples2026
    ? DISPENSA_SIMPLES_2026_TEXTO
    : simplesSemHibrido && (!cClassBruto || ehDesenqEspurio)
    ? '— (Apuração no DAS — LC 123/2006)'
    : !cClassBruto || ehDesenqEspurio
    ? 'A_CONFIRMAR (DEP-6)'
    : cClassBruto;

  const campos: CampoLegalErp[] = [
    {
      campo: 'NCM (Nomenclatura Comum do Mercosul)',
      tagXml: 'prod/NCM',
      codigo: item.ncm || '— a parametrizar —',
      descricao: item.descricaoNcm || 'Classificação fiscal mercantil',
      normaLegal: 'Decreto Federal nº 97.409/1988 (Convenção Internacional do SH); Resolução Gecex nº 926/2026 (CAMEX); IN RFB nº 2.169/2023 (NESH)',
      dispositivo: 'RGI 1 (texto da posição 4D) e RGI 6 (desdobramento em subitem de 8D)',
      fundamento: 'A NCM é o eixo estruturante da classificação da mercadoria. Determina o tratamento aduaneiro (II), IPI e vinculação às tabelas de desoneração da LC 214/2025.'
    },
    {
      campo: 'CEST (Código Especificador da ST)',
      tagXml: 'prod/CEST',
      codigo: item.cest || '— não aplicável —',
      descricao: item.cest ? 'Sujeito ao regime de substituição tributária' : 'Mercadoria sem previsão de ST no convênio',
      normaLegal: 'Convênio ICMS nº 142/2018 (CONFAZ); Lei Complementar nº 87/1996 (Lei Kandir)',
      dispositivo: 'Cláusula 21ª e Anexos I a XXVIII do Convênio ICMS 142/2018; art. 8º da LC 87/1996',
      fundamento: 'Identificação obrigatória nos documentos fiscais para mercadorias passíveis de retenção do ICMS-ST no destino.'
    },
    {
      campo: 'CFOP (Código Fiscal de Operações e Prestações)',
      tagXml: 'prod/CFOP',
      codigo: cfopResolvido,
      descricao: `Operação ${ctx.operacao?.tipo || 'interna'} / Finalidade ${ctx.operacao?.finalidade || 'comercialização'}`,
      normaLegal: 'Convênio S/Nº de 15/12/1970 (CONFAZ); Ajustes SINIEF nº 49/2025 e nº 27/2026',
      dispositivo: 'Tabela de CFOP anexa ao Convênio S/N de 1970 (grupos 1/2/3 entrada, 5/6/7 saída)',
      fundamento: 'Define a natureza jurídica e circulatória da operação mercantil no território nacional e exterior.'
    },
    {
      campo: isSimples ? 'CSOSN (Simples Nacional)' : 'CST do ICMS (Regime Normal)',
      tagXml: isSimples ? 'ICMS/CSOSN' : 'ICMS/CST',
      codigo: codigoIcmsNormalizado,
      descricao: `${item.aliqIcms ? `Alíquota ICMS: ${item.aliqIcms}` : 'Conforme regime e UF de destino'}${(item.fecopPrPct ?? 0) > 0 ? ` | FECOP (PR): ${Number(item.fecopPrPct).toFixed(2).replace('.', ',')}%` : ''}`,
      normaLegal: isSimples
        ? 'Lei Complementar nº 123/2006; Resolução CGSN nº 140/2018 / Resol. CGSN nº 186/2026; Ajuste SINIEF nº 19/2012'
        : 'Lei Complementar nº 87/1996 (Lei Kandir); Convênio SINIEF s/nº de 15/12/1970 (Tabela B)',
      dispositivo: isSimples ? 'Art. 18 da LC 123/2006 e Tabela B do Anexo do Ajuste SINIEF 19/2012' : 'Art. 12 da LC 87/1996 e Tabela B do Convênio SINIEF s/n 1970',
      fundamento: isSimples
        ? 'Tributação englobada pelo Simples Nacional com recolhimento através de DAS, salvo hipóteses especiais de ST ou diferimento.'
        : 'Define a tributação integral, redução de base, isenção ou cobrança por substituição tributária perante a Fazenda Estadual.'
    },
    ...(item.cBenef
      ? (() => {
          const ufEmitNorm = String(ctx.emitente?.uf || 'PR').trim().toUpperCase();
          let cbNorm = String(item.cBenef).trim().toUpperCase();
          const mUfCb = /^([A-Z]{2})[0-9A-Z]+$/.exec(cbNorm);
          if (isSimples || (mUfCb && mUfCb[1] !== ufEmitNorm)) {
            cbNorm = 'SEM_CBENEF';
          }
          const metaCb = cbNorm !== 'SEM_CBENEF' ? consultarMetadadosCbenefPr(cbNorm) : null;
          const textoEfd = metaCb?.ajusteEfd?.instrucao
            ? ` Registro ${metaCb.ajusteEfd.registro} EFD (COD_INF_ADIC=${metaCb.codigo}): ${metaCb.ajusteEfd.instrucao}`
            : '';
          return [
            {
              campo: 'cBenef (Código de Benefício Fiscal)',
              tagXml: 'prod/cBenef',
              codigo: cbNorm,
              descricao:
                cbNorm === 'SEM_CBENEF'
                  ? 'Sem código de benefício fiscal (conforme Rejeição 928).'
                  : `${metaCb?.descricao || 'Benefício fiscal estadual.'}${textoEfd}`,
              normaLegal: metaCb?.norma || 'Tabela 5.2 SEFAZ / Nota Técnica 2019.001 (Rejeição 928)',
              dispositivo: metaCb?.atoLegal || 'Ajuste SINIEF nº 07/2005 e Tabela 5.2 estadual',
              fundamento:
                'Código declaratório obrigatório em operações com desoneração/redução no Regime Normal e bloqueado para CST 00/10/60 e Simples Nacional.',
            },
          ];
        })()
      : []),
    {
      campo: 'CST do IPI',
      tagXml: 'IPI/CST',
      codigo: codigoIpiNormalizado,
      descricao:
        codigoIpiNormalizado === '53' && (ehRevendaComercial || isSimples)
          ? `Alíquota: 0% (Não contribuinte de IPI na revenda · cEnq ${ssot.cEnqIpi})`
          : item.aliqIpi
          ? `Alíquota: ${item.aliqIpi}% (cEnq ${ssot.cEnqIpi})`
          : `Não tributado ou saída não tributada (cEnq ${ssot.cEnqIpi})`,
      normaLegal: 'Decreto Federal nº 7.212/2010 (RIPI/2010); IN RFB nº 2.022/2021; IN RFB nº 1.009/2010',
      dispositivo: 'Arts. 9º, 209 e seguintes do Decreto 7.212/2010',
      fundamento: 'Classifica saídas industriais tributadas, imunes ou desoneradas com CST oficial de 2 dígitos e cEnq separado.'
    },
    {
      campo: 'CST de PIS / COFINS',
      tagXml: 'PIS/CST e COFINS/CST',
      codigo: codigoPisNormalizado,
      descricao: `PIS: ${item.aliqPis || '—'} | COFINS: ${item.aliqCofins || '—'} · ${ssot.orientacaoPisCofins}`,
      normaLegal: 'Leis Federais nº 10.637/2002 (PIS), nº 10.833/2003 (COFINS), nº 10.147/2000, nº 10.485/2002, nº 13.097/2015; IN RFB nº 2.121/2022',
      dispositivo: 'Art. 2º da Lei 10.637/2002; Art. 2º da Lei 10.833/2003; Art. 18, §4º-A LC 123/2006 (monofásico SN)',
      fundamento: 'Define o regime de creditamento, incidência monofásica (CST 04) e segregação no PGDAS-D.'
    },
    {
      campo: 'CST de IBS e CBS (Reforma Tributária)',
      tagXml: 'IBSCBS/CST',
      codigo: cstIbsCodigo,
      descricao: dispensadoSimples2026
        ? 'Dispensa de destaque próprio em 2026 fora da opção híbrida — Ato Conjunto RFB/CGIBS nº 01/2025 (recolhimento unificado no DAS, LC 123/2006).'
        : cstIbsBruto === '000' && !ehDesenqEspurio
        ? '000 — Tributação Integral'
        : cstIbsBruto === '200'
        ? '200 — Alíquota Zero / Cesta Básica'
        : cstIbsBruto === '410'
        ? '410 — Imunidade / Não Incidência'
        : cstIbsBruto === '620'
        ? '620 — Regime Monofásico'
        : simplesSemHibrido
        ? 'Recolhimento unificado no DAS (LC 123/2006; guarda DEP-6)'
        : 'Tabela Oficial da Calculadora da RFB',
      normaLegal: 'Lei Complementar nº 214, de 16/01/2025 (Livro I); Lei Complementar nº 227, de 13/01/2026',
      dispositivo: 'Ato Conjunto RFB/CGIBS nº 1/2025; Resolução CGIBS nº 13/2026; Arts. 4º a 7º da LC 214/2025',
      fundamento: 'Padronização nacional de 18 códigos de situação tributária do IVA Dual (sem atribuição silenciosa no Simples).'
    },
    {
      campo: 'cClassTrib (Classificação Tributária Nacional)',
      tagXml: 'IBSCBS/cClassTrib',
      codigo: cClassCodigo,
      descricao: dispensadoSimples2026
        ? 'Dispensa de cClassTrib próprio em 2026 fora da opção híbrida (LC 123/2006 e Ato Conjunto RFB/CGIBS nº 01/2025).'
        : simplesSemHibrido && (!cClassBruto || ehDesenqEspurio)
        ? 'Dispensa de cClassTrib próprio fora da opção híbrida (LC 214/2025)'
        : item.descricaoClassTrib || (cClassBruto === '000001' ? 'Tributadas integralmente' : 'Enquadramento pendente de validação oficial (DEP-6)'),
      normaLegal: 'Lei Complementar nº 214/2025 (Arts. 8º, 9º, 103, 125 a 140; Anexos I a X); LC 227/2026',
      dispositivo: item.fundamentoClassTrib || 'Ato Conjunto RFB/CGIBS nº 4/2026; ADE RFB/CGIBS nº 6/2026',
      fundamento: 'Código nacional de 6 dígitos validado deterministicamente (DEP-6).'
    },
    {
      campo: `Alíquotas de Referência (${ano})`,
      tagXml: 'IBSCBS/pCBS e pIBSUF',
      codigo: dispensadoSimples2026
        ? DISPENSA_SIMPLES_2026_TEXTO
        : `CBS: ${item.aliqCbs || (ano === 2026 ? '0,90%' : '10,40%')} | IBS Estadual: ${item.aliqIbsUf || (ano === 2026 || ano <= 2028 ? '0,10%' : '—')}`,
      descricao: dispensadoSimples2026
        ? 'Dispensado do destaque próprio de alíquotas de referência CBS e IBS em 2026 fora da opção híbrida (Ato Conjunto RFB/CGIBS nº 01/2025).'
        : ano === 2026
        ? 'Alíquota de teste compensável com PIS/COFINS'
        : 'Vigência plena da CBS federal (10,4% CBS + 0,1% IBS = 10,5% — Senado Federal)',
      normaLegal: 'Emenda Constitucional nº 132/2023; Lei Complementar nº 214/2025, Arts. 343 a 348',
      dispositivo: 'Art. 125 do ADCT (CF/88); arts. 343 a 345 da LC 214/2025',
      fundamento: 'Cronograma cogente de transição gradual da Reforma Tributária do Consumo (2026 a 2033).'
    },
    {
      campo: 'Imposto Seletivo (IS)',
      tagXml: 'IS/CSTIS e pIS',
      codigo: ano <= 2026
        ? 'Não exigível em 2026 (vigência a partir de 01/01/2027 — LC 214/2025)'
        : item.isTributa
        ? `Tributado (CST ${item.cstIs || '000'})`
        : 'Não Sujeito',
      descricao: ano <= 2026
        ? 'Vigência do Imposto Seletivo inicia apenas em 01/01/2027'
        : item.isTributa
        ? `Alíquota ad valorem: ${item.aliqIsAdv || '—'}%`
        : 'Bens sem incidência de Imposto Seletivo',
      normaLegal: 'Art. 153, VIII da Constituição Federal (EC nº 132/2023); Lei Complementar nº 214/2025 (Livro II)',
      dispositivo: 'Arts. 392 a 420 da Lei Complementar nº 214/2025',
      fundamento: 'Incidência monofásica sobre veículos, embarcações, aeronaves, bebidas alcoólicas, cigarros, bebidas açucaradas e bens minerais extraídos a partir de 2027.'
    }
  ];

  if (isSimples) {
    const ehOpcaoHibrida = ctx.emitente?.regApIBSCBSSN === '1' || ehHibrido;
    campos.push({
      campo: 'Apuração IBS/CBS no Simples Nacional',
      tagXml: 'emit/regApIBSCBSSN',
      codigo: ehOpcaoHibrida
        ? '1 (Apuração Normal / Opção Híbrida de IBS/CBS)'
        : '0 (Apuração pelo Simples Nacional — dispensado de destaque próprio fora da opção híbrida)',
      descricao: ehOpcaoHibrida
        ? 'Apuração normal / opção híbrida de IBS e CBS por fora do DAS com transferência integral de crédito (LC nº 214/2025, art. 41).'
        : 'Apuração pelo Simples Nacional (DAS — LC nº 123/2006); dispensado de destaque próprio fora da opção híbrida (Ato Conjunto RFB/CGIBS nº 01/2025).',
      normaLegal: 'Lei Complementar nº 214/2025, arts. 257 a 265; LC 123/2006',
      dispositivo: 'Art. 257 da LC 214/2025; Manual de Orientação da NF-e',
      fundamento: 'Garante o controle da tomada de crédito de IBS/CBS pelos adquirentes de empresas do Simples Nacional.'
    });
  }

  return campos;
}

// ============================================================================
// 1. MODO RESUMIDO (SOMENTE CAMPO E CÓDIGO CORRESPONDENTE)
// ============================================================================

export function gerarRelatorioErpResumidoTxt(payload: ParametrosErpPayload, agora: Date = new Date()): string {
  const { contexto, itens } = payload;
  const traceHeader = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  const ctxTemp = resolverContextoTemporalErp(payload, traceHeader);
  let txt = `================================================================================\n`;
  txt += `PARAMETRIZAÇÃO FISCAL DE ERP — MODO RESUMIDO (CÓDIGO E CAMPO)\n`;
  txt += `Contabilidade Portela (Desde 1970) · MargemReal Portela ${PORTELA_VERSION} · Data da Geração: ${agora.toLocaleString('pt-BR')}\n`;
  txt += `Contexto Temporal: ${formatarSeloContextoTemporal(ctxTemp)}\n`;
  txt += `================================================================================\n\n`;

  txt += `DADOS DA EMPRESA E OPERAÇÃO:\n`;
  txt += `- Emitente: ${contexto.emitente?.cnpj || 'Não informado'} | UF: ${contexto.emitente?.uf || '—'} | Regime: ${contexto.emitente?.regime || '—'}\n`;
  txt += `- Destino: ${contexto.destinatario?.uf || '—'} | Operação: ${contexto.operacao?.tipo || 'interna'} | Finalidade: ${contexto.operacao?.finalidade || 'comercialização'}\n`;
  txt += `- Modelo DF-e: ${contexto.operacao?.modelo || '55'} | Ano Base Reforma: ${contexto.operacao?.anoReforma || 2026}\n\n`;

  itens.forEach((rawIt, idx) => {
    const dec = resolverDecisaoItemPayload(rawIt, payload.decisoesPersistidas);
    const item = mesclarItemErpComDecisao(rawIt, dec);
    txt += `--------------------------------------------------------------------------------\n`;
    txt += `ITEM ${idx + 1}: ${item.cProd || 'N/A'} - ${item.xProd || 'Produto sem descrição'}\n`;
    txt += `--------------------------------------------------------------------------------\n`;
    txt += `${'CAMPO / TAG'.padEnd(35)} | ${'CÓDIGO / PARÂMETRO'}\n`;
    txt += `------------------------------------+-------------------------------------------\n`;

    const campos = mapearCamposLegais({ ...item, decisaoPersistida: dec }, contexto);
    const cfopTabela = campos.find((c) => c.tagXml === 'prod/CFOP')?.codigo || item.cfop || '';
    const instrucaoAlinhada = sincronizarCfopNaInstrucao(item.instrucao, cfopTabela);
    for (const c of campos) {
      txt += `${c.campo.padEnd(35)} | ${c.codigo}\n`;
    }
    if (instrucaoAlinhada) {
      txt += `\nINSTRUÇÃO ERP: ${instrucaoAlinhada}\n`;
    }
    if (item.custoCpc16) {
      txt += renderBlocoCustoCpc16Txt(item.custoCpc16);
    }
    if (item.saneamentoNcm) {
      txt += renderBlocoSaneamentoNcmTxt(item.saneamentoNcm, item.ncm, payload.rastreabilidadeSnapshot);
    }
    txt += `\n`;
  });

  const traceFooter = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  if (traceFooter.rascunhoNaoOficial) {
    txt += `[AVISO] RASCUNHO NÃO OFICIAL (MODO HARDCODED)\n`;
  }
  txt += `Rastreabilidade: Modo=${traceFooter.mode} | Atualizado em=${traceFooter.updatedAt || agora.toISOString()} | Hash SHA-256=${traceFooter.snapshotSha256}\n`;
  txt += `Normas Vigentes: ${traceFooter.normasVigentes.join(' | ')}\n`;
  txt += `================================================================================\n`;
  txt += `Fim do Relatório Resumido para Parametrização de ERP.\n`;
  txt += `MargemReal Portela ${PORTELA_VERSION} — ${PORTELA_COPYRIGHT}\n`;
  return txt;
}

export function gerarRelatorioErpResumidoHtml(payload: ParametrosErpPayload, agora: Date = new Date()): string {
  const { contexto, itens } = payload;
  const traceFooter = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  const ctxTemp = resolverContextoTemporalErp(payload, traceFooter);
  const headerHtml = renderHeaderPortela({
    titulo: 'Parametrização de ERP - Modo Resumido',
    subtitulo: traceFooter.rascunhoNaoOficial
      ? 'RASCUNHO NÃO OFICIAL — Modo Hardcoded (Snapshot RFB ausente)'
      : 'Parâmetros e Códigos para Sistema Emissor de DF-e',
    dataHora: agora.toLocaleString('pt-BR'),
    documentoRef: `Ano Base ${contexto.operacao?.anoReforma || 2026}`,
    empresaNome: contexto.emitente?.nome,
    empresaCnpj: contexto.emitente?.cnpj,
    empresaRegime: contexto.emitente?.regime,
    contextoTemporal: ctxTemp,
  });
  const footerHtml = renderFooterPortela({
    versao: PORTELA_VERSION,
    rastreabilidade: {
      mode: traceFooter.mode,
      updatedAt: traceFooter.updatedAt || agora.toISOString(),
      snapshotSha256: traceFooter.snapshotSha256,
      normasVigentes: traceFooter.normasVigentes,
      rascunhoNaoOficial: traceFooter.rascunhoNaoOficial,
    },
  });

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <title>Parametrização de ERP - Modo Resumido</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 30px; color: #2c3e50; line-height: 1.5; }
    .info-box { background: #f7fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px 16px; margin-bottom: 24px; font-size: 0.9rem; overflow-wrap: anywhere; word-break: break-word; }
    .card { background: #ffffff; border: 1px solid #cbd5e0; border-radius: 8px; margin-bottom: 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    .card-header { background: #edf2f7; padding: 10px 16px; font-weight: 600; font-size: 1rem; border-bottom: 1px solid #cbd5e0; overflow-wrap: anywhere; word-break: break-word; white-space: normal; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th { background: #f8fafc; padding: 8px 16px; font-size: 0.8rem; color: #4a5568; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
    td { padding: 10px 16px; border-bottom: 1px solid #edf2f7; font-size: 0.9rem; white-space: normal; overflow-wrap: anywhere; word-break: break-word; vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-weight: 600; color: #2b6cb0; }
    .instrucao { background: #ebf8ff; border-left: 4px solid #3182ce; padding: 10px 14px; font-size: 0.85rem; margin: 12px 16px; overflow-wrap: anywhere; word-break: break-word; }
    @media print { @page { size: A4 portrait; margin: 12mm; } body { margin: 0; } tr { break-inside: avoid; page-break-inside: avoid; } }
  </style>
</head>
<body>
  ${headerHtml}

  <div class="info-box">
    <strong>Emitente:</strong> ${esc(contexto.emitente?.cnpj || '—')} (Regime: ${esc(contexto.emitente?.regime || '—')}, UF: ${esc(contexto.emitente?.uf || '—')}) ·
    <strong>Operação:</strong> ${esc(contexto.operacao?.tipo || 'interna')} (${esc(contexto.operacao?.finalidade || 'comercialização')}) ·
    <strong>Ano Base Reforma:</strong> ${esc(contexto.operacao?.anoReforma || 2026)}
  </div>

  ${itens.map((rawIt, idx) => {
    const dec = resolverDecisaoItemPayload(rawIt, payload.decisoesPersistidas);
    const item = mesclarItemErpComDecisao(rawIt, dec);
    const campos = mapearCamposLegais({ ...item, decisaoPersistida: dec }, contexto);
    const cfopTabela = campos.find((c) => c.tagXml === 'prod/CFOP')?.codigo || item.cfop || '';
    const instrucaoAlinhada = sincronizarCfopNaInstrucao(item.instrucao, cfopTabela);
    return `
    <div class="card">
      <div class="card-header">
        Item ${idx + 1}: ${esc(item.cProd || 'N/A')} — ${esc(item.xProd || 'Produto')}
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 45%;">Campo de Parametrização</th>
            <th style="width: 25%;">Tag DF-e / XML</th>
            <th style="width: 30%;">Código / Parâmetro ERP</th>
          </tr>
        </thead>
        <tbody>
          ${campos.map(c => `
          <tr>
            <td><strong>${esc(c.campo)}</strong></td>
            <td class="mono" style="color: #718096; font-size: 0.85rem;">&lt;${esc(c.tagXml)}&gt;</td>
            <td class="mono">${esc(c.codigo)}</td>
          </tr>
          `).join('')}
        </tbody>
      </table>
      ${renderBlocoCustoCpc16Html(item.custoCpc16)}
      ${renderBlocoSaneamentoNcmHtml(item.saneamentoNcm, item.ncm, payload.rastreabilidadeSnapshot)}
      ${instrucaoAlinhada ? `<div class="instrucao"><strong>Instrução ERP:</strong> ${esc(instrucaoAlinhada)}</div>` : ''}
    </div>
    `;
  }).join('')}
  ${footerHtml}
</body>
</html>`;
}

// ============================================================================
// 2. MODO DETALHADO (COM CITAÇÃO LEGAL COMPLETA: LEI, DISPOSITIVO, ARTIGO)
// ============================================================================

export function gerarRelatorioErpDetalhadoTxt(payload: ParametrosErpPayload, agora: Date = new Date()): string {
  const { contexto, itens } = payload;
  const traceHeader = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  const ctxTemp = resolverContextoTemporalErp(payload, traceHeader);
  let txt = `================================================================================\n`;
  txt += `LAUDO TÉCNICO DE PARAMETRIZAÇÃO FISCAL DE ERP — MODO DETALHADO\n`;
  txt += `Fundamentação Jurídica Integral: Leis Complementares, Decretos, Convênios e NESH\n`;
  txt += `Contabilidade Portela (Desde 1970) · MargemReal Portela ${PORTELA_VERSION} · Data da Geração: ${agora.toLocaleString('pt-BR')}\n`;
  txt += `Contexto Temporal: ${formatarSeloContextoTemporal(ctxTemp)}\n`;
  txt += `================================================================================\n\n`;

  txt += `I. IDENTIFICAÇÃO INSTITUCIONAL E DA OPERAÇÃO FISCAL\n`;
  txt += `- Empresa Emitente: ${contexto.emitente?.nome || 'Cliente'} (CNPJ: ${contexto.emitente?.cnpj || '—'} | IE: ${contexto.emitente?.ie || 'ISENTO'})\n`;
  txt += `- Município IBGE: ${contexto.emitente?.municipioIbge || '—'} | UF Origem: ${contexto.emitente?.uf || '—'}\n`;
  txt += `- Regime Tributário: ${contexto.emitente?.regime || '—'} (CRT ${contexto.emitente?.crt || '1'})\n`;
  txt += `- Destinatário: ${contexto.destinatario?.cnpjCpf || 'Consumidor'} | UF Destino: ${contexto.destinatario?.uf || '—'}\n`;
  txt += `- Natureza da Operação: ${contexto.operacao?.tipo || 'interna'} | Destinação: ${contexto.operacao?.finalidade || 'revenda'}\n`;
  txt += `- Modelo do Documento: ${contexto.operacao?.modelo || '55'} (NF-e) | Ano de Apuração: ${contexto.operacao?.anoReforma || 2026}\n\n`;

  txt += `II. MATRIZ DETALHADA DE CAMPOS COM CITAÇÃO LEGAL E FUNDAMENTAÇÃO\n\n`;

  itens.forEach((rawIt, idx) => {
    const dec = resolverDecisaoItemPayload(rawIt, payload.decisoesPersistidas);
    const item = mesclarItemErpComDecisao(rawIt, dec);
    txt += `================================================================================\n`;
    txt += `ITEM ${idx + 1}: ${item.cProd || 'N/A'} — ${item.xProd || 'Produto'}\n`;
    txt += `================================================================================\n\n`;

    const campos = mapearCamposLegais({ ...item, decisaoPersistida: dec }, contexto);
    const cfopTabela = campos.find((c) => c.tagXml === 'prod/CFOP')?.codigo || item.cfop || '';
    const instrucaoAlinhada = sincronizarCfopNaInstrucao(item.instrucao, cfopTabela);
    campos.forEach((c, ci) => {
      txt += `[${ci + 1}] ${c.campo.toUpperCase()}\n`;
      txt += `    - Tag no XML do DF-e: <${c.tagXml}>\n`;
      txt += `    - Parâmetro / Código a Gravar no ERP: ${c.codigo}\n`;
      if (c.descricao) txt += `    - Descrição Oficial / Detalhe: ${c.descricao}\n`;
      txt += `    - Amparo Legal: ${c.normaLegal}\n`;
      txt += `    - Dispositivo Específico: ${c.dispositivo}\n`;
      txt += `    - Fundamento Pericial: ${c.fundamento}\n\n`;
    });

    if (instrucaoAlinhada) {
      txt += `PARECER TÉCNICO DE CADASTRO:\n${instrucaoAlinhada}\n\n`;
    }
    if (item.custoCpc16) {
      txt += renderBlocoCustoCpc16Txt(item.custoCpc16);
      txt += `\n`;
    }
    if (item.saneamentoNcm) {
      txt += renderBlocoSaneamentoNcmTxt(item.saneamentoNcm, item.ncm, payload.rastreabilidadeSnapshot);
      txt += `\n`;
    }
  });

  const traceFooter = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  if (traceFooter.rascunhoNaoOficial) {
    txt += `[AVISO] RASCUNHO NÃO OFICIAL (MODO HARDCODED)\n`;
  }
  txt += `Rastreabilidade: Modo=${traceFooter.mode} | Atualizado em=${traceFooter.updatedAt || agora.toISOString()} | Hash SHA-256=${traceFooter.snapshotSha256}\n`;
  txt += `Normas Vigentes: ${traceFooter.normasVigentes.join(' | ')}\n`;
  txt += `================================================================================\n`;
  txt += `DECLARAÇÃO DE RESPONSABILIDADE TÉCNICA:\n`;
  txt += `A parametrização fiscal acima consubstancia a melhor subsunção jurídica entre os fatos\n`;
  txt += `econômicos declarados e as normas tributárias vigentes no Sistema Harmonizado e no novo\n`;
  txt += `modelo da Reforma Tributária do Consumo (EC nº 132/2023, LC nº 214/2025 e LC nº 227/2026).\n`;
  txt += `Contabilidade Portela (Desde 1970) — Tradição e Excelência Tributária.\n`;
  txt += `MargemReal Portela ${PORTELA_VERSION} — ${PORTELA_COPYRIGHT}\n`;
  txt += `================================================================================\n`;
  return txt;
}

export function gerarRelatorioErpDetalhadoHtml(payload: ParametrosErpPayload, agora: Date = new Date()): string {
  const { contexto, itens } = payload;
  const traceFooter = resolverRastreabilidadeSnapshot(payload.rastreabilidadeSnapshot);
  const ctxTemp = resolverContextoTemporalErp(payload, traceFooter);
  const headerHtml = renderHeaderPortela({
    titulo: 'Laudo Pericial de Parametrização Fiscal de ERP (Modo Detalhado)',
    subtitulo: traceFooter.rascunhoNaoOficial
      ? 'RASCUNHO NÃO OFICIAL — Modo Hardcoded (Snapshot RFB ausente)'
      : 'Contabilidade Portela (Desde 1970) · Consultoria Fiscal Pericial',
    dataHora: agora.toLocaleString('pt-BR'),
    documentoRef: `Ano Base ${contexto.operacao?.anoReforma || 2026}`,
    empresaNome: contexto.emitente?.nome,
    empresaCnpj: contexto.emitente?.cnpj,
    empresaRegime: contexto.emitente?.regime,
    contextoTemporal: ctxTemp,
  });
  const footerHtml = renderFooterPortela({
    versao: PORTELA_VERSION,
    rastreabilidade: {
      mode: traceFooter.mode,
      updatedAt: traceFooter.updatedAt || agora.toISOString(),
      snapshotSha256: traceFooter.snapshotSha256,
      normasVigentes: traceFooter.normasVigentes,
      rascunhoNaoOficial: traceFooter.rascunhoNaoOficial,
    },
    notaLegal: 'Este relatório técnico foi gerado pelo MargemReal Portela (Contabilidade Portela). As fundamentações legais baseiam-se na LC 214/2025, LC 227/2026, Convênios CONFAZ e Resoluções Gecex vigentes.',
  });

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <title>Laudo Pericial de Parametrização Fiscal de ERP (Modo Detalhado)</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 40px; color: #1a202c; line-height: 1.6; background: #f7fafc; }
    .container { max-width: 960px; margin: 0 auto; background: #ffffff; padding: 40px; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.05); }
    .section-title { font-size: 1.15rem; font-weight: 700; color: #2c5282; margin: 24px 0 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    .info-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; background: #edf2f7; padding: 16px; border-radius: 6px; font-size: 0.9rem; }
    .info-item strong { color: #2d3748; }
    .item-box { border: 1px solid #cbd5e0; border-radius: 8px; margin-top: 24px; padding: 20px; background: #ffffff; }
    .item-header { font-size: 1.2rem; font-weight: 700; color: #1a365d; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px; margin-bottom: 16px; overflow-wrap: anywhere; word-break: break-word; white-space: normal; }
    .campo-card { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 5px solid #3182ce; border-radius: 6px; padding: 14px 18px; margin-bottom: 16px; }
    .campo-card.reforma { border-left-color: #38a169; background: #f0fff4; }
    .campo-card.is { border-left-color: #d69e2e; background: #fffff0; }
    .campo-top { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 8px; margin-bottom: 6px; }
    .campo-nome { font-weight: 700; font-size: 1rem; color: #2d3748; overflow-wrap: anywhere; word-break: break-word; }
    .campo-cod { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 1.05rem; font-weight: 700; color: #2b6cb0; background: #e2e8f0; padding: 2px 8px; border-radius: 4px; white-space: normal; overflow-wrap: anywhere; word-break: break-word; max-width: 100%; }
    .campo-detalhe { font-size: 0.88rem; color: #4a5568; margin-bottom: 8px; overflow-wrap: anywhere; word-break: break-word; }
    .legal-block { background: rgba(255,255,255,0.7); border: 1px solid rgba(0,0,0,0.06); border-radius: 4px; padding: 8px 12px; font-size: 0.83rem; margin-top: 8px; overflow-wrap: anywhere; word-break: break-word; }
    .legal-title { font-weight: 600; color: #2c5282; margin-bottom: 2px; }
    .legal-ref { color: #742a2a; font-weight: 500; }
    .footer { text-align: center; margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0; font-size: 0.85rem; color: #718096; }
    @media print { @page { size: A4 portrait; margin: 12mm; } body { margin: 0; background: #fff; } .container { box-shadow: none; padding: 0; max-width: none; } .campo-card, tr { break-inside: avoid; page-break-inside: avoid; } }
  </style>
</head>
<body>
  <div class="container">
    ${headerHtml}

    <div class="section-title">I. Identificação do Contribuinte e Contexto Operacional</div>
    <div class="info-grid">
      <div class="info-item"><strong>Empresa Emitente:</strong> ${esc(contexto.emitente?.nome || 'Cliente')}</div>
      <div class="info-item"><strong>CNPJ:</strong> ${esc(contexto.emitente?.cnpj || '—')}</div>
      <div class="info-item"><strong>Inscrição Estadual:</strong> ${esc(contexto.emitente?.ie || 'ISENTO')}</div>
      <div class="info-item"><strong>Regime Tributário:</strong> ${esc(contexto.emitente?.regime || '—')} (CRT ${esc(contexto.emitente?.crt || '1')})</div>
      <div class="info-item"><strong>UF Origem / Destino:</strong> ${esc(contexto.emitente?.uf || '—')} → ${esc(contexto.destinatario?.uf || '—')}</div>
      <div class="info-item"><strong>Operação / Finalidade:</strong> ${esc(contexto.operacao?.tipo || 'interna')} (${esc(contexto.operacao?.finalidade || 'comercialização')})</div>
      <div class="info-item"><strong>Modelo Documento:</strong> Modelo ${esc(contexto.operacao?.modelo || '55')} (NF-e)</div>
      <div class="info-item"><strong>Ano Base da Reforma:</strong> ${esc(contexto.operacao?.anoReforma || 2026)} (Fase de Transição)</div>
    </div>

    <div class="section-title">II. Matriz de Parametrização com Fundamentação Jurídica</div>
    ${itens.map((rawIt, idx) => {
      const dec = resolverDecisaoItemPayload(rawIt, payload.decisoesPersistidas);
      const item = mesclarItemErpComDecisao(rawIt, dec);
      const campos = mapearCamposLegais({ ...item, decisaoPersistida: dec }, contexto);
      const cfopTabela = campos.find((c) => c.tagXml === 'prod/CFOP')?.codigo || item.cfop || '';
      const instrucaoAlinhada = sincronizarCfopNaInstrucao(item.instrucao, cfopTabela);
      return `
      <div class="item-box">
        <div class="item-header">Item ${idx + 1}: ${esc(item.cProd || 'N/A')} — ${esc(item.xProd || 'Produto')}</div>
        ${campos.map(c => `
          <div class="campo-card ${c.campo.includes('IBS') || c.campo.includes('cClassTrib') ? 'reforma' : c.campo.includes('Seletivo') ? 'is' : ''}">
            <div class="campo-top">
              <span class="campo-nome">${esc(c.campo)} <code style="font-size: 0.8rem; color: #718096;">&lt;${esc(c.tagXml)}&gt;</code></span>
              <span class="campo-cod">${esc(c.codigo)}</span>
            </div>
            ${c.descricao ? `<div class="campo-detalhe">${esc(c.descricao)}</div>` : ''}
            <div class="legal-block">
              <div class="legal-title">Fundamentação Legal e Citação do Dispositivo:</div>
              <div><strong>Norma:</strong> ${esc(c.normaLegal)}</div>
              <div><strong>Dispositivo:</strong> <span class="legal-ref">${esc(c.dispositivo)}</span></div>
              <div style="margin-top: 4px; color: #4a5568;"><strong>Justificativa Técnica:</strong> ${esc(c.fundamento)}</div>
            </div>
          </div>
        `).join('')}
        ${renderBlocoCustoCpc16Html(item.custoCpc16)}
        ${renderBlocoSaneamentoNcmHtml(item.saneamentoNcm, item.ncm, payload.rastreabilidadeSnapshot)}
        ${instrucaoAlinhada ? `<div style="background: #ebf8ff; border-left: 4px solid #3182ce; padding: 12px; border-radius: 4px; font-size: 0.9rem; margin-top: 14px;"><strong>Parecer do Auditor:</strong> ${esc(instrucaoAlinhada)}</div>` : ''}
      </div>
      `;
    }).join('')}

    ${footerHtml}
  </div>
</body>
</html>`;
}

function sanitizarCsvErp(valor?: string | number | null): string {
  const s = String(valor ?? '');
  const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[;"\r\n]/.test(seguro)) {
    return `"${seguro.replace(/"/g, '""')}"`;
  }
  return seguro;
}

/**
 * Exportação CSV tabular de carga para ERP refletindo integralmente decisões granulares persistidas.
 */
export function gerarRelatorioErpCsv(payload: ParametrosErpPayload): string {
  const { contexto, itens } = payload;
  const header = [
    'CODIGO',
    'DESCRICAO',
    'NCM',
    'CEST',
    'CFOP',
    'CST_CSOSN_ICMS',
    'CBENEF',
    'CST_IPI',
    'CST_PIS_COFINS',
    'CST_IBS_CBS',
    'CCLASSTRIB',
  ].join(';');

  const rows = itens.map((rawIt) => {
    const dec = resolverDecisaoItemPayload(rawIt, payload.decisoesPersistidas);
    const item = mesclarItemErpComDecisao(rawIt, dec);
    const campos = mapearCamposLegais({ ...item, decisaoPersistida: dec }, contexto);
    const getCod = (tagXml: string, fallback = '') =>
      campos.find((c) => c.tagXml === tagXml)?.codigo || fallback;
    const cstIcmsOuCsosn =
      campos.find((c) => c.tagXml === 'ICMS/CSOSN' || c.tagXml === 'ICMS/CST')?.codigo || '';

    return [
      sanitizarCsvErp(item.cProd || ''),
      sanitizarCsvErp(item.xProd || item.espelhoRelatorio?.xProd || item.descricaoNcm || ''),
      sanitizarCsvErp(item.espelhoRelatorio?.ncm || item.ncm || ''),
      sanitizarCsvErp(item.espelhoRelatorio?.cest || item.cest || ''),
      sanitizarCsvErp(item.espelhoRelatorio?.cfop || getCod('prod/CFOP', item.cfop || '')),
      sanitizarCsvErp(item.espelhoRelatorio?.cstOuCsosn || cstIcmsOuCsosn),
      sanitizarCsvErp(item.espelhoRelatorio?.cBenef || item.cBenef || getCod('prod/cBenef', 'SEM_CBENEF')),
      sanitizarCsvErp(item.espelhoRelatorio?.cstIpi || getCod('IPI/CST', item.cstIpi || '')),
      sanitizarCsvErp(item.espelhoRelatorio?.cstPisCofins || getCod('PIS/CST e COFINS/CST', item.cstPis || item.cstCofins || '')),
      sanitizarCsvErp(item.espelhoRelatorio?.cstIbsCbs || getCod('IBSCBS/CST', item.cstIbsCbs || '')),
      sanitizarCsvErp(item.espelhoRelatorio?.cClassTrib || getCod('IBSCBS/cClassTrib', item.cClassTrib || '')),
    ].join(';');
  });

  return '\uFEFF' + [header, ...rows].join('\r\n');
}
