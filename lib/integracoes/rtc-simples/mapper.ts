import { randomUUID } from 'node:crypto';
import type { DocumentoFiscalNormalizado } from '../../fiscal/documento-normalizado';
import type {
  OperacaoSimplesNaoAssistidaInputRfb,
  ItemSimplesUnificadoInputRfb,
  AliquotasEfetivasInputRfb,
} from './schema';
import { DecimalHalfEven, arredondarMoedaRfb } from '../../math/decimal-fiscal';

/**
 * Converte um DocumentoFiscalNormalizado para a estrutura oficial OperacaoSimplesNaoAssistidaInput.
 * Respeita DEP-6: não força `'000001'` silencioso quando ausente (`'A_CONFIRMAR'`).
 * Inclui `freteSeguroOutros` na base de cálculo (Art. 12 § 1º II LC 214/2025).
 */
export function mapearDocumentoParaSimplesRfb(
  doc: DocumentoFiscalNormalizado,
  opcoes?: {
    tpDoc?: string;
    CRT?: string;
    aliquotasEfetivas?: AliquotasEfetivasInputRfb;
    cAtivSNPadrao?: string;
    cClassTribPadrao?: string;
    cClassTribPorItem?: Record<number, string>;
  }
): OperacaoSimplesNaoAssistidaInputRfb {
  const data = doc.dataEmissao
    ? doc.dataEmissao.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const tpDoc = opcoes?.tpDoc ?? (doc.modelo === '65' ? '65' : '55');
  const CRT = opcoes?.CRT ?? (doc.emitente.crt || '1');

  const aliquotasEfetivas: AliquotasEfetivasInputRfb = opcoes?.aliquotasEfetivas ?? {
    anexoI: {
      pCBSSN: '1.1612',
      pIBSSN: '0.0129',
    },
  };

  const itens: ItemSimplesUnificadoInputRfb[] = doc.itens.map((item, idx) => {
    const rawNcm = item.ncm ? item.ncm.replace(/\D/g, '') : null;
    const ncmValido = rawNcm && rawNcm.length === 8 ? rawNcm : undefined;
    const numeroItem = item.index || idx + 1;
    const itemExt = item as unknown as { cClassTrib?: string };
    const rawCClass =
      opcoes?.cClassTribPorItem?.[numeroItem] ??
      itemExt.cClassTrib ??
      opcoes?.cClassTribPadrao ??
      '';
    const cClassDigitos = String(rawCClass).replace(/\D/g, '');
    const cClassTrib = cClassDigitos.length === 6 ? cClassDigitos : 'A_CONFIRMAR';

    const baseCalculo = arredondarMoedaRfb(
      DecimalHalfEven.max(
        0,
        new DecimalHalfEven(item.valorBruto.num)
          .minus(item.desconto.num)
          .plus(item.freteSeguroOutros?.num ?? 0)
      ).toNumber()
    );

    return {
      numero: numeroItem,
      cAtivSN: opcoes?.cAtivSNPadrao ?? '01',
      cClassTrib,
      ncm: ncmValido,
      baseCalculo,
      valorImpostoSeletivo: '0.00',
    };
  });

  return {
    id: randomUUID().replace(/-/g, ''),
    versao: '3.0.0',
    data,
    tpDoc,
    CRT,
    aliquotasEfetivas,
    itens,
  };
}
