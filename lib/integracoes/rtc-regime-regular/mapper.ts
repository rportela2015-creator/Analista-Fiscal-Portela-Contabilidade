import { randomUUID } from 'node:crypto';
import type { DocumentoFiscalNormalizado } from '../../fiscal/documento-normalizado';
import type { OperacaoInputRfb, ItemOperacaoInputRfb } from './schema';
import { DecimalHalfEven, arredondarMoedaRfbNum } from '../../math/decimal-fiscal';

/**
 * Converte um DocumentoFiscalNormalizado para o formato oficial OperacaoInput exigido pela Calculadora RTC.
 * Respeita DEP-6: não aplica fallback hardcoded `'000001'` quando `cClassTrib` não é informado/validado,
 * sinalizando `'A_CONFIRMAR'`. Inclui `freteSeguroOutros` na BC (Art. 12 § 1º II LC 214/2025).
 */
export function mapearDocumentoParaOperacaoRfb(
  doc: DocumentoFiscalNormalizado,
  opcoes?: {
    municipioPadraoIbge?: number;
    ufPadrao?: string;
    tpDoc?: number;
    aliquotasNominais2027?: { cbs: number; ibsEstadual: number; ibsMunicipal: number };
    cClassTribPadrao?: string;
    cClassTribPorItem?: Record<number, string>;
    cstPadrao?: string;
    cstPorItem?: Record<number, string>;
  }
): OperacaoInputRfb {
  const uf = (doc.adquirente.uf || opcoes?.ufPadrao || 'PR').toUpperCase();
  let municipio = opcoes?.municipioPadraoIbge ?? 4106902;
  if (doc.adquirente.municipio && /^\d{7}$/.test(doc.adquirente.municipio)) {
    municipio = parseInt(doc.adquirente.municipio, 10);
  }

  const dhFatoGerador = doc.dataEmissao
    ? (doc.dataEmissao.includes('T') ? doc.dataEmissao : `${doc.dataEmissao}T12:00:00-03:00`)
    : new Date().toISOString();

  const ano = parseInt(dhFatoGerador.slice(0, 4), 10);
  const exigeAliquotasNominais = ano >= 2027;

  const itens: ItemOperacaoInputRfb[] = doc.itens.map((item, idx) => {
    const rawNcm = item.ncm ? item.ncm.replace(/\D/g, '') : null;
    const ncmValido = rawNcm && rawNcm.length === 8 ? rawNcm : null;

    const numeroItem = item.index || idx + 1;
    const itemExt = item as unknown as { cClassTrib?: string; cstIbsCbs?: string; cst?: string };
    const rawCClass =
      opcoes?.cClassTribPorItem?.[numeroItem] ??
      itemExt.cClassTrib ??
      opcoes?.cClassTribPadrao ??
      '';
    const cClassDigitos = String(rawCClass).replace(/\D/g, '');
    const cClassTrib = cClassDigitos.length === 6 ? cClassDigitos : 'A_CONFIRMAR';

    const rawCst =
      opcoes?.cstPorItem?.[numeroItem] ??
      itemExt.cstIbsCbs ??
      itemExt.cst ??
      opcoes?.cstPadrao ??
      '';
    const cstDigitos = String(rawCst).replace(/\D/g, '');
    const cst =
      cstDigitos.length === 3
        ? cstDigitos
        : cClassTrib !== 'A_CONFIRMAR'
        ? '000'
        : 'A_CONFIRMAR';

    const baseCalculo = arredondarMoedaRfbNum(
      DecimalHalfEven.max(
        0,
        new DecimalHalfEven(item.valorBruto.num)
          .minus(item.desconto.num)
          .plus(item.freteSeguroOutros?.num ?? 0)
      ).toNumber()
    );

    const itemRfb: ItemOperacaoInputRfb = {
      numero: numeroItem,
      ncm: ncmValido,
      cst,
      cClassTrib,
      baseCalculo,
      quantidade: item.quantidade.num > 0 ? item.quantidade.num : 1,
      unidade: item.uCom || 'UN',
    };

    if (exigeAliquotasNominais) {
      itemRfb.aliquotasNominais = opcoes?.aliquotasNominais2027 ?? {
        cbs: 10.4,
        ibsEstadual: 0.05,
        ibsMunicipal: 0.05,
      };
    }

    return itemRfb;
  });

  return {
    id: randomUUID().replace(/-/g, ''),
    versao: '1.0.0',
    dhFatoGerador,
    municipio,
    uf,
    tpDoc: opcoes?.tpDoc ?? 55,
    itens,
  };
}
