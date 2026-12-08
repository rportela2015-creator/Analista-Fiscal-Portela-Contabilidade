/**
 * Persistência JSON Anti-Wipe Bitemporal do Motor Trivalente v4 (Etapa E6)
 * Espelha as 8 coleções da migration `0003_motor_trivalente_v4.sql`.
 * Reutiliza StoreCorrompidoError + backup `.corrupt-<timestamp>` + escrita atômica serializada.
 */

import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import {
  escreverJsonStoreAtomico,
  lerJsonStoreSeguro,
  serializarEscritaArquivo,
  StoreCorrompidoError,
  type StorePathOptions,
} from './cenario-fiscal-server';
import {
  identificarDecisoesImpactadasPorDiff,
  type ResultadoDiffFonte,
} from '../fiscal/diff-fontes';
import {
  calcularKpisAuditoriaV4,
  type ResultadoKpisAuditoriaV4,
} from '../fiscal/kpis-auditoria';
import type {
  ProveniencaAtributo,
  StatusConformidadeTecnicaXml,
  StatusDecisaoTrivalente,
} from '../types/enquadramento-trivalente';

export { StoreCorrompidoError, type StorePathOptions };

export interface LayoutErpPersistido {
  id: string;
  empresaId: string;
  nomeLayout: string;
  sistemaOrigem: string;
  versaoLayout: string;
  mapeamentoColunas: Record<string, string[]>;
  cabecalhoHash: string;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface PoliticaRiscoEmpresaPersistida {
  id: string;
  empresaId: string;
  permiteProvisoriaRegular: boolean;
  exigeAprovacaoBeneficio: boolean;
  makerCheckerEstrito: boolean;
  responsavelTecnicoPadrao: string;
  crcPadrao: string;
  atualizadoEm: string;
}

export type EstadoEvidenciaPersistida =
  | 'VALIDA'
  | 'EXPIRADA'
  | 'CONTESTADA'
  | 'REVOGADA'
  | 'SUBSTITUIDA';

export interface EvidenciaPersistida {
  id: string;
  empresaId: string;
  tipo: string;
  fonteDocumento: string;
  trechoLiteral: string;
  localizacao?: string | null;
  hashSha256: string;
  emitidaEm?: string | null;
  validaAte?: string | null;
  estado: EstadoEvidenciaPersistida;
  extraidaPor: string;
  aprovadaPor?: string | null;
  registradaEm: string;
}

export interface AtributoValorPersistido {
  id: string;
  empresaId: string;
  entidadeTipo: string;
  entidadeChave: string;
  atributo: string;
  valor: unknown;
  estado: ProveniencaAtributo;
  origem: string;
  evidenciaId?: string | null;
  validFrom: string;
  validTo?: string | null;
  systemFrom: string;
  systemTo?: string | null;
}

export interface DecisaoClassificacaoPersistida {
  id: string;
  empresaId: string;
  produtoChave: string;
  contexto: Record<string, unknown>;
  contextoHash: string;
  dataFato: string;
  status: StatusDecisaoTrivalente;
  statusTecnicoXml?: StatusConformidadeTecnicaXml | string | null;
  cst?: string | null;
  cClassTrib?: string | null;
  versoes: Record<string, unknown>;
  reprocessamentoPendente: boolean;
  motivoReprocessamento?: string | null;
  propostoPor?: string | null;
  aprovadoPor?: string | null;
  crcAprovador?: string | null;
  aprovadoEm?: string | null;
  validFrom: string;
  validTo?: string | null;
  systemFrom: string;
  systemTo?: string | null;
}

export interface DecisaoCandidatoPersistido {
  id: string;
  decisaoId: string;
  regraId: string;
  cClassTrib: string;
  cst: string;
  estado: 'ELEGIVEL' | 'POSSIVEL' | 'ELIMINADA';
  motivo: string;
  predicadosPendentes: unknown[];
}

export interface DecisaoHistoricoPersistido {
  id: string;
  decisaoId: string;
  acao: string;
  snapshotAnterior: Record<string, unknown> | null;
  snapshotNovo: Record<string, unknown>;
  ator: string;
  crcAtor?: string | null;
  justificativa?: string | null;
  registradoEm: string;
}

export interface FonteDiffLogPersistido {
  id: string;
  tipoFonte: string;
  versaoAnterior?: string | null;
  versaoNova?: string | null;
  hashAnterior: string;
  hashNovo: string;
  incluidos: string[];
  alterados: unknown[];
  encerrados: string[];
  decisoesImpactadasCount: number;
  registradoEm: string;
}

export interface StoreMotorTrivalenteData {
  version: number;
  updatedAt: string;
  layoutsErp: LayoutErpPersistido[];
  politicasRisco: PoliticaRiscoEmpresaPersistida[];
  evidencias: EvidenciaPersistida[];
  atributosValor: AtributoValorPersistido[];
  decisoesClassificacao: DecisaoClassificacaoPersistida[];
  decisoesCandidatos: DecisaoCandidatoPersistido[];
  decisoesHistorico: DecisaoHistoricoPersistido[];
  fontesDiffLog: FonteDiffLogPersistido[];
}

export interface SalvarLayoutErpInput {
  id?: string;
  empresaId: string;
  nomeLayout: string;
  sistemaOrigem: string;
  versaoLayout?: string;
  mapeamentoColunas: Record<string, string[]>;
  cabecalhoHash?: string;
  ativo?: boolean;
}

export interface PoliticaRiscoInput {
  permiteProvisoriaRegular?: boolean;
  exigeAprovacaoBeneficio?: boolean;
  makerCheckerEstrito?: boolean;
  responsavelTecnicoPadrao?: string;
  crcPadrao?: string;
}

export interface RegistrarEvidenciaEAtributoInput {
  empresaId: string;
  evidencia: {
    tipo: string;
    fonteDocumento: string;
    trechoLiteral: string;
    localizacao?: string | null;
    hashSha256?: string;
    emitidaEm?: string | null;
    validaAte?: string | null;
    estado?: EstadoEvidenciaPersistida;
    extraidaPor: string;
    aprovadaPor?: string | null;
  };
  atributo: {
    entidadeTipo: string;
    entidadeChave: string;
    atributo: string;
    valor: unknown;
    estado: ProveniencaAtributo;
    origem: string;
    validFrom?: string;
    validTo?: string | null;
    systemFrom?: string;
  };
}

export interface SalvarDecisaoBitemporalInput {
  empresaId: string;
  produtoChave: string;
  contexto: Record<string, unknown>;
  contextoHash: string;
  dataFato: string;
  status: StatusDecisaoTrivalente;
  statusTecnicoXml?: StatusConformidadeTecnicaXml | string | null;
  cst?: string | null;
  cClassTrib?: string | null;
  versoes?: Record<string, unknown>;
  reprocessamentoPendente?: boolean;
  motivoReprocessamento?: string | null;
  propostoPor?: string | null;
  aprovadoPor?: string | null;
  crcAprovador?: string | null;
  aprovadoEm?: string | null;
  justificativa?: string | null;
  acaoHistorico?: string;
  validFrom?: string;
  validTo?: string | null;
  systemFrom?: string;
  candidatos?: Array<{
    regraId: string;
    cClassTrib: string;
    cst: string;
    estado: 'ELEGIVEL' | 'POSSIVEL' | 'ELIMINADA';
    motivo: string;
    predicadosPendentes?: unknown[];
  }>;
}

export interface ResultadoDecisaoReplay {
  decisao: DecisaoClassificacaoPersistida;
  candidatos: DecisaoCandidatoPersistido[];
  historico: DecisaoHistoricoPersistido[];
}

export function resolveMotorTrivalenteStorePath(opts?: StorePathOptions): string {
  if (opts?.filePath && opts.filePath.trim()) {
    return path.resolve(opts.filePath.trim());
  }
  if (opts?.baseDir && opts.baseDir.trim()) {
    return path.join(path.resolve(opts.baseDir.trim()), 'motor-trivalente-store.json');
  }
  const envPath = process.env.MOTOR_TRIVALENTE_STORE_PATH?.trim();
  if (envPath) return path.resolve(envPath);
  const envDir = process.env.MOTOR_TRIVALENTE_STORE_DIR?.trim();
  if (envDir) return path.join(path.resolve(envDir), 'motor-trivalente-store.json');
  return path.join(process.cwd(), 'data', 'db', 'motor-trivalente-store.json');
}

function storeVazioMotorTrivalente(): StoreMotorTrivalenteData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    layoutsErp: [],
    politicasRisco: [],
    evidencias: [],
    atributosValor: [],
    decisoesClassificacao: [],
    decisoesCandidatos: [],
    decisoesHistorico: [],
    fontesDiffLog: [],
  };
}

export async function lerStoreMotorTrivalente(
  opts?: StorePathOptions
): Promise<StoreMotorTrivalenteData> {
  const target = resolveMotorTrivalenteStorePath(opts);
  const data = await lerJsonStoreSeguro<Partial<StoreMotorTrivalenteData>>(
    target,
    storeVazioMotorTrivalente
  );
  return {
    version: typeof data.version === 'number' ? data.version : 1,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
    layoutsErp: Array.isArray(data.layoutsErp) ? data.layoutsErp : [],
    politicasRisco: Array.isArray(data.politicasRisco) ? data.politicasRisco : [],
    evidencias: Array.isArray(data.evidencias) ? data.evidencias : [],
    atributosValor: Array.isArray(data.atributosValor) ? data.atributosValor : [],
    decisoesClassificacao: Array.isArray(data.decisoesClassificacao)
      ? data.decisoesClassificacao
      : [],
    decisoesCandidatos: Array.isArray(data.decisoesCandidatos) ? data.decisoesCandidatos : [],
    decisoesHistorico: Array.isArray(data.decisoesHistorico) ? data.decisoesHistorico : [],
    fontesDiffLog: Array.isArray(data.fontesDiffLog) ? data.fontesDiffLog : [],
  };
}

export async function salvarLayoutErp(
  input: SalvarLayoutErpInput,
  opts?: StorePathOptions
): Promise<LayoutErpPersistido> {
  const target = resolveMotorTrivalenteStorePath(opts);
  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreMotorTrivalente(opts);
    const agora = new Date().toISOString();
    const cabecalhoHash =
      input.cabecalhoHash && input.cabecalhoHash.trim()
        ? input.cabecalhoHash.trim()
        : createHash('sha256')
            .update(JSON.stringify(input.mapeamentoColunas || {}), 'utf8')
            .digest('hex');

    const idxExistente = input.id
      ? store.layoutsErp.findIndex((l) => l.id === input.id && l.empresaId === input.empresaId)
      : store.layoutsErp.findIndex(
          (l) =>
            l.empresaId === input.empresaId &&
            l.nomeLayout.toLowerCase() === input.nomeLayout.trim().toLowerCase() &&
            l.sistemaOrigem.toLowerCase() === input.sistemaOrigem.trim().toLowerCase()
        );

    const existente = idxExistente >= 0 ? store.layoutsErp[idxExistente] : undefined;
    const registro: LayoutErpPersistido = {
      id: existente?.id || input.id || randomUUID(),
      empresaId: input.empresaId.trim(),
      nomeLayout: input.nomeLayout.trim(),
      sistemaOrigem: input.sistemaOrigem.trim(),
      versaoLayout: (input.versaoLayout || existente?.versaoLayout || '1.0').trim(),
      mapeamentoColunas: input.mapeamentoColunas || {},
      cabecalhoHash,
      ativo: input.ativo ?? true,
      criadoEm: existente?.criadoEm || agora,
      atualizadoEm: agora,
    };

    const nextLayouts = [...store.layoutsErp];
    if (idxExistente >= 0) {
      nextLayouts[idxExistente] = registro;
    } else {
      nextLayouts.push(registro);
    }

    await escreverJsonStoreAtomico(target, {
      ...store,
      updatedAt: agora,
      layoutsErp: nextLayouts,
    });
    return registro;
  });
}

export async function listarLayoutsErp(
  empresaId: string,
  opts?: StorePathOptions
): Promise<LayoutErpPersistido[]> {
  const id = String(empresaId || '').trim();
  if (!id) return [];
  const store = await lerStoreMotorTrivalente(opts);
  return store.layoutsErp.filter((l) => l.empresaId === id);
}

export function politicaRiscoPadrao(empresaId: string): PoliticaRiscoEmpresaPersistida {
  return {
    id: `default-${empresaId}`,
    empresaId,
    permiteProvisoriaRegular: false,
    exigeAprovacaoBeneficio: true,
    makerCheckerEstrito: false,
    responsavelTecnicoPadrao: '',
    crcPadrao: '',
    atualizadoEm: '',
  };
}

export async function obterPoliticaRisco(
  empresaId: string,
  opts?: StorePathOptions
): Promise<PoliticaRiscoEmpresaPersistida> {
  const id = String(empresaId || '').trim();
  if (!id) return politicaRiscoPadrao('sem-empresa');
  const store = await lerStoreMotorTrivalente(opts);
  return store.politicasRisco.find((p) => p.empresaId === id) ?? politicaRiscoPadrao(id);
}

export async function salvarPoliticaRisco(
  empresaId: string,
  politica: PoliticaRiscoInput,
  opts?: StorePathOptions
): Promise<PoliticaRiscoEmpresaPersistida> {
  const id = String(empresaId || '').trim();
  if (!id) {
    throw new Error('empresaId é obrigatório para salvar política de risco v4.');
  }
  const target = resolveMotorTrivalenteStorePath(opts);

  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreMotorTrivalente(opts);
    const agora = new Date().toISOString();
    const idx = store.politicasRisco.findIndex((p) => p.empresaId === id);
    const existente = idx >= 0 ? store.politicasRisco[idx] : undefined;

    const registro: PoliticaRiscoEmpresaPersistida = {
      id: existente && !existente.id.startsWith('default-') ? existente.id : randomUUID(),
      empresaId: id,
      permiteProvisoriaRegular: Boolean(
        politica.permiteProvisoriaRegular ?? existente?.permiteProvisoriaRegular ?? false
      ),
      exigeAprovacaoBeneficio: Boolean(
        politica.exigeAprovacaoBeneficio ?? existente?.exigeAprovacaoBeneficio ?? true
      ),
      makerCheckerEstrito: Boolean(
        politica.makerCheckerEstrito ?? existente?.makerCheckerEstrito ?? false
      ),
      responsavelTecnicoPadrao: String(
        politica.responsavelTecnicoPadrao ?? existente?.responsavelTecnicoPadrao ?? ''
      ).trim(),
      crcPadrao: String(politica.crcPadrao ?? existente?.crcPadrao ?? '').trim(),
      atualizadoEm: agora,
    };

    const nextPoliticas = [...store.politicasRisco];
    if (idx >= 0) {
      nextPoliticas[idx] = registro;
    } else {
      nextPoliticas.push(registro);
    }

    await escreverJsonStoreAtomico(target, {
      ...store,
      updatedAt: agora,
      politicasRisco: nextPoliticas,
    });
    return registro;
  });
}

export async function registrarEvidenciaEAtributo(
  input: RegistrarEvidenciaEAtributoInput,
  opts?: StorePathOptions
): Promise<{ evidencia: EvidenciaPersistida; atributo: AtributoValorPersistido }> {
  const target = resolveMotorTrivalenteStorePath(opts);
  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreMotorTrivalente(opts);
    const agora = input.atributo.systemFrom || new Date().toISOString();
    const evId = randomUUID();
    const hashSha256 =
      input.evidencia.hashSha256 && input.evidencia.hashSha256.trim()
        ? input.evidencia.hashSha256.trim()
        : createHash('sha256')
            .update(`${input.evidencia.fonteDocumento}|${input.evidencia.trechoLiteral}`, 'utf8')
            .digest('hex');

    const evidencia: EvidenciaPersistida = {
      id: evId,
      empresaId: input.empresaId.trim(),
      tipo: input.evidencia.tipo.trim(),
      fonteDocumento: input.evidencia.fonteDocumento.trim(),
      trechoLiteral: input.evidencia.trechoLiteral,
      localizacao: input.evidencia.localizacao ?? null,
      hashSha256,
      emitidaEm: input.evidencia.emitidaEm ?? null,
      validaAte: input.evidencia.validaAte ?? null,
      estado: input.evidencia.estado ?? 'VALIDA',
      extraidaPor: input.evidencia.extraidaPor.trim(),
      aprovadaPor: input.evidencia.aprovadaPor ?? null,
      registradaEm: agora,
    };

    // Encerra versão anterior ativa do mesmo atributo sem destruir histórico
    const nextAtributos = store.atributosValor.map((attr) => {
      if (
        attr.empresaId === input.empresaId.trim() &&
        attr.entidadeTipo === input.atributo.entidadeTipo.trim() &&
        attr.entidadeChave === input.atributo.entidadeChave.trim() &&
        attr.atributo === input.atributo.atributo.trim() &&
        attr.systemTo === null
      ) {
        return { ...attr, systemTo: agora };
      }
      return attr;
    });

    const atributo: AtributoValorPersistido = {
      id: randomUUID(),
      empresaId: input.empresaId.trim(),
      entidadeTipo: input.atributo.entidadeTipo.trim(),
      entidadeChave: input.atributo.entidadeChave.trim(),
      atributo: input.atributo.atributo.trim(),
      valor: input.atributo.valor,
      estado: input.atributo.estado,
      origem: input.atributo.origem.trim(),
      evidenciaId: evId,
      validFrom: input.atributo.validFrom || agora.slice(0, 10),
      validTo: input.atributo.validTo ?? null,
      systemFrom: agora,
      systemTo: null,
    };

    nextAtributos.push(atributo);

    await escreverJsonStoreAtomico(target, {
      ...store,
      updatedAt: agora,
      evidencias: [...store.evidencias, evidencia],
      atributosValor: nextAtributos,
    });

    return { evidencia, atributo };
  });
}

export async function salvarDecisaoBitemporal(
  input: SalvarDecisaoBitemporalInput,
  opts?: StorePathOptions
): Promise<ResultadoDecisaoReplay & { versaoSubstituidaId?: string }> {
  const target = resolveMotorTrivalenteStorePath(opts);
  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreMotorTrivalente(opts);
    const agora = input.systemFrom || new Date().toISOString();
    const empresaId = input.empresaId.trim();
    const produtoChave = input.produtoChave.trim();
    const contextoHash = input.contextoHash.trim();

    let anteriorAtiva: DecisaoClassificacaoPersistida | null = null;
    const nextDecisoes = store.decisoesClassificacao.map((dec) => {
      if (
        dec.empresaId === empresaId &&
        dec.produtoChave === produtoChave &&
        dec.contextoHash === contextoHash &&
        dec.systemTo === null
      ) {
        anteriorAtiva = dec;
        return { ...dec, systemTo: agora };
      }
      return dec;
    });

    const novaDecisaoId = randomUUID();
    const novaDecisao: DecisaoClassificacaoPersistida = {
      id: novaDecisaoId,
      empresaId,
      produtoChave,
      contexto: input.contexto || {},
      contextoHash,
      dataFato: input.dataFato.trim(),
      status: input.status,
      statusTecnicoXml: input.statusTecnicoXml ?? null,
      cst: input.cst ?? null,
      cClassTrib: input.cClassTrib ?? null,
      versoes: input.versoes || {},
      reprocessamentoPendente: Boolean(input.reprocessamentoPendente ?? false),
      motivoReprocessamento: input.motivoReprocessamento ?? null,
      propostoPor: input.propostoPor ?? 'MOTOR_TRIVALENTE_V4',
      aprovadoPor: input.aprovadoPor ?? null,
      crcAprovador: input.crcAprovador ?? null,
      aprovadoEm: input.aprovadoPor ? input.aprovadoEm || agora : input.aprovadoEm ?? null,
      validFrom: input.validFrom || input.dataFato.trim(),
      validTo: input.validTo ?? null,
      systemFrom: agora,
      systemTo: null,
    };

    nextDecisoes.push(novaDecisao);

    const novosCandidatos: DecisaoCandidatoPersistido[] = (input.candidatos || []).map((c) => ({
      id: randomUUID(),
      decisaoId: novaDecisaoId,
      regraId: c.regraId,
      cClassTrib: c.cClassTrib,
      cst: c.cst,
      estado: c.estado,
      motivo: c.motivo,
      predicadosPendentes: Array.isArray(c.predicadosPendentes) ? c.predicadosPendentes : [],
    }));

    // Append-only obrigatório: nunca remove nem edita decisoesHistorico existentes
    const historicoEntry: DecisaoHistoricoPersistido = {
      id: randomUUID(),
      decisaoId: novaDecisaoId,
      acao:
        input.acaoHistorico ||
        (anteriorAtiva ? 'REPROCESSAMENTO_BITEMPORAL' : input.aprovadoPor ? 'DECISAO_APROVADA' : 'DECISAO_REGISTRADA'),
      snapshotAnterior: anteriorAtiva ? { ...(anteriorAtiva as Record<string, unknown>) } : null,
      snapshotNovo: { ...(novaDecisao as unknown as Record<string, unknown>) },
      ator: String(input.aprovadoPor || input.propostoPor || 'SISTEMA_V4').trim(),
      crcAtor: input.crcAprovador ?? null,
      justificativa: input.justificativa ?? null,
      registradoEm: agora,
    };

    const nextHistorico = [...store.decisoesHistorico, historicoEntry];
    const nextCandidatos = [...store.decisoesCandidatos, ...novosCandidatos];

    await escreverJsonStoreAtomico(target, {
      ...store,
      updatedAt: agora,
      decisoesClassificacao: nextDecisoes,
      decisoesCandidatos: nextCandidatos,
      decisoesHistorico: nextHistorico,
    });

    const idsRelacionados = new Set<string>([novaDecisaoId]);
    if (anteriorAtiva) idsRelacionados.add((anteriorAtiva as DecisaoClassificacaoPersistida).id);

    return {
      decisao: novaDecisao,
      candidatos: novosCandidatos,
      historico: nextHistorico.filter((h) => idsRelacionados.has(h.decisaoId)),
      versaoSubstituidaId: anteriorAtiva ? (anteriorAtiva as DecisaoClassificacaoPersistida).id : undefined,
    };
  });
}

export async function consultarDecisaoVigentePorContextoHash(
  empresaId: string,
  contextoHash: string,
  dataConhecimento?: string,
  opts?: StorePathOptions
): Promise<ResultadoDecisaoReplay | null> {
  const emp = String(empresaId || '').trim();
  const hash = String(contextoHash || '').trim();
  if (!emp || !hash) return null;

  const store = await lerStoreMotorTrivalente(opts);
  const correspondentes = store.decisoesClassificacao.filter(
    (d) => d.empresaId === emp && d.contextoHash === hash
  );
  if (correspondentes.length === 0) return null;

  let alvo: DecisaoClassificacaoPersistida | undefined;
  if (!dataConhecimento) {
    alvo = correspondentes.find((d) => d.systemTo === null) ?? correspondentes[correspondentes.length - 1];
  } else {
    const tRef = Date.parse(dataConhecimento);
    alvo = correspondentes
      .filter((d) => {
        const fromMs = Date.parse(d.systemFrom);
        const toMs = d.systemTo ? Date.parse(d.systemTo) : Number.POSITIVE_INFINITY;
        return Number.isFinite(tRef) && fromMs <= tRef && tRef < toMs;
      })
      .sort((a, b) => Date.parse(b.systemFrom) - Date.parse(a.systemFrom))[0];
  }

  if (!alvo) return null;

  const idsCadeia = new Set(correspondentes.map((c) => c.id));
  const candidatos = store.decisoesCandidatos.filter((c) => c.decisaoId === alvo!.id);
  const historico = store.decisoesHistorico.filter(
    (h) => h.decisaoId === alvo!.id || idsCadeia.has(h.decisaoId)
  );

  return {
    decisao: alvo,
    candidatos,
    historico,
  };
}

export async function listarDecisoesPorEmpresa(
  empresaId: string,
  opts?: StorePathOptions
): Promise<DecisaoClassificacaoPersistida[]> {
  const emp = String(empresaId || '').trim();
  if (!emp) return [];
  const store = await lerStoreMotorTrivalente(opts);
  return store.decisoesClassificacao.filter((d) => d.empresaId === emp);
}

export async function registrarDiffFonteEMarcarReplay(
  diff: ResultadoDiffFonte,
  opts?: StorePathOptions
): Promise<{
  diffLog: FonteDiffLogPersistido;
  decisoesMarcadas: DecisaoClassificacaoPersistida[];
}> {
  const target = resolveMotorTrivalenteStorePath(opts);
  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreMotorTrivalente(opts);
    const agora = new Date().toISOString();

    const decisoesParaAvaliar = store.decisoesClassificacao
      .filter((d) => d.systemTo === null)
      .map((d) => ({
        id: d.id,
        empresaId: d.empresaId,
        produtoChave: d.produtoChave,
        ncm: typeof d.contexto?.ncm === 'string' ? d.contexto.ncm : null,
        cst: d.cst ?? null,
        cClassTrib: d.cClassTrib ?? null,
        status: d.status,
        systemTo: d.systemTo ?? null,
        contexto: d.contexto,
        candidatos: store.decisoesCandidatos
          .filter((c) => c.decisaoId === d.id)
          .map((c) => ({
            regraId: c.regraId,
            cClassTrib: c.cClassTrib,
            cst: c.cst,
            estado: c.estado,
          })),
      }));

    const impacto = identificarDecisoesImpactadasPorDiff(decisoesParaAvaliar, diff);
    const mapaImpacto = new Map(impacto.decisoesImpactadas.map((i) => [i.decisaoId, i]));

    const decisoesMarcadas: DecisaoClassificacaoPersistida[] = [];
    const novosEventosHistorico: DecisaoHistoricoPersistido[] = [];

    const nextDecisoes = store.decisoesClassificacao.map((dec) => {
      const imp = mapaImpacto.get(dec.id);
      if (!imp) return dec;
      const atualizada: DecisaoClassificacaoPersistida = {
        ...dec,
        reprocessamentoPendente: true,
        motivoReprocessamento: imp.motivo,
      };
      decisoesMarcadas.push(atualizada);
      novosEventosHistorico.push({
        id: randomUUID(),
        decisaoId: dec.id,
        acao: 'REPROCESSAMENTO_MARCADO',
        snapshotAnterior: {
          reprocessamentoPendente: dec.reprocessamentoPendente,
          motivoReprocessamento: dec.motivoReprocessamento ?? null,
        },
        snapshotNovo: {
          reprocessamentoPendente: true,
          motivoReprocessamento: imp.motivo,
          tipoFonteDiff: diff.tipoFonte,
          hashNovo: diff.hashNovo,
        },
        ator: 'MOTOR_DIFF_FONTES_V4',
        crcAtor: null,
        justificativa: imp.motivo,
        registradoEm: agora,
      });
      return atualizada;
    });

    const diffLog: FonteDiffLogPersistido = {
      id: randomUUID(),
      tipoFonte: diff.tipoFonte,
      versaoAnterior: diff.versaoAnterior ?? null,
      versaoNova: diff.versaoNova ?? null,
      hashAnterior: diff.hashAnterior,
      hashNovo: diff.hashNovo,
      incluidos: diff.incluidos,
      alterados: diff.alterados,
      encerrados: diff.encerrados,
      decisoesImpactadasCount: decisoesMarcadas.length,
      registradoEm: agora,
    };

    await escreverJsonStoreAtomico(target, {
      ...store,
      updatedAt: agora,
      decisoesClassificacao: nextDecisoes,
      decisoesHistorico: [...store.decisoesHistorico, ...novosEventosHistorico],
      fontesDiffLog: [...store.fontesDiffLog, diffLog],
    });

    return {
      diffLog,
      decisoesMarcadas,
    };
  });
}

export interface ResumoGovernancaMotorV4 {
  empresaId: string | null;
  politicaRisco: PoliticaRiscoEmpresaPersistida | null;
  ultimoDiff: FonteDiffLogPersistido | null;
  diffsRecentes: FonteDiffLogPersistido[];
  decisoesAtivasCount: number;
  pendentesReplayCount: number;
  evidenciasCount: number;
  layoutsCount: number;
  kpis: ResultadoKpisAuditoriaV4;
}

export async function obterResumoGovernancaMotorV4(
  empresaId?: string,
  opts?: StorePathOptions
): Promise<ResumoGovernancaMotorV4> {
  const emp = empresaId && empresaId.trim() ? empresaId.trim() : null;
  const store = await lerStoreMotorTrivalente(opts);

  const decisoesEscopo = emp
    ? store.decisoesClassificacao.filter((d) => d.empresaId === emp && d.systemTo === null)
    : store.decisoesClassificacao.filter((d) => d.systemTo === null);

  const historicoReversoes = store.decisoesHistorico
    .filter((h) => {
      const ant = h.snapshotAnterior as { status?: StatusDecisaoTrivalente } | null;
      const nov = h.snapshotNovo as { status?: StatusDecisaoTrivalente } | null;
      return Boolean(ant?.status && nov?.status && ant.status !== nov.status);
    })
    .map((h) => ({
      decisaoId: h.decisaoId,
      statusAnterior: (h.snapshotAnterior as { status: StatusDecisaoTrivalente }).status,
      statusNovo: (h.snapshotNovo as { status: StatusDecisaoTrivalente }).status,
    }));

  const kpis = calcularKpisAuditoriaV4({
    decisoes: decisoesEscopo.map((d) => ({
      id: d.id,
      status: d.status,
      fundamentoCompleto: Boolean(d.cClassTrib && d.cst),
      nivelCobertura:
        (d.contexto?.nivelCobertura as 'CERTIFICADA' | 'PARCIAL' | 'SEM_COBERTURA' | undefined) ??
        undefined,
      systemTo: d.systemTo ?? null,
    })),
    historicoReversoes,
  });

  const diffsOrdenados = [...store.fontesDiffLog].sort(
    (a, b) => Date.parse(b.registradoEm) - Date.parse(a.registradoEm)
  );

  return {
    empresaId: emp,
    politicaRisco: emp ? await obterPoliticaRisco(emp, opts) : null,
    ultimoDiff: diffsOrdenados[0] ?? null,
    diffsRecentes: diffsOrdenados.slice(0, 10),
    decisoesAtivasCount: decisoesEscopo.length,
    pendentesReplayCount: decisoesEscopo.filter((d) => d.reprocessamentoPendente).length,
    evidenciasCount: emp
      ? store.evidencias.filter((e) => e.empresaId === emp).length
      : store.evidencias.length,
    layoutsCount: emp
      ? store.layoutsErp.filter((l) => l.empresaId === emp).length
      : store.layoutsErp.length,
    kpis,
  };
}
