/**
 * Fonte Única de Verdade Fiscal (SSOT) para Operações de Saída (Estaduais, Interestaduais e Exterior).
 * Unifica CFOP, CSOSN/CST ICMS (2 dígitos no Normal, 3 dígitos no SN/MEI), CST IPI (2 dígitos oficiais),
 * CST PIS/COFINS (com detector determinístico de monofasia e cesta básica), vigência de IS (2026 vs 2027)
 * e guarda DEP-6 para IBS/CBS no Simples Nacional.
 *
 * 100% isomórfico (DEP-1): módulo-folha sem imports de `node:*`, UI ou demais submódulos cíclicos.
 */

export type RegimeTributarioSaida =
  | 'SIMPLES_NACIONAL'
  | 'SN_SUBLIMITE'
  | 'MEI'
  | 'LUCRO_PRESUMIDO'
  | 'LUCRO_REAL';

export type OperacaoSaidaSsot = 'interna' | 'interestadual' | 'importacao' | 'exportacao';

export type RegimePisCofinsSsot =
  | 'MONOFASICO'
  | 'ALIQUOTA_ZERO_CESTA'
  | 'EXPORTACAO'
  | 'SIMPLES_PGDAS'
  | 'CUMULATIVO'
  | 'NAO_CUMULATIVO'
  | 'EXTINTO_CBS_2027';

export interface EntradaTributacaoSaida {
  ncm?: string | null;
  descricao?: string | null;
  regime: string;
  crt?: string | number | null;
  ufOrigem?: string | null;
  ufDestino?: string | null;
  operacao?: OperacaoSaidaSsot;
  finalidade?: string | null;
  producaoPropria?: boolean;
  destinatarioContribuinte?: boolean;
  temSt?: boolean;
  empresaSubstitutaSt?: boolean;
  possuiBeneficioOuIsencao?: boolean;
  possuiReducaoBcIcms?: boolean;
  industrialEquiparado?: boolean;
  ipiAliquotaPct?: number | null;
  ipiNt?: boolean;
  anoBase?: number;
  sujeitoImpostoSeletivo?: boolean;
  regApIBSCBSSN?: '' | '0' | '1' | '2';
  /** Quando true em CRT 1 B2B contribuinte sem ST/isenção, emite CSOSN 101 (ou 201 com ST) */
  permiteCreditoSn?: boolean;
  /** Emite CSOSN 103 quando o Simples Nacional está na faixa estadual de isenção */
  faixaIsentaPrSimples?: boolean;
  /** Em operações B2B internas no PR no Regime Normal sem ST/benefício, aplica diferimento parcial Art. 28 Anexo VIII (CST 51 + PR830001). */
  aplicarDiferimentoParcialB2BPr?: boolean;
}

export interface OpcaoCodigoFiscal {
  codigo: string;
  titulo: string;
  padrao: boolean;
  fundamento: string;
}

export interface ResultadoTributacaoSaida {
  regimeNormalizado: RegimeTributarioSaida;
  ehSimplesOuMei: boolean;
  ehSnSublimite?: boolean;
  ehMei: boolean;
  operacao: OperacaoSaidaSsot;
  destinatarioContribuinte: boolean;
  producaoPropria: boolean;
  cfop: string;
  cstOuCsosnIcms: string;
  tipoCodigoIcms: 'CSOSN' | 'CST';
  cstIpi: string;
  cEnqIpi: string;
  cstPisCofins: string;
  regimePisCofins: RegimePisCofinsSsot;
  orientacaoPisCofins: string;
  exigirBlocoIsXml: boolean;
  statusImpostoSeletivo: string;
  respeitaDep6SemFallback000001: boolean;
  ibsCbsDispensadoSimples2026: boolean;
  ehSimplesHibrido?: boolean;
  ibsCbsPorFora2027?: boolean;
  aliqIbsPadraoAnoPct?: number;
  aliqCbsPadraoAnoPct?: number;
  cBenefSaidaSugerido?: string | null;
  fundamentacao: string[];
}

export interface OpcoesTributacaoSaida {
  cfop: OpcaoCodigoFiscal[];
  icms: OpcaoCodigoFiscal[];
  ipi: OpcaoCodigoFiscal[];
  pisCofins: OpcaoCodigoFiscal[];
}

export const REGEX_CST_IPI_OFICIAL = /^(0[0-5]|49|5[0-5]|99)$/;

const PREFIXOS_MONOFASICOS_PIS_COFINS: Array<{ prefixo: string; grupo: string; lei: string }> = [
  { prefixo: '2201', grupo: 'Águas e bebidas frias', lei: 'Lei nº 13.097/2015, arts. 14 a 36' },
  { prefixo: '2202', grupo: 'Refrigerantes, energéticos e bebidas não alcoólicas', lei: 'Lei nº 13.097/2015, arts. 14 a 36' },
  { prefixo: '2203', grupo: 'Cervejas de malte', lei: 'Lei nº 13.097/2015, arts. 14 a 36' },
  { prefixo: '2710', grupo: 'Combustíveis derivados de petróleo', lei: 'Lei nº 9.718/1998 e Lei nº 11.116/2005' },
  { prefixo: '2207', grupo: 'Álcool hidratado para fins carburantes', lei: 'Lei nº 9.718/1998, art. 5º' },
  { prefixo: '2711', grupo: 'GLP / Gás liquefeito de petróleo', lei: 'Lei nº 9.718/1998, art. 4º' },
  { prefixo: '3003', grupo: 'Medicamentos sem dose', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '3004', grupo: 'Medicamentos em doses', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '3303', grupo: 'Perfumes e águas-de-colônia', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '3304', grupo: 'Produtos de beleza e maquiagem', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '3305', grupo: 'Preparações capilares (xampus)', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '3307', grupo: 'Desodorantes e preparações de higiene', lei: 'Lei nº 10.147/2000, art. 1º, I' },
  { prefixo: '4010', grupo: 'Autopeças — correias transportadoras/transmissão', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '4011', grupo: 'Pneumáticos novos de borracha', lei: 'Lei nº 10.485/2002, art. 5º' },
  { prefixo: '4013', grupo: 'Câmaras de ar de borracha', lei: 'Lei nº 10.485/2002, art. 5º' },
  { prefixo: '8409', grupo: 'Autopeças — partes de motores', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '8482', grupo: 'Autopeças — rolamentos de esferas, roletes ou agulhas', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '8483', grupo: 'Autopeças — árvores de transmissão/rolamentos', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '850710', grupo: 'Acumuladores elétricos de chumbo (automotivos)', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '8511', grupo: 'Autopeças — aparelhos de ignição/arranque', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '8512', grupo: 'Autopeças — sinalização e iluminação automotiva', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
  { prefixo: '8708', grupo: 'Autopeças — partes e acessórios de veículos', lei: 'Lei nº 10.485/2002, art. 3º e Anexo I' },
];

const PREFIXOS_CESTA_BASICA_PIS_COFINS_ZERO = [
  '19059090',
  '1006',
  '0401',
  '0406',
  '0713',
  '15079011',
  '0207',
];

function limparDigitos(v?: string | number | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

function normalizarUf(uf?: string | null): string {
  return String(uf ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2);
}

export function normalizarRegimeSaidaSsot(
  regime?: string | null,
  crt?: string | number | null
): RegimeTributarioSaida {
  const crtNorm = String(crt ?? '').trim();
  const regNorm = String(regime ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if (crtNorm === '4' || regNorm === 'mei') {
    return 'MEI';
  }
  if (
    crtNorm === '2' ||
    regNorm === 'sn_sublimite' ||
    regNorm === 'simples_excesso_sublimite' ||
    regNorm === 'simples_sublimite'
  ) {
    return 'SN_SUBLIMITE';
  }
  if (
    crtNorm === '1' ||
    regNorm === 'simples' ||
    regNorm === 'sn' ||
    regNorm === 'simples_nacional' ||
    regNorm === 'simples_hibrido' ||
    regNorm === 'sn_hibrido'
  ) {
    return 'SIMPLES_NACIONAL';
  }
  if (regNorm === 'real' || regNorm === 'lr' || regNorm === 'lucro_real') {
    return 'LUCRO_REAL';
  }
  return 'LUCRO_PRESUMIDO';
}

export function detectarMonofasiaPisCofins(ncm?: string | null): {
  ehMonofasico: boolean;
  grupo?: string;
  fundamento?: string;
} {
  const ncmLimpo = limparDigitos(ncm);
  if (!ncmLimpo) return { ehMonofasico: false };
  const match = PREFIXOS_MONOFASICOS_PIS_COFINS.find((p) => ncmLimpo.startsWith(p.prefixo));
  if (!match) return { ehMonofasico: false };
  return {
    ehMonofasico: true,
    grupo: match.grupo,
    fundamento: match.lei,
  };
}

export function detectarAliquotaZeroCestaPisCofins(ncm?: string | null): boolean {
  const ncmLimpo = limparDigitos(ncm);
  if (!ncmLimpo) return false;
  return PREFIXOS_CESTA_BASICA_PIS_COFINS_ZERO.some((p) => ncmLimpo.startsWith(p));
}

function resolverCfopSaidaInterno(params: {
  operacao: OperacaoSaidaSsot;
  producaoPropria: boolean;
  destinatarioContribuinte: boolean;
  temSt: boolean;
  empresaSubstitutaSt: boolean;
  finalidadeNorm: string;
}): string {
  const {
    operacao,
    producaoPropria,
    destinatarioContribuinte,
    temSt,
    empresaSubstitutaSt,
    finalidadeNorm,
  } = params;

  if (operacao === 'exportacao') {
    return producaoPropria ? '7101' : '7102';
  }
  if (operacao === 'importacao') {
    return producaoPropria ? '3101' : '3102';
  }

  const ehAtivo = finalidadeNorm.includes('ativo');
  const ehTransferencia = finalidadeNorm.includes('transfer');

  if (ehTransferencia) {
    if (operacao === 'interna') {
      return producaoPropria ? '5151' : '5152';
    }
    return producaoPropria ? '6151' : '6152';
  }

  if (operacao === 'interna') {
    if (producaoPropria) {
      return empresaSubstitutaSt ? '5401' : '5101';
    }
    if (empresaSubstitutaSt) {
      return '5403';
    }
    if (temSt) {
      return '5405';
    }
    if (ehAtivo) {
      return '5551';
    }
    return '5102';
  }

  // Operação interestadual (UF origem !== UF destino)
  if (producaoPropria) {
    if (empresaSubstitutaSt) return '6401';
    return destinatarioContribuinte ? '6101' : '6107';
  }
  if (empresaSubstitutaSt) {
    return '6403';
  }
  if (temSt) {
    // Revendedor substituído (com ST retida anteriormente), tanto B2B quanto PF
    return '6405';
  }
  if (ehAtivo) {
    return '6551';
  }
  return destinatarioContribuinte ? '6102' : '6108';
}

/**
 * Resolve de forma única e determinística os códigos fiscais de saída:
 * CFOP (4 dígitos), CSOSN/CST ICMS (3d SN/MEI, 2d Normal), CST IPI (2d + cEnq separado),
 * CST PIS/COFINS (com monofasia e cesta básica), Imposto Seletivo por exercício e guarda DEP-6.
 */
export function resolverTributacaoSaida(
  entrada: EntradaTributacaoSaida
): ResultadoTributacaoSaida {
  const regRawNorm = String(entrada.regime ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const regimeNormalizado = normalizarRegimeSaidaSsot(entrada.regime, entrada.crt);
  const ehMei = regimeNormalizado === 'MEI';
  const ehSnSublimite = regimeNormalizado === 'SN_SUBLIMITE';
  const ehSimplesIcms = regimeNormalizado === 'SIMPLES_NACIONAL' || ehMei;
  const ehSimplesOuMei = ehSimplesIcms || ehSnSublimite;
  const ehSimplesHibrido =
    regRawNorm === 'simples_hibrido' ||
    regRawNorm === 'sn_hibrido' ||
    (ehSimplesOuMei && String(entrada.regApIBSCBSSN ?? '').trim() === '1');

  const ufO = normalizarUf(entrada.ufOrigem) || 'PR';
  const ufD = normalizarUf(entrada.ufDestino) || ufO;
  const operacao: OperacaoSaidaSsot =
    entrada.operacao || (ufO !== ufD ? 'interestadual' : 'interna');

  const finNorm = String(entrada.finalidade ?? 'comercializacao')
    .trim()
    .toLowerCase();
  const producaoPropria =
    Boolean(entrada.producaoPropria) ||
    finNorm.includes('industrial') ||
    finNorm.includes('produc') ||
    finNorm.includes('fabric');

  const destinatarioContribuinte =
    typeof entrada.destinatarioContribuinte === 'boolean'
      ? entrada.destinatarioContribuinte
      : !(finNorm.includes('consumo') || finNorm.includes('consumidor_final') || finNorm === 'pf');

  const empresaSubstitutaSt = Boolean(entrada.empresaSubstitutaSt);
  const temSt = Boolean(entrada.temSt || empresaSubstitutaSt);
  const possuiBeneficioOuIsencao = Boolean(entrada.possuiBeneficioOuIsencao);
  const possuiReducaoBcIcms = Boolean(entrada.possuiReducaoBcIcms);
  const anoBase =
    typeof entrada.anoBase === 'number' && Number.isFinite(entrada.anoBase)
      ? entrada.anoBase
      : 2026;

  const cfop = resolverCfopSaidaInterno({
    operacao,
    producaoPropria,
    destinatarioContribuinte,
    temSt,
    empresaSubstitutaSt,
    finalidadeNorm: finNorm,
  });

  // ICMS: CSOSN (3 dígitos no SN/MEI) vs CST (sempre 2 dígitos no Regime Normal e SN Sublimite)
  let cstOuCsosnIcms: string;
  let cBenefSaidaSugerido: string | null = null;
  const tipoCodigoIcms: 'CSOSN' | 'CST' = ehSimplesIcms ? 'CSOSN' : 'CST';

  const ehTransferencia = finNorm.includes('transfer');

  if (ehSimplesIcms) {
    if (operacao === 'exportacao' || ehTransferencia) {
      cstOuCsosnIcms = '400';
    } else if (empresaSubstitutaSt) {
      cstOuCsosnIcms = Boolean(entrada.permiteCreditoSn) && destinatarioContribuinte ? '201' : '202';
    } else if (temSt) {
      cstOuCsosnIcms = '500';
    } else if (Boolean(entrada.faixaIsentaPrSimples)) {
      cstOuCsosnIcms = '103';
    } else if (possuiBeneficioOuIsencao) {
      cstOuCsosnIcms = '400';
    } else if (Boolean(entrada.permiteCreditoSn) && destinatarioContribuinte) {
      cstOuCsosnIcms = '101';
    } else {
      cstOuCsosnIcms = '102';
    }
  } else {
    if (operacao === 'exportacao') {
      cstOuCsosnIcms = '41';
    } else if (empresaSubstitutaSt) {
      cstOuCsosnIcms = possuiReducaoBcIcms ? '70' : '10';
    } else if (temSt) {
      cstOuCsosnIcms = '60';
    } else if (possuiBeneficioOuIsencao) {
      cstOuCsosnIcms = possuiReducaoBcIcms ? '20' : '40';
    } else if (possuiReducaoBcIcms) {
      cstOuCsosnIcms = '20';
    } else if (
      operacao === 'interna' &&
      ufO === 'PR' &&
      ufD === 'PR' &&
      destinatarioContribuinte &&
      Boolean(entrada.aplicarDiferimentoParcialB2BPr) &&
      !String(entrada.ncm ?? '').replace(/\D/g, '').startsWith('2710') &&
      !['5655', '5656', '5667', '6655', '6656', '5910', '5911', '6910', '6911'].includes(cfop)
    ) {
      cstOuCsosnIcms = '51';
      cBenefSaidaSugerido = 'PR830001';
    } else {
      cstOuCsosnIcms = '00';
    }
  }

  // IPI: sempre 2 dígitos oficiais (cEnq separado)
  let cstIpi = '53';
  const cEnqIpi = '999';
  if (
    !ehSimplesOuMei &&
    operacao !== 'exportacao' &&
    Boolean(entrada.industrialEquiparado) &&
    !entrada.ipiNt &&
    (entrada.ipiAliquotaPct ?? 0) > 0
  ) {
    cstIpi = '50';
  }

  // PIS / COFINS: monofásico CST 04 (inclusive SN/MEI na revenda), cesta zero CST 06 (LP/LR), SN padrão CST 49, LP/LR padrão CST 01
  const mono = detectarMonofasiaPisCofins(entrada.ncm);
  const cestaZero = detectarAliquotaZeroCestaPisCofins(entrada.ncm);

  let cstPisCofins: string;
  let regimePisCofins: RegimePisCofinsSsot;
  let orientacaoPisCofins: string;

  if (operacao === 'exportacao') {
    cstPisCofins = '08';
    regimePisCofins = 'EXPORTACAO';
    orientacaoPisCofins =
      'CST 08 — Operação de exportação sem incidência de PIS/COFINS (CF/88 art. 149, §2º, I).';
  } else if (!producaoPropria && mono.ehMonofasico) {
    cstPisCofins = '04';
    regimePisCofins = 'MONOFASICO';
    orientacaoPisCofins = ehSimplesOuMei
      ? `CST 04 — Receita de revenda monofásica (${mono.grupo}; ${mono.fundamento}): segregar obrigatoriamente no PGDAS-D (LC nº 123/2006, art. 18, §4º-A) para zerar PIS/COFINS dentro do DAS.`
      : `CST 04 — Operação tributável monofásica na revenda com alíquota zero (${mono.grupo}; ${mono.fundamento}).`;
  } else if (ehSimplesOuMei) {
    cstPisCofins = '49';
    regimePisCofins = 'SIMPLES_PGDAS';
    orientacaoPisCofins =
      'CST 49 — Outras operações de saída: PIS/COFINS unificados no DAS/PGDAS-D (LC nº 123/2006).';
  } else if (anoBase >= 2027) {
    cstPisCofins = '49';
    regimePisCofins = 'EXTINTO_CBS_2027';
    orientacaoPisCofins =
      'CST 49 — PIS/COFINS extintos a partir de 01/01/2027 com vigência plena da CBS (EC nº 132/2023; LC nº 214/2025).';
  } else if (cestaZero) {
    cstPisCofins = '06';
    regimePisCofins = 'ALIQUOTA_ZERO_CESTA';
    orientacaoPisCofins =
      'CST 06 — Operação tributável a alíquota zero (Cesta Básica Federal — Lei nº 10.925/2004, art. 1º).';
  } else if (regimeNormalizado === 'LUCRO_REAL') {
    cstPisCofins = '01';
    regimePisCofins = 'NAO_CUMULATIVO';
    orientacaoPisCofins =
      'CST 01 — Operação tributável no regime não cumulativo (PIS 1,65% / COFINS 7,60%).';
  } else {
    cstPisCofins = '01';
    regimePisCofins = 'CUMULATIVO';
    orientacaoPisCofins =
      'CST 01 — Operação tributável no regime cumulativo (PIS 0,65% / COFINS 3,00%).';
  }

  // Imposto Seletivo (vigência somente a partir de 2027 — LC 214/2025)
  const exigirBlocoIsXml = anoBase >= 2027 && Boolean(entrada.sujeitoImpostoSeletivo);
  const statusImpostoSeletivo =
    anoBase <= 2026
      ? 'Não exigível em 2026 (vigência a partir de 01/01/2027 — LC 214/2025)'
      : entrada.sujeitoImpostoSeletivo
      ? 'Sujeito ao Imposto Seletivo na tabela oficial (LC 214/2025, arts. 392 e ss.)'
      : 'Mercadoria sem incidência de Imposto Seletivo';

  const fundamentacao: string[] = [
    `SSOT Saída (${regimeNormalizado} | ${operacao.toUpperCase()}): CFOP ${cfop} | ${tipoCodigoIcms} ${cstOuCsosnIcms} | CST IPI ${cstIpi} (cEnq ${cEnqIpi}) | CST PIS/COFINS ${cstPisCofins}.`,
    orientacaoPisCofins,
  ];
  if (ehSnSublimite) {
    fundamentacao.push(
      'LC nº 123/2006, art. 20: Simples Nacional com excesso de sublimite estadual recolhe ICMS no regime normal com CST de 2 dígitos e não cumulatividade estadual.'
    );
  }
  if (entrada.sujeitoImpostoSeletivo) {
    fundamentacao.push(`IS (${anoBase}): ${statusImpostoSeletivo}.`);
  }

  const ibsCbsDispensadoSimples2026 =
    ehSimplesOuMei && anoBase === 2026 && !ehSimplesHibrido;
  const ibsCbsPorFora2027 =
    anoBase >= 2027 && (!ehSimplesOuMei || ehSimplesHibrido);
  const aliqIbsPadraoAnoPct =
    anoBase < 2026 || ibsCbsDispensadoSimples2026 || (ehSimplesOuMei && !ehSimplesHibrido)
      ? 0
      : anoBase <= 2028
      ? 0.1
      : 17.7;
  const aliqCbsPadraoAnoPct =
    anoBase < 2026 || ibsCbsDispensadoSimples2026 || (ehSimplesOuMei && !ehSimplesHibrido)
      ? 0
      : anoBase === 2026
      ? 0.9
      : 10.4;

  return {
    regimeNormalizado,
    ehSimplesOuMei,
    ehSnSublimite,
    ehMei,
    ehSimplesHibrido,
    ibsCbsPorFora2027,
    aliqIbsPadraoAnoPct,
    aliqCbsPadraoAnoPct,
    operacao,
    destinatarioContribuinte,
    producaoPropria,
    cfop,
    cstOuCsosnIcms,
    tipoCodigoIcms,
    cBenefSaidaSugerido,
    cstIpi,
    cEnqIpi,
    cstPisCofins,
    regimePisCofins,
    orientacaoPisCofins,
    exigirBlocoIsXml,
    statusImpostoSeletivo,
    respeitaDep6SemFallback000001: true,
    ibsCbsDispensadoSimples2026,
    fundamentacao,
  };
}

/**
 * Lista opções válidas e alternativas auditáveis por campo para exibição granular na UI.
 */
export function listarOpcoesTributacaoSaida(
  entrada: EntradaTributacaoSaida
): OpcoesTributacaoSaida {
  const base = resolverTributacaoSaida(entrada);

  const cfopOpcoes: OpcaoCodigoFiscal[] = [
    {
      codigo: base.cfop,
      titulo: `${base.cfop} (Padrão SSOT)`,
      padrao: true,
      fundamento: `Convênio SINIEF s/nº 1970 (${base.operacao})`,
    },
  ];
  if (base.operacao === 'interna' && base.cfop === '5405') {
    cfopOpcoes.push({
      codigo: '5102',
      titulo: '5102 — Revenda normal (se fora da ST)',
      padrao: false,
      fundamento: 'Alternativa caso compra sem ST ou exclusão estadual',
    });
  } else if (base.operacao === 'interestadual' && base.cfop === '6405') {
    cfopOpcoes.push(
      {
        codigo: '6403',
        titulo: '6403 — Venda com nova retenção ST (substituto)',
        padrao: false,
        fundamento: 'Protocolo/Convênio com destino contribuinte',
      },
      {
        codigo: base.destinatarioContribuinte ? '6102' : '6108',
        titulo: `${base.destinatarioContribuinte ? '6102' : '6108'} — Sem ST`,
        padrao: false,
        fundamento: 'Alternativa fora da ST no destino',
      }
    );
  }

  const icmsOpcoes: OpcaoCodigoFiscal[] = [
    {
      codigo: base.cstOuCsosnIcms,
      titulo: `${base.tipoCodigoIcms} ${base.cstOuCsosnIcms} (Padrão SSOT)`,
      padrao: true,
      fundamento:
        base.tipoCodigoIcms === 'CSOSN'
          ? 'Resolução CGSN nº 140/2018 / Ajuste SINIEF nº 19/2012'
          : 'Tabela B do Convênio SINIEF s/nº 1970',
    },
  ];
  if (
    base.regimeNormalizado === 'SIMPLES_NACIONAL' &&
    !base.ehMei &&
    base.cstOuCsosnIcms === '102' &&
    base.destinatarioContribuinte &&
    !entrada.faixaIsentaPrSimples
  ) {
    icmsOpcoes.push({
      codigo: '101',
      titulo: 'CSOSN 101 — Tributada com permissão de crédito (B2B fora faixa isenta)',
      padrao: false,
      fundamento: 'LC nº 123/2006, art. 23 (destinatário contribuinte fora da isenção PR)',
    });
  } else if (
    base.regimeNormalizado === 'SIMPLES_NACIONAL' &&
    !base.ehMei &&
    base.cstOuCsosnIcms === '202' &&
    base.destinatarioContribuinte &&
    !entrada.faixaIsentaPrSimples
  ) {
    icmsOpcoes.push({
      codigo: '201',
      titulo: 'CSOSN 201 — Com ST e permissão de crédito (substituto B2B)',
      padrao: false,
      fundamento: 'LC nº 123/2006, art. 23 c/c ST',
    });
  }

  const ipiOpcoes: OpcaoCodigoFiscal[] = [
    {
      codigo: base.cstIpi,
      titulo: `CST ${base.cstIpi} — ${base.cstIpi === '50' ? 'Saída tributada' : 'Saída não tributada'} (cEnq ${base.cEnqIpi})`,
      padrao: true,
      fundamento: 'RIPI/2010 (Decreto nº 7.212/2010)',
    },
    {
      codigo: base.cstIpi === '99' ? '53' : '99',
      titulo: base.cstIpi === '99' ? 'CST 53 — Saída não tributada' : 'CST 99 — Outras saídas',
      padrao: false,
      fundamento: 'Tabela de CST IPI RFB (sempre 2 dígitos)',
    },
  ];

  const pisOpcoes: OpcaoCodigoFiscal[] = [
    {
      codigo: base.cstPisCofins,
      titulo: `CST ${base.cstPisCofins} (Padrão SSOT)`,
      padrao: true,
      fundamento: base.orientacaoPisCofins,
    },
  ];
  if (base.ehSimplesOuMei && base.cstPisCofins !== '99') {
    pisOpcoes.push({
      codigo: '99',
      titulo: 'CST 99 — Outras operações',
      padrao: false,
      fundamento: 'Alternativa admitida em emissores para Simples Nacional não monofásico',
    });
  }

  return {
    cfop: cfopOpcoes,
    icms: icmsOpcoes,
    ipi: ipiOpcoes,
    pisCofins: pisOpcoes,
  };
}
