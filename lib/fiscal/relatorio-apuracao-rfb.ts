/**
 * Motor Puro da Aba 06 · Apuração Assistida RFB (Release v8.7.1 — Etapa E5)
 *
 * Responsabilidades:
 *  1. Resolução fiel do regime tributário da empresa ativa (zero fallback cego LUCRO_REAL)
 *  2. Autodetecção determinística de metadados XML DF-e (<mod>, chave 44d, <dhEmi>, <IBSCBS>, <CRT>)
 *  3. Fallback local offline determinístico para o Validador XML RTC quando sidecar estiver indisponível
 *  4. Painel de créditos IBS/CBS/ICMS/IPI/PIS_COFINS por regime com comparativo Com Split × Sem Split (DecimalHalfEven)
 *  5. Geradores de Laudo HTML (sanitizado com esc()) e Memória CSV (UTF-8 BOM + ';' + anti-Formula Injection)
 *
 * Fronteira DEP-1: 100% isomórfico — ZERO imports de node:*.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import { avaliarConformidadeTecnicaXml } from './conformidade-tecnica-xml';
import { esc } from '../html';
import {
  PORTELA_VERSION,
  PORTELA_HEADER_CSS,
  PORTELA_FOOTER_CSS,
  renderHeaderPortela,
  renderFooterPortela,
} from '../relatorio-header';
import type {
  MapaCicloCreditoPorTributoV4,
  ResultadoConformidadeTecnicaXmlV4,
  TributoCicloCredito,
} from '../types/enquadramento-trivalente';
import type { Empresa, PerfilTributario } from './perfil-tributario';

export type RegimeApuracaoRfb =
  | 'SIMPLES_NACIONAL'
  | 'SIMPLES_HIBRIDO'
  | 'SIMPLES_EXCESSO_SUBLIMITE'
  | 'LUCRO_PRESUMIDO'
  | 'LUCRO_REAL';

export interface RegimeEmpresaResolvido {
  regime: RegimeApuracaoRfb;
  rotulo: string;
  origemRegime:
    | 'PERFIL_VIGENTE'
    | 'PERFIL_EMPRESA'
    | 'CADASTRO_EMPRESA'
    | 'METADATA_RFB'
    | 'SIMULACAO_SEM_EMPRESA'
    | 'NAO_CONFIGURADO';
  simplesOptanteHibrido: boolean;
  ehSimplesTradicional: boolean;
}

export type EmpresaAtivaCompat = Empresa & {
  regime?: string | null;
  regimeTributario?: string | null;
  simplesOptanteHibrido2027?: boolean;
  simplesHibrido?: boolean;
};

const ROTULOS_REGIME_RFB: Record<RegimeApuracaoRfb, string> = {
  SIMPLES_NACIONAL: 'Simples Nacional (CRT 1 · DAS)',
  SIMPLES_HIBRIDO: 'Simples Nacional (Opção Híbrida 2027+)',
  SIMPLES_EXCESSO_SUBLIMITE: 'Simples Nacional (Excesso Sublimite)',
  LUCRO_PRESUMIDO: 'Lucro Presumido (CRT 3)',
  LUCRO_REAL: 'Lucro Real (CRT 3)',
};

export function normalizarRegimeApuracaoRfb(
  raw?: string | null,
  simplesOptanteHibrido?: boolean
): RegimeApuracaoRfb | null {
  if (!raw || !String(raw).trim()) return null;
  const norm = String(raw)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s-]+/g, '_');

  if (
    norm === 'simples_hibrido' ||
    norm === 'sn_hibrido' ||
    norm === 'simples_nacional_hibrido' ||
    norm === 'hibrido'
  ) {
    return 'SIMPLES_HIBRIDO';
  }
  if (norm === 'simples_excesso_sublimite' || norm === 'sn_sublimite' || norm === 'excesso_sublimite') {
    return 'SIMPLES_EXCESSO_SUBLIMITE';
  }
  if (
    norm === 'simples' ||
    norm === 'simples_nacional' ||
    norm === 'sn' ||
    norm === 'mei' ||
    norm === 'crt1' ||
    norm === '1'
  ) {
    return simplesOptanteHibrido ? 'SIMPLES_HIBRIDO' : 'SIMPLES_NACIONAL';
  }
  if (norm === 'presumido' || norm === 'lucro_presumido' || norm === 'lp') {
    return 'LUCRO_PRESUMIDO';
  }
  if (norm === 'real' || norm === 'lucro_real' || norm === 'lr') {
    return 'LUCRO_REAL';
  }
  return null;
}

/**
 * Resolve o regime real da empresa ativa sem jamais assumir LUCRO_REAL
 * para empresas do Simples Nacional ou com perfil não vigente hoje.
 */
export function resolverRegimeEmpresaAtiva(
  empresaAtiva?: EmpresaAtivaCompat | null,
  perfilAtivo?: PerfilTributario | null
): RegimeEmpresaResolvido {
  if (perfilAtivo?.regimeTributario) {
    const hibrido = Boolean(perfilAtivo.simplesOptanteHibrido2027);
    const regime = normalizarRegimeApuracaoRfb(perfilAtivo.regimeTributario, hibrido) || 'SIMPLES_NACIONAL';
    return {
      regime,
      rotulo: ROTULOS_REGIME_RFB[regime],
      origemRegime: 'PERFIL_VIGENTE',
      simplesOptanteHibrido: regime === 'SIMPLES_HIBRIDO' || hibrido,
      ehSimplesTradicional: regime === 'SIMPLES_NACIONAL',
    };
  }

  if (empresaAtiva?.perfis && empresaAtiva.perfis.length > 0) {
    const ordenados = [...empresaAtiva.perfis].sort((a, b) =>
      String(b.vigenciaInicio || '').localeCompare(String(a.vigenciaInicio || ''))
    );
    const maisRecente = ordenados[0];
    if (maisRecente?.regimeTributario) {
      const hibrido = Boolean(maisRecente.simplesOptanteHibrido2027);
      const regime =
        normalizarRegimeApuracaoRfb(maisRecente.regimeTributario, hibrido) || 'SIMPLES_NACIONAL';
      return {
        regime,
        rotulo: ROTULOS_REGIME_RFB[regime],
        origemRegime: 'PERFIL_EMPRESA',
        simplesOptanteHibrido: regime === 'SIMPLES_HIBRIDO' || hibrido,
        ehSimplesTradicional: regime === 'SIMPLES_NACIONAL',
      };
    }
  }

  if (empresaAtiva) {
    const hibrido = Boolean(
      empresaAtiva.simplesOptanteHibrido2027 || empresaAtiva.simplesHibrido
    );
    const direto = normalizarRegimeApuracaoRfb(
      empresaAtiva.regimeTributario || empresaAtiva.regime,
      hibrido
    );
    if (direto) {
      return {
        regime: direto,
        rotulo: ROTULOS_REGIME_RFB[direto],
        origemRegime: 'CADASTRO_EMPRESA',
        simplesOptanteHibrido: direto === 'SIMPLES_HIBRIDO' || hibrido,
        ehSimplesTradicional: direto === 'SIMPLES_NACIONAL',
      };
    }

    const meta = (empresaAtiva.metadata || null) as Record<string, unknown> | null;
    if (meta) {
      const sugerido = normalizarRegimeApuracaoRfb(
        typeof meta.regimeTributarioSugerido === 'string' ? meta.regimeTributarioSugerido : null,
        hibrido
      );
      if (sugerido) {
        return {
          regime: sugerido,
          rotulo: ROTULOS_REGIME_RFB[sugerido],
          origemRegime: 'METADATA_RFB',
          simplesOptanteHibrido: sugerido === 'SIMPLES_HIBRIDO' || hibrido,
          ehSimplesTradicional: sugerido === 'SIMPLES_NACIONAL',
        };
      }
      const snMeta = (meta.simplesNacional || null) as Record<string, unknown> | null;
      if (snMeta && (snMeta.optanteSimples === true || snMeta.optanteMei === true)) {
        const regSn: RegimeApuracaoRfb = hibrido ? 'SIMPLES_HIBRIDO' : 'SIMPLES_NACIONAL';
        return {
          regime: regSn,
          rotulo: ROTULOS_REGIME_RFB[regSn],
          origemRegime: 'METADATA_RFB',
          simplesOptanteHibrido: hibrido,
          ehSimplesTradicional: !hibrido,
        };
      }
    }

    // Empresa selecionada sem perfil configurado: postura conservadora (nunca assumir Lucro Real)
    return {
      regime: 'SIMPLES_NACIONAL',
      rotulo: 'Regime não configurado (Conservador · Simples Nacional)',
      origemRegime: 'NAO_CONFIGURADO',
      simplesOptanteHibrido: false,
      ehSimplesTradicional: true,
    };
  }

  // Sem empresa ativa (modo simulação sandbox / testes sem empresa selecionada)
  return {
    regime: 'LUCRO_REAL',
    rotulo: 'Simulação Gerencial (Lucro Real)',
    origemRegime: 'SIMULACAO_SEM_EMPRESA',
    simplesOptanteHibrido: false,
    ehSimplesTradicional: false,
  };
}

export interface MetadadosXmlDfe {
  possuiXmlValidoBasico: boolean;
  temXxeSuspeito: boolean;
  ehFragmentoIbsCbs: boolean;
  modelo: '55' | '65' | 'NFSE' | 'DPS' | 'DESCONHECIDO';
  tipoUiSugerido: 'nfe' | 'nfce' | 'nfse' | null;
  subtipoUiSugerido: 'grupo' | 'documento';
  chaveAcesso: string | null;
  dataEmissao: string | null;
  anoEmissao: number | null;
  possuiGrupoIbsCbs: boolean;
  cstIbsCbs: string | null;
  cClassTrib: string | null;
  crtEmitente: string | null;
  cStat: string | null;
}

/**
 * Extrai metadados estruturais de XML NF-e / NFC-e / NFS-e / DPS / fragmento IBSCBS
 * via regex determinística (zero parser XML externo, imune a XXE).
 */
export function detectarMetadadosXmlDfe(xmlRaw: string): MetadadosXmlDfe {
  const xml = String(xmlRaw ?? '');
  const trimmed = xml.trim();
  const temXxeSuspeito = /<![ \t]*(?:DOCTYPE|ENTITY)/i.test(trimmed);
  const clean = trimmed.replace(/<!--[\s\S]*?-->/g, '');
  const possuiXmlValidoBasico = Boolean(trimmed) && clean.startsWith('<') && clean.endsWith('>');

  const temEnvelopeNfse = /<(?:[a-zA-Z0-9_-]+:)?(?:NFSe|infNFSe|CompNfse)\b/i.test(clean);
  const temEnvelopeDps = /<(?:[a-zA-Z0-9_-]+:)?(?:DPS|infDPS)\b/i.test(clean);
  const temEnvelopeNfe = /<(?:[a-zA-Z0-9_-]+:)?(?:nfeProc|NFe|infNFe)\b/i.test(clean);
  const possuiGrupoIbsCbs = /<(?:[a-zA-Z0-9_-]+:)?(?:IBSCBS|gIBSCBS)\b/i.test(clean);
  const ehFragmentoIbsCbs =
    possuiGrupoIbsCbs && !temEnvelopeNfe && !temEnvelopeNfse && !temEnvelopeDps;

  const chaveAttrMatch = clean.match(/Id=["'](?:NFe|CTe)?(\d{44})["']/i);
  const chaveProtMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?chNFe>\s*(\d{44})\s*<\/(?:[a-zA-Z0-9_-]+:)?chNFe>/i
  );
  const chaveAcesso = chaveAttrMatch?.[1] || chaveProtMatch?.[1] || null;

  const modIdeMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?ide\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?mod>\s*(55|65)\s*<\/(?:[a-zA-Z0-9_-]+:)?mod>/i
  );
  const modSoltoMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?mod>\s*(55|65)\s*<\/(?:[a-zA-Z0-9_-]+:)?mod>/i
  );
  const modChave = chaveAcesso ? chaveAcesso.slice(20, 22) : null;

  let modelo: MetadadosXmlDfe['modelo'] = 'DESCONHECIDO';
  if (temEnvelopeNfse) {
    modelo = 'NFSE';
  } else if (temEnvelopeDps) {
    modelo = 'DPS';
  } else if (modIdeMatch?.[1] === '55' || modIdeMatch?.[1] === '65') {
    modelo = modIdeMatch[1];
  } else if (modSoltoMatch?.[1] === '55' || modSoltoMatch?.[1] === '65') {
    modelo = modSoltoMatch[1];
  } else if (modChave === '55' || modChave === '65') {
    modelo = modChave;
  }

  let tipoUiSugerido: MetadadosXmlDfe['tipoUiSugerido'] = null;
  if (modelo === '55') tipoUiSugerido = 'nfe';
  else if (modelo === '65') tipoUiSugerido = 'nfce';
  else if (modelo === 'NFSE' || modelo === 'DPS') tipoUiSugerido = 'nfse';

  const subtipoUiSugerido: 'grupo' | 'documento' = ehFragmentoIbsCbs ? 'grupo' : 'documento';

  const dhEmiMatch =
    clean.match(/<(?:[a-zA-Z0-9_-]+:)?dhEmi>\s*(\d{4}-\d{2}-\d{2})/i) ||
    clean.match(/<(?:[a-zA-Z0-9_-]+:)?dEmi>\s*(\d{4}-\d{2}-\d{2})/i) ||
    clean.match(/<(?:[a-zA-Z0-9_-]+:)?dhProc>\s*(\d{4}-\d{2}-\d{2})/i);
  const dataEmissao = dhEmiMatch?.[1] || null;

  let anoEmissao: number | null = null;
  if (dataEmissao) {
    const parsed = parseInt(dataEmissao.slice(0, 4), 10);
    if (Number.isFinite(parsed)) anoEmissao = parsed;
  } else if (chaveAcesso) {
    const yy = parseInt(chaveAcesso.slice(2, 4), 10);
    if (Number.isFinite(yy) && yy >= 0 && yy <= 99) {
      anoEmissao = 2000 + yy;
    }
  }

  const ibsBlocoMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?IBSCBS\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?IBSCBS>/i
  );
  const escopoIbs = ibsBlocoMatch ? ibsBlocoMatch[0] : ehFragmentoIbsCbs ? clean : '';
  const cstMatch = escopoIbs.match(
    /<(?:[a-zA-Z0-9_-]+:)?CST>\s*(\d{3})\s*<\/(?:[a-zA-Z0-9_-]+:)?CST>/i
  );
  const cClassMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?cClassTrib>\s*(\d{6})\s*<\/(?:[a-zA-Z0-9_-]+:)?cClassTrib>/i
  );
  const crtEmitMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?emit\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?CRT>\s*(\d)\s*<\/(?:[a-zA-Z0-9_-]+:)?CRT>/i
  );
  const crtSoltoMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?CRT>\s*(\d)\s*<\/(?:[a-zA-Z0-9_-]+:)?CRT>/i
  );
  const cStatMatch = clean.match(
    /<(?:[a-zA-Z0-9_-]+:)?protNFe\b[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?cStat>\s*(\d+)\s*<\/(?:[a-zA-Z0-9_-]+:)?cStat>/i
  );

  return {
    possuiXmlValidoBasico,
    temXxeSuspeito,
    ehFragmentoIbsCbs,
    modelo,
    tipoUiSugerido,
    subtipoUiSugerido,
    chaveAcesso,
    dataEmissao,
    anoEmissao,
    possuiGrupoIbsCbs,
    cstIbsCbs: cstMatch?.[1] || null,
    cClassTrib: cClassMatch?.[1] || null,
    crtEmitente: crtEmitMatch?.[1] || crtSoltoMatch?.[1] || null,
    cStat: cStatMatch?.[1] || null,
  };
}

export interface AchadoFallbackLocalXml {
  codigo: string;
  severidade: 'ERRO' | 'ALERTA' | 'INFO';
  mensagem: string;
}

export interface ResultadoValidacaoXmlFallbackLocal {
  sucesso: boolean;
  validoEstruturalmente: boolean;
  modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO';
  xsdOficialRfbPendente: boolean;
  alertaPeriodoAnterior2026: boolean;
  divergenciaModelo: boolean;
  metadados: MetadadosXmlDfe;
  conformidadeTecnica: ResultadoConformidadeTecnicaXmlV4 | null;
  achados: AchadoFallbackLocalXml[];
  resumoDiagnostico: string;
}

export interface EntradaValidacaoXmlFallbackLocal {
  xml: string;
  tipoSelecionado: 'nfe' | 'nfce' | 'nfse';
  subtipoSelecionado: 'grupo' | 'nota' | 'documento';
  erroRedeSidecar?: string;
}

function sanitizarMotivoContingencia(erroRedeSidecar?: string): string {
  const txt = String(erroRedeSidecar ?? '').trim();
  if (!txt || /fetch failed|econnrefused|network|failed to fetch/i.test(txt)) {
    return 'Sidecar oficial RFB indisponível ou offline';
  }
  if (/circuit|503|502|504/i.test(txt)) {
    return 'Sidecar oficial RFB temporariamente em contingência';
  }
  return 'Sidecar oficial RFB em contingência local';
}

/**
 * Executa validação estrutural determinística offline quando o sidecar Java `rtc-regime-regular`
 * estiver offline / inacessível, reaproveitando `avaliarConformidadeTecnicaXml()` e o DV Módulo 11.
 */
export function executarValidacaoXmlFallbackLocal(
  entrada: EntradaValidacaoXmlFallbackLocal
): ResultadoValidacaoXmlFallbackLocal {
  const metadados = detectarMetadadosXmlDfe(entrada.xml);
  const achados: AchadoFallbackLocalXml[] = [];

  if (!String(entrada.xml ?? '').trim()) {
    return {
      sucesso: false,
      validoEstruturalmente: false,
      modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO',
      xsdOficialRfbPendente: true,
      alertaPeriodoAnterior2026: false,
      divergenciaModelo: false,
      metadados,
      conformidadeTecnica: null,
      achados: [
        {
          codigo: 'XML-VAZIO',
          severidade: 'ERRO',
          mensagem: 'Nenhum conteúdo XML foi informado para validação.',
        },
      ],
      resumoDiagnostico: 'Informe ou carregue um arquivo XML antes de validar.',
    };
  }

  if (metadados.temXxeSuspeito) {
    return {
      sucesso: false,
      validoEstruturalmente: false,
      modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO',
      xsdOficialRfbPendente: true,
      alertaPeriodoAnterior2026: false,
      divergenciaModelo: false,
      metadados,
      conformidadeTecnica: null,
      achados: [
        {
          codigo: 'XML-XXE-BLOQUEADO',
          severidade: 'ERRO',
          mensagem: 'Segurança Fiscal: XML contém declaração DOCTYPE ou ENTITY não permitida.',
        },
      ],
      resumoDiagnostico: 'XML bloqueado pela trava de segurança anti-XXE.',
    };
  }

  if (!metadados.possuiXmlValidoBasico) {
    return {
      sucesso: false,
      validoEstruturalmente: false,
      modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO',
      xsdOficialRfbPendente: true,
      alertaPeriodoAnterior2026: false,
      divergenciaModelo: false,
      metadados,
      conformidadeTecnica: null,
      achados: [
        {
          codigo: 'XML-SINTAXE-INVALIDA',
          severidade: 'ERRO',
          mensagem: 'O texto informado não apresenta sintaxe XML válida (<tag>...</tag>).',
        },
      ],
      resumoDiagnostico: 'Sintaxe XML inválida para validação estrutural.',
    };
  }

  const modeloParaMotor =
    metadados.modelo !== 'DESCONHECIDO'
      ? metadados.modelo === 'NFSE' || metadados.modelo === 'DPS'
        ? 'NFS-e'
        : metadados.modelo
      : entrada.tipoSelecionado === 'nfce'
        ? '65'
        : entrada.tipoSelecionado === 'nfse'
          ? 'NFS-e'
          : '55';

  const dataParaMotor =
    metadados.dataEmissao ||
    (metadados.anoEmissao ? `${metadados.anoEmissao}-01-01` : '2027-01-01');

  const conformidadeTecnica = avaliarConformidadeTecnicaXml({
    chaveAcesso: metadados.chaveAcesso ?? undefined,
    modeloDfe: modeloParaMotor,
    dataEmissao: dataParaMotor,
    cStat: metadados.cStat ?? undefined,
    cstIbsCbs: metadados.cstIbsCbs ?? undefined,
    cClassTrib: metadados.cClassTrib ?? undefined,
    temTagsIbsCbs: metadados.possuiGrupoIbsCbs,
  });

  for (const a of conformidadeTecnica.achados) {
    if (a.nivel === 'EXIGIDO_REJEICAO' || a.nivel === 'INSUFICIENTE_ANALISE') {
      achados.push({ codigo: a.codigo, severidade: 'ERRO', mensagem: a.mensagem });
    } else if (a.nivel === 'ALERTA_TRANSICAO') {
      achados.push({ codigo: a.codigo, severidade: 'ALERTA', mensagem: a.mensagem });
    } else {
      achados.push({ codigo: a.codigo, severidade: 'INFO', mensagem: a.mensagem });
    }
  }

  const divergenciaModelo = Boolean(
    metadados.tipoUiSugerido && metadados.tipoUiSugerido !== entrada.tipoSelecionado
  );
  if (divergenciaModelo) {
    achados.push({
      codigo: 'XML-MODELO-DIVERGENTE-SELETOR',
      severidade: 'ERRO',
      mensagem: `O XML carregado identifica modelo "${metadados.modelo}" (sugerido: ${metadados.tipoUiSugerido?.toUpperCase()}), diferente do tipo selecionado "${entrada.tipoSelecionado.toUpperCase()}".`,
    });
  }

  const alertaPeriodoAnterior2026 = Boolean(
    metadados.anoEmissao !== null && metadados.anoEmissao < 2026
  );
  if (alertaPeriodoAnterior2026) {
    achados.push({
      codigo: 'XML-PERIODO-PRE-2026',
      severidade: 'ALERTA',
      mensagem: `Documento emitido em ${metadados.anoEmissao} (anterior a 2026): grupo <IBSCBS> da Reforma Tributária (LC 214/2025) não era exigido na data do fato gerador.`,
    });
  }

  const prefixoContingencia = sanitizarMotivoContingencia(entrada.erroRedeSidecar);
  achados.push({
    codigo: 'XSD-OFICIAL-RFB-PENDENTE',
    severidade: 'INFO',
    mensagem: `${prefixoContingencia}. Validação XSD oficial da RFB ficou pendente, mas a verificação estrutural local determinística (DV Módulo 11 / NT / IBSCBS) foi concluída.`,
  });

  const errosEstruturais = achados.filter((a) => a.severidade === 'ERRO').length;
  const validoEstruturalmente = errosEstruturais === 0;

  return {
    sucesso: true,
    validoEstruturalmente,
    modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO',
    xsdOficialRfbPendente: true,
    alertaPeriodoAnterior2026,
    divergenciaModelo,
    metadados,
    conformidadeTecnica,
    achados,
    resumoDiagnostico: validoEstruturalmente
      ? `${prefixoContingencia} — validação estrutural local determinística concluída (XSD oficial RFB pendente).`
      : `${prefixoContingencia} — verificação local detectou ${errosEstruturais} inconsistência(s) estrutural(is) (XSD oficial RFB pendente).`,
  };
}

export interface CenarioSplitApuracao {
  apropriavelImediato: number;
  aApropriar: number;
  status: 'ELEGIVEL_APROPRIACAO' | 'BLOQUEADO_AGUARDANDO_EXTINCAO' | 'NAO_APLICAVEL';
  fundamentoLegal: string;
}

export interface ComparativoSplitApuracao {
  aplicavel: boolean;
  motivoNaoAplicavel?: string;
  comSplitPayment: CenarioSplitApuracao;
  semSplitPayment: CenarioSplitApuracao;
  deltaCapitalDeGiro: number;
}

export interface PainelCreditosPorRegimeResult {
  regime: RegimeApuracaoRfb;
  rotuloRegime: string;
  elegivelCreditoIcms: boolean;
  avisoIcms: string;
  elegivelCreditoIbsCbs: boolean;
  vedacaoSimplesTradicional: boolean;
  orientacaoRegime: string;
  destacado: number;
  aApropriar: number;
  apropriavel: number;
  pctExtinto: number;
  comparativoSplitApuracao: ComparativoSplitApuracao;
}

export interface EntradaPainelCreditosPorRegime {
  regimeEmpresa: string;
  simplesOptanteHibrido?: boolean;
  creditoDestacadoSimulado: number;
  estagioExtincao: 'SPLIT_PAYMENT' | 'EXTINCAO_PARCIAL' | 'AGUARDANDO_FORNECEDOR';
  percentualExtincaoParcial?: number;
  anoApuracao: number;
}

function dec2(val: number) {
  const safe = Number.isFinite(val) && val > 0 ? val : 0;
  return new DecimalHalfEven(safe).toDecimalPlaces(2);
}

/**
 * Calcula créditos e comparativo Com Split × Sem Split respeitando o regime real
 * e fechando os centavos via DecimalHalfEven (ADR003).
 */
export function calcularPainelCreditosPorRegime(
  entrada: EntradaPainelCreditosPorRegime
): PainelCreditosPorRegimeResult {
  const regime =
    normalizarRegimeApuracaoRfb(entrada.regimeEmpresa, entrada.simplesOptanteHibrido) ||
    'SIMPLES_NACIONAL';
  const ano = Number.isFinite(entrada.anoApuracao) ? Math.trunc(entrada.anoApuracao) : 2027;
  const creditoBase = dec2(entrada.creditoDestacadoSimulado);

  if (regime === 'SIMPLES_NACIONAL') {
    return {
      regime,
      rotuloRegime: ROTULOS_REGIME_RFB[regime],
      elegivelCreditoIcms: false,
      avisoIcms: 'Sem direito a crédito regular — LC 123/2006, art. 23',
      elegivelCreditoIbsCbs: false,
      vedacaoSimplesTradicional: true,
      orientacaoRegime:
        'Optante pelo Simples Nacional fora da opção híbrida não apropria crédito regular de ICMS (LC 123/2006, art. 23) nem de IBS/CBS (LC 214/2025, art. 41). Para projetar créditos em aquisições B2B, simule o perfil em Simples Híbrido ou Regime Regular.',
      destacado: 0,
      aApropriar: 0,
      apropriavel: 0,
      pctExtinto: 0,
      comparativoSplitApuracao: {
        aplicavel: false,
        motivoNaoAplicavel:
          'Comparativo de apropriação de crédito não aplicável ao Simples Nacional tradicional (LC 123/2006 art. 23 e LC 214/2025 art. 41).',
        comSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'Vedação de apropriação no Simples tradicional (art. 41 LC 214/2025).',
        },
        semSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'Vedação de apropriação no Simples tradicional (art. 41 LC 214/2025).',
        },
        deltaCapitalDeGiro: 0,
      },
    };
  }

  if (regime === 'SIMPLES_EXCESSO_SUBLIMITE' && !entrada.simplesOptanteHibrido) {
    return {
      regime,
      rotuloRegime: ROTULOS_REGIME_RFB[regime],
      elegivelCreditoIcms: true,
      avisoIcms: 'Regime normal de ICMS por excesso de sublimite estadual (RICMS/PR)',
      elegivelCreditoIbsCbs: false,
      vedacaoSimplesTradicional: true,
      orientacaoRegime:
        'Empresa com excesso de sublimite recolhe ICMS pelo regime normal (com crédito estadual), mas permanece sem apropriação própria de IBS/CBS enquanto não aderir à opção híbrida (LC 214/2025, art. 41).',
      destacado: 0,
      aApropriar: 0,
      apropriavel: 0,
      pctExtinto: 0,
      comparativoSplitApuracao: {
        aplicavel: false,
        motivoNaoAplicavel:
          'IBS/CBS sem apropriação própria fora da opção híbrida (LC 214/2025 art. 41).',
        comSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'LC 214/2025 art. 41 (Simples sem opção híbrida).',
        },
        semSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'LC 214/2025 art. 41 (Simples sem opção híbrida).',
        },
        deltaCapitalDeGiro: 0,
      },
    };
  }

  if (ano < 2027) {
    return {
      regime,
      rotuloRegime: ROTULOS_REGIME_RFB[regime],
      elegivelCreditoIcms: true,
      avisoIcms: 'Crédito regular de ICMS conforme escrituração/destinação (LC 87/96)',
      elegivelCreditoIbsCbs: false,
      vedacaoSimplesTradicional: false,
      orientacaoRegime:
        'Exercício 2026: alíquotas-teste neutras (CBS 0,9% / IBS 0,1%) sem apropriação financeira efetiva de crédito IBS/CBS (art. 348 LC 214/2025 e OT CFC nº 01/2026).',
      destacado: 0,
      aApropriar: 0,
      apropriavel: 0,
      pctExtinto: 0,
      comparativoSplitApuracao: {
        aplicavel: false,
        motivoNaoAplicavel: 'Ano-teste 2026 neutro para apropriação financeira de IBS/CBS.',
        comSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'Art. 348 LC 214/2025 (ano-teste 2026).',
        },
        semSplitPayment: {
          apropriavelImediato: 0,
          aApropriar: 0,
          status: 'NAO_APLICAVEL',
          fundamentoLegal: 'Art. 348 LC 214/2025 (ano-teste 2026).',
        },
        deltaCapitalDeGiro: 0,
      },
    };
  }

  let apropriavelDec = new DecimalHalfEven(0);
  let aApropriarDec = creditoBase;
  let pctExtinto = 0;

  if (entrada.estagioExtincao === 'SPLIT_PAYMENT') {
    apropriavelDec = creditoBase;
    aApropriarDec = new DecimalHalfEven(0);
    pctExtinto = creditoBase.gt(0) ? 100 : 0;
  } else if (entrada.estagioExtincao === 'EXTINCAO_PARCIAL' && creditoBase.gt(0)) {
    const pctBruto = Number(entrada.percentualExtincaoParcial ?? 0);
    const pctSeguro = Number.isFinite(pctBruto) ? Math.min(100, Math.max(0, pctBruto)) : 0;
    apropriavelDec = creditoBase.times(pctSeguro).dividedBy(100).toDecimalPlaces(2);
    aApropriarDec = creditoBase.minus(apropriavelDec).toDecimalPlaces(2);
    pctExtinto = Number(
      apropriavelDec.times(100).dividedBy(creditoBase).toDecimalPlaces(1).toNumber()
    );
  }

  const destacadoNum = creditoBase.toNumber();
  const apropriavelNum = apropriavelDec.toNumber();
  const aApropriarNum = aApropriarDec.toNumber();
  const temValor = creditoBase.gt(0);

  return {
    regime,
    rotuloRegime: ROTULOS_REGIME_RFB[regime],
    elegivelCreditoIcms: true,
    avisoIcms: 'Crédito regular de ICMS sujeito à destinação e documentação idônea (LC 87/96)',
    elegivelCreditoIbsCbs: true,
    vedacaoSimplesTradicional: false,
    orientacaoRegime:
      regime === 'SIMPLES_HIBRIDO'
        ? 'Simples Nacional Híbrido (2027+): IBS/CBS apurados fora do DAS com direito a apropriação condicionada à extinção (Art. 41 § 5º e Art. 47 LC 214/25).'
        : 'Regime Regular (IBS/CBS não cumulativos): apropriação imediata via Split Payment (Art. 27) ou condicionada à extinção em conta gráfica A Apropriar (Art. 47 / OT CFC 01/2026).',
    destacado: destacadoNum,
    aApropriar: aApropriarNum,
    apropriavel: apropriavelNum,
    pctExtinto,
    comparativoSplitApuracao: {
      aplicavel: true,
      comSplitPayment: {
        apropriavelImediato: destacadoNum,
        aApropriar: 0,
        status: temValor ? 'ELEGIVEL_APROPRIACAO' : 'NAO_APLICAVEL',
        fundamentoLegal: 'Art. 27 e Arts. 31–35 da LC nº 214/2025 (Split Payment / RAD)',
      },
      semSplitPayment: {
        apropriavelImediato: 0,
        aApropriar: destacadoNum,
        status: temValor ? 'BLOQUEADO_AGUARDANDO_EXTINCAO' : 'NAO_APLICAVEL',
        fundamentoLegal: 'Art. 47 da LC nº 214/2025 e OT CFC nº 01/2026',
      },
      deltaCapitalDeGiro: destacadoNum,
    },
  };
}

export interface ParidadeLinhaExportacao {
  campo: string;
  localValor: string;
  rfbValor: string;
  diferencaCentavos: number;
}

export interface ServicoStatusExportacao {
  nome: string;
  titulo: string;
  porta: string;
  online: boolean;
  circuitBreaker?: string;
  latenciaMs?: number;
  erro?: string;
}

export interface DadosExportacaoApuracaoRfb {
  dataHora?: string;
  empresa?: {
    razaoSocial?: string;
    cnpj?: string;
    uf?: string;
  } | null;
  regimeResolvido: RegimeEmpresaResolvido;
  modoOperacionalSaude: 'OFICIAL_RFB' | 'LOCAL_DETERMINISTICO';
  servicos: ServicoStatusExportacao[];
  validacaoXml?: {
    modoOperacional: 'OFICIAL_RFB' | 'LOCAL_DETERMINISTICO' | 'FALLBACK_LOCAL_DETERMINISTICO';
    valido: boolean;
    tipo: string;
    subtipo: string;
    mensagem: string;
    metadados?: MetadadosXmlDfe | null;
    achados?: AchadoFallbackLocalXml[];
  } | null;
  paridade?: {
    origemCalculo: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO';
    divergenciaMaximaCentavos: number;
    aviso?: string;
    linhas: ParidadeLinhaExportacao[];
  } | null;
  painelPorRegime: PainelCreditosPorRegimeResult;
  painelCreditos: {
    destacado: number;
    aApropriar: number;
    apropriavel: number;
    pctExtinto: number;
  };
  mapaCicloCredito: MapaCicloCreditoPorTributoV4;
  trilhaEventos: Array<{
    tributo: TributoCicloCredito;
    ordem: number;
    de: string;
    para: string;
    evento: string;
    valorAnterior: number;
    valorAtual: number;
    fundamentoLegal: string;
    timestampIso: string;
  }>;
}

const PREFIXO_FORMULA_CSV = /^[=+\-@\t\r]/;
const TRIBUTOS_ORDEM: TributoCicloCredito[] = ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS'];

export function sanitizarCelulaCsv(val: unknown): string {
  let texto = String(val ?? '');
  if (PREFIXO_FORMULA_CSV.test(texto)) {
    texto = `'${texto}`;
  }
  if (texto.includes(';') || texto.includes('"') || texto.includes('\n') || texto.includes('\r')) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

function fmtBrl(valor: number): string {
  const dec = new DecimalHalfEven(Number.isFinite(valor) ? valor : 0).toDecimalPlaces(2);
  const parts = dec.toFixed(2).split('.');
  const intFmt = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${intFmt},${parts[1]}`;
}

function fmtDecCsv(valor: number): string {
  const dec = new DecimalHalfEven(Number.isFinite(valor) ? valor : 0).toDecimalPlaces(2);
  return dec.toFixed(2).replace('.', ',');
}

/**
 * Gera Laudo HTML institucional da Aba 06 · Apuração Assistida RFB.
 * 100% dos campos textuais dinâmicos passam por esc() contra XSS.
 */
export function gerarRelatorioApuracaoRfbHtml(dados: DadosExportacaoApuracaoRfb): string {
  const dataHora = dados.dataHora || new Date().toLocaleString('pt-BR');
  const empNome = dados.empresa?.razaoSocial || 'Simulação Gerencial (Sem Empresa Ativa)';
  const empCnpj = dados.empresa?.cnpj || '—';
  const cmp = dados.painelPorRegime.comparativoSplitApuracao;

  const sidecarsRows = dados.servicos
    .map(
      (sv) => `
      <tr>
        <td class="mono">${esc(sv.nome)}</td>
        <td>${esc(sv.titulo)}</td>
        <td class="mono">${esc(sv.porta)}</td>
        <td>${sv.online ? 'ONLINE' : 'OFFLINE'}</td>
        <td class="mono">${esc(sv.circuitBreaker || 'CLOSED')}</td>
        <td class="num mono">${typeof sv.latenciaMs === 'number' ? `${sv.latenciaMs} ms` : '—'}</td>
      </tr>`
    )
    .join('');

  const xmlAchadosRows = (dados.validacaoXml?.achados || [])
    .map(
      (a) => `
      <tr>
        <td class="mono">${esc(a.codigo)}</td>
        <td>${esc(a.severidade)}</td>
        <td>${esc(a.mensagem)}</td>
      </tr>`
    )
    .join('');

  const paridadeRows = (dados.paridade?.linhas || [])
    .map(
      (l) => `
      <tr>
        <td>${esc(l.campo)}</td>
        <td class="num mono">R$ ${esc(l.localValor)}</td>
        <td class="num mono">R$ ${esc(l.rfbValor)}</td>
        <td class="num mono">${l.diferencaCentavos > 0 ? `+${l.diferencaCentavos}` : l.diferencaCentavos}¢</td>
      </tr>`
    )
    .join('');

  const tributosRows = TRIBUTOS_ORDEM.map((trib) => {
    const item = dados.mapaCicloCredito[trib];
    const v1 = item.visao1FornecedorXml;
    const v2 = item.visao2EnquadramentoAdquirente;
    const v3 = item.visao3EstadoCredito;
    return `
      <tr>
        <td class="mono">${esc(trib)}</td>
        <td class="mono">${esc(v1.estado)} · ${esc(v1.cstOuCsosn || '—')} · ${esc(fmtBrl(v1.valorDestacado))}</td>
        <td>${v2.direitoMaterialCredito ? 'Elegível' : 'Sem direito'} (${esc(v2.destinacao)})</td>
        <td class="mono">${esc(v3.estado)}</td>
        <td class="num mono">${esc(fmtBrl(v3.valorPotencial))}</td>
        <td class="num mono">${esc(fmtBrl(v3.valorAApropriarArt47))}</td>
        <td class="num mono">${esc(fmtBrl(v3.valorApropriavel))}</td>
        <td class="num mono">${esc(fmtBrl(v3.valorEstornadoGlosado))}</td>
      </tr>`;
  }).join('');

  const trilhaRows = dados.trilhaEventos
    .map(
      (tr) => `
      <tr>
        <td class="mono">${esc(tr.tributo)}</td>
        <td class="num mono">${tr.ordem}</td>
        <td class="mono">${esc(tr.de)} → ${esc(tr.para)}</td>
        <td>${esc(tr.evento)}</td>
        <td class="num mono">${esc(fmtBrl(tr.valorAnterior))} → ${esc(fmtBrl(tr.valorAtual))}</td>
        <td>${esc(tr.fundamentoLegal)}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Laudo de Apuração Assistida RFB / CGIBS — ${esc(PORTELA_VERSION)}</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    body { font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1e293b; margin: 18px; line-height: 1.45; font-size: 10.5pt; }
    h2 { font-size: 12pt; color: #3A4A1E; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin: 18px 0 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 9pt; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 8.5pt; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
    .box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; }
    .aviso { background: #fffbeb; border: 1px solid #f59e0b; border-left: 4px solid #d97706; padding: 8px 10px; border-radius: 4px; margin: 8px 0; font-size: 9.5pt; }
  </style>
</head>
<body>
  ${renderHeaderPortela({
    titulo: 'Laudo Técnico — Apuração Assistida RFB / CGIBS & Ciclo do Crédito',
    subtitulo: 'LC nº 214/2025 (Arts. 27, 31–35, 41 e 47), LC nº 123/2006 (Art. 23) e OT CFC nº 01/2026',
    dataHora,
    empresaNome: empNome,
    empresaCnpj: empCnpj,
    empresaRegime: dados.regimeResolvido.rotulo,
  })}

  <h2>1. Saúde dos Sidecars Oficiais RFB / CGIBS</h2>
  <p><strong>Modo Operacional Vigente:</strong> <span class="mono">${esc(dados.modoOperacionalSaude)}</span></p>
  <table>
    <thead>
      <tr>
        <th>Serviço</th>
        <th>Descrição</th>
        <th>Porta</th>
        <th>Status</th>
        <th>Circuit Breaker</th>
        <th class="num">Latência</th>
      </tr>
    </thead>
    <tbody>${sidecarsRows}</tbody>
  </table>

  <h2>2. Validação Estrutural XML RTC</h2>
  ${
    dados.validacaoXml
      ? `<div class="box">
          <p><strong>Modo de Validação:</strong> <span class="mono">${esc(dados.validacaoXml.modoOperacional)}</span> · <strong>Resultado:</strong> ${dados.validacaoXml.valido ? 'CONFORME' : 'PENDÊNCIAS / REPROVADO'} · <strong>Tipo:</strong> ${esc(dados.validacaoXml.tipo)} (${esc(dados.validacaoXml.subtipo)})</p>
          <p>${esc(dados.validacaoXml.mensagem)}</p>
          ${
            dados.validacaoXml.metadados
              ? `<p class="mono">Modelo XML: ${esc(dados.validacaoXml.metadados.modelo)} · Ano Emissão: ${esc(dados.validacaoXml.metadados.anoEmissao ?? '—')} · Chave: ${esc(dados.validacaoXml.metadados.chaveAcesso || '—')}</p>`
              : ''
          }
        </div>
        ${
          xmlAchadosRows
            ? `<table><thead><tr><th>Código</th><th>Severidade</th><th>Diagnóstico</th></tr></thead><tbody>${xmlAchadosRows}</tbody></table>`
            : ''
        }`
      : '<p>Nenhuma validação XML executada nesta sessão.</p>'
  }

  <h2>3. Confronto de Paridade Local × Calculadora Oficial RTC (ADR003)</h2>
  ${
    dados.paridade && dados.paridade.linhas.length > 0
      ? `<p><strong>Origem:</strong> <span class="mono">${esc(dados.paridade.origemCalculo)}</span> · <strong>Divergência máxima:</strong> ${dados.paridade.divergenciaMaximaCentavos} centavo(s)</p>
         ${dados.paridade.aviso ? `<div class="aviso">${esc(dados.paridade.aviso)}</div>` : ''}
         <table>
           <thead><tr><th>Tributo / Base</th><th class="num">Local (Half-Even)</th><th class="num">RTC RFB</th><th class="num">Δ (centavos)</th></tr></thead>
           <tbody>${paridadeRows}</tbody>
         </table>`
      : '<p>Nenhum confronto de paridade executado nesta sessão.</p>'
  }

  <h2>4. Comparativo Com Split Payment × Sem Split Payment & Estágios do Crédito</h2>
  <div class="box">
    <p><strong>Regime Efetivo Aplicado:</strong> ${esc(dados.painelPorRegime.rotuloRegime)} (${esc(dados.regimeResolvido.origemRegime)})</p>
    <p>${esc(dados.painelPorRegime.orientacaoRegime)}</p>
    <p><strong>Estágios Atuais:</strong> Potencial ${esc(fmtBrl(dados.painelCreditos.destacado))} · A Apropriar (Art. 47) ${esc(fmtBrl(dados.painelCreditos.aApropriar))} · Apropriável (Art. 27) ${esc(fmtBrl(dados.painelCreditos.apropriavel))} (${dados.painelCreditos.pctExtinto}%)</p>
  </div>
  <div class="grid-2">
    <div class="box">
      <strong>Com Split Payment (Art. 27 / Arts. 31–35 LC 214/25)</strong>
      <p>Apropriável Imediato: <strong class="num">${esc(fmtBrl(cmp.comSplitPayment.apropriavelImediato))}</strong></p>
      <p>A Apropriar: <span class="num">${esc(fmtBrl(cmp.comSplitPayment.aApropriar))}</span> · Status: <span class="mono">${esc(cmp.comSplitPayment.status)}</span></p>
      <p>${esc(cmp.comSplitPayment.fundamentoLegal)}</p>
    </div>
    <div class="box">
      <strong>Sem Split Payment (Art. 47 LC 214/25 · OT CFC 01/2026)</strong>
      <p>Apropriável Imediato: <strong class="num">${esc(fmtBrl(cmp.semSplitPayment.apropriavelImediato))}</strong></p>
      <p>A Apropriar: <span class="num">${esc(fmtBrl(cmp.semSplitPayment.aApropriar))}</span> · Status: <span class="mono">${esc(cmp.semSplitPayment.status)}</span></p>
      <p>${esc(cmp.semSplitPayment.fundamentoLegal)}</p>
    </div>
  </div>
  <p style="margin-top:8px;"><strong>Delta de Capital de Giro Imediato (Com Split − Sem Split):</strong> <span class="num mono">${esc(fmtBrl(cmp.deltaCapitalDeGiro))}</span>${cmp.motivoNaoAplicavel ? ` — ${esc(cmp.motivoNaoAplicavel)}` : ''}</p>

  <h2>5. Matriz dos 5 Tributos — Ciclo de Vida do Crédito (Motor v4)</h2>
  <table>
    <thead>
      <tr>
        <th>Tributo</th>
        <th>Visão 1 · XML Fornecedor</th>
        <th>Visão 2 · Direito Adquirente</th>
        <th>Visão 3 · Estado</th>
        <th class="num">Potencial</th>
        <th class="num">A Apropriar (Art. 47)</th>
        <th class="num">Apropriável</th>
        <th class="num">Estornado / Glosado</th>
      </tr>
    </thead>
    <tbody>${tributosRows}</tbody>
  </table>

  <h2>6. Trilha Append-Only de Eventos Derivados</h2>
  <table>
    <thead>
      <tr>
        <th>Tributo</th>
        <th class="num">Ordem</th>
        <th>Transição</th>
        <th>Evento</th>
        <th class="num">Anterior → Atual</th>
        <th>Fundamento Legal</th>
      </tr>
    </thead>
    <tbody>${trilhaRows}</tbody>
  </table>

  ${renderFooterPortela({
    versao: PORTELA_VERSION,
    notaLegal:
      'Relatório gerado automaticamente pelo cockpit Apuração Assistida RFB (MargemReal Portela). Valores apurados com DecimalHalfEven (ADR003) em conformidade com LC nº 214/2025, LC nº 123/2006 e OT CFC nº 01/2026.',
  })}
</body>
</html>`;
}

/**
 * Gera Memória de Cálculo CSV com UTF-8 BOM (\uFEFF), separador ';'
 * e proteção contra CSV Formula Injection em todas as células.
 */
export function gerarMemoriaApuracaoRfbCsv(dados: DadosExportacaoApuracaoRfb): string {
  const linhas: string[] = [];
  const row = (cols: unknown[]) => linhas.push(cols.map(sanitizarCelulaCsv).join(';'));

  row(['SECAO', 'CHAVE', 'DESCRICAO', 'VALOR_LOCAL', 'VALOR_COMPARATIVO', 'STATUS_OU_DELTA', 'FUNDAMENTO_OU_DETALHE']);

  row([
    'RESUMO_EMPRESA',
    dados.empresa?.cnpj || 'SIMULACAO',
    dados.empresa?.razaoSocial || 'Simulação Gerencial (Sem Empresa Ativa)',
    dados.regimeResolvido.rotulo,
    dados.regimeResolvido.regime,
    PORTELA_VERSION,
    dados.painelPorRegime.orientacaoRegime,
  ]);

  for (const sv of dados.servicos) {
    row([
      'SIDECARS_RFB',
      sv.nome,
      sv.titulo,
      `Porta ${sv.porta}`,
      sv.online ? 'ONLINE' : 'OFFLINE',
      sv.circuitBreaker || 'CLOSED',
      sv.erro || dados.modoOperacionalSaude,
    ]);
  }

  if (dados.validacaoXml) {
    row([
      'VALIDACAO_XML',
      dados.validacaoXml.modoOperacional,
      `${dados.validacaoXml.tipo}/${dados.validacaoXml.subtipo}`,
      dados.validacaoXml.valido ? 'VALIDO' : 'COM_PENDENCIAS',
      dados.validacaoXml.metadados?.modelo || '—',
      String(dados.validacaoXml.metadados?.anoEmissao ?? '—'),
      dados.validacaoXml.mensagem,
    ]);
    for (const a of dados.validacaoXml.achados || []) {
      row(['VALIDACAO_XML_ACHADO', a.codigo, a.severidade, '', '', '', a.mensagem]);
    }
  }

  if (dados.paridade && dados.paridade.linhas.length > 0) {
    for (const l of dados.paridade.linhas) {
      row([
        'PARIDADE_RTC',
        l.campo,
        dados.paridade.origemCalculo,
        l.localValor,
        l.rfbValor,
        `${l.diferencaCentavos} centavos`,
        dados.paridade.aviso || 'ADR003 DecimalHalfEven',
      ]);
    }
  }

  const cmp = dados.painelPorRegime.comparativoSplitApuracao;
  row([
    'COMPARATIVO_SPLIT',
    'COM_SPLIT_PAYMENT_ART_27',
    'Com Split Payment (Crédito Imediato)',
    fmtDecCsv(cmp.comSplitPayment.apropriavelImediato),
    fmtDecCsv(cmp.comSplitPayment.aApropriar),
    cmp.comSplitPayment.status,
    cmp.comSplitPayment.fundamentoLegal,
  ]);
  row([
    'COMPARATIVO_SPLIT',
    'SEM_SPLIT_PAYMENT_ART_47',
    'Sem Split Payment (A Apropriar)',
    fmtDecCsv(cmp.semSplitPayment.apropriavelImediato),
    fmtDecCsv(cmp.semSplitPayment.aApropriar),
    cmp.semSplitPayment.status,
    cmp.semSplitPayment.fundamentoLegal,
  ]);
  row([
    'COMPARATIVO_SPLIT',
    'DELTA_CAPITAL_DE_GIRO',
    'Impacto Imediato Com Split vs Sem Split',
    fmtDecCsv(cmp.deltaCapitalDeGiro),
    '',
    cmp.aplicavel ? 'APLICAVEL' : 'NAO_APLICAVEL',
    cmp.motivoNaoAplicavel || 'Art. 27 vs Art. 47 LC 214/2025',
  ]);

  for (const trib of TRIBUTOS_ORDEM) {
    const dado = dados.mapaCicloCredito[trib];
    const v3 = dado.visao3EstadoCredito;
    row([
      'CICLO_CREDITO_5_TRIBUTOS',
      trib,
      dado.visao2EnquadramentoAdquirente.direitoMaterialCredito ? 'Elegivel' : 'Sem direito',
      fmtDecCsv(v3.valorPotencial),
      fmtDecCsv(v3.valorAApropriarArt47),
      fmtDecCsv(v3.valorApropriavel),
      `${v3.estado} | Estornado=${fmtDecCsv(v3.valorEstornadoGlosado)} | ${dado.visao2EnquadramentoAdquirente.fundamentoLegal}`,
    ]);
  }

  for (const tr of dados.trilhaEventos) {
    row([
      'TRILHA_EVENTOS',
      tr.tributo,
      `Ordem ${tr.ordem}: ${tr.de} -> ${tr.para}`,
      fmtDecCsv(tr.valorAnterior),
      fmtDecCsv(tr.valorAtual),
      tr.evento,
      tr.fundamentoLegal,
    ]);
  }

  return `\uFEFF${linhas.join('\r\n')}`;
}
