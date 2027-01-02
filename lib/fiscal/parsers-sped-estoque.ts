/**
 * Parsers determinísticos SPED (EFD ICMS/IPI Blocos H/K, ECD I050/I155 e EFD-Contribuições C170/1100/1500).
 *
 * Arquitetura DEP-1: 100% isomórfico (zero imports `node:*`) e precisão DecimalHalfEven.
 */

import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import type {
  ContaPlanoEcd,
  DocumentoC100Contrib,
  InsumoBomBlocoK,
  Item0200Sped,
  ItemBlocoHParseado,
  ItemC170Contrib,
  OrdemProducaoK230,
  ConsumoK235,
  RegistroK200,
  ResultadoBlocoH,
  ResultadoBlocoK,
  ResultadoEcd,
  ResultadoEfdContribuicoes,
  SaldoContaEcdI155,
  SaldoCreditoPeriodoContrib,
  SpedIdentificacaoArquivo,
  TipoArquivoSpedDetectado,
} from '@/lib/types/credito-estoque';

export class SpedInvalidoError extends Error {
  readonly codigo = 'SPED_INVALIDO';
  readonly detalhes?: Record<string, unknown>;

  constructor(message: string, detalhes?: Record<string, unknown>) {
    super(message);
    this.name = 'SpedInvalidoError';
    this.detalhes = detalhes;
  }
}

export function decodificarConteudoSped(conteudo: string | Uint8Array): string {
  let texto: string;
  if (typeof conteudo === 'string') {
    texto = conteudo;
  } else {
    try {
      texto = new TextDecoder('utf-8', { fatal: true }).decode(conteudo);
    } catch {
      // Fallback comum de ERPs legados que geram SPED em ISO-8859-1 / Windows-1252.
      texto = new TextDecoder('latin1').decode(conteudo);
    }
  }
  return texto.replace(/^\uFEFF/, '');
}

export function normalizarCnpjSped(valor: string | null | undefined): string {
  return String(valor ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 14);
}

export function converterDataSpedParaIso(dataSped: string | null | undefined): string | null {
  const limpo = String(dataSped ?? '').trim();
  if (!/^\d{8}$/.test(limpo)) {
    return null;
  }
  const dia = limpo.slice(0, 2);
  const mes = limpo.slice(2, 4);
  const ano = limpo.slice(4, 8);
  const iso = `${ano}-${mes}-${dia}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== Number(ano) ||
    dt.getUTCMonth() + 1 !== Number(mes) ||
    dt.getUTCDate() !== Number(dia)
  ) {
    return null;
  }
  return iso;
}

export function normalizarDecimalSped(
  valor: string | null | undefined,
  casasDecimais?: number
): string {
  const bruto = String(valor ?? '').trim();
  if (!bruto) {
    return casasDecimais !== undefined ? new DecimalHalfEven(0).toFixed(casasDecimais) : '0';
  }
  const limpo = bruto.includes(',')
    ? bruto.replace(/\./g, '').replace(',', '.')
    : bruto;
  try {
    const dec = new DecimalHalfEven(limpo);
    return casasDecimais !== undefined ? dec.toFixed(casasDecimais) : dec.toString();
  } catch {
    return casasDecimais !== undefined ? new DecimalHalfEven(0).toFixed(casasDecimais) : '0';
  }
}

interface LinhaSpedParseada {
  numeroLinha: number;
  registro: string;
  campos: string[]; // campos[1] === registro (alinhamento 1-based SPED)
}

function parsearLinhasSped(
  conteudo: string | Uint8Array,
  exigir0000 = true
): LinhaSpedParseada[] {
  const texto = decodificarConteudoSped(conteudo);
  const linhasBrutas = texto.split(/\r?\n/);
  const linhas: LinhaSpedParseada[] = [];

  for (let idx = 0; idx < linhasBrutas.length; idx += 1) {
    const raw = linhasBrutas[idx]?.trim();
    if (!raw) continue;
    if (!raw.startsWith('|')) {
      if (linhas.length === 0) {
        throw new SpedInvalidoError(
          `Arquivo SPED inválido na linha ${idx + 1}: esperado delimitador pipe "|".`,
          { linha: idx + 1 }
        );
      }
      continue;
    }
    const campos = raw.split('|');
    const registro = (campos[1] ?? '').trim().toUpperCase();
    if (!registro) continue;
    linhas.push({
      numeroLinha: idx + 1,
      registro,
      campos,
    });
    if (registro === '9999') break;
  }

  if (linhas.length === 0) {
    throw new SpedInvalidoError('Arquivo SPED vazio ou sem registros válidos.');
  }

  if (exigir0000 && !linhas.some((l) => l.registro === '0000')) {
    throw new SpedInvalidoError(
      'Registro obrigatório |0000| não encontrado no arquivo SPED.'
    );
  }

  return linhas;
}

export function detectarTipoArquivoSped(
  conteudo: string | Uint8Array,
  nomeArquivo?: string
): SpedIdentificacaoArquivo {
  const texto = decodificarConteudoSped(conteudo);
  let linhas: LinhaSpedParseada[];
  try {
    linhas = parsearLinhasSped(texto, true);
  } catch {
    return {
      tipo: 'DESCONHECIDO',
      nomeArquivo,
      cnpj: '',
      qtdLinhas: 0,
    };
  }

  const r0000 = linhas.find((l) => l.registro === '0000')!;
  const regs = new Set(linhas.map((l) => l.registro));
  const c = r0000.campos;

  let tipo: TipoArquivoSpedDetectado = 'DESCONHECIDO';
  let cnpj = '';
  let ie: string | null = null;
  let nomeEmpresa: string | null = null;
  let dtIni: string | null = null;
  let dtFin: string | null = null;
  let versaoLeiaute: string | null = null;

  if ((c[2] ?? '').trim().toUpperCase() === 'LECD' || regs.has('I050') || regs.has('I155')) {
    tipo = 'ECD';
    versaoLeiaute = (c[2] ?? '').trim() || 'LECD';
    dtIni = converterDataSpedParaIso(c[3]);
    dtFin = converterDataSpedParaIso(c[4]);
    nomeEmpresa = (c[5] ?? '').trim() || null;
    cnpj = normalizarCnpjSped(c[6]);
    ie = (c[8] ?? '').trim() || null;
  } else if (
    regs.has('0110') ||
    regs.has('M001') ||
    regs.has('1100') ||
    regs.has('1500') ||
    (/^\d{8}$/.test((c[6] ?? '').trim()) && /^\d{8}$/.test((c[7] ?? '').trim()))
  ) {
    tipo = 'EFD_CONTRIBUICOES';
    versaoLeiaute = (c[2] ?? '').trim() || null;
    dtIni = converterDataSpedParaIso(c[6]);
    dtFin = converterDataSpedParaIso(c[7]);
    nomeEmpresa = (c[8] ?? '').trim() || null;
    cnpj = normalizarCnpjSped(c[9]);
  } else if (
    regs.has('H005') ||
    regs.has('H010') ||
    regs.has('K200') ||
    regs.has('K230') ||
    regs.has('0200') ||
    (/^\d{8}$/.test((c[4] ?? '').trim()) && /^\d{8}$/.test((c[5] ?? '').trim()))
  ) {
    tipo = 'EFD_ICMS_IPI';
    versaoLeiaute = (c[2] ?? '').trim() || null;
    dtIni = converterDataSpedParaIso(c[4]);
    dtFin = converterDataSpedParaIso(c[5]);
    nomeEmpresa = (c[6] ?? '').trim() || null;
    cnpj = normalizarCnpjSped(c[7]);
    ie = (c[10] ?? '').trim() || null;
  }

  return {
    tipo,
    nomeArquivo,
    cnpj,
    ie,
    nomeEmpresa,
    dtIni,
    dtFin,
    versaoLeiaute,
    qtdLinhas: linhas.length,
  };
}

function extrairMapa0200(linhas: LinhaSpedParseada[]): Record<string, Item0200Sped> {
  const itens0200: Record<string, Item0200Sped> = {};
  for (const linha of linhas) {
    if (linha.registro !== '0200') continue;
    const c = linha.campos;
    const codItem = (c[2] ?? '').trim();
    if (!codItem) continue;
    itens0200[codItem] = {
      codItem,
      descrItem: (c[3] ?? '').trim(),
      codBarra: (c[4] ?? '').trim() || null,
      unidInv: (c[6] ?? '').trim() || null,
      tipoItem: (c[7] ?? '').trim() || null,
      codNcm: (c[8] ?? '').trim() || null,
      cest: (c[13] ?? '').trim() || null,
    };
  }
  return itens0200;
}

export function parseBlocoHEfdIcmsIpi(
  conteudo: string | Uint8Array,
  nomeArquivo?: string
): ResultadoBlocoH {
  const linhas = parsearLinhasSped(conteudo, true);
  const identificacao = detectarTipoArquivoSped(conteudo, nomeArquivo);
  if (identificacao.tipo !== 'EFD_ICMS_IPI') {
    throw new SpedInvalidoError(
      `Arquivo não corresponde a EFD ICMS/IPI válido para leitura de Bloco H (detectado: ${identificacao.tipo}).`
    );
  }

  const itens0200 = extrairMapa0200(linhas);
  const itensH010: ItemBlocoHParseado[] = [];
  const alertas: string[] = [];

  let dtInvAtual: string | null = null;
  let motInvAtual: string | null = null;
  let vlInvTotal: string | null = null;

  for (const linha of linhas) {
    const c = linha.campos;
    if (linha.registro === 'H005') {
      dtInvAtual = converterDataSpedParaIso(c[2]) ?? ((c[2] ?? '').trim() || null);
      vlInvTotal = normalizarDecimalSped(c[3], 2);
      motInvAtual = (c[4] ?? '').trim() || null;
      if (dtInvAtual !== '2026-12-31') {
        alertas.push(
          `H005 com DT_INV=${dtInvAtual ?? 'vazia'} difere de 2026-12-31 (Dec. 12.955/2026, art. 608).`
        );
      }
      if (motInvAtual && motInvAtual !== '01') {
        alertas.push(
          `H005 com MOT_INV=${motInvAtual} (esperado 01 - Final do período para abertura 2027).`
        );
      }
      continue;
    }

    if (linha.registro === 'H010') {
      const codItem = (c[2] ?? '').trim();
      if (!codItem) continue;
      const meta0200 = itens0200[codItem];
      const indPropRaw = (c[7] ?? '').trim();
      const indProp: '0' | '1' | '2' =
        indPropRaw === '1' || indPropRaw === '2' ? indPropRaw : '0';

      itensH010.push({
        codItem,
        descrItem: meta0200?.descrItem ?? null,
        tipoItem: meta0200?.tipoItem ?? null,
        codNcm: meta0200?.codNcm ?? null,
        unid: (c[3] ?? '').trim(),
        qtd: normalizarDecimalSped(c[4], 6),
        vlUnit: normalizarDecimalSped(c[5], 6),
        vlItem: normalizarDecimalSped(c[6], 2),
        indProp,
        codPart: (c[8] ?? '').trim() || null,
        txtCompl: (c[9] ?? '').trim() || null,
        codCta: (c[10] ?? '').trim() || null,
        vlItemIr: c[11] ? normalizarDecimalSped(c[11], 2) : null,
        dtInv: dtInvAtual,
        motInv: motInvAtual,
      });
    }
  }

  if (itensH010.length === 0) {
    alertas.push('Nenhum registro H010 encontrado no arquivo EFD ICMS/IPI.');
  }

  return {
    identificacao,
    dtInv: dtInvAtual,
    motInv: motInvAtual,
    vlInvTotal,
    itens0200,
    itensH010,
    alertas,
  };
}

export function parseBlocoKEfdIcmsIpi(
  conteudo: string | Uint8Array,
  nomeArquivo?: string
): ResultadoBlocoK {
  const linhas = parsearLinhasSped(conteudo, true);
  const identificacao = detectarTipoArquivoSped(conteudo, nomeArquivo);
  if (identificacao.tipo !== 'EFD_ICMS_IPI') {
    throw new SpedInvalidoError(
      `Arquivo não corresponde a EFD ICMS/IPI válido para leitura de Bloco K (detectado: ${identificacao.tipo}).`
    );
  }

  const itens0200 = extrairMapa0200(linhas);
  const insumos0210: InsumoBomBlocoK[] = [];
  const estoquesK200: RegistroK200[] = [];
  const ordensK230: OrdemProducaoK230[] = [];
  const consumosK235: ConsumoK235[] = [];
  const alertas: string[] = [];

  let codItem0200Atual: string | null = null;
  let codDocOpAtual: string | null = null;
  let codItemOpAtual: string | null = null;
  let qtdOpAtual: string | null = null;

  for (const linha of linhas) {
    const c = linha.campos;
    if (linha.registro === '0200') {
      codItem0200Atual = (c[2] ?? '').trim() || null;
      continue;
    }
    if (linha.registro === '0210') {
      if (!codItem0200Atual) continue;
      const codComp = (c[2] ?? '').trim();
      if (!codComp) continue;
      const metaComp = itens0200[codComp];
      insumos0210.push({
        codItemAcabado: codItem0200Atual,
        codItemComp: codComp,
        qtdCompPorUnidade: normalizarDecimalSped(c[3], 6),
        perdaPct: c[4] ? normalizarDecimalSped(c[4], 4) : null,
        tipoItemComp: metaComp?.tipoItem ?? null,
        descrComp: metaComp?.descrItem ?? null,
        codNcmComp: metaComp?.codNcm ?? null,
      });
      continue;
    }
    if (linha.registro === 'K200') {
      const codItem = (c[3] ?? '').trim();
      if (!codItem) continue;
      const indRaw = (c[5] ?? '').trim();
      const indEst: '0' | '1' | '2' =
        indRaw === '1' || indRaw === '2' ? indRaw : '0';
      estoquesK200.push({
        dtEst: converterDataSpedParaIso(c[2]) ?? (c[2] ?? '').trim(),
        codItem,
        qtd: normalizarDecimalSped(c[4], 6),
        indEst,
        codPart: (c[6] ?? '').trim() || null,
      });
      continue;
    }
    if (linha.registro === 'K230') {
      codDocOpAtual = (c[4] ?? '').trim() || null;
      const codItem = (c[5] ?? '').trim();
      if (!codItem) {
        codItemOpAtual = null;
        qtdOpAtual = null;
        continue;
      }
      codItemOpAtual = codItem;
      qtdOpAtual = normalizarDecimalSped(c[6], 6);
      ordensK230.push({
        codDocOp: codDocOpAtual,
        codItem,
        qtdEnc: qtdOpAtual,
      });
      continue;
    }
    if (linha.registro === 'K235') {
      const codItem = (c[3] ?? '').trim();
      if (!codItem) continue;
      consumosK235.push({
        codItem,
        qtd: normalizarDecimalSped(c[4], 6),
        codInsSubst: (c[5] ?? '').trim() || null,
        codItemAcabado: codItemOpAtual,
        codDocOp: codDocOpAtual,
        qtdAcabadaOp: qtdOpAtual,
      });
    }
  }

  if (insumos0210.length === 0 && ordensK230.length === 0) {
    alertas.push('Nenhum registro 0210 ou K230 encontrado no Bloco K.');
  }

  return {
    identificacao,
    dtIni: identificacao.dtIni,
    dtFin: identificacao.dtFin,
    itens0200,
    insumos0210,
    estoquesK200,
    ordensK230,
    consumosK235,
    alertas,
  };
}

export function parseEcdSaldosI155(
  conteudo: string | Uint8Array,
  nomeArquivo?: string
): ResultadoEcd {
  const linhas = parsearLinhasSped(conteudo, true);
  const identificacao = detectarTipoArquivoSped(conteudo, nomeArquivo);
  if (identificacao.tipo !== 'ECD') {
    throw new SpedInvalidoError(
      `Arquivo não corresponde a ECD (LECD) válido (detectado: ${identificacao.tipo}).`
    );
  }

  const contasI050: Record<string, ContaPlanoEcd> = {};
  const saldosI155: SaldoContaEcdI155[] = [];
  const alertas: string[] = [];

  let periodoDtIni: string | null = identificacao.dtIni ?? null;
  let periodoDtFin: string | null = identificacao.dtFin ?? null;

  for (const linha of linhas) {
    const c = linha.campos;
    if (linha.registro === 'I050') {
      const codCta = (c[6] ?? '').trim();
      if (!codCta) continue;
      const nivelNum = Number.parseInt((c[5] ?? '').trim(), 10);
      contasI050[codCta] = {
        codCta,
        codNat: (c[3] ?? '').trim() || null,
        indCta: (c[4] ?? '').trim() || null,
        nivel: Number.isFinite(nivelNum) ? nivelNum : null,
        codCtaSup: (c[7] ?? '').trim() || null,
        ctaNome: (c[8] ?? '').trim(),
      };
      continue;
    }

    if (linha.registro === 'I150') {
      periodoDtIni = converterDataSpedParaIso(c[2]) ?? periodoDtIni;
      periodoDtFin = converterDataSpedParaIso(c[3]) ?? periodoDtFin;
      continue;
    }

    if (linha.registro === 'I155') {
      const codCta = (c[2] ?? '').trim();
      if (!codCta) continue;
      const indDcFinRaw = (c[9] ?? '').trim().toUpperCase();
      const indDcFin: 'D' | 'C' = indDcFinRaw === 'C' ? 'C' : 'D';
      const indDcIniRaw = (c[5] ?? '').trim().toUpperCase();
      const indDcIni: 'D' | 'C' | null =
        indDcIniRaw === 'D' || indDcIniRaw === 'C' ? indDcIniRaw : null;

      const vlSldFinStr = normalizarDecimalSped(c[8], 2);
      const vlSldFinDec = new DecimalHalfEven(vlSldFinStr);
      // Em conta patrimonial de Ativo (estoque), saldo devedor (D) é positivo e credor (C) reduz saldo.
      const vlAssinado =
        indDcFin === 'C' ? vlSldFinDec.negated().toFixed(2) : vlSldFinDec.toFixed(2);

      saldosI155.push({
        codCta,
        codCcus: (c[3] ?? '').trim() || null,
        dtIni: periodoDtIni,
        dtFin: periodoDtFin,
        vlSldIni: normalizarDecimalSped(c[4], 2),
        indDcIni,
        vlDeb: normalizarDecimalSped(c[6], 2),
        vlCred: normalizarDecimalSped(c[7], 2),
        vlSldFin: vlSldFinStr,
        indDcFin,
        vlSldFinAssinado: vlAssinado,
        ctaNome: contasI050[codCta]?.ctaNome ?? null,
      });
    }
  }

  if (saldosI155.length === 0) {
    alertas.push('Nenhum saldo periódico |I155| encontrado no arquivo ECD.');
  }

  return {
    identificacao,
    dtIni: identificacao.dtIni,
    dtFin: identificacao.dtFin,
    contasI050,
    saldosI155,
    alertas,
  };
}

function extrairRegistroSaldoContrib(
  registro: '1100' | '1500',
  c: string[]
): SaldoCreditoPeriodoContrib {
  return {
    registroOrigem: registro,
    tributo: registro === '1100' ? 'PIS' : 'COFINS',
    perApuCred: (c[2] ?? '').trim(),
    origCred: (c[3] ?? '').trim(),
    cnpjSuc: normalizarCnpjSped(c[4]) || null,
    codCred: (c[5] ?? '').trim(),
    vlCredApu: normalizarDecimalSped(c[6], 2),
    vlCredExtApu: c[7] ? normalizarDecimalSped(c[7], 2) : null,
    vlTotCredApu: normalizarDecimalSped(c[8], 2),
    vlCredDescPaAnt: normalizarDecimalSped(c[9], 2),
    vlCredPerPaAnt: normalizarDecimalSped(c[10], 2),
    vlCredDcompPaAnt: normalizarDecimalSped(c[11], 2),
    sdCredDispEfd: normalizarDecimalSped(c[12], 2),
    vlCredDescEfd: normalizarDecimalSped(c[13], 2),
    vlCredPerEfd: normalizarDecimalSped(c[14], 2),
    vlCredDcompEfd: normalizarDecimalSped(c[15], 2),
    vlCredTrans: normalizarDecimalSped(c[16], 2),
    vlCredOut: normalizarDecimalSped(c[17], 2),
    sldCredFim: normalizarDecimalSped(c[18], 2),
  };
}

export function parseEfdContribuicoesHistorica(
  conteudo: string | Uint8Array,
  nomeArquivo?: string
): ResultadoEfdContribuicoes {
  const linhas = parsearLinhasSped(conteudo, true);
  const identificacao = detectarTipoArquivoSped(conteudo, nomeArquivo);
  if (identificacao.tipo !== 'EFD_CONTRIBUICOES') {
    throw new SpedInvalidoError(
      `Arquivo não corresponde a EFD-Contribuições válido (detectado: ${identificacao.tipo}).`
    );
  }

  let codIncTrib: string | null = null;
  let indRegCum: string | null = null;
  const estabelecimentos0140: Array<{ codEst?: string | null; cnpj: string; nome?: string | null }> = [];
  const itensC170: ItemC170Contrib[] = [];
  const saldos1100: SaldoCreditoPeriodoContrib[] = [];
  const saldos1500: SaldoCreditoPeriodoContrib[] = [];
  const alertas: string[] = [];

  let docAtual: DocumentoC100Contrib | null = null;

  for (const linha of linhas) {
    const c = linha.campos;
    if (linha.registro === '0110') {
      codIncTrib = (c[2] ?? '').trim() || null;
      indRegCum = (c[5] ?? '').trim() || null;
      continue;
    }
    if (linha.registro === '0140') {
      const cnpjEst = normalizarCnpjSped(c[4]);
      if (cnpjEst) {
        estabelecimentos0140.push({
          codEst: (c[2] ?? '').trim() || null,
          cnpj: cnpjEst,
          nome: (c[3] ?? '').trim() || null,
        });
      }
      continue;
    }
    if (linha.registro === 'C100') {
      const indOperRaw = (c[2] ?? '').trim();
      docAtual = {
        indOper: indOperRaw === '1' ? '1' : '0',
        chvNfe: (c[9] ?? '').replace(/\s+/g, '').trim() || null,
        numDoc: (c[8] ?? '').trim() || null,
        dtDoc: converterDataSpedParaIso(c[10]) ?? ((c[10] ?? '').trim() || null),
        codSit: (c[6] ?? '').trim() || null,
      };
      continue;
    }
    if (linha.registro === 'C170') {
      // Apenas documentos regulares de entrada (IND_OPER='0' e COD_SIT fora de 02/03/04/05 cancelados/denegados/inutilizados)
      if (docAtual && docAtual.indOper !== '0') continue;
      if (docAtual?.codSit && ['02', '03', '04', '05'].includes(docAtual.codSit)) continue;
      const codItem = (c[3] ?? '').trim();
      if (!codItem) continue;
      itensC170.push({
        codItem,
        descrCompl: (c[4] ?? '').trim() || null,
        cfop: (c[11] ?? '').trim() || null,
        cstPis: (c[25] ?? '').trim() || null,
        vlBcPis: c[26] ? normalizarDecimalSped(c[26], 2) : null,
        vlPis: c[30] ? normalizarDecimalSped(c[30], 2) : null,
        cstCofins: (c[31] ?? '').trim() || null,
        vlBcCofins: c[32] ? normalizarDecimalSped(c[32], 2) : null,
        vlCofins: c[36] ? normalizarDecimalSped(c[36], 2) : null,
        codCta: (c[37] ?? '').trim() || null,
        chvNfe: docAtual?.chvNfe ?? null,
        numDoc: docAtual?.numDoc ?? null,
        dtDoc: docAtual?.dtDoc ?? null,
      });
      continue;
    }
    if (linha.registro === '1100') {
      saldos1100.push(extrairRegistroSaldoContrib('1100', c));
      continue;
    }
    if (linha.registro === '1500') {
      saldos1500.push(extrairRegistroSaldoContrib('1500', c));
    }
  }

  return {
    identificacao,
    periodoApuracao: identificacao.dtIni ? identificacao.dtIni.slice(0, 7) : null,
    codIncTrib,
    indRegCum,
    estabelecimentos0140,
    itensC170,
    saldos1100,
    saldos1500,
    alertas,
  };
}
