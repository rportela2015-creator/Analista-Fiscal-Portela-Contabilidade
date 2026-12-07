/**
 * Store Atômico Server-Side para o Catálogo Unificado de Saneamento por Empresa (Etapa M1).
 * Garante imutabilidade de `ncmEscrituradoEntrada` (EFD C100/C170) e respeito estrito a DEP-6.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DecisaoSaneamentoInputSchema,
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoInput,
  type DecisaoSaneamentoProduto,
} from '../types/persistencia-fiscal';
import {
  escreverJsonStoreAtomico,
  lerJsonStoreSeguro,
  serializarEscritaArquivo,
  StoreCorrompidoError,
  type StorePathOptions,
} from './cenario-fiscal-server';

export { StoreCorrompidoError };

function normalizarCodigoNatural(cod?: string | null): string {
  const norm = String(cod ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, '');
  if (!norm || norm === 'SCOD' || norm === 'SEMCOD' || norm === '0') {
    return '';
  }
  return norm;
}

export interface StoreCatalogoSaneamentoData {
  version: number;
  updatedAt: string;
  decisoes: DecisaoSaneamentoProduto[];
}

export interface ResultadoUpsertDecisaoSaneamento {
  decisao: DecisaoSaneamentoProduto;
  criado: boolean;
  ncmEscrituradoPreservado: boolean;
}

export function resolveCatalogoSaneamentoStorePath(opts?: StorePathOptions): string {
  if (opts?.filePath && opts.filePath.trim()) {
    return path.resolve(opts.filePath.trim());
  }
  if (opts?.baseDir && opts.baseDir.trim()) {
    return path.join(path.resolve(opts.baseDir.trim()), 'saneamento-catalogo-store.json');
  }
  const envPath = process.env.SANEAMENTO_CATALOGO_STORE_PATH?.trim();
  if (envPath) return path.resolve(envPath);
  const envDir = process.env.SANEAMENTO_CATALOGO_STORE_DIR?.trim();
  if (envDir) return path.join(path.resolve(envDir), 'saneamento-catalogo-store.json');
  return path.join(process.cwd(), 'data', 'db', 'saneamento-catalogo-store.json');
}

function storeVazioCatalogo(): StoreCatalogoSaneamentoData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    decisoes: [],
  };
}

export async function lerStoreCatalogoSaneamento(
  opts?: StorePathOptions
): Promise<StoreCatalogoSaneamentoData> {
  const target = resolveCatalogoSaneamentoStorePath(opts);
  const data = await lerJsonStoreSeguro<Partial<StoreCatalogoSaneamentoData>>(
    target,
    storeVazioCatalogo
  );
  return {
    version: typeof data.version === 'number' ? data.version : 1,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
    decisoes: Array.isArray(data.decisoes) ? data.decisoes : [],
  };
}

export async function listarDecisoesSaneamentoPorEmpresa(
  empresaId: string,
  opts?: StorePathOptions
): Promise<DecisaoSaneamentoProduto[]> {
  const id = String(empresaId || '').trim();
  if (!id) return [];
  const store = await lerStoreCatalogoSaneamento(opts);
  return store.decisoes.filter((d) => d.empresaId === id);
}

export async function obterDecisaoSaneamento(
  empresaId: string,
  chaveProduto: string,
  opts?: StorePathOptions
): Promise<DecisaoSaneamentoProduto | null> {
  const id = String(empresaId || '').trim();
  const chave = String(chaveProduto || '').trim();
  if (!id || !chave) return null;
  const store = await lerStoreCatalogoSaneamento(opts);
  return store.decisoes.find((d) => d.empresaId === id && d.chaveProduto === chave) ?? null;
}

export async function upsertDecisaoSaneamento(
  rawInput: DecisaoSaneamentoInput,
  opts?: StorePathOptions
): Promise<ResultadoUpsertDecisaoSaneamento> {
  const rawObj = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<
    string,
    unknown
  >;
  const entradaNormalizada: DecisaoSaneamentoInput =
    !rawObj.codigoProduto && typeof rawObj.codigoItem === 'string' && rawObj.codigoItem.trim()
      ? ({ ...rawInput, codigoProduto: rawObj.codigoItem.trim() } as DecisaoSaneamentoInput)
      : rawInput;

  const parsed = DecisaoSaneamentoInputSchema.parse(entradaNormalizada);
  const target = resolveCatalogoSaneamentoStorePath(opts);

  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreCatalogoSaneamento(opts);
    const chaveCalculada =
      parsed.chaveProduto && parsed.chaveProduto.length > 0
        ? parsed.chaveProduto
        : gerarChaveProdutoSaneamento({
            codigoProduto: parsed.codigoProduto,
            ncmOriginal: parsed.ncmEscrituradoEntrada || parsed.ncmSaneadoSaida,
            descricao: parsed.descricao,
          });
    const codNatural = normalizarCodigoNatural(parsed.codigoProduto);

    let idxExistente = parsed.id
      ? store.decisoes.findIndex(
          (d) => d.empresaId === parsed.empresaId && d.id === parsed.id
        )
      : -1;
    if (idxExistente < 0) {
      idxExistente = store.decisoes.findIndex(
        (d) => d.empresaId === parsed.empresaId && d.chaveProduto === chaveCalculada
      );
    }
    if (idxExistente < 0 && codNatural) {
      idxExistente = store.decisoes.findIndex(
        (d) =>
          d.empresaId === parsed.empresaId &&
          normalizarCodigoNatural(d.codigoProduto) === codNatural
      );
    }
    const existente = idxExistente >= 0 ? store.decisoes[idxExistente] : undefined;
    const chaveProduto = existente?.chaveProduto || chaveCalculada;

    // Imutabilidade estrita EFD C100/C170: uma vez gravado ncmEscrituradoEntrada, nunca sobrescrever
    const ncmEscrituradoExistente = String(existente?.ncmEscrituradoEntrada || '').replace(/\D/g, '');
    const ncmEscrituradoPreservado = Boolean(
      ncmEscrituradoExistente.length === 8 &&
        parsed.ncmEscrituradoEntrada !== ncmEscrituradoExistente
    );
    const ncmEscrituradoFinal =
      ncmEscrituradoExistente.length === 8
        ? ncmEscrituradoExistente
        : parsed.ncmEscrituradoEntrada;

    const fornecido = (campo: string): boolean =>
      Object.hasOwn(rawObj, campo) && rawObj[campo] !== undefined;

    const agora = new Date().toISOString();
    const registro: DecisaoSaneamentoProduto = {
      id: existente?.id || parsed.id || randomUUID(),
      empresaId: parsed.empresaId,
      chaveProduto,
      codigoProduto:
        fornecido('codigoProduto') || !existente ? parsed.codigoProduto : existente.codigoProduto,
      descricao: parsed.descricao,
      sentidoOrigem: parsed.sentidoOrigem,
      ncmEscrituradoEntrada: ncmEscrituradoFinal,
      ncmSaneadoSaida: parsed.ncmSaneadoSaida,
      cestSelecionado:
        fornecido('cestSelecionado') || !existente
          ? parsed.cestSelecionado
          : existente.cestSelecionado,
      cfopSaidaSelecionado:
        fornecido('cfopSaidaSelecionado') || !existente
          ? parsed.cfopSaidaSelecionado
          : existente.cfopSaidaSelecionado,
      cstCsosnSaidaSelecionado:
        fornecido('cstCsosnSaidaSelecionado') || !existente
          ? parsed.cstCsosnSaidaSelecionado
          : existente.cstCsosnSaidaSelecionado,
      cBenefSelecionado:
        fornecido('cBenefSelecionado') || !existente
          ? parsed.cBenefSelecionado
          : existente.cBenefSelecionado,
      cstIpiSelecionado:
        fornecido('cstIpiSelecionado') || !existente
          ? parsed.cstIpiSelecionado
          : (existente.cstIpiSelecionado ?? ''),
      cstPisCofinsSelecionado:
        fornecido('cstPisCofinsSelecionado') || !existente
          ? parsed.cstPisCofinsSelecionado
          : (existente.cstPisCofinsSelecionado ?? ''),
      cstIbsCbsSelecionado:
        fornecido('cstIbsCbsSelecionado') || !existente
          ? parsed.cstIbsCbsSelecionado
          : existente.cstIbsCbsSelecionado,
      cClassTribSelecionado:
        fornecido('cClassTribSelecionado') || !existente
          ? parsed.cClassTribSelecionado
          : existente.cClassTribSelecionado,
      origemDecisao: parsed.origemDecisao,
      justificativaLegal:
        fornecido('justificativaLegal') || !existente
          ? parsed.justificativaLegal
          : existente.justificativaLegal,
      confirmadoEm: parsed.confirmadoEm || agora,
    };

    const nextDecisoes = [...store.decisoes];
    if (idxExistente >= 0) {
      nextDecisoes[idxExistente] = registro;
    } else {
      nextDecisoes.push(registro);
    }

    await escreverJsonStoreAtomico(target, {
      version: store.version || 1,
      updatedAt: agora,
      decisoes: nextDecisoes,
    });

    return {
      decisao: registro,
      criado: idxExistente < 0,
      ncmEscrituradoPreservado,
    };
  });
}

export async function removerDecisaoSaneamento(
  empresaId: string,
  chaveProduto: string,
  opts?: StorePathOptions
): Promise<boolean> {
  const id = String(empresaId || '').trim();
  const chave = String(chaveProduto || '').trim();
  if (!id || !chave) return false;
  const target = resolveCatalogoSaneamentoStorePath(opts);

  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreCatalogoSaneamento(opts);
    const nextDecisoes = store.decisoes.filter(
      (d) => !(d.empresaId === id && d.chaveProduto === chave)
    );
    if (nextDecisoes.length === store.decisoes.length) {
      return false;
    }

    await escreverJsonStoreAtomico(target, {
      version: store.version || 1,
      updatedAt: new Date().toISOString(),
      decisoes: nextDecisoes,
    });
    return true;
  });
}
