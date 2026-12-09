/**
 * Exportador EFD-ICMS/IPI PR — Registros E111 (Ajustes da Apuração) e E115 (Valores Declaratórios).
 *
 * Regras estritas SPED/PVA & Receita Estadual do Paraná (SEFA/PR):
 * - Sem UTF-8 BOM (\uFEFF)
 * - Quebra de linha estrita CRLF (\r\n)
 * - Delimitador pipe `|` no início e no fim de cada linha
 * - Decimais com vírgula `,` via DecimalHalfEven (ADR003)
 * - Sanitização anti-SPED injection em todos os textos livres
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import { sanitizarCnpj } from './perfil-tributario';

export type CodigoAjusteEfdPrCritico = 'PR020081' | 'PR020211' | 'PR000092' | string;

export interface AjusteE111PrInput {
  codigoAjuste: CodigoAjusteEfdPrCritico;
  descricaoComplementar: string;
  valor: number | string;
}

export interface ValorDeclaratorioE115PrInput {
  codigoInformacao: string;
  valor: number | string;
  descricaoComplementar: string;
}

export interface EntradaGeracaoEfdPr {
  competenciaYYYYMM: string;
  cnpj: string;
  ie?: string | null;
  ajustesE111?: AjusteE111PrInput[];
  valoresDeclaratoriosE115?: ValorDeclaratorioE115PrInput[];
  agregarE115PorCodigo?: boolean;
}

export interface ErroValidacaoEfdPr {
  linha: number;
  codigo: string;
  mensagem: string;
}

export interface ResultadoValidacaoEfdPr {
  valido: boolean;
  erros: ErroValidacaoEfdPr[];
  totalLinhas: number;
  totalE111: number;
  totalE115: number;
}

export interface ParcelaCreditoEstoquePr {
  numero: 1 | 2 | 3 | 4 | 5 | 6;
  valor: number;
  valorFormatado: string;
}

export interface ResultadoParcelasCreditoEstoquePr {
  valorTotal: number;
  parcelas: ParcelaCreditoEstoquePr[];
  somaParcelas: number;
  parcelaSelecionada?: ParcelaCreditoEstoquePr;
}

export interface ResultadoGeracaoEfdPr {
  competenciaYYYYMM: string;
  cnpjLimpo: string;
  ieLimpa: string;
  conteudoTxt: string;
  linhas: string[];
  totalE111: number;
  totalE115: number;
  somaAjustesE111: number;
  somaValoresE115: number;
  nomeArquivoSugerido: string;
  validacao: ResultadoValidacaoEfdPr;
}

const REGEX_CODIGO_PR_EFD = /^PR\d{6}$/;
const REGEX_DECIMAL_VIRGULA_2 = /^\d+,\d{2}$/;

/**
 * Sanitiza campo textual SPED removendo pipes, quebras de linha, BOM e caracteres de controle,
 * prevenindo quebra ou injeção de registros no arquivo PVA.
 */
export function sanitizarCampoSped(texto: string, maxLen = 255): string {
  const bruto = String(texto ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/\|/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limite = Number.isFinite(maxLen) && maxLen > 0 ? Math.trunc(maxLen) : 255;
  return bruto.slice(0, limite).trim();
}

/**
 * Formata número em DecimalHalfEven com vírgula decimal e sem separador de milhar.
 */
export function formatarDecimalSped(valor: number | string, casas = 2): string {
  const c = Number.isFinite(casas) && casas >= 0 ? Math.min(6, Math.trunc(casas)) : 2;
  let dec: InstanceType<typeof DecimalHalfEven>;
  try {
    dec = new DecimalHalfEven(valor === '' || valor === null || valor === undefined ? 0 : valor);
    if (!dec.isFinite()) dec = new DecimalHalfEven(0);
  } catch {
    dec = new DecimalHalfEven(0);
  }
  if (dec.lt(0)) {
    dec = new DecimalHalfEven(0);
  }
  return dec.toDecimalPlaces(c).toFixed(c).replace('.', ',');
}

function normalizarCompetenciaYYYYMM(competenciaRaw: string): string {
  const dig = String(competenciaRaw ?? '').replace(/\D/g, '');
  if (dig.length === 6) {
    // Suporta YYYYMM ou MMAAAA
    const prefixo = Number(dig.slice(0, 4));
    if (prefixo >= 1900 && prefixo <= 2100) return dig;
    return `${dig.slice(2, 6)}${dig.slice(0, 2)}`;
  }
  return '202607';
}

function parseNumeroDecimalSeguro(v: number | string): InstanceType<typeof DecimalHalfEven> {
  if (typeof v === 'string') {
    const limpo = v.trim().replace(',', '.');
    try {
      const d = new DecimalHalfEven(limpo || 0);
      return d.isFinite() ? d : new DecimalHalfEven(0);
    } catch {
      return new DecimalHalfEven(0);
    }
  }
  try {
    const d = new DecimalHalfEven(Number.isFinite(v) ? v : 0);
    return d.isFinite() ? d : new DecimalHalfEven(0);
  } catch {
    return new DecimalHalfEven(0);
  }
}

/**
 * Divide o ICMS sobre estoque excluído da ST no PR em 6 parcelas mensais via DecimalHalfEven,
 * ajustando eventuais diferenças de centavos na 6ª parcela para fechamento exato em 0 centavos.
 */
export function calcularParcelasCreditoEstoquePr(
  valorTotalEstoqueIcms: number | string,
  numeroParcela?: number
): ResultadoParcelasCreditoEstoquePr {
  const dTotalRaw = parseNumeroDecimalSeguro(valorTotalEstoqueIcms).toDecimalPlaces(2);
  const dTotal = dTotalRaw.gt(0) ? dTotalRaw : new DecimalHalfEven(0);
  const parcelaBase = dTotal.dividedBy(6).toDecimalPlaces(2);
  const parcela6 = dTotal.minus(parcelaBase.times(5)).toDecimalPlaces(2);

  const parcelas: ParcelaCreditoEstoquePr[] = ([1, 2, 3, 4, 5, 6] as const).map((num) => {
    const dVal = num === 6 ? parcela6 : parcelaBase;
    return {
      numero: num,
      valor: dVal.toNumber(),
      valorFormatado: formatarDecimalSped(dVal.toFixed(2), 2),
    };
  });

  const soma = parcelas.reduce(
    (acc, p) => acc.plus(new DecimalHalfEven(p.valor)),
    new DecimalHalfEven(0)
  );

  const parcelaSelecionada =
    typeof numeroParcela === 'number' && numeroParcela >= 1 && numeroParcela <= 6
      ? parcelas[Math.trunc(numeroParcela) - 1]
      : undefined;

  return {
    valorTotal: dTotal.toNumber(),
    parcelas,
    somaParcelas: soma.toDecimalPlaces(2).toNumber(),
    ...(parcelaSelecionada ? { parcelaSelecionada } : {}),
  };
}

/**
 * Preset PR020081: crédito de ICMS sobre estoque em 6 parcelas por exclusão de mercadoria da ST
 * (Decretos PR 6.048/2024, 12.828/2026 e 12.924/2026).
 */
export function criarAjusteE111Pr020081(params: {
  valorTotalEstoqueIcms: number | string;
  numeroParcela: 1 | 2 | 3 | 4 | 5 | 6;
  decretoReferencia?: string;
}): AjusteE111PrInput {
  const calc = calcularParcelasCreditoEstoquePr(params.valorTotalEstoqueIcms, params.numeroParcela);
  const parcela = calc.parcelaSelecionada ?? calc.parcelas[0];
  const decreto = sanitizarCampoSped(
    params.decretoReferencia || 'Decretos PR 6.048/2024, 12.828/2026 e 12.924/2026',
    120
  );
  return {
    codigoAjuste: 'PR020081',
    descricaoComplementar: sanitizarCampoSped(
      `Credito de estoque exclusao ST parcela ${parcela.numero}/6 (${decreto}) - Total R$ ${formatarDecimalSped(calc.valorTotal, 2)}`,
      255
    ),
    valor: parcela.valor,
  };
}

/**
 * Preset PR020211: recuperação de ICMS-ST em conta gráfica apurada no ADRC-ST PR.
 */
export function criarAjusteE111Pr020211(params: {
  valorRessarcimento: number | string;
  competenciaMMAAAA: string;
  observacao?: string;
}): AjusteE111PrInput {
  const dVal = parseNumeroDecimalSeguro(params.valorRessarcimento).toDecimalPlaces(2);
  const comp = sanitizarCampoSped(params.competenciaMMAAAA, 10);
  const obs = params.observacao ? ` - ${sanitizarCampoSped(params.observacao, 140)}` : '';
  return {
    codigoAjuste: 'PR020211',
    descricaoComplementar: sanitizarCampoSped(
      `Recuperacao/ressarcimento ICMS-ST apurado em ADRC-ST PR v1.3 competencia ${comp}${obs}`,
      255
    ),
    valor: dVal.toNumber(),
  };
}

/**
 * Valida estrutura, encoding lógico (ausência de BOM / CRLF estrito), padrão `PR\d{6}`,
 * ausência de caracteres de controle/injeção e campos obrigatórios de um bloco E111/E115 PR.
 */
export function validarArquivoEfdPr(conteudoTxt: string): ResultadoValidacaoEfdPr {
  const erros: ErroValidacaoEfdPr[] = [];
  if (!conteudoTxt || !conteudoTxt.trim()) {
    return {
      valido: false,
      erros: [{ linha: 0, codigo: 'ERRO_ARQUIVO_VAZIO', mensagem: 'Conteúdo EFD PR vazio.' }],
      totalLinhas: 0,
      totalE111: 0,
      totalE115: 0,
    };
  }

  if (conteudoTxt.includes('\uFEFF')) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_BOM_PROIBIDO',
      mensagem: 'Arquivo EFD-ICMS/IPI não pode conter UTF-8 BOM (\\uFEFF) para importação no PVA.',
    });
  }

  if (/(^|[^\r])\n/.test(conteudoTxt) || /\r(?!\n)/.test(conteudoTxt)) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_QUEBRA_LINHA_CRLF',
      mensagem: 'Todas as linhas do arquivo SPED devem terminar exclusivamente com CRLF (\\r\\n).',
    });
  } else if (!conteudoTxt.endsWith('\r\n')) {
    erros.push({
      linha: 1,
      codigo: 'ERRO_TERMINACAO_CRLF',
      mensagem: 'Arquivo SPED deve terminar com CRLF (\\r\\n) após a última linha.',
    });
  }

  const corpo = conteudoTxt.replace(/^\uFEFF/, '');
  const bruto = corpo.endsWith('\r\n') ? corpo.slice(0, -2) : corpo;
  const linhas = bruto.split(/\r\n|\n|\r/);
  let totalE111 = 0;
  let totalE115 = 0;

  linhas.forEach((linha, idx) => {
    const numLinha = idx + 1;
    if (!linha.startsWith('|') || !linha.endsWith('|')) {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_DELIMITADOR_PIPE',
        mensagem: `Linha ${numLinha} deve iniciar e terminar com o delimitador "|".`,
      });
      return;
    }

    if (/[\x00-\x1F\x7F]/.test(linha)) {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_CARACTER_CONTROLE',
        mensagem: `Linha ${numLinha} contém caracteres de controle inválidos.`,
      });
    }

    const campos = linha.slice(1, -1).split('|');
    const reg = campos[0];

    if (reg !== 'E111' && reg !== 'E115') {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_REGISTRO_NAO_PERMITIDO',
        mensagem: `Registro "${reg}" inválido; apenas E111 e E115 são suportados neste exportador.`,
      });
      return;
    }

    if (campos.length !== 4) {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_QTDE_CAMPOS',
        mensagem: `Registro ${reg} deve possuir exatamente 4 campos (encontrados ${campos.length}).`,
      });
      return;
    }

    const codPr = campos[1] ?? '';
    if (!REGEX_CODIGO_PR_EFD.test(codPr)) {
      erros.push({
        linha: numLinha,
        codigo: 'ERRO_CODIGO_PR_INVALIDO',
        mensagem: `Código "${codPr}" no registro ${reg} não atende ao padrão SEFA/PR "^PR\\d{6}$".`,
      });
    }

    if (reg === 'E111') {
      totalE111 += 1;
      const descr = campos[2] ?? '';
      const vl = campos[3] ?? '';
      if (!descr.trim()) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_DESCRICAO_OBRIGATORIA',
          mensagem: 'Registro E111 exige DESCR_COMPL_AJ preenchida.',
        });
      }
      if (!REGEX_DECIMAL_VIRGULA_2.test(vl) || parseNumeroDecimalSeguro(vl).lte(0)) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_VALOR_DECIMAL_INVALIDO',
          mensagem: `Valor "${vl}" em E111 deve estar no formato decimal com vírgula (ex.: 1666,67) e > 0.`,
        });
      }
    } else {
      totalE115 += 1;
      const vl = campos[2] ?? '';
      const descr = campos[3] ?? '';
      if (!REGEX_DECIMAL_VIRGULA_2.test(vl) || parseNumeroDecimalSeguro(vl).lte(0)) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_VALOR_DECIMAL_INVALIDO',
          mensagem: `Valor "${vl}" em E115 deve estar no formato decimal com vírgula (ex.: 1500,00) e > 0.`,
        });
      }
      if (!descr.trim()) {
        erros.push({
          linha: numLinha,
          codigo: 'ERRO_DESCRICAO_OBRIGATORIA',
          mensagem: 'Registro E115 exige DESCR_COMPL_AJ preenchida.',
        });
      }
    }
  });

  return {
    valido: erros.length === 0,
    erros,
    totalLinhas: linhas.length,
    totalE111,
    totalE115,
  };
}

/**
 * Gera os registros EFD-ICMS/IPI PR (E111 e E115) sem UTF-8 BOM e com terminação estrita CRLF.
 */
export function gerarRegistrosEfdPr(entrada: EntradaGeracaoEfdPr): ResultadoGeracaoEfdPr {
  const competenciaYYYYMM = normalizarCompetenciaYYYYMM(entrada.competenciaYYYYMM);
  const cnpjLimpo = sanitizarCnpj(entrada.cnpj);
  const ieLimpa = String(entrada.ie ?? '').replace(/\D/g, '');

  const linhas: string[] = [];
  let somaE111 = new DecimalHalfEven(0);
  let totalE111 = 0;

  for (const aj of entrada.ajustesE111 ?? []) {
    const cod = sanitizarCampoSped(aj.codigoAjuste, 8).toUpperCase();
    const descr = sanitizarCampoSped(aj.descricaoComplementar, 255);
    const dVal = parseNumeroDecimalSeguro(aj.valor).toDecimalPlaces(2);
    const vlFmt = formatarDecimalSped(dVal.toFixed(2), 2);
    linhas.push(`|E111|${cod}|${descr}|${vlFmt}|`);
    somaE111 = somaE111.plus(dVal);
    totalE111 += 1;
  }

  const listaE115Raw = entrada.valoresDeclaratoriosE115 ?? [];
  let listaE115Final: Array<{ codigo: string; valor: InstanceType<typeof DecimalHalfEven>; descr: string }>;

  if (entrada.agregarE115PorCodigo !== false) {
    const mapa = new Map<
      string,
      { valor: InstanceType<typeof DecimalHalfEven>; descricoes: string[] }
    >();
    for (const item of listaE115Raw) {
      const cod = sanitizarCampoSped(item.codigoInformacao, 8).toUpperCase();
      const descr = sanitizarCampoSped(item.descricaoComplementar, 255);
      const dVal = parseNumeroDecimalSeguro(item.valor).toDecimalPlaces(2);
      const atual = mapa.get(cod);
      if (!atual) {
        mapa.set(cod, {
          valor: dVal,
          descricoes: descr ? [descr] : [],
        });
      } else {
        atual.valor = atual.valor.plus(dVal);
        if (descr && !atual.descricoes.includes(descr)) {
          atual.descricoes.push(descr);
        }
      }
    }
    listaE115Final = Array.from(mapa.entries()).map(([codigo, info]) => ({
      codigo,
      valor: info.valor.toDecimalPlaces(2),
      descr: sanitizarCampoSped(info.descricoes.join('; '), 255),
    }));
  } else {
    listaE115Final = listaE115Raw.map((item) => ({
      codigo: sanitizarCampoSped(item.codigoInformacao, 8).toUpperCase(),
      valor: parseNumeroDecimalSeguro(item.valor).toDecimalPlaces(2),
      descr: sanitizarCampoSped(item.descricaoComplementar, 255),
    }));
  }

  let somaE115 = new DecimalHalfEven(0);
  let totalE115 = 0;

  for (const inf of listaE115Final) {
    const vlFmt = formatarDecimalSped(inf.valor.toFixed(2), 2);
    linhas.push(`|E115|${inf.codigo}|${vlFmt}|${inf.descr}|`);
    somaE115 = somaE115.plus(inf.valor);
    totalE115 += 1;
  }

  const conteudoTxt = linhas.length > 0 ? `${linhas.join('\r\n')}\r\n` : '';
  const validacao = validarArquivoEfdPr(conteudoTxt);

  return {
    competenciaYYYYMM,
    cnpjLimpo,
    ieLimpa,
    conteudoTxt,
    linhas,
    totalE111,
    totalE115,
    somaAjustesE111: somaE111.toDecimalPlaces(2).toNumber(),
    somaValoresE115: somaE115.toDecimalPlaces(2).toNumber(),
    nomeArquivoSugerido: `efd_e111_e115_pr_${competenciaYYYYMM}.txt`,
    validacao,
  };
}
