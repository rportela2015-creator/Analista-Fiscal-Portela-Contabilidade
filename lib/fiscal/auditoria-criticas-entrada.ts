/**
 * Motor Determinístico de Críticas Documentais da NF-e de Entrada.
 *
 * Detecta divergências cadastrais, operacionais e tributárias em documentos fiscais
 * recebidos (ausência de CEST em ST, contradição CFOP × ICMS10, tPag 90 com duplicata,
 * contingência SVC, PIS/COFINS CST 01 em lubrificantes 2710.19.32, benefícios/regimes
 * especiais/ações judiciais em infAdic e divergência de razão social para o mesmo CNPJ).
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 * Aritmética financeira estrita em `DecimalHalfEven` e varredura linear anti-ReDoS.
 */

import type { ExtractedInvoiceData } from '../extrator-nfe-types';
import { DecimalHalfEven } from '../math/decimal-fiscal';

export type SeveridadeCriticaEntrada = 'BLOQUEANTE' | 'ALERTA' | 'INFORMATIVA';

export type EscopoCriticaEntrada = 'DOCUMENTO' | 'ITEM';

export type CodigoCriticaEntrada =
  | 'CEST_AUSENTE_EM_OPERACAO_ST'
  | 'CFOP_SEM_ST_COM_RETENCAO_ICMS10'
  | 'TPAG_90_COM_DUPLICATA_COBRANCA'
  | 'CONTINGENCIA_SVC_ATIVA'
  | 'PIS_COFINS_CST01_LUBRIFICANTE_2710'
  | 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC'
  | 'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ';

export interface CriticaEntradaNfe {
  codigo: CodigoCriticaEntrada;
  severidade: SeveridadeCriticaEntrada;
  escopo: EscopoCriticaEntrada;
  nItem?: number;
  titulo: string;
  descricao: string;
  impactoCreditosOuDecisao: string;
  acaoRecomendada: string;
  baseLegal: string;
}

export interface ParametrosAuditoriaCriticasEntrada {
  extracao: ExtractedInvoiceData | Record<string, any>;
  empresaAtiva?: {
    cnpj?: string | null;
    razaoSocial?: string | null;
    nomeFantasia?: string | null;
    regime?: string | null;
  } | null;
  tpEmis?: string | number | null;
  xJust?: string | null;
  tPag?: string | null;
  vPag?: number | null;
  vDup?: number | null;
  infCpl?: string | null;
  infAdFisco?: string | null;
  destinacaoPadrao?: string | null;
  destinacaoPorItem?: Record<string | number, string | undefined> | null;
}

const LIMITE_TEXTO_INFADIC = 20_000;
const CSTS_ST = new Set(['10', '30', '60', '70']);
const CSOSNS_ST = new Set(['201', '202', '203', '500']);
const CFOPS_NORMAIS_SEM_ST = new Set([
  '5101', '5102', '5103', '5104', '5105',
  '6101', '6102', '6103', '6104', '6105',
]);
const CFOPS_VENDA_ONEROSA = new Set([
  '5101', '5102', '5103', '5104', '5105', '5401', '5403', '5405',
  '6101', '6102', '6103', '6104', '6105', '6401', '6403', '6404', '6405',
]);
const SUFIXOS_BONIFICACAO_AMOSTRA = new Set(['910', '911']);
const STOPWORDS_RAZAO_SOCIAL = new Set([
  'ltda',
  'sa',
  'me',
  'epp',
  'eireli',
  'ss',
  'sociedade',
  'limitada',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'cia',
  'em',
]);

function digitos(val?: string | number | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function numFinito(val: unknown): number {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  let s = String(val).trim();
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    s = s.replace(/\./g, '').replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function formatarBrlSimples(valor: number): string {
  const dec = new DecimalHalfEven(numFinito(valor)).toDecimalPlaces(2);
  const [intPart, fracPart] = dec.toFixed(2).split('.');
  const intFmt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${intFmt},${fracPart}`;
}

function normalizarTextoLinear(raw?: string | null): string {
  return String(raw ?? '')
    .slice(0, LIMITE_TEXTO_INFADIC)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenizarRazaoSocial(raw?: string | null): Set<string> {
  const norm = normalizarTextoLinear(raw)
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  const tokens = new Set<string>();
  for (const part of norm.split(/\s+/)) {
    if (!part || part.length < 2) continue;
    if (STOPWORDS_RAZAO_SOCIAL.has(part)) continue;
    tokens.add(part);
  }
  return tokens;
}

function calcularSimilaridadeJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 1;
  let intersecao = 0;
  for (const tok of a) {
    if (b.has(tok)) intersecao += 1;
  }
  const uniao = a.size + b.size - intersecao;
  return uniao > 0 ? intersecao / uniao : 1;
}

function extrairReferenciaCurta(texto: string, regex: RegExp): string | null {
  const match = regex.exec(texto);
  if (!match) return null;
  return match[0].trim().slice(0, 80);
}

function resolverSomaDuplicatas(extracao: any, vDupParam?: number | null): number {
  if (vDupParam !== undefined && vDupParam !== null) {
    return new DecimalHalfEven(numFinito(vDupParam)).toDecimalPlaces(2).toNumber();
  }
  if (extracao?.vDup !== undefined && extracao?.vDup !== null) {
    return new DecimalHalfEven(numFinito(extracao.vDup)).toDecimalPlaces(2).toNumber();
  }
  const dupsRaw = extracao?.cobr?.dup ?? extracao?.cobranca?.duplicatas;
  if (Array.isArray(dupsRaw)) {
    let soma = new DecimalHalfEven(0);
    for (const d of dupsRaw) {
      soma = soma.plus(numFinito(d?.vDup ?? d?.valor));
    }
    return soma.toDecimalPlaces(2).toNumber();
  }
  if (dupsRaw && typeof dupsRaw === 'object') {
    return new DecimalHalfEven(numFinito(dupsRaw.vDup ?? dupsRaw.valor)).toDecimalPlaces(2).toNumber();
  }
  return 0;
}

function resolverPagamento(
  extracao: any,
  tPagParam?: string | null,
  vPagParam?: number | null
): { tPag: string; vPag: number; temMultiplosPagamentosComValor: boolean } {
  const detPagRaw = extracao?.pag?.detPag ?? extracao?.pagamento?.detPag;
  const detLista = Array.isArray(detPagRaw) ? detPagRaw : detPagRaw ? [detPagRaw] : [];
  const itens: any[] = Array.isArray(extracao?.itens) ? extracao.itens : [];

  let temPag90 = false;
  let somaPagamentosDec = new DecimalHalfEven(0);
  for (const d of detLista) {
    const tp = String(d?.tPag ?? '').trim();
    const vp = numFinito(d?.vPag);
    if (tp === '90') temPag90 = true;
    somaPagamentosDec = somaPagamentosDec.plus(vp);
  }
  const somaPagamentos = somaPagamentosDec.toDecimalPlaces(2).toNumber();

  if (tPagParam !== undefined && tPagParam !== null && String(tPagParam).trim() !== '') {
    const tPag = String(tPagParam).trim();
    const vPag =
      vPagParam !== undefined && vPagParam !== null
        ? new DecimalHalfEven(numFinito(vPagParam)).toDecimalPlaces(2).toNumber()
        : somaPagamentos;
    return { tPag, vPag, temMultiplosPagamentosComValor: vPag > 0 };
  }

  if (extracao?.tPag !== undefined && extracao?.tPag !== null && String(extracao.tPag).trim() !== '') {
    const tPag = String(extracao.tPag).trim();
    const vPag =
      vPagParam !== undefined && vPagParam !== null
        ? new DecimalHalfEven(numFinito(vPagParam)).toDecimalPlaces(2).toNumber()
        : extracao?.vPag !== undefined
        ? new DecimalHalfEven(numFinito(extracao.vPag)).toDecimalPlaces(2).toNumber()
        : somaPagamentos;
    return { tPag, vPag, temMultiplosPagamentosComValor: vPag > 0 };
  }

  if (detLista.length > 0) {
    const pagOneroso = detLista.find(
      (d) => String(d?.tPag ?? '').trim() !== '' && String(d?.tPag ?? '').trim() !== '90' && numFinito(d?.vPag) > 0
    );
    const pagNao90 = detLista.find(
      (d) => String(d?.tPag ?? '').trim() !== '' && String(d?.tPag ?? '').trim() !== '90'
    );
    return {
      tPag: pagOneroso
        ? String(pagOneroso.tPag).trim()
        : pagNao90
        ? String(pagNao90.tPag).trim()
        : temPag90
        ? '90'
        : String(detLista[0]?.tPag ?? '').trim(),
      vPag: somaPagamentos,
      temMultiplosPagamentosComValor: somaPagamentos > 0,
    };
  }

  const tPagBruto = extracao?.pagamento?.tPag ?? itens[0]?.tPag ?? '';
  const vPagBruto = vPagParam ?? extracao?.pagamento?.vPag ?? 0;
  const vPag = new DecimalHalfEven(numFinito(vPagBruto)).toDecimalPlaces(2).toNumber();
  return { tPag: String(tPagBruto).trim(), vPag, temMultiplosPagamentosComValor: vPag > 0 };
}

function resolverOrientacaoCfopEntradaPorDestinacao(
  cfopEmitente: string,
  destinacaoRaw?: string | null
): {
  cfopEntradaSugerido: string;
  descricaoComplemento: string;
  impacto: string;
  acaoRecomendada: string;
  baseLegal: string;
} {
  const inter = cfopEmitente.startsWith('6');
  const norm = normalizarTextoLinear(destinacaoRaw).replace(/[\s\-/]+/g, '_');

  if (norm === 'industrializacao' || norm === 'insumo' || norm === 'materia_prima') {
    const cfopEnt = inter ? '2101' : '1101';
    return {
      cfopEntradaSugerido: cfopEnt,
      descricaoComplemento: `Para destinação industrialização/insumo, conferir escrituração como ${cfopEnt} e avaliar dispensa de ST ou recuperação do ICMS (Art. 25, § 11 do RICMS/PR).`,
      impacto:
        'Apropriação incorreta de ST ou CFOP de revenda (1403/2403) pode impedir o crédito legítimo de ICMS próprio/ST na entrada de insumo industrial.',
      acaoRecomendada:
        `Escriturar a entrada como ${cfopEnt} (industrialização) e conferir os requisitos do Art. 25, § 11 do RICMS/PR para crédito de ICMS próprio e ST (sem alterar o XML original).`,
      baseLegal: 'RICMS/PR (Dec. nº 7.871/2017), Art. 25, § 11, Anexo IX e Ajuste SINIEF nº 07/2005.',
    };
  }

  if (norm === 'uso_consumo' || norm === 'consumo' || norm === 'uso_e_consumo') {
    const cfopEnt = inter ? '2556' : '1556';
    return {
      cfopEntradaSugerido: cfopEnt,
      descricaoComplemento: `Para destinação uso ou consumo, escriturar como ${cfopEnt} (vedação de crédito de ICMS).`,
      impacto:
        'Uso ou consumo veda crédito de ICMS e, em operação interestadual, exige conferência de DIFAL Base Dupla (Art. 7º, XIII e Art. 8º, § 12 do RICMS/PR).',
      acaoRecomendada:
        `Escriturar a entrada como ${cfopEnt} (uso/consumo), vedar apropriação de crédito de ICMS e conferir eventual DIFAL Base Dupla se interestadual (sem alterar o XML original).`,
      baseLegal: 'RICMS/PR (Dec. nº 7.871/2017), Art. 7º, XIII e Art. 8º, § 12; Ajuste SINIEF nº 07/2005.',
    };
  }

  if (norm === 'ativo_imobilizado' || norm === 'ativo' || norm === 'imobilizado') {
    const cfopEnt = inter ? '2551' : '1551';
    return {
      cfopEntradaSugerido: cfopEnt,
      descricaoComplemento: `Para destinação ativo imobilizado, escriturar como ${cfopEnt} (controle CIAP 1/48 no Regime Normal).`,
      impacto:
        'Escrituração fora do código de ativo imobilizado distorce o controle CIAP 1/48 (Regime Normal) e o cálculo de DIFAL Base Dupla em operação interestadual.',
      acaoRecomendada:
        `Escriturar a entrada como ${cfopEnt} (ativo imobilizado), controlar crédito via CIAP 1/48 se aplicável e conferir DIFAL Base Dupla se interestadual (sem alterar o XML original).`,
      baseLegal: 'LC nº 87/1996, Art. 20, § 5º; RICMS/PR (Dec. nº 7.871/2017) e Ajuste SINIEF nº 07/2005.',
    };
  }

  const cfopEnt = inter ? '2403' : '1403';
  return {
    cfopEntradaSugerido: cfopEnt,
    descricaoComplemento: `O motor corrige automaticamente a entrada sugerida para ${cfopEnt} sem alterar o XML original.`,
    impacto:
      'Escriturar a entrada como 1102/2102 ocultaria a substituição tributária retida e causaria bitributação ou erro na segregação do PGDAS-D.',
    acaoRecomendada:
      `Escriturar a entrada com CFOP ${cfopEnt} (preservando o XML recebido como evidência) e validar o CEST/subposição.`,
    baseLegal: 'RICMS/PR (Dec. nº 7.871/2017), Anexo IX e Ajuste SINIEF nº 07/2005.',
  };
}

/**
 * Audita deterministicamente os 7 cenários reais de críticas documentais de NF-e de entrada.
 */
export function auditarCriticasNfeEntrada(
  params: ParametrosAuditoriaCriticasEntrada
): CriticaEntradaNfe[] {
  const criticas: CriticaEntradaNfe[] = [];
  const extracao: any = params.extracao || {};
  const ident: any = extracao.identificacao || {};
  const dest: any = extracao.destinatario || {};
  const resumo: any = extracao.resumoFinanceiro || {};
  const itens: any[] = Array.isArray(extracao.itens) ? extracao.itens : [];

  // 4. Contingência SVC ativa (tpEmis 6 SVC-AN ou 7 SVC-RS)
  const tpEmis = String(params.tpEmis ?? ident.tpEmis ?? extracao.tpEmis ?? '').trim();
  const xJust = String(params.xJust ?? ident.xJust ?? extracao.xJust ?? '').trim();
  if (tpEmis === '6' || tpEmis === '7') {
    const ambiente = tpEmis === '6' ? 'SVC-AN' : 'SVC-RS';
    criticas.push({
      codigo: 'CONTINGENCIA_SVC_ATIVA',
      severidade: 'INFORMATIVA',
      escopo: 'DOCUMENTO',
      titulo: `NF-e emitida em contingência ${ambiente} (tpEmis = ${tpEmis})`,
      descricao: xJust
        ? `Documento emitido em ambiente de contingência ${ambiente} (tpEmis = ${tpEmis}). Justificativa do emitente: "${xJust}".`
        : `Documento emitido em ambiente de contingência ${ambiente} (tpEmis = ${tpEmis}), sem justificativa detalhada no payload.`,
      impactoCreditosOuDecisao:
        'Não impede apropriação nem escrituração por si só, mas recomenda-se confirmar autorização definitiva na SEFAZ de origem.',
      acaoRecomendada:
        'Conferir protocolo de autorização e manter o XML de contingência arquivado pelo prazo decadencial de 5 anos.',
      baseLegal: 'Ajuste SINIEF nº 07/2005, Cláusula décima primeira (Contingência SVC-AN / SVC-RS).',
    });
  }

  // 3. tPag = 90 ("Sem pagamento") com duplicata ou vNF > 0 em venda onerosa
  const { tPag, vPag, temMultiplosPagamentosComValor } = resolverPagamento(extracao, params.tPag, params.vPag);
  const vDup = resolverSomaDuplicatas(extracao, params.vDup);
  const vNf = new DecimalHalfEven(numFinito(resumo.vNF)).toDecimalPlaces(2).toNumber();
  const finNFe = String(ident.finNFe ?? '1').trim();
  const todosBonificacaoOuAmostra =
    itens.length > 0 &&
    itens.every((it) => SUFIXOS_BONIFICACAO_AMOSTRA.has(digitos(it.cfop).slice(-3)));
  const possuiItemVendaOnerosa =
    itens.length > 0 && itens.some((it) => CFOPS_VENDA_ONEROSA.has(digitos(it.cfop)));

  if (
    tPag === '90' &&
    vPag === 0 &&
    !temMultiplosPagamentosComValor &&
    (vDup > 0 || (vNf > 0 && possuiItemVendaOnerosa)) &&
    finNFe === '1' &&
    !todosBonificacaoOuAmostra
  ) {
    const valorRef = vDup > 0 ? vDup : vNf;
    const detalheDup =
      vDup > 0
        ? `duplicata de cobrança no valor de ${formatarBrlSimples(vDup)}`
        : `valor total da NF-e de ${formatarBrlSimples(vNf)}`;
    criticas.push({
      codigo: 'TPAG_90_COM_DUPLICATA_COBRANCA',
      severidade: 'ALERTA',
      escopo: 'DOCUMENTO',
      titulo: 'Meio de pagamento "90 - Sem pagamento" divergente da cobrança',
      descricao: `O grupo de pagamento informa tPag = 90 (Sem pagamento) com vPag = R$ 0,00 em operação de venda normal (finNFe = 1), porém existe ${detalheDup}.`,
      impactoCreditosOuDecisao:
        `Risco de interpretação equivocada como operação não onerosa/bonificação (CMV zerado indevidamente). O valor de referência financeiro é ${formatarBrlSimples(valorRef)}.`,
      acaoRecomendada:
        'Confirmar o boleto/fatura efetivo e preservar o custo de aquisição oneroso na apuração CPC 16; notificar o fornecedor sobre a inconsistência cadastral de tPag.',
      baseLegal: 'Manual de Orientação do Contribuinte (MOC) NF-e 7.0 — Grupo YA (Informações de Pagamento) e Grupo Y (Cobrança).',
    });
  }

  // 6. Benefício fiscal, ação judicial, regime especial, pauta NPF ou redespacho em infAdic
  const infAdFisco = String(params.infAdFisco ?? extracao.infAdFisco ?? '').trim();
  const infCpl = String(params.infCpl ?? extracao.infCpl ?? '').trim();
  const textoInfAdicNorm = [normalizarTextoLinear(infAdFisco), normalizarTextoLinear(infCpl)]
    .filter(Boolean)
    .join('\n');
  if (textoInfAdicNorm.trim().length > 0) {
    const achados: string[] = [];
    let temAlerta = false;

    const temAcaoJudicial =
      /\bacao\s+(?:judicial|ordinaria|civil|declaratoria|coletiva|n[.º°o]?)\b/i.test(textoInfAdicNorm) ||
      textoInfAdicNorm.includes('transito em julgado') ||
      textoInfAdicNorm.includes('mandado de seguranca') ||
      textoInfAdicNorm.includes('processo judicial') ||
      /\bliminar\b/i.test(textoInfAdicNorm) ||
      /\bms\s*(?:n[.º°o]?\s*)?[0-9.\-/]{6,30}/i.test(textoInfAdicNorm);
    if (temAcaoJudicial && (
      /\bpis\b/i.test(textoInfAdicNorm) ||
      /\bcofins\b/i.test(textoInfAdicNorm) ||
      /\bicms\b/i.test(textoInfAdicNorm) ||
      textoInfAdicNorm.includes('transito em julgado') ||
      textoInfAdicNorm.includes('mandado de seguranca') ||
      textoInfAdicNorm.includes('processo judicial') ||
      /\b500\d{17}\b/.test(textoInfAdicNorm)
    )) {
      temAlerta = true;
      const refProc = extrairReferenciaCurta(
        textoInfAdicNorm,
        /\b(?:acao|processo|ms|mandado)\s*(?:n[.º°o]?\s*)?[0-9.\-/]{6,30}/i
      );
      achados.push(
        refProc
          ? `ação judicial / decisão (${refProc})`
          : 'menção a ação judicial / decisão afetando base de cálculo'
      );
    }

    if (
      textoInfAdicNorm.includes('regime especial') ||
      textoInfAdicNorm.includes('termo de acordo') ||
      /\btare\b/i.test(textoInfAdicNorm)
    ) {
      temAlerta = true;
      const refReg = extrairReferenciaCurta(
        textoInfAdicNorm,
        /\bregime\s+especial\s*(?:n[.º°o]?\s*)?[0-9.\-/]{2,20}/i
      );
      achados.push(
        refReg
          ? `regime especial estadual (${refReg})`
          : 'menção a regime especial estadual'
      );
    }

    if (
      /\bnpf\b/i.test(textoInfAdicNorm) ||
      textoInfAdicNorm.includes('norma de procedimento fiscal') ||
      textoInfAdicNorm.includes('pauta fiscal')
    ) {
      const refNpf = extrairReferenciaCurta(
        textoInfAdicNorm,
        /\bnpf\s*(?:n[.º°o]?\s*)?[0-9.\-/]{1,20}/i
      );
      achados.push(
        refNpf
          ? `pauta fiscal / NPF (${refNpf})`
          : 'menção a pauta fiscal / NPF'
      );
    }

    if (
      textoInfAdicNorm.includes('redespacho') ||
      textoInfAdicNorm.includes('armazem geral') ||
      textoInfAdicNorm.includes('deposito fechado')
    ) {
      achados.push('redespacho logístico / operação via armazém geral ou depósito fechado');
    }

    if (achados.length > 0) {
      criticas.push({
        codigo: 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC',
        severidade: temAlerta ? 'ALERTA' : 'INFORMATIVA',
        escopo: 'DOCUMENTO',
        titulo: 'Informações complementares citam decisão judicial, regime especial ou pauta/logística especial',
        descricao: `Foram identificadas nas informações adicionais (infAdFisco/infCpl): ${achados.join('; ')}.`,
        impactoCreditosOuDecisao: temAlerta
          ? 'Decisões judiciais ou regimes especiais do emitente podem alterar base de ICMS, ICMS-ST ou PIS/COFINS, impactando diretamente a memória de cálculo e eventuais créditos.'
          : 'Pauta fiscal (NPF) ou redespacho em armazém geral exigem conferência documental de base ST e rastreabilidade logística.',
        acaoRecomendada:
          'Ler a íntegra de infAdFisco/infCpl e validar aderência do ato normativo ou processo citado antes de fechar guia complementar ou crédito.',
        baseLegal: 'RICMS/PR (Dec. nº 7.871/2017) e CTN, Art. 150 (vinculação documental da obrigação tributária).',
      });
    }
  }

  // 7. Razão social divergente para o mesmo CNPJ do destinatário
  const cnpjEmp = digitos(params.empresaAtiva?.cnpj);
  const cnpjDest = digitos(dest.cnpj);
  const razaoEmp = String(params.empresaAtiva?.razaoSocial || '').trim();
  const razaoDest = String(dest.nome || dest.xNome || '').trim();
  if (
    cnpjEmp.length === 14 &&
    cnpjDest.length === 14 &&
    cnpjEmp === cnpjDest &&
    razaoEmp.length > 0 &&
    razaoDest.length > 0
  ) {
    const tokensEmp = tokenizarRazaoSocial(razaoEmp);
    const tokensDest = tokenizarRazaoSocial(razaoDest);
    const sim = calcularSimilaridadeJaccard(tokensEmp, tokensDest);
    if (sim < 0.5) {
      criticas.push({
        codigo: 'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ',
        severidade: 'INFORMATIVA',
        escopo: 'DOCUMENTO',
        titulo: 'Razão social divergente para o mesmo CNPJ destinatário',
        descricao: `O CNPJ ${cnpjDest} coincide, mas a razão social cadastrada na empresa ativa ("${razaoEmp}") difere da informada no XML ("${razaoDest}").`,
        impactoCreditosOuDecisao:
          'Sem bloqueio de conciliação nem alteração nos cálculos fiscais, porém indica cadastro desatualizado na Receita/ERP ou no fornecedor.',
        acaoRecomendada:
          'Conferir razão social vigente no cartão CNPJ e atualizar o cadastro interno ou solicitar correção ao fornecedor.',
        baseLegal: 'IN RFB nº 2.119/2022 (atualização cadastral no CNPJ).',
      });
    }
  }

  // Críticas por item (1, 2 e 5)
  for (let idx = 0; idx < itens.length; idx++) {
    const it = itens[idx];
    const nItem = Number(it.index ?? it.nItem ?? idx + 1);
    const trib = it.tributos || {};
    const cstIcmsRaw = String(trib.cstIcms ?? it.cstIcms ?? '').trim().replace(/\D/g, '');
    const csosnRaw = String(trib.csosn ?? it.csosn ?? '').trim().replace(/\D/g, '');
    const cstIcms = cstIcmsRaw.length === 2 ? cstIcmsRaw : cstIcmsRaw.length === 1 ? cstIcmsRaw.padStart(2, '0') : '';
    const csosn =
      csosnRaw.length === 3
        ? csosnRaw
        : cstIcmsRaw.length === 3
        ? cstIcmsRaw
        : '';
    const cfop = digitos(it.cfop);
    const ncm = digitos(it.ncm);
    const vIcmsSt = numFinito(trib.vICMSST ?? it.vICMSST);
    const vIcmsStRet = numFinito(trib.vICMSSTRet ?? it.vICMSSTRet);
    const vBcStRet = numFinito(trib.vBCSTRet ?? it.vBCSTRet);
    const vFcpSt = numFinito(trib.vFCPST ?? it.vFCPST);

    // 1. CEST ausente em operação sujeita a ST
    const ehOperacaoStItem =
      CSTS_ST.has(cstIcms) ||
      CSOSNS_ST.has(csosn) ||
      vIcmsSt > 0 ||
      vIcmsStRet > 0 ||
      vBcStRet > 0 ||
      vFcpSt > 0 ||
      cfop.startsWith('54') ||
      cfop.startsWith('64');
    const cestDeclaradoRaw = 'cestDeclaradoXml' in it ? it.cestDeclaradoXml : it.cest;
    const cestLimpo = digitos(cestDeclaradoRaw);
    if (ehOperacaoStItem && cestLimpo.length !== 7) {
      criticas.push({
        codigo: 'CEST_AUSENTE_EM_OPERACAO_ST',
        severidade: 'ALERTA',
        escopo: 'ITEM',
        nItem,
        titulo: `Item #${nItem} em operação com ST sem <CEST> válido no XML`,
        descricao: `Item "${String(it.xProd || it.cProd || nItem)}" (NCM ${ncm || '—'}, ${csosn && csosn !== '000' ? `CSOSN ${csosn}` : `CST ${cstIcms}`}) não informa código <CEST> de 7 dígitos no XML.`,
        impactoCreditosOuDecisao:
          'Dificulta a confirmação inequívoca do enquadramento no Anexo IX/PR, a validação da MVA e o controle futuro de ADRC-ST.',
        acaoRecomendada:
          'Conferir o CEST aplicável ao NCM/descrição e preencher no cadastro de produtos do ERP (não alterar o XML original).',
        baseLegal: 'Convênio ICMS nº 142/2018, Cláusula vigésima primeira.',
      });
    }

    // 2. CFOP sem ST combinado com ICMS CST 10 + ST/FCP-ST destacado
    if (
      CFOPS_NORMAIS_SEM_ST.has(cfop) &&
      cstIcms === '10' &&
      (vIcmsSt > 0 || vFcpSt > 0)
    ) {
      const destItem =
        params.destinacaoPorItem?.[nItem] ??
        params.destinacaoPorItem?.[String(nItem)] ??
        params.destinacaoPorItem?.[it.cProd] ??
        params.destinacaoPadrao;
      const orientacao = resolverOrientacaoCfopEntradaPorDestinacao(cfop, destItem);
      criticas.push({
        codigo: 'CFOP_SEM_ST_COM_RETENCAO_ICMS10',
        severidade: 'ALERTA',
        escopo: 'ITEM',
        nItem,
        titulo: `Item #${nItem}: CFOP ${cfop} (sem ST) contradiz CST 10 com retenção`,
        descricao: `O emitente utilizou CFOP ${cfop} junto com ICMS CST 10 e destaque de ST (${formatarBrlSimples(vIcmsSt)}) / FCP-ST (${formatarBrlSimples(vFcpSt)}). ${orientacao.descricaoComplemento}`,
        impactoCreditosOuDecisao: orientacao.impacto,
        acaoRecomendada: orientacao.acaoRecomendada,
        baseLegal: orientacao.baseLegal,
      });
    }

    // 5. Lubrificante NCM 2710.19.32 com PIS/COFINS CST 01
    const cstPis = String(trib.cstPis ?? '').trim().padStart(2, '0');
    const cstCofins = String(trib.cstCofins ?? '').trim().padStart(2, '0');
    if (ncm === '27101932' && (cstPis === '01' || cstCofins === '01')) {
      const somaPisCofins = new DecimalHalfEven(numFinito(trib.vPIS))
        .plus(numFinito(trib.vCOFINS))
        .toDecimalPlaces(2)
        .toNumber();
      criticas.push({
        codigo: 'PIS_COFINS_CST01_LUBRIFICANTE_2710',
        severidade: 'ALERTA',
        escopo: 'ITEM',
        nItem,
        titulo: `Item #${nItem}: PIS/COFINS CST 01 em lubrificante NCM 2710.19.32`,
        descricao: `Óleo lubrificante (NCM 2710.19.32) destacado com PIS/COFINS CST 01 (${formatarBrlSimples(somaPisCofins)}). Conferir enquadramento monofásico/regime tributário antes de simular crédito.`,
        impactoCreditosOuDecisao:
          'Em revenda comercial no Lucro Real, o destaque indevido de CST 01 não autoriza crédito ordinário se a operação estiver sujeita à tributação concentrada.',
        acaoRecomendada:
          'Confirmar a natureza do óleo lubrificante e o regime da cadeia de PIS/COFINS junto ao fornecedor antes de apropriar qualquer crédito.',
        baseLegal: 'Lei nº 9.718/1998, Lei nº 10.865/2004 e IN RFB nº 2.121/2022.',
      });
    }
  }

  return criticas;
}
