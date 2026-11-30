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

export type AlteracaoOperacaoUf =
  | { tipo: 'operacao'; operacao: TipoOperacaoFiscal }
  | { tipo: 'ufOrigem'; ufOrigem: string }
  | { tipo: 'ufDestino'; ufDestino: string }
  | { tipo: 'syncEmpresa'; ufEmpresa: string };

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

export function reconciliarOperacaoEUfs(
  atual: EstadoOperacaoUf,
  alteracao: AlteracaoOperacaoUf
): EstadoOperacaoUf {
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
