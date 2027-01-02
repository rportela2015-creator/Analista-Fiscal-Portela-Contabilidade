'use client';

import { DecimalHalfUp } from '@/lib/math/decimal-fiscal';
import type { NormativeCitation } from '@/lib/types/normative-citation';
import type { CampoDestinoEstoqueErp } from '@/lib/fiscal/mapeador-colunas-erp';

export type EtapaEstoqueCbsId =
  | 'configuracao'
  | 'saneamento'
  | 'apuracao'
  | 'escrituracao'
  | 'gestao-12x';

export const ETAPAS_ESTOQUE_CBS: ReadonlyArray<{
  id: EtapaEstoqueCbsId;
  numero: string;
  titulo: string;
  descricao: string;
}> = [
  {
    id: 'configuracao',
    numero: '1',
    titulo: 'Configuração & Ingestão',
    descricao: 'Lote (28/02/2027 ou 31/12/2026), planilha ERP, XMLs e F159',
  },
  {
    id: 'saneamento',
    numero: '2',
    titulo: 'Saneamento',
    descricao: '4 status de elegibilidade, quarentena e detalhe pericial',
  },
  {
    id: 'apuracao',
    numero: '3',
    titulo: 'Apuração & 1980',
    descricao: 'Motor Decimal + RTC, Bloco A (R$) × Bloco B (Ad Rem)',
  },
  {
    id: 'escrituracao',
    numero: '4',
    titulo: 'Escrituração & Dossiê',
    descricao: 'Aprovação, SPED F150/F159, Laudo HTML e ZIP WORM',
  },
  {
    id: 'gestao-12x',
    numero: '5',
    titulo: 'Gestão 12x & Estornos',
    descricao: '9 estados, quotas mensais CBS e devoluções Art. 611',
  },
];

export const CITACOES_ESTOQUE_CBS: NormativeCitation[] = [
  {
    id: 'lc214-art381',
    norma: 'Lei Complementar nº 214/2025 c/c ADIs STF nº 8.053 e nº 8.071',
    artigo: 'Art. 381, §§ 1º a 4º · P&R RFB 30/12/2026 (Q1–Q5)',
    ementa:
      'Institui o crédito presumido de CBS sobre estoque de abertura (vigência CBS 01/03/2027, data-base padrão 28/02/2027 e janela F150 até 31/08/2027; opção comparativa 31/12/2026): 9,25% mercado interno; valor efetivo na importação; compensação exclusiva com CBS em 12 parcelas.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
  {
    id: 'dec12955-arts605-611',
    norma: 'Decreto nº 12.955/2026 (c/c Dec. nº 13.194/2026)',
    artigo: 'Arts. 605 a 613',
    ementa:
      'Regulamenta travas de inventário, CST 04 monofásico elegível no rol art. 605, II vs. CST 06 glosado, IND_PROP=1/em trânsito com aquisição até data-base e cod_cta, expurgo MOD/GGF (03/04), vedação do § 21 da Cofins-Imp, guarda de 5 anos contados do 1º período de utilização e estornos art. 611.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
  {
    id: 'adi-rfb-10-2026',
    norma: 'ADI RFB nº 10/2026 (DOU 16/12/2026) c/c Resolução CGSN nº 200/2026',
    artigo: 'Simples Nacional — Regime Regular da CBS (Art. 41, § 3º Dec. 12.955/2026)',
    ementa:
      'Confirma que optantes pelo Simples Híbrido têm direito ao crédito presumido de estoque (arts. 605 a 613 do Dec. 12.955/2026), com suspensão em jan–fev/2027 e início em 01/03/2027 pela Resolução CGSN nº 200/2026 (vedado no SIMPLES_DAS).',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
  {
    id: 'nt-efd-013-2026',
    norma: 'NT EFD-Contribuições nº 013/2026',
    artigo: 'Registros F150, F159 e 1980',
    ementa:
      'Escrituração única entre 03/2027 e 08/2027 (data-base 28/02/2027; ou 01/2027 a 06/2027 na opção 31/12/2026), NAT_BC_CRED=18, 14 campos; F159 exige trânsito em julgado para IND_PROC=1; registro 1980 gerado automaticamente pelo PGE.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
  {
    id: 'ctn-art150',
    norma: 'Código Tributário Nacional (Lei nº 5.172/1966)',
    artigo: 'Art. 150',
    ementa:
      'Crédito Apurado/Declarado (sujeito à homologação — CTN Art. 150): valores apurados e declarados permanecem sujeitos à verificação e homologação pela autoridade fazendária.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
];

export const LABELS_9_ESTADOS_CREDITO: ReadonlyArray<{
  chave:
    | 'APURADO'
    | 'DECLARADO'
    | 'NAO_APROPRIADO'
    | 'APROPRIADO'
    | 'UTILIZADO'
    | 'ESTORNADO'
    | 'DISPONIVEL'
    | 'SUJEITO_PRESCRICAO'
    | 'EM_DISCUSSAO_JUDICIAL';
  titulo: string;
  tom: 'info' | 'ok' | 'warn' | 'err';
}> = [
  { chave: 'APURADO', titulo: '1. Apurado (Base)', tom: 'info' },
  { chave: 'DECLARADO', titulo: '2. Declarado (F150)', tom: 'info' },
  { chave: 'NAO_APROPRIADO', titulo: '3. Não Apropriado', tom: 'info' },
  { chave: 'APROPRIADO', titulo: '4. Apropriado (Meses)', tom: 'ok' },
  { chave: 'UTILIZADO', titulo: '5. Utilizado (Compensado)', tom: 'ok' },
  { chave: 'ESTORNADO', titulo: '6. Estornado (Art. 611)', tom: 'err' },
  { chave: 'DISPONIVEL', titulo: '7. Saldo Disponível', tom: 'ok' },
  { chave: 'SUJEITO_PRESCRICAO', titulo: '8. Sujeito a Prescrição', tom: 'warn' },
  { chave: 'EM_DISCUSSAO_JUDICIAL', titulo: '9. Em Discussão Judicial', tom: 'warn' },
];

export const CAMPOS_DESTINO_ESTOQUE_OPTIONS: ReadonlyArray<{
  value: CampoDestinoEstoqueErp;
  label: string;
}> = [
  { value: 'id_item_sku', label: 'SKU / Código do Item (obrigatório)' },
  { value: 'descricao_item', label: 'Descrição do Item (obrigatório)' },
  { value: 'ncm', label: 'NCM (8 dígitos)' },
  { value: 'tipo_item_sped', label: 'Tipo Item SPED (00..10, 99)' },
  { value: 'unidade_medida', label: 'Unidade de Medida' },
  { value: 'quantidade', label: 'Quantidade' },
  { value: 'custo_unitario_irpj', label: 'Custo Unitário IRPJ' },
  { value: 'custo_total_irpj', label: 'Custo Total IRPJ (obrigatório)' },
  { value: 'ajuste_vrl_avp', label: 'Ajuste VRL / AVP' },
  { value: 'cod_cta', label: 'Conta Contábil (COD_CTA)' },
  { value: 'cnpj_estabelecimento', label: 'CNPJ Estabelecimento' },
  { value: 'cod_deposito', label: 'Código Depósito' },
  { value: 'ind_prop', label: 'Indicador Propriedade (0/1/2)' },
  { value: 'condicao_estado_bem', label: 'Condição Bem (NOVO/USADO)' },
  { value: 'origem_aquisicao', label: 'Origem (NACIONAL/IMPORTADO)' },
  { value: 'modalidade_aliquota', label: 'Modalidade (AD_VALOREM/AD_REM)' },
  { value: 'regime_comprador_aquisicao', label: 'Regime Comprador na Aquisição' },
  { value: 'regime_entrada_pis_cofins', label: 'Regime PIS/Cofins Entrada' },
  { value: 'tipo_doc_fiscal', label: 'Tipo Documento Fiscal (NFE/DI)' },
  { value: 'chave_doc', label: 'Chave DF-e (44 dígitos)' },
  { value: 'dt_emissao', label: 'Data Emissão NF-e' },
  { value: 'dt_entrada', label: 'Data Entrada NF-e' },
  { value: 'status_sefaz', label: 'Status SEFAZ' },
  { value: 'cnpj_cpf_fornecedor', label: 'CNPJ/CPF Fornecedor' },
  { value: 'tipo_fornecedor', label: 'Tipo Fornecedor (PJ/PF/EXTERIOR)' },
  { value: 'doc_fiscal_idoneo', label: 'Documento Idôneo (true/false)' },
  { value: 'is_imovel', label: 'Bem Imóvel (true/false)' },
  { value: 'ativo_contrato_concessionaria', label: 'Contrato Concessionária (IFRS 15)' },
  { value: 'apropriou_cred_2024_2026', label: 'Já Creditou 2024-2026?' },
  { value: 'pct_elegivel_abertura', label: '% Elegível / Rateio (0..1)' },
  { value: 'qtd_parcela', label: 'Quantidade da Parcela' },
  { value: 'custo_irpj_parcela', label: 'Custo IRPJ da Parcela' },
  { value: 'desc_est_codigo', label: 'DESC_EST (Anexo V)' },
  { value: 'cst_pis', label: 'CST PIS (F150)' },
  { value: 'cst_cofins', label: 'CST Cofins (F150)' },
  { value: 'cst_pis_entrada', label: 'CST PIS Entrada (04=Monofásico / 06=Alíq. Zero)' },
  { value: 'cst_cofins_entrada', label: 'CST Cofins Entrada (04=Monofásico / 06=Alíq. Zero)' },
  { value: 'dt_aquisicao', label: 'Data de Aquisição (Q3 em trânsito)' },
  { value: 'em_transito', label: 'Mercadoria em Trânsito? (sim/nao)' },
  { value: 'custo_mo_ggf_expurgo', label: 'Expurgo MOD/GGF (03/04 — EST_IMP)' },
  { value: 'valor_devolucao_pre_envio', label: 'Devolução Pré-Envio (Art. 611 — EST_IMP)' },
  { value: 'numero_di_duimp', label: 'Nº DI / DUIMP' },
  { value: 'item_documento_importacao', label: 'Adição / Item DI' },
  { value: 'data_importacao', label: 'Data Importação' },
  { value: 'unidade_tributacao_imp', label: 'Unidade Tributação Imp.' },
  { value: 'fator_conversao_unid', label: 'Fator Conversão Unidade Imp.' },
  { value: 'quantidade_importada', label: 'Quantidade Importada (DI)' },
  { value: 'quantidade_saldo_elegivel', label: 'Saldo Elegível (DI)' },
  { value: 'valor_aduaneiro', label: 'Valor Aduaneiro' },
  { value: 'pis_imp_efetivamente_pago', label: 'PIS-Imp Efetivo Pago' },
  { value: 'cofins_imp_paga_bruta', label: 'Cofins-Imp Paga Bruta' },
  { value: 'adicional_cofins_art8_p21_pago', label: 'Adicional § 21 Pago' },
  { value: 'aliq_pis_imp', label: 'Alíquota PIS-Imp (%)' },
  { value: 'aliq_cofins_imp_cheia', label: 'Alíquota Cofins-Imp Cheia (%)' },
  { value: 'comprovante_recolhimento', label: 'Comprovante Recolhimento DI' },
  { value: 'tipo_componente', label: 'Tipo Componente BOM (MP/EMBALAGEM/...)' },
  { value: 'descricao_componente', label: 'Descrição Componente BOM' },
  { value: 'quantidade_empregada', label: 'Quantidade Empregada BOM' },
  { value: 'custo_empregado', label: 'Custo Empregado BOM' },
];

export function toDecEstoque(valor: unknown, fallback = '0'): InstanceType<typeof DecimalHalfUp> {
  if (valor === null || valor === undefined || valor === '') {
    return new DecimalHalfUp(fallback);
  }
  const limpo = String(valor).trim().replace(',', '.');
  const dec = new DecimalHalfUp(limpo);
  return dec.isFinite() ? dec : new DecimalHalfUp(fallback);
}

export function fmtBrlEstoque(valor: unknown): string {
  const arred = toDecEstoque(valor).toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP);
  const sinal = arred.isNegative() ? '-' : '';
  const [intPart, decPart] = arred.abs().toFixed(2).split('.');
  const intMilhar = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sinal}R$ ${intMilhar},${decPart}`;
}

export function fmtNumEstoque(valor: unknown, casas = 2): string {
  const arred = toDecEstoque(valor).toDecimalPlaces(casas, DecimalHalfUp.ROUND_HALF_UP);
  const sinal = arred.isNegative() ? '-' : '';
  const [intPart, decPart] = arred.abs().toFixed(casas).split('.');
  const intMilhar = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decPart ? `${sinal}${intMilhar},${decPart}` : `${sinal}${intMilhar}`;
}

export const DESC_EST_OPCOES: ReadonlyArray<{
  codigo: string;
  descricao: string;
  label: string;
}> = [
  {
    codigo: '1',
    descricao: 'Bens nacionais — Cumulativo (Lei 9.718/1998)',
    label: '1 — Bens nacionais — Cumulativo (Lei 9.718/1998)',
  },
  {
    codigo: '2',
    descricao: 'Bens importados — Cumulativo (Lei 9.718/1998)',
    label: '2 — Bens importados — Cumulativo (Lei 9.718/1998)',
  },
  {
    codigo: '21',
    descricao: 'Bens importados — Cumulativo — Alíquota por unidade de medida (ad rem)',
    label: '21 — Bens importados — Cumulativo — Alíquota por unidade de medida (ad rem)',
  },
  {
    codigo: '3',
    descricao: 'Bens nacionais — Regime misto / vedação parcial (Leis 10.637/2002 e 10.833/2003, art. 3º, §§ 7º–9º)',
    label: '3 — Bens nacionais — Regime misto / vedação parcial (Leis 10.637/2002 e 10.833/2003, art. 3º, §§ 7º–9º)',
  },
  {
    codigo: '4',
    descricao: 'Bens importados — Regime misto / vedação parcial',
    label: '4 — Bens importados — Regime misto / vedação parcial',
  },
  {
    codigo: '41',
    descricao: 'Bens importados — Regime misto / vedação parcial — ad rem',
    label: '41 — Bens importados — Regime misto / vedação parcial — ad rem',
  },
  {
    codigo: '5',
    descricao: 'Bens nacionais — ST/Monofásico — Medicamentos (Lei 10.147/2000, art. 1º, I)',
    label: '5 — Bens nacionais — ST/Monofásico — Medicamentos (Lei 10.147/2000, art. 1º, I)',
  },
  {
    codigo: '6',
    descricao: 'Bens nacionais — ST/Monofásico — Veículos, autopeças, pneus novos e câmaras (Lei 10.485/2002)',
    label: '6 — Bens nacionais — ST/Monofásico — Veículos, autopeças, pneus novos e câmaras (Lei 10.485/2002)',
  },
  {
    codigo: '7',
    descricao: 'Bens nacionais — ST/Monofásico — Motocicletas (MP 2.158-35/2001, art. 43)',
    label: '7 — Bens nacionais — ST/Monofásico — Motocicletas (MP 2.158-35/2001, art. 43)',
  },
  {
    codigo: '8',
    descricao: 'Bens nacionais — ST/Monofásico — Cigarros (Lei 9.532/1997, art. 53)',
    label: '8 — Bens nacionais — ST/Monofásico — Cigarros (Lei 9.532/1997, art. 53)',
  },
];

export function formatarDataBr(dataIso: string | null | undefined): string {
  const raw = String(dataIso ?? '').trim();
  if (!raw) return '-';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return raw;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatarCnpjEstoqueDisplay(cnpj: string | null | undefined): string {
  const limpo = String(cnpj ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (limpo.length !== 14) return limpo || '-';
  return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5, 8)}/${limpo.slice(8, 12)}-${limpo.slice(12, 14)}`;
}

/**
 * Dispara download client-side de Blob garantindo revogação imediata de ObjectURL.
 */
export function baixarBlobSeguro(blob: Blob, nomeArquivo: string): void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = nomeArquivo;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function splitLinhaCsv(linha: string, sep: string): string[] {
  const cols: string[] = [];
  let atual = '';
  let emAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (emAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        emAspas = !emAspas;
      }
    } else if (ch === sep && !emAspas) {
      cols.push(atual.trim());
      atual = '';
    } else {
      atual += ch;
    }
  }
  cols.push(atual.trim());
  return cols;
}

function detectarDelimitadorForaDeAspas(texto: string): ';' | ',' | '\t' {
  let pontoVirgulas = 0;
  let virgulas = 0;
  let tabs = 0;
  let emAspas = false;
  let linhasLogicas = 0;
  let temConteudo = false;

  for (let i = 0; i < texto.length && linhasLogicas < 10; i++) {
    const ch = texto[i];
    const prox = texto[i + 1];
    if (emAspas) {
      if (ch === '"' && prox === '"') {
        i++;
      } else if (ch === '"') {
        emAspas = false;
      }
      continue;
    }
    if (ch === '"') {
      emAspas = true;
      temConteudo = true;
    } else if (ch === ';') {
      pontoVirgulas++;
      temConteudo = true;
    } else if (ch === ',') {
      virgulas++;
      temConteudo = true;
    } else if (ch === '\t') {
      tabs++;
      temConteudo = true;
    } else if (ch === '\r' && prox === '\n') {
      if (temConteudo) {
        linhasLogicas++;
        temConteudo = false;
      }
      i++;
    } else if (ch === '\n' || ch === '\r') {
      if (temConteudo) {
        linhasLogicas++;
        temConteudo = false;
      }
    } else if (ch !== ' ' && ch !== '\u00a0') {
      temConteudo = true;
    }
  }

  if (tabs > pontoVirgulas && tabs > virgulas) return '\t';
  if (virgulas > pontoVirgulas) return ',';
  return ';';
}

export function extrairCabecalhosAmostraCsvClient(textoCsv: string): {
  headers: string[];
  amostraLinhas: Array<Record<string, string>>;
} {
  const semBom = textoCsv.replace(/^\uFEFF/, '');
  const sep = detectarDelimitadorForaDeAspas(semBom);
  const amostraLinhas: Array<Record<string, string>> = [];
  let headers: string[] = [];
  let pos = 0;

  while (pos < semBom.length && amostraLinhas.length < 50) {
    const proxNl = semBom.indexOf('\n', pos);
    const fim = proxNl === -1 ? semBom.length : proxNl;
    const linhaBruta = semBom.slice(pos, fim).replace(/\r$/, '');
    pos = proxNl === -1 ? semBom.length : fim + 1;

    if (linhaBruta.trim().length === 0) continue;

    if (headers.length === 0) {
      headers = splitLinhaCsv(linhaBruta, sep).filter(Boolean);
      continue;
    }

    const valores = splitLinhaCsv(linhaBruta, sep);
    const reg: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      reg[headers[c]] = valores[c] ?? '';
    }
    amostraLinhas.push(reg);
  }

  return { headers, amostraLinhas };
}
