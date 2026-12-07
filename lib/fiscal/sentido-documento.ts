/**
 * Detector de Sentido do Documento XML (Entrada de Terceiro vs. Saída Própria)
 * e Projetor de Parametrização de Saída para ERP.
 *
 * 100% isomórfico (zero dependências de node:* ou camadas de UI/rotas).
 */

import { verificarExclusaoStPr } from '../engine/matriz-icms-pr';
import { consultarMvaStPr } from '../engine/tabelas-pr';
import { resolverTributacaoSaida } from './matriz-tributaria-saida';

export type SentidoDocumentoFiscal = 'SAIDA_PROPRIA' | 'ENTRADA_TERCEIRO';

export interface EntradaSentidoDocumento {
  cnpjEmitente?: string | null;
  cnpjDestinatario?: string | null;
  cnpjEmpresaAtiva?: string | null;
  /** Código <ide><tpNF>: '0' = Entrada, '1' = Saída (NT/MOC NF-e). */
  tpNF?: '0' | '1' | string | null;
  /** Alias extraído por `extrairDadosXmlNfe().identificacao.tipoOperacao`. */
  tipoOperacao?: '0' | '1' | string | null;
}

export interface ResultadoSentidoDocumento {
  sentido: SentidoDocumentoFiscal;
  geraParametrizacaoSaida: boolean;
  explicacao: string;
  cnpjEmitenteNormalizado: string;
  cnpjDestinatarioNormalizado: string;
  cnpjEmpresaAtivaNormalizado: string;
  destinatarioCoincideEmpresa: boolean;
}

export interface ItemEntradaParaProjecaoSaida {
  ncm?: string;
  ncmEscrituradoEntrada?: string;
  ncmSaneadoSaida?: string;
  saneamentoNcm?: { ncmSaneadoSaida?: string | null } | null;
  cest?: string;
  cfopEntrada?: string;
  ufOrigem?: string;
  ufDestino?: string;
  dataFatoGerador?: string;
  stAplicada?: boolean;
  finalidade?: string;
}

export interface EmpresaAtivaParaProjecaoSaida {
  cnpj?: string | null;
  uf?: string | null;
  regimeTributario: string;
  crt?: '1' | '2' | '3' | '4' | number;
  operacaoInterestadualSaida?: boolean;
  ufDestinoSaida?: string;
  destinatarioContribuinte?: boolean;
  producaoPropria?: boolean;
  empresaSubstitutaSt?: boolean;
}

export interface ProjecaoParametrizacaoSaida {
  ncmEscrituradoEntrada: string;
  ncmSaidaProjetado: string;
  cfopEntradaOriginal: string;
  cfopSaidaProjetado: string;
  cstCsosnSaidaProjetado: string;
  sujeitoStPr: boolean;
  excluidoStPr: boolean;
  decretoExclusaoSt?: string;
  operacaoInternaSaida: boolean;
  ufOrigemSaida: string;
  ufDestinoSaida: string;
  regimeNormalizado: string;
}

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarUf(uf?: string | null): string {
  return String(uf ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2);
}

export function normalizarCnpj14(cnpj?: string | null): string {
  const digits = limparDigitos(cnpj);
  if (digits.length === 14) return digits;
  if (digits.length > 14) return digits.slice(0, 14);
  return digits;
}

/**
 * Compara CNPJ do emitente da NF-e com o CNPJ da empresa ativa selecionada
 * para distinguir saída própria de entrada de fornecedor terceiro.
 */
export function resolverSentidoDocumento(
  entrada: EntradaSentidoDocumento
): ResultadoSentidoDocumento {
  const emit = normalizarCnpj14(entrada.cnpjEmitente);
  const dest = normalizarCnpj14(entrada.cnpjDestinatario);
  const emp = normalizarCnpj14(entrada.cnpjEmpresaAtiva);
  const tpNfNorm = String(entrada.tpNF ?? entrada.tipoOperacao ?? '').trim();

  const emitenteCoincide = emit.length === 14 && emp.length === 14 && emit === emp;
  const destinatarioCoincide = dest.length === 14 && emp.length === 14 && dest === emp;

  // Etapa A3 (A0-07): ide/tpNF=0 indica NF-e própria emitida para acobertar ENTRADA (importação, devolução de PF, etc.).
  // Jamais pode ser rotulada como SAIDA_PROPRIA apenas porque emitente === empresaAtiva.
  if (tpNfNorm === '0') {
    return {
      sentido: 'ENTRADA_TERCEIRO',
      geraParametrizacaoSaida: true,
      explicacao:
        'NF-e de entrada (ide/tpNF=0): documento próprio para acobertar entrada; escriturar na entrada e projetar parametrização de saída sem classificar como saída própria.',
      cnpjEmitenteNormalizado: emit,
      cnpjDestinatarioNormalizado: dest,
      cnpjEmpresaAtivaNormalizado: emp,
      destinatarioCoincideEmpresa: destinatarioCoincide,
    };
  }

  if (emitenteCoincide) {
    return {
      sentido: 'SAIDA_PROPRIA',
      geraParametrizacaoSaida: false,
      explicacao: 'Emitente coincide com a empresa selecionada (operação de saída própria).',
      cnpjEmitenteNormalizado: emit,
      cnpjDestinatarioNormalizado: dest,
      cnpjEmpresaAtivaNormalizado: emp,
      destinatarioCoincideEmpresa: destinatarioCoincide,
    };
  }

  return {
    sentido: 'ENTRADA_TERCEIRO',
    geraParametrizacaoSaida: true,
    explicacao:
      'Nota de entrada emitida por terceiro: manter NCM/códigos originais na escrituração de entrada (EFD C100/C170) e projetar a parametrização corrigida para as futuras saídas no ERP e precificação.',
    cnpjEmitenteNormalizado: emit,
    cnpjDestinatarioNormalizado: dest,
    cnpjEmpresaAtivaNormalizado: emp,
    destinatarioCoincideEmpresa: destinatarioCoincide,
  };
}

function ehRegimeSimples(regime: string, crt?: '1' | '2' | '3' | '4' | number): boolean {
  const crtStr = crt !== undefined ? String(crt).trim() : '';
  if (crtStr === '1' || crtStr === '4') return true;
  if (crtStr === '2' || crtStr === '3') return false;
  const norm = String(regime || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return (
    norm === 'simples' ||
    norm === 'simples_nacional' ||
    norm === 'simples_hibrido' ||
    norm === 'sn' ||
    norm === 'sn_hibrido' ||
    norm === 'mei'
  );
}

/**
 * Converte um item auditado de entrada (NF-e de terceiro) na parametrização de saída ERP
 * da empresa ativa, preservando `ncmEscrituradoEntrada` rigorosamente intocado.
 */
export function projetarParametrizacaoSaidaDeEntrada(
  itemAuditado: ItemEntradaParaProjecaoSaida,
  empresaAtiva: EmpresaAtivaParaProjecaoSaida
): ProjecaoParametrizacaoSaida {
  const ncmEscrituradoEntrada = limparDigitos(
    itemAuditado.ncmEscrituradoEntrada || itemAuditado.ncm
  );
  const ncmSaidaProjetado =
    limparDigitos(
      itemAuditado.ncmSaneadoSaida ||
        itemAuditado.saneamentoNcm?.ncmSaneadoSaida ||
        ncmEscrituradoEntrada
    ) || ncmEscrituradoEntrada;

  const cfopEntrada = limparDigitos(itemAuditado.cfopEntrada);
  const ufOrigemSaida = normalizarUf(empresaAtiva.uf) || normalizarUf(itemAuditado.ufDestino) || 'PR';
  let ufDestinoSaida =
    normalizarUf(empresaAtiva.ufDestinoSaida) ||
    normalizarUf(itemAuditado.ufDestino) ||
    ufOrigemSaida;

  let operacaoInternaSaida: boolean;
  if (empresaAtiva.operacaoInterestadualSaida === true) {
    operacaoInternaSaida = false;
    if (ufDestinoSaida === ufOrigemSaida) {
      ufDestinoSaida = ufOrigemSaida === 'PR' ? 'SP' : 'PR';
    }
  } else if (empresaAtiva.operacaoInterestadualSaida === false) {
    operacaoInternaSaida = true;
    ufDestinoSaida = ufOrigemSaida;
  } else {
    operacaoInternaSaida = ufOrigemSaida === ufDestinoSaida;
  }

  const data = itemAuditado.dataFatoGerador || new Date().toISOString().slice(0, 10);
  const exclusaoSt = verificarExclusaoStPr(ncmSaidaProjetado, itemAuditado.cest, data);
  const mvaRes = consultarMvaStPr({
    ncm: ncmSaidaProjetado,
    cest: itemAuditado.cest,
    dataFatoGerador: data,
  });

  const envolvePr = ufOrigemSaida === 'PR' || ufDestinoSaida === 'PR';
  const excluidoStPr = Boolean(envolvePr && exclusaoSt.excluidoDaSt);
  const entradaEraSt = ['1401', '1403', '2401', '2403'].includes(cfopEntrada) || Boolean(itemAuditado.stAplicada);
  const sujeitoStPr = excluidoStPr ? false : Boolean(mvaRes.sujeitoSt || (entradaEraSt && !mvaRes.ehMonofasico && !exclusaoSt.excluidoDaSt && ncmSaidaProjetado === ncmEscrituradoEntrada));

  const ssotSaida = resolverTributacaoSaida({
    ncm: ncmSaidaProjetado,
    regime: empresaAtiva.regimeTributario,
    crt: empresaAtiva.crt,
    ufOrigem: ufOrigemSaida,
    ufDestino: ufDestinoSaida,
    operacao: operacaoInternaSaida ? 'interna' : 'interestadual',
    finalidade: itemAuditado.finalidade,
    producaoPropria: empresaAtiva.producaoPropria,
    destinatarioContribuinte: empresaAtiva.destinatarioContribuinte ?? true,
    temSt: sujeitoStPr,
    empresaSubstitutaSt: empresaAtiva.empresaSubstitutaSt,
  });

  const cfopSaidaProjetado = ssotSaida.cfop;
  const cstCsosnSaidaProjetado = ssotSaida.cstOuCsosnIcms;

  return {
    ncmEscrituradoEntrada,
    ncmSaidaProjetado,
    cfopEntradaOriginal: cfopEntrada || '—',
    cfopSaidaProjetado,
    cstCsosnSaidaProjetado,
    sujeitoStPr,
    excluidoStPr,
    ...(exclusaoSt.decreto ? { decretoExclusaoSt: exclusaoSt.decreto } : {}),
    operacaoInternaSaida,
    ufOrigemSaida,
    ufDestinoSaida,
    regimeNormalizado: String(empresaAtiva.regimeTributario || 'presumido').toLowerCase(),
  };
}
