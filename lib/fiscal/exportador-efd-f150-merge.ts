/**
 * Adaptador SPED EFD-Contribuições Modo B — Merge Não-Destrutivo de EFD Completa (v2.0)
 *
 * Enriquecimento determinístico de uma EFD-Contribuições base (blocos 0, A, C, D, F, I, M, P, 1, 9)
 * injetando os registros |0500|, |F010|/|F150|/|F159| e |1010|/|1020| sem alterar o arquivo original
 * em disco, preservando integralmente os demais registros/blocos, mantendo Bloco M isolado de NAT=18,
 * omitindo sempre |1980| no TXT e recalculando todos os totalizadores (*990 e Bloco 9).
 *
 * REGRA ARQUITETURAL (DEP-1): 100% isomórfico, ZERO imports `node:*`.
 */

import type { LoteEstoqueCbsCompleto } from '../types/credito-estoque';
import {
  adaptarLoteCompletoParaSped,
  codificarLatin1Seguro,
  gerarIntegracaoSpedF150,
  type EntradaExportadorSpedF150,
  type EspelhoRegistro1980,
} from './exportador-efd-f150';
import {
  converterDataSpedParaIso,
  decodificarConteudoSped,
  normalizarCnpjSped,
} from './parsers-sped-estoque';

export interface OpcoesMergeSpedModoB {
  substituirF150Existente?: boolean;
  permitirSnapshotHistorico?: boolean;
}

export interface ContadoresBlocoMerge {
  bloco0990: number;
  blocoF990: number;
  bloco1990: number;
  bloco9990: number;
  total9999: number;
}

export interface ResumoMergeSpedModoB {
  cnpjMatriz: string;
  paCompetencia: string;
  tipoEscrit: string;
  linhasAntes: number;
  linhasDepois: number;
  registrosInjetados: {
    r0500: number;
    r1010: number;
    r1020: number;
    f010: number;
    f150: number;
    f159: number;
  };
  registrosNat18Substituidos: number;
  contadoresAntesDepois: {
    antes: ContadoresBlocoMerge;
    depois: ContadoresBlocoMerge;
  };
  blocoMLimpo: boolean;
  registro1980OmitidoNoTxt: boolean;
}

export interface ResultadoValidacaoEfdMerge {
  ok: boolean;
  erros: string[];
  totalLinhas: number;
  total9999: number;
  blocoMLimpo: boolean;
  semRegistro1980: boolean;
  contadores990Conferidos: Record<string, { declarado: number; efetivo: number; ok: boolean }>;
  contadores9900ConferidosOk: boolean;
  integridadeReferencial0500Ok: boolean;
  integridadeReferencial1010_1020Ok: boolean;
}

export interface ResultadoMergeSpedModoB {
  ok: boolean;
  errosValidacao: string[];
  avisos: string[];
  txtConteudo: string;
  bytesLatin1: Uint8Array;
  espelho1980: EspelhoRegistro1980;
  linhasInjetadasPreview: string[];
  validacaoPosMerge: ResultadoValidacaoEfdMerge;
  resumoMerge: ResumoMergeSpedModoB;
}

export class SpedModoBMergeError extends Error {
  readonly codigo: string;
  readonly httpStatus: number;
  readonly detalhes?: Record<string, unknown>;

  constructor(
    codigo: string,
    message: string,
    httpStatus = 409,
    detalhes?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'SpedModoBMergeError';
    this.codigo = codigo;
    this.httpStatus = httpStatus;
    this.detalhes = detalhes;
  }
}

interface EntradaNormalizadaModoB {
  entradaModoA: EntradaExportadorSpedF150;
  codIncTribEsperado: number | null;
}

function extrairRegistro(linha: string): string {
  const idx = linha.indexOf('|', 1);
  if (!linha.startsWith('|') || idx <= 1) return '';
  return linha.slice(1, idx).trim().toUpperCase();
}

function camposSped(linha: string): string[] {
  return linha.split('|');
}

function normalizarEntradaModoB(
  alvo: LoteEstoqueCbsCompleto | EntradaExportadorSpedF150
): EntradaNormalizadaModoB {
  if ('lote' in alvo && 'agrupamentosF150' in alvo && 'itens' in alvo) {
    const completo = alvo as LoteEstoqueCbsCompleto;
    return {
      entradaModoA: adaptarLoteCompletoParaSped(completo),
      codIncTribEsperado:
        typeof completo.lote.cod_inc_trib_2026 === 'number'
          ? completo.lote.cod_inc_trib_2026
          : null,
    };
  }
  const ent = alvo as EntradaExportadorSpedF150;
  return {
    entradaModoA: {
      lote: { ...ent.lote },
      estabelecimentos: ent.estabelecimentos.map((e) => ({ ...e })),
      agrupamentosF150: ent.agrupamentosF150.map((a) => ({ ...a })),
      processos: ent.processos ? ent.processos.map((p) => ({ ...p })) : undefined,
    },
    codIncTribEsperado: null,
  };
}

function lerContadoresBloco(linhas: string[]): ContadoresBlocoMerge {
  const findCount = (regAlvo: string): number => {
    const linha = linhas.find((l) => extrairRegistro(l) === regAlvo);
    if (!linha) return 0;
    const raw = (camposSped(linha)[2] ?? '').trim();
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : 0;
  };
  return {
    bloco0990: findCount('0990'),
    blocoF990: findCount('F990'),
    bloco1990: findCount('1990'),
    bloco9990: findCount('9990'),
    total9999: findCount('9999'),
  };
}

function verificarContaminacaoBlocoM(linhas: string[]): boolean {
  for (const linha of linhas) {
    const reg = extrairRegistro(linha);
    const c = camposSped(linha);
    if (reg === 'M105' || reg === 'M505') {
      const natBc = (c[2] ?? '').trim();
      if (natBc === '18') return true;
    }
    if (reg === 'M100' || reg === 'M500') {
      const codCred = (c[2] ?? '').trim();
      if (codCred === '18' || codCred === 'NAT18') return true;
    }
  }
  return false;
}

function removerF150Nat18Existentes(linhas: string[]): {
  linhasLimpos: string[];
  removidos: number;
} {
  const out: string[] = [];
  let removidos = 0;
  let dentroF150Nat18 = false;

  for (const linha of linhas) {
    const reg = extrairRegistro(linha);
    const c = camposSped(linha);

    if (reg === 'F150') {
      if ((c[2] ?? '').trim() === '18') {
        dentroF150Nat18 = true;
        removidos += 1;
        continue;
      }
      dentroF150Nat18 = false;
      out.push(linha);
      continue;
    }

    if (dentroF150Nat18 && reg === 'F159') {
      removidos += 1;
      continue;
    }

    dentroF150Nat18 = false;
    out.push(linha);
  }

  return { linhasLimpos: out, removidos };
}

function localizarIndiceInsercaoBloco(linhas: string[], blocoAlvo: 'F' | '1'): number {
  const ordemPosteriorF = new Set(['I001', 'M001', 'P001', '1001', '9001']);
  const ordemPosterior1 = new Set(['9001']);
  const alvoSet = blocoAlvo === 'F' ? ordemPosteriorF : ordemPosterior1;

  for (let i = 0; i < linhas.length; i += 1) {
    if (alvoSet.has(extrairRegistro(linhas[i]))) {
      return i;
    }
  }
  return linhas.length;
}

function recalcularEncerramentoBloco(
  linhas: string[],
  regAbertura: string,
  regEncerramento: string
): void {
  const idxIni = linhas.findIndex((l) => extrairRegistro(l) === regAbertura);
  const idxFim = linhas.findIndex((l) => extrairRegistro(l) === regEncerramento);
  if (idxIni === -1 || idxFim === -1 || idxFim < idxIni) return;
  const qtd = idxFim - idxIni + 1;
  linhas[idxFim] = `|${regEncerramento}|${qtd}|`;
}

function reconstruirBloco9(linhasSemBloco9: string[]): string[] {
  const contagem = new Map<string, number>();
  const ordem: string[] = [];

  for (const linha of linhasSemBloco9) {
    const reg = extrairRegistro(linha);
    if (!reg) continue;
    if (!contagem.has(reg)) ordem.push(reg);
    contagem.set(reg, (contagem.get(reg) ?? 0) + 1);
  }

  for (const regBloco9 of ['9001', '9900', '9990', '9999']) {
    if (!contagem.has(regBloco9)) ordem.push(regBloco9);
  }

  const total9900 = ordem.length;
  contagem.set('9001', 1);
  contagem.set('9900', total9900);
  contagem.set('9990', 1);
  contagem.set('9999', 1);

  const bloco9: string[] = ['|9001|0|'];
  for (const reg of ordem) {
    bloco9.push(`|9900|${reg}|${contagem.get(reg) ?? 0}|`);
  }
  const qtdBloco9 = bloco9.length + 2; // + |9990| + |9999|
  const totalArquivo = linhasSemBloco9.length + qtdBloco9;
  bloco9.push(`|9990|${qtdBloco9}|`);
  bloco9.push(`|9999|${totalArquivo}|`);

  return [...linhasSemBloco9, ...bloco9];
}

export function validarIntegridadeEstruturalEfdMerge(
  txtConteudo: string
): ResultadoValidacaoEfdMerge {
  const erros: string[] = [];
  const linhas = decodificarConteudoSped(txtConteudo)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (linhas.length === 0) {
    return {
      ok: false,
      erros: ['Arquivo EFD pós-merge vazio.'],
      totalLinhas: 0,
      total9999: 0,
      blocoMLimpo: true,
      semRegistro1980: true,
      contadores990Conferidos: {},
      contadores9900ConferidosOk: false,
      integridadeReferencial0500Ok: false,
      integridadeReferencial1010_1020Ok: false,
    };
  }

  const semRegistro1980 = !linhas.some((l) => extrairRegistro(l) === '1980');
  if (!semRegistro1980) {
    erros.push('Registro proibido |1980| encontrado no TXT final.');
  }

  const blocoMLimpo = !verificarContaminacaoBlocoM(linhas);
  if (!blocoMLimpo) {
    erros.push('Bloco M contaminado por NAT_BC_CRED=18.');
  }

  // Conferência de todos os *990
  const paresBlocos: Array<[string, string]> = [
    ['0000', '0990'],
    ['A001', 'A990'],
    ['C001', 'C990'],
    ['D001', 'D990'],
    ['F001', 'F990'],
    ['I001', 'I990'],
    ['M001', 'M990'],
    ['P001', 'P990'],
    ['1001', '1990'],
    ['9001', '9990'],
  ];
  const contadores990Conferidos: Record<
    string,
    { declarado: number; efetivo: number; ok: boolean }
  > = {};

  for (const [abertura, encerramento] of paresBlocos) {
    const idxIni = linhas.findIndex((l) => extrairRegistro(l) === abertura);
    const idxFim = linhas.findIndex((l) => extrairRegistro(l) === encerramento);
    if (idxIni === -1 && idxFim === -1) continue;
    if (idxIni === -1 || idxFim === -1 || idxFim < idxIni) {
      contadores990Conferidos[encerramento] = { declarado: -1, efetivo: -1, ok: false };
      erros.push(`Bloco inconsistente entre ${abertura} e ${encerramento}.`);
      continue;
    }
    const declarado = Number.parseInt((camposSped(linhas[idxFim])[2] ?? '').trim(), 10);
    // Para 9990, SPED inclui |9999| no total do bloco 9 quando encerrado em |9999| logo após |9990|.
    const efetivo =
      encerramento === '9990' &&
      idxFim + 1 < linhas.length &&
      extrairRegistro(linhas[idxFim + 1]) === '9999'
        ? idxFim - idxIni + 2
        : idxFim - idxIni + 1;
    const ok = declarado === efetivo;
    contadores990Conferidos[encerramento] = { declarado, efetivo, ok };
    if (!ok) {
      erros.push(`Totalizador ${encerramento} declarado (${declarado}) != efetivo (${efetivo}).`);
    }
  }

  // Conferência 1:1 de todos os |9900| e |9999|
  const contagemReal = new Map<string, number>();
  for (const l of linhas) {
    const r = extrairRegistro(l);
    contagemReal.set(r, (contagemReal.get(r) ?? 0) + 1);
  }

  const contagem9900 = new Map<string, number>();
  for (const l of linhas) {
    if (extrairRegistro(l) !== '9900') continue;
    const c = camposSped(l);
    const regBl = (c[2] ?? '').trim().toUpperCase();
    const qtd = Number.parseInt((c[3] ?? '').trim(), 10);
    contagem9900.set(regBl, qtd);
  }

  let contadores9900ConferidosOk = true;
  for (const [reg, qtdReal] of contagemReal.entries()) {
    const qtdDecl = contagem9900.get(reg);
    if (qtdDecl !== qtdReal) {
      contadores9900ConferidosOk = false;
      erros.push(`|9900|${reg}| declarado (${qtdDecl ?? 'AUSENTE'}) != efetivo (${qtdReal}).`);
    }
  }
  for (const regDecl of contagem9900.keys()) {
    if (!contagemReal.has(regDecl)) {
      contadores9900ConferidosOk = false;
      erros.push(`|9900|${regDecl}| sobrando sem registro correspondente no arquivo.`);
    }
  }

  const ultimaLinha = linhas[linhas.length - 1] ?? '';
  const total9999 =
    extrairRegistro(ultimaLinha) === '9999'
      ? Number.parseInt((camposSped(ultimaLinha)[2] ?? '').trim(), 10)
      : -1;
  if (total9999 !== linhas.length) {
    erros.push(`|9999| declarado (${total9999}) != total de linhas (${linhas.length}).`);
  }

  // Integridade referencial 0500 e 1010/1020
  const contas0500 = new Set<string>();
  const procs1010 = new Set<string>();
  const procs1020 = new Set<string>();

  for (const l of linhas) {
    const r = extrairRegistro(l);
    const c = camposSped(l);
    if (r === '0500' && (c[6] ?? '').trim()) {
      contas0500.add((c[6] ?? '').trim());
    } else if (r === '1010' && (c[2] ?? '').trim()) {
      procs1010.add((c[2] ?? '').trim());
    } else if (r === '1020' && (c[2] ?? '').trim()) {
      procs1020.add((c[2] ?? '').trim());
    }
  }

  let integridadeReferencial0500Ok = true;
  let integridadeReferencial1010_1020Ok = true;

  for (const l of linhas) {
    const r = extrairRegistro(l);
    const c = camposSped(l);
    if (r === 'F150') {
      const codCta = (c[14] ?? '').trim();
      if (codCta && !contas0500.has(codCta)) {
        integridadeReferencial0500Ok = false;
        erros.push(`F150 referencia COD_CTA '${codCta}' ausente em |0500|.`);
      }
    } else if (r === 'F159') {
      const numProc = (c[2] ?? '').trim();
      const indProc = (c[3] ?? '').trim();
      if (indProc === '1' && !procs1010.has(numProc)) {
        integridadeReferencial1010_1020Ok = false;
        erros.push(`F159 referencia processo judicial '${numProc}' ausente em |1010|.`);
      } else if ((indProc === '3' || indProc === '9') && !procs1020.has(numProc)) {
        integridadeReferencial1010_1020Ok = false;
        erros.push(`F159 referencia processo administrativo '${numProc}' ausente em |1020|.`);
      }
    }
  }

  return {
    ok: erros.length === 0,
    erros,
    totalLinhas: linhas.length,
    total9999,
    blocoMLimpo,
    semRegistro1980,
    contadores990Conferidos,
    contadores9900ConferidosOk,
    integridadeReferencial0500Ok,
    integridadeReferencial1010_1020Ok,
  };
}

export function mesclarEfdContribuicoesModoB(
  alvo: LoteEstoqueCbsCompleto | EntradaExportadorSpedF150,
  efdBaseConteudo: string | Uint8Array,
  opcoes: OpcoesMergeSpedModoB = {}
): ResultadoMergeSpedModoB {
  const { entradaModoA, codIncTribEsperado } = normalizarEntradaModoB(alvo);
  const textoBase = decodificarConteudoSped(efdBaseConteudo);
  const linhasRaw = textoBase.split(/\r?\n/);
  const linhasBase: string[] = [];

  for (let i = 0; i < linhasRaw.length; i += 1) {
    const t = linhasRaw[i]?.trim() ?? '';
    if (!t) continue;
    if (!t.startsWith('|')) {
      throw new SpedModoBMergeError(
        'EFD_BASE_INVALIDA',
        `Linha ${i + 1} da EFD base inválida (esperado delimitador pipe "|").`,
        400,
        { linha: i + 1 }
      );
    }
    linhasBase.push(t);
    if (extrairRegistro(t) === '9999') break;
  }

  if (linhasBase.length === 0 || extrairRegistro(linhasBase[0]) !== '0000') {
    throw new SpedModoBMergeError(
      'EFD_BASE_SEM_0000',
      'EFD-Contribuições base inválida: primeiro registro deve ser |0000|.',
      400
    );
  }

  if (extrairRegistro(linhasBase[linhasBase.length - 1]) !== '9999') {
    throw new SpedModoBMergeError(
      'EFD_BASE_SEM_9999',
      'EFD-Contribuições base incompleta: registro de encerramento |9999| ausente.',
      400
    );
  }

  const c0000 = camposSped(linhasBase[0]);
  if ((c0000[2] ?? '').trim().toUpperCase() === 'LECD') {
    throw new SpedModoBMergeError(
      'EFD_BASE_LECD_NAO_CONTRIBUICOES',
      'Arquivo enviado corresponde a ECD (LECD), não a EFD-Contribuições.',
      400
    );
  }

  const tipoEscritBase = (c0000[3] ?? '').trim();
  const numRecAntBase = (c0000[5] ?? '').trim();
  const dtIniIso = converterDataSpedParaIso(c0000[6]);
  const dtFinIso = converterDataSpedParaIso(c0000[7]);
  const cnpjBase = normalizarCnpjSped(c0000[9]);
  const cnpjLote = normalizarCnpjSped(entradaModoA.lote.cnpj_matriz);

  if (!dtIniIso || !dtFinIso || !/^[A-Z0-9]{14}$/.test(cnpjBase)) {
    throw new SpedModoBMergeError(
      'EFD_BASE_CABECALHO_INVALIDO',
      'Registro |0000| da EFD base não possui layout válido de EFD-Contribuições (DT_INI/DT_FIN/CNPJ).',
      400
    );
  }

  if (cnpjLote && cnpjBase !== cnpjLote) {
    throw new SpedModoBMergeError(
      'CNPJ_MATRIZ_DIVERGENTE',
      `CNPJ da matriz na EFD base (${cnpjBase}) diverge do lote (${cnpjLote}).`,
      409,
      { cnpjBase, cnpjLote }
    );
  }

  const dataBaseMerge = String(
    entradaModoA.lote.dataBaseInventario ?? entradaModoA.lote.dt_inventario ?? '2026-12-31'
  ).trim().slice(0, 10);
  const janelaMinIso = dataBaseMerge === '2027-02-28' ? '2027-03-01' : '2027-01-01';
  const janelaMaxIso = dataBaseMerge === '2027-02-28' ? '2027-08-31' : '2027-06-30';
  const janelaLabel = dataBaseMerge === '2027-02-28' ? '03/2027 a 08/2027' : '01/2027 a 06/2027';

  if (
    dtIniIso < janelaMinIso ||
    dtFinIso > janelaMaxIso ||
    dtIniIso.slice(0, 7) !== dtFinIso.slice(0, 7)
  ) {
    throw new SpedModoBMergeError(
      'PERIODO_EFD_FORA_JANELA_2027',
      `Período da EFD base (${dtIniIso} a ${dtFinIso}) fora da janela ${janelaLabel} (NT 013/2026).`,
      409,
      { dtIniIso, dtFinIso }
    );
  }

  const paEfd = `${dtIniIso.slice(5, 7)}${dtIniIso.slice(0, 4)}`;
  const paLote = String(entradaModoA.lote.pa_competencia ?? '').trim();
  if (paLote && paEfd !== paLote) {
    throw new SpedModoBMergeError(
      'PA_COMPETENCIA_DIVERGENTE',
      `Competência da EFD base (${paEfd}) diverge da competência do lote (${paLote}).`,
      409,
      { paEfd, paLote }
    );
  }

  if (
    !opcoes.permitirSnapshotHistorico &&
    entradaModoA.lote.ja_transmitiu_f150 &&
    (tipoEscritBase !== '1' || numRecAntBase.length === 0)
  ) {
    throw new SpedModoBMergeError(
      'RETIFICADORA_EXIGE_RECIBO',
      'Lote já transmitiu F150 anteriormente: a EFD base deve ser Retificadora (TIPO_ESCRIT=1) com NUM_REC_ANTERIOR preenchido.',
      409
    );
  }

  if (linhasBase.some((l) => extrairRegistro(l) === '1980')) {
    throw new SpedModoBMergeError(
      'REGISTRO_1980_PROIBIDO_NO_TXT',
      'A EFD base contém registro |1980|, o qual não pode ser escriturado manualmente em TXT (gerado exclusivamente pelo PGE).',
      409
    );
  }

  if (verificarContaminacaoBlocoM(linhasBase)) {
    throw new SpedModoBMergeError(
      'BLOCO_M_CONTAMINADO_NAT18',
      'Bloco M da EFD base referencia NAT_BC_CRED=18 (crédito presumido de estoque de abertura deve ser isolado em F150/1980, nunca no Bloco M).',
      409
    );
  }

  const r0110 = linhasBase.find((l) => extrairRegistro(l) === '0110');
  if (!r0110) {
    throw new SpedModoBMergeError(
      'REGISTRO_0110_AUSENTE',
      'Registro obrigatório |0110| não encontrado na EFD-Contribuições base.',
      400
    );
  }

  const avisos: string[] = [];
  const codIncEfd = (camposSped(r0110)[2] ?? '').trim();
  if (codIncTribEsperado !== null && codIncEfd && String(codIncTribEsperado) !== codIncEfd) {
    avisos.push(
      `COD_INC_TRIB da EFD base (${codIncEfd}) difere de cod_inc_trib_2026 do lote (${codIncTribEsperado}).`
    );
  }

  const temF150Nat18 = linhasBase.some(
    (l) => extrairRegistro(l) === 'F150' && (camposSped(l)[2] ?? '').trim() === '18'
  );
  if (temF150Nat18) {
    if (tipoEscritBase === '0') {
      throw new SpedModoBMergeError(
        'F150_NAT18_DUPLICADO_ORIGINAL',
        'A EFD base Original (TIPO_ESCRIT=0) já contém registro |F150|18|. Evite duplicidade ou utilize arquivo base limpo/retificadora.',
        409
      );
    }
    if (!opcoes.substituirF150Existente) {
      throw new SpedModoBMergeError(
        'F150_NAT18_JA_EXISTE_RETIFICADORA',
        'A EFD Retificadora já contém |F150|18|. Marque a opção substituirF150Existente=true para substituí-los de forma controlada.',
        409
      );
    }
  }

  // Sincroniza flags de retificação da EFD base ao gerar os blocos do Modo A
  entradaModoA.lote.tipo_escrit = tipoEscritBase;
  if (numRecAntBase) entradaModoA.lote.num_rec_anterior = numRecAntBase;

  const modoA = gerarIntegracaoSpedF150(entradaModoA, {
    permitirSnapshotHistorico: Boolean(opcoes.permitirSnapshotHistorico),
  });
  if (!modoA.ok) {
    throw new SpedModoBMergeError(
      'ERRO_VALIDACAO_MODO_A',
      modoA.errosValidacao.join(' | '),
      409,
      { errosValidacao: modoA.errosValidacao }
    );
  }
  for (const al of modoA.alertas) {
    avisos.push(al.mensagem);
  }

  const contadoresAntes = lerContadoresBloco(linhasBase);
  const linhasAntes = linhasBase.length;

  let working = [...linhasBase];
  let registrosNat18Substituidos = 0;
  if (temF150Nat18 && opcoes.substituirF150Existente) {
    const limp = removerF150Nat18Existentes(working);
    working = limp.linhasLimpos;
    registrosNat18Substituidos = limp.removidos;
  }

  // Remove Bloco 9 para reconstrução ao final
  const idx9001 = working.findIndex((l) => extrairRegistro(l) === '9001');
  working = idx9001 !== -1 ? working.slice(0, idx9001) : working;

  // Separa os blocos do Modo A para injeção estruturada
  const estabBlocos: Array<{ cnpj: string; f010Linha: string; filhosF: string[] }> = [];
  let grupoAtual: { cnpj: string; f010Linha: string; filhosF: string[] } | null = null;
  for (const l of modoA.txtConteudo.split(/\r?\n/).filter(Boolean)) {
    const r = extrairRegistro(l);
    if (r === 'F010') {
      grupoAtual = {
        cnpj: normalizarCnpjSped(camposSped(l)[2]),
        f010Linha: l,
        filhosF: [],
      };
      estabBlocos.push(grupoAtual);
    } else if ((r === 'F150' || r === 'F159') && grupoAtual) {
      grupoAtual.filhosF.push(l);
    }
  }

  const linhasInjetadasPreview: string[] = [];

  // 1. Injeção no Bloco 0 (|0500| faltantes)
  const contasExistentes = new Set<string>();
  for (const l of working) {
    if (extrairRegistro(l) === '0500') {
      const cod = (camposSped(l)[6] ?? '').trim();
      if (cod) contasExistentes.add(cod);
    }
  }
  const faltantes0500 = modoA.deltas.registros0500.filter((l) => {
    const cod = (camposSped(l)[6] ?? '').trim();
    return cod && !contasExistentes.has(cod);
  });
  if (faltantes0500.length > 0) {
    const idx0001 = working.findIndex((l) => extrairRegistro(l) === '0001');
    if (idx0001 !== -1 && (camposSped(working[idx0001])[2] ?? '').trim() === '1') {
      working[idx0001] = '|0001|0|';
    }
    const pos0500Idx = working.findIndex((l) => {
      const r = extrairRegistro(l);
      return r === '0600' || r === '0900' || r === '0990';
    });
    const pos0500 = pos0500Idx !== -1 ? pos0500Idx : working.length;
    working.splice(pos0500, 0, ...faltantes0500);
    linhasInjetadasPreview.push(...faltantes0500);
  }

  // 2. Injeção no Bloco F (|F001|, |F010|, |F150|, |F159|)
  let f010Injetados = 0;
  let f150Injetados = 0;
  let f159Injetados = 0;

  let idxF001 = working.findIndex((l) => extrairRegistro(l) === 'F001');
  let idxF990 = working.findIndex((l) => extrairRegistro(l) === 'F990');

  if ((idxF001 === -1) !== (idxF990 === -1)) {
    throw new SpedModoBMergeError(
      'BLOCO_F_MALFORMADO',
      'Bloco F da EFD base possui abertura/encerramento (|F001|/|F990|) inconsistente.',
      400
    );
  }

  if (idxF001 === -1 || idxF990 === -1) {
    const posF = localizarIndiceInsercaoBloco(working, 'F');
    const novasF: string[] = ['|F001|0|'];
    for (const grp of estabBlocos) {
      novasF.push(grp.f010Linha);
      f010Injetados += 1;
      novasF.push(...grp.filhosF);
      for (const fl of grp.filhosF) {
        if (extrairRegistro(fl) === 'F150') f150Injetados += 1;
        else if (extrairRegistro(fl) === 'F159') f159Injetados += 1;
      }
      linhasInjetadasPreview.push(grp.f010Linha, ...grp.filhosF);
    }
    novasF.push(`|F990|${novasF.length + 1}|`);
    working.splice(posF, 0, ...novasF);
  } else {
    if ((camposSped(working[idxF001])[2] ?? '').trim() === '1') {
      working[idxF001] = '|F001|0|';
    }

    const posAposF150 = new Set([
      'F200',
      'F205',
      'F210',
      'F500',
      'F510',
      'F525',
      'F550',
      'F560',
      'F600',
      'F700',
      'F800',
    ]);

    for (const grp of estabBlocos) {
      // Recalcula fronteiras F001..F990 a cada grupo
      idxF001 = working.findIndex((l) => extrairRegistro(l) === 'F001');
      idxF990 = working.findIndex((l) => extrairRegistro(l) === 'F990');

      let idxF010Match = -1;
      for (let i = idxF001 + 1; i < idxF990; i += 1) {
        if (
          extrairRegistro(working[i]) === 'F010' &&
          normalizarCnpjSped(camposSped(working[i])[2]) === grp.cnpj
        ) {
          idxF010Match = i;
          break;
        }
      }

      if (idxF010Match === -1) {
        const blocoNovo = [grp.f010Linha, ...grp.filhosF];
        working.splice(idxF990, 0, ...blocoNovo);
        f010Injetados += 1;
        linhasInjetadasPreview.push(...blocoNovo);
      } else {
        let posInsercao = idxF990;
        for (let i = idxF010Match + 1; i < idxF990; i += 1) {
          const r = extrairRegistro(working[i]);
          if (r === 'F010' || posAposF150.has(r)) {
            posInsercao = i;
            break;
          }
        }
        working.splice(posInsercao, 0, ...grp.filhosF);
        linhasInjetadasPreview.push(...grp.filhosF);
      }

      for (const fl of grp.filhosF) {
        if (extrairRegistro(fl) === 'F150') f150Injetados += 1;
        else if (extrairRegistro(fl) === 'F159') f159Injetados += 1;
      }
    }
  }

  // Remove eventuais |F010| órfãos (sem registros filhos) após substituição de |F150|18|
  for (let i = working.length - 2; i >= 0; i -= 1) {
    if (extrairRegistro(working[i]) === 'F010') {
      const prox = extrairRegistro(working[i + 1]);
      if (prox === 'F010' || prox === 'F990') {
        working.splice(i, 1);
      }
    }
  }

  // 3. Injeção no Bloco 1 (|1010| e |1020| apenas se houver |F159| válido)
  const procsExistentes = new Set<string>();
  for (const l of working) {
    const r = extrairRegistro(l);
    if (r === '1010' || r === '1020') {
      const p = (camposSped(l)[2] ?? '').trim();
      if (p) procsExistentes.add(`${r}:${p}`);
    }
  }

  const faltantes1010 =
    f159Injetados > 0
      ? modoA.deltas.registros1010.filter(
          (l) => !procsExistentes.has(`1010:${(camposSped(l)[2] ?? '').trim()}`)
        )
      : [];
  const faltantes1020 =
    f159Injetados > 0
      ? modoA.deltas.registros1020.filter(
          (l) => !procsExistentes.has(`1020:${(camposSped(l)[2] ?? '').trim()}`)
        )
      : [];

  if (faltantes1010.length > 0 || faltantes1020.length > 0) {
    const idx1001 = working.findIndex((l) => extrairRegistro(l) === '1001');
    const idx1990 = working.findIndex((l) => extrairRegistro(l) === '1990');
    if ((idx1001 === -1) !== (idx1990 === -1)) {
      throw new SpedModoBMergeError(
        'BLOCO_1_MALFORMADO',
        'Bloco 1 da EFD base possui abertura/encerramento (|1001|/|1990|) inconsistente.',
        400
      );
    }
    if (idx1001 === -1 || idx1990 === -1) {
      const pos1 = localizarIndiceInsercaoBloco(working, '1');
      const bloco1 = ['|1001|0|', ...faltantes1010, ...faltantes1020];
      bloco1.push(`|1990|${bloco1.length + 1}|`);
      working.splice(pos1, 0, ...bloco1);
    } else {
      if ((camposSped(working[idx1001])[2] ?? '').trim() === '1') {
        working[idx1001] = '|1001|0|';
      }
      if (faltantes1010.length > 0) {
        const anchor1010 = working.findIndex(
          (l, idx) =>
            idx > idx1001 &&
            idx <= idx1990 &&
            new Set(['1020', '1050', '1100', '1200', '1500', '1900', '1990']).has(
              extrairRegistro(l)
            )
        );
        working.splice(anchor1010 !== -1 ? anchor1010 : idx1990, 0, ...faltantes1010);
      }
      if (faltantes1020.length > 0) {
        const cur1001 = working.findIndex((l) => extrairRegistro(l) === '1001');
        const cur1990 = working.findIndex((l) => extrairRegistro(l) === '1990');
        const anchor1020 = working.findIndex(
          (l, idx) =>
            idx > cur1001 &&
            idx <= cur1990 &&
            new Set(['1050', '1100', '1200', '1500', '1900', '1990']).has(extrairRegistro(l))
        );
        working.splice(anchor1020 !== -1 ? anchor1020 : cur1990, 0, ...faltantes1020);
      }
    }
    linhasInjetadasPreview.push(...faltantes1010, ...faltantes1020);
  }

  // 4. Recalcular encerramentos de blocos modificados e reconstruir Bloco 9
  recalcularEncerramentoBloco(working, '0000', '0990');
  recalcularEncerramentoBloco(working, 'F001', 'F990');
  recalcularEncerramentoBloco(working, '1001', '1990');

  const linhasFinais = reconstruirBloco9(working);
  const txtConteudo = `${linhasFinais.join('\r\n')}\r\n`;
  const validacaoPosMerge = validarIntegridadeEstruturalEfdMerge(txtConteudo);
  const bytesLatin1 = codificarLatin1Seguro(txtConteudo);
  const contadoresDepois = lerContadoresBloco(linhasFinais);

  return {
    ok: validacaoPosMerge.ok,
    errosValidacao: validacaoPosMerge.erros,
    avisos: Array.from(new Set(avisos)),
    txtConteudo,
    bytesLatin1,
    espelho1980: modoA.espelho1980,
    linhasInjetadasPreview: linhasInjetadasPreview.slice(0, 120),
    validacaoPosMerge,
    resumoMerge: {
      cnpjMatriz: cnpjBase,
      paCompetencia: paEfd,
      tipoEscrit: tipoEscritBase,
      linhasAntes,
      linhasDepois: linhasFinais.length,
      registrosInjetados: {
        r0500: faltantes0500.length,
        r1010: faltantes1010.length,
        r1020: faltantes1020.length,
        f010: f010Injetados,
        f150: f150Injetados,
        f159: f159Injetados,
      },
      registrosNat18Substituidos,
      contadoresAntesDepois: {
        antes: contadoresAntes,
        depois: contadoresDepois,
      },
      blocoMLimpo: validacaoPosMerge.blocoMLimpo,
      registro1980OmitidoNoTxt: validacaoPosMerge.semRegistro1980,
    },
  };
}
