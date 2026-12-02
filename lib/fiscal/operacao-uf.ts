/**
 * Reconciliação pura e isomórfica entre Operação Fiscal (`interna`, `interestadual`,
 * `importacao`, `exportacao`) e as UFs de origem/destino na Aba 2 (Classificar).
 */

export type TipoOperacaoFiscal = 'interna' | 'interestadual' | 'importacao' | 'exportacao';

export interface EstadoOperacaoUf {
  operacao: TipoOperacaoFiscal;
  ufOrigem: string;
  ufDestino: string;
  ultimaUfDestInterestadual?: string;
}

export interface EntradaNormalizacaoOperacaoUf {
  operacao?: TipoOperacaoFiscal;
  ufOrigem?: string;
  ufEmitente?: string;
  ufDestino?: string;
  ufDestinatario?: string;
  ultimaUfDestInterestadual?: string;
}

export interface EstadoOperacaoUfNormalizado extends EstadoOperacaoUf {
  ufEmitente: string;
  ufDestinatario: string;
}

export type AlteracaoOperacaoUf =
  | { tipo: 'operacao'; operacao: TipoOperacaoFiscal }
  | { tipo: 'ufOrigem'; ufOrigem: string }
  | { tipo: 'ufDestino'; ufDestino: string }
  | { tipo: 'syncEmpresa'; ufEmpresa: string }
  | { tipo: 'normalizar'; priorizar?: 'operacao' | 'ufs' };

function normalizarUfParcial(valor: string): string {
  return String(valor || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2);
}

function sugerirUfDestinoDiferente(ufOrigem: string, ultimaInter?: string): string {
  const ultima = normalizarUfParcial(ultimaInter || '');
  if (ultima.length === 2 && ultima !== ufOrigem) {
    return ultima;
  }
  return ufOrigem === 'PR' ? 'SP' : 'PR';
}

/**
 * Normaliza um estado inicial potencialmente contraditório (ex.: UF Emitente PR + Operação interna + UF Destinatário SP),
 * sincronizando `ufDestino = ufOrigem` (ou promovendo `operacao = 'interestadual'` se `priorizar === 'ufs'`).
 */
export function normalizarEstadoInicialOperacaoUf(
  entrada: EntradaNormalizacaoOperacaoUf,
  opts: { priorizar?: 'operacao' | 'ufs' } = {}
): EstadoOperacaoUfNormalizado {
  const operacaoInicial: TipoOperacaoFiscal = entrada.operacao || 'interna';
  const ufOrig =
    normalizarUfParcial(entrada.ufOrigem || entrada.ufEmitente || '') || 'PR';
  const ufDestBruta = normalizarUfParcial(
    entrada.ufDestino || entrada.ufDestinatario || ''
  );
  let ufDest = ufDestBruta || ufOrig;
  let ultimaInter = normalizarUfParcial(entrada.ultimaUfDestInterestadual || '');
  if (!ultimaInter && ufDest.length === 2 && ufDest !== ufOrig) {
    ultimaInter = ufDest;
  }

  let operacaoFinal: TipoOperacaoFiscal = operacaoInicial;
  if (operacaoInicial === 'interna' && ufOrig.length === 2 && ufDest.length === 2 && ufOrig !== ufDest) {
    if (opts.priorizar === 'ufs') {
      operacaoFinal = 'interestadual';
      ultimaInter = ufDest;
    } else {
      ultimaInter = ufDest;
      ufDest = ufOrig;
    }
  } else if (operacaoInicial === 'interestadual' && ufOrig.length === 2 && ufDest === ufOrig) {
    if (opts.priorizar === 'ufs') {
      operacaoFinal = 'interna';
    } else {
      ufDest = sugerirUfDestinoDiferente(ufOrig, ultimaInter);
      ultimaInter = ufDest;
    }
  }

  return {
    operacao: operacaoFinal,
    ufOrigem: ufOrig,
    ufDestino: ufDest,
    ufEmitente: ufOrig,
    ufDestinatario: ufDest,
    ...(ultimaInter ? { ultimaUfDestInterestadual: ultimaInter } : {}),
  };
}

export function reconciliarOperacaoEUfs(
  atual: EstadoOperacaoUf,
  alteracao: AlteracaoOperacaoUf
): EstadoOperacaoUf {
  if (alteracao.tipo === 'normalizar') {
    const norm = normalizarEstadoInicialOperacaoUf(atual, {
      priorizar: alteracao.priorizar,
    });
    return {
      operacao: norm.operacao,
      ufOrigem: norm.ufOrigem,
      ufDestino: norm.ufDestino,
      ...(norm.ultimaUfDestInterestadual
        ? { ultimaUfDestInterestadual: norm.ultimaUfDestInterestadual }
        : {}),
    };
  }

  const origemAtual = normalizarUfParcial(atual.ufOrigem);
  const destinoAtual = normalizarUfParcial(atual.ufDestino);
  let ultimaInter = normalizarUfParcial(atual.ultimaUfDestInterestadual || '');
  if (!ultimaInter && destinoAtual.length === 2 && destinoAtual !== origemAtual) {
    ultimaInter = destinoAtual;
  }

  if (alteracao.tipo === 'operacao') {
    const novaOp = alteracao.operacao;
    if (novaOp === 'interna') {
      const novaUltima =
        destinoAtual.length === 2 && destinoAtual !== origemAtual ? destinoAtual : ultimaInter;
      return {
        operacao: 'interna',
        ufOrigem: origemAtual,
        ufDestino: origemAtual.length === 2 ? origemAtual : destinoAtual,
        ultimaUfDestInterestadual: novaUltima || undefined,
      };
    }

    if (novaOp === 'interestadual') {
      const novoDestino =
        origemAtual.length === 2 && (destinoAtual === origemAtual || destinoAtual.length !== 2)
          ? sugerirUfDestinoDiferente(origemAtual, ultimaInter)
          : destinoAtual;
      return {
        operacao: 'interestadual',
        ufOrigem: origemAtual,
        ufDestino: novoDestino,
        ultimaUfDestInterestadual:
          novoDestino.length === 2 && novoDestino !== origemAtual ? novoDestino : ultimaInter || undefined,
      };
    }

    return {
      operacao: novaOp,
      ufOrigem: origemAtual,
      ufDestino: destinoAtual,
      ultimaUfDestInterestadual: ultimaInter || undefined,
    };
  }

  if (alteracao.tipo === 'ufOrigem') {
    const novaOrigem = normalizarUfParcial(alteracao.ufOrigem);
    let novoDestino = destinoAtual;
    let novaOp = atual.operacao;

    if (novaOrigem.length === 2) {
      if (atual.operacao === 'interna') {
        novoDestino = novaOrigem;
      } else if (atual.operacao === 'interestadual' && destinoAtual === novaOrigem) {
        novaOp = 'interna';
      }
    }

    return {
      operacao: novaOp,
      ufOrigem: novaOrigem,
      ufDestino: novoDestino,
      ultimaUfDestInterestadual: ultimaInter || undefined,
    };
  }

  if (alteracao.tipo === 'ufDestino') {
    const novoDestino = normalizarUfParcial(alteracao.ufDestino);
    let novaOp = atual.operacao;
    let novaUltima = ultimaInter;

    if (novoDestino.length === 2 && origemAtual.length === 2) {
      if (novoDestino !== origemAtual) {
        novaUltima = novoDestino;
        if (atual.operacao === 'interna') {
          novaOp = 'interestadual';
        }
      } else if (atual.operacao === 'interestadual') {
        novaOp = 'interna';
      }
    }

    return {
      operacao: novaOp,
      ufOrigem: origemAtual,
      ufDestino: novoDestino,
      ultimaUfDestInterestadual: novaUltima || undefined,
    };
  }

  // syncEmpresa
  const ufEmpresa = normalizarUfParcial(alteracao.ufEmpresa);
  if (ufEmpresa.length !== 2) {
    return {
      operacao: atual.operacao,
      ufOrigem: origemAtual,
      ufDestino: destinoAtual,
      ultimaUfDestInterestadual: ultimaInter || undefined,
    };
  }

  let novoDestino = destinoAtual;
  if (atual.operacao === 'interna') {
    novoDestino = ufEmpresa;
  } else if (atual.operacao === 'interestadual' && destinoAtual === ufEmpresa) {
    novoDestino = sugerirUfDestinoDiferente(ufEmpresa, ultimaInter);
  }

  return {
    operacao: atual.operacao,
    ufOrigem: ufEmpresa,
    ufDestino: novoDestino,
    ultimaUfDestInterestadual:
      novoDestino.length === 2 && novoDestino !== ufEmpresa ? novoDestino : ultimaInter || undefined,
  };
}
